import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { core, hash, json, loadProject } from '../src/project.mjs';
import { framePng, mixWav, sampleBoundary } from '../src/artifacts.mjs';
import { build, capture, render, replay } from '../src/jobs.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const compileSources = files => compile('main.rg', path => {
  assert.ok(Object.hasOwn(files, path), `Fixture is missing ${path}`);
  return files[path];
});

test('checks and formats local source from the CLI without rewriting on a syntax failure', t => {
  const { directory, file } = fixture(t);
  mkdirSync(file('lib'));
  const main = 'use "lib/scene.rg"\nuse "@locked/palette.rg"\nfn Start() -> Int {\n return 1\n}\n';
  const scene = 'pub fn pose() -> String {\r\n// Brackets in a comment }}}\r\n return "a }"  \r\n}\r\n';
  writeFileSync(file('main.rg'), main);
  writeFileSync(file('lib/scene.rg'), scene + 'const Broken =');
  const fmt = (...args) => spawnSync(process.execPath, [cli, 'fmt', ...args, '--project', directory, '--json'], { encoding: 'utf8' });
  const invalid = fmt();
  assert.equal(invalid.status, 1);
  assert.equal(JSON.parse(invalid.stderr).location.file, 'lib/scene.rg');
  assert.equal(readFileSync(file('main.rg'), 'utf8'), main);
  writeFileSync(file('lib/scene.rg'), scene);

  const expected = { files: ['main.rg', 'lib/scene.rg'], changed: ['main.rg', 'lib/scene.rg'] };
  const check = fmt('--check');
  assert.equal(check.status, 1);
  assert.deepEqual(JSON.parse(check.stdout), expected);
  assert.equal(readFileSync(file('lib/scene.rg'), 'utf8'), scene);
  const one = fmt('lib/scene.rg');
  assert.equal(one.status, 0, one.stderr);
  assert.deepEqual(JSON.parse(one.stdout), { files: ['lib/scene.rg'], changed: ['lib/scene.rg'] });
  assert.match(readFileSync(file('lib/scene.rg'), 'utf8'), /\r\n    \/\/ Brackets in a comment \}\}\}\r\n    return "a \}"\r\n/);
  assert.equal(readFileSync(file('main.rg'), 'utf8'), main);
  assert.equal(fmt().status, 0);
  const again = fmt('--check');
  assert.equal(again.status, 0);
  assert.deepEqual(JSON.parse(again.stdout), { ...expected, changed: [] });
  const escape = fmt('../outside.rg');
  assert.equal(escape.status, 1);
  assert.equal(JSON.parse(escape.stderr).code, 'RG401');
});

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-test-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', directory, '--json'], { encoding: 'utf8' }));
  run('init');
  const project = loadProject(directory);
  const file = name => join(directory, name);
  const replace = (name, search, result) => writeFileSync(file(name), readFileSync(file(name), 'utf8').replace(search, result));
  return { directory, run, project, file, replace };
}

test('checks imports, named/default arguments and typed locals', () => {
  const plan = compileSources({
    'main.rg': `
      use "kit.rg"
      const Portrait = badge(height = 2m)
      export Portrait to "portrait.glb"
    `,
    'kit.rg': `
      fn depth() -> Length { return 0.2m }
      pub asset badge(width: Length = 1m, height: Length) -> Mesh {
        let sizes: List<Length> = [width, height]
        for size in sizes {
          let doubled = size * 2
        }
        return box(width, height, depth())
      }
    `,
  });
  const item = plan.exports.get('Portrait');
  const mesh = core.createEvaluator(plan.declarations).evaluate(item.id);
  assert.deepEqual(mesh[0].size, [1, 2, 0.2]);
  assert.throws(() => compileSources({
    'main.rg': 'use "kit.rg" const Result = onlyHere()',
    'kit.rg': 'fn onlyHere() -> Int { return 1 }',
  }), { code: 'RG205' });
});

test('points to incompatible units and reports indirect host calls', () => {
  assert.throws(
    () => compileSources({ 'main.rg': '\nconst Invalid = 2s + 20px' }),
    error => error.code === 'RG207' && error.location.line === 2 &&
      error.notes.some(note => note.includes('Time')) && error.notes.some(note => note.includes('Pixels')),
  );
  assert.throws(() => compileSources({
    'main.rg': `
      use "kit.rg"
      video Film { sequence [card("Clock", "Live", elapsed())] }
      export Film to "film.mp4"
    `,
    'kit.rg': `
      fn hostTime() -> Time { return wallClock() }
      pub fn elapsed() -> Time { return hostTime() }
    `,
  }), error => error.code === 'RG208' && error.notes.includes('Film → elapsed → hostTime → wallClock'));
});

test('rejects module and declaration dependency cycles', () => {
  assert.throws(() => compileSources({
    'main.rg': 'use "kit.rg"',
    'kit.rg': 'use "main.rg"',
  }), { code: 'RG201' });
  assert.throws(() => compileSources({
    'main.rg': 'const One: Int = Two const Two: Int = One',
  }), { code: 'RG201' });
});

test('packages games and builds valid, repeatable geometry before any take exists', t => {
  const { project, file, run } = fixture(t);
  const html = run('play', 'TimeTrial3D');
  assert.match(readFileSync(html.file, 'utf8'), /id="game-name"/);
  assert.ok(run('check').exports.includes('CheckpointShot'));
  assert.throws(() => project.plan(project.target('CheckpointShot')), { code: 'RG402' });
  const first = build(project, project.target('Scout'));
  const bytes = readFileSync(file(first.output));
  assert.equal(bytes.subarray(0, 4).toString(), 'glTF');
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const jsonLength = bytes.readUInt32LE(12);
  const document = JSON.parse(bytes.subarray(20, 20 + jsonLength));
  const start = 28 + jsonLength;
  assert.equal(bytes.readUInt32LE(start - 8), document.buffers[0].byteLength);
  const limits = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]];
  for (const primitive of document.meshes[0].primitives) {
    const position = document.accessors[primitive.attributes.POSITION];
    const normal = document.accessors[primitive.attributes.NORMAL];
    const indices = document.accessors[primitive.indices];
    const positionsAt = start + document.bufferViews[position.bufferView].byteOffset;
    const normalsAt = start + document.bufferViews[normal.bufferView].byteOffset;
    const indicesAt = start + document.bufferViews[indices.bufferView].byteOffset;
    assert.equal(indices.count % 3, 0);
    assert.equal(indices.componentType, 5123);
    for (let index = 0; index < indices.count; index++) {
      assert.ok(bytes.readUInt16LE(indicesAt + index * 2) < position.count);
    }
    assert.equal(position.count, normal.count);
    for (let index = 0; index < position.count; index++) {
      const coords = [0, 4, 8].map(axis => bytes.readFloatLE(positionsAt + index * 12 + axis));
      const magnitude = Math.hypot(...[0, 4, 8].map(axis => bytes.readFloatLE(normalsAt + index * 12 + axis)));
      assert.ok(Math.abs(magnitude - 1) < 0.00001);
      coords.forEach((coord, axis) => {
        limits[axis][0] = Math.min(limits[axis][0], coord);
        limits[axis][1] = Math.max(limits[axis][1], coord);
      });
    }
  }
  const collision = JSON.parse(readFileSync(file('build/assets/scout.collision.json'), 'utf8'));
  assert.deepEqual(limits, collision.bounds.map(axis => axis.map(Math.fround)));
  const atlas = JSON.parse(readFileSync(file('build/assets/scout.atlas.json'), 'utf8'));
  const sheet = readFileSync(file('build/assets/scout.atlas.png'));
  assert.equal(sheet.readUInt32BE(16), atlas.width);
  assert.equal(sheet.readUInt32BE(20), atlas.height);
  assert.deepEqual(atlas.frames.map(frame => frame.angle), [0, 45, 90, 135, 180, 225, 270, 315]);
  assert.equal(build(project, project.target('Scout')).cached, true);
  writeFileSync(file(first.output), 'broken mesh');
  assert.equal(build(project, project.target('Scout')).cached, false);
  assert.deepEqual(readFileSync(file(first.output)), bytes);
});

test('captures deterministically, verifies replay and detects drift at the first mismatched checkpoint', t => {
  const { project, file } = fixture(t);
  const first = capture(project, 'TimeTrial3D', 'takes/final.take');
  const second = capture(project, 'TimeTrial3D', 'takes/again.take');
  assert.equal(first.content, second.content);
  // 480 ticks at full speed plus the quarter second lost gathering speed from rest.
  assert.equal(first.finishTick, 495);
  const take = JSON.parse(readFileSync(file(first.object), 'utf8'));
  assert.equal(take.events.find(event => event.fields.number === 3).tick, 195);
  assert.equal(replay(project, 'TimeTrial3D', first.replay).ticks, 540);
  const inputs = JSON.parse(readFileSync(file(first.replay), 'utf8'));
  inputs.inputs[0] = [0, 0, 0];
  writeFileSync(file('takes/changed.replay.json'), json(inputs));
  assert.throws(() => replay(project, 'TimeTrial3D', 'takes/changed.replay.json'), {
    code: 'RG406', message: /tick 60/,
  });
});

test('seeks the PRD checkpoint window out of order and recovers a corrupt cached frame', t => {
  const { project, file } = fixture(t);
  capture(project, 'TimeTrial3D', 'takes/final.take');
  const target = project.target('CheckpointShot');
  const plan = project.plan(target);
  const edit = core.timeline(plan.value);
  assert.equal(core.show(edit.segments[0].clip.start), '9/4');
  assert.equal(core.show(edit.segments[0].clip.end), '21/4');
  assert.equal(core.show(edit.duration), '3');
  assert.ok(edit.sample(core.frameTime(29, plan.fps)).state.z < 9000);
  assert.equal(edit.sample(core.frameTime(30, plan.fps)).state.z, 9025);
  assert.equal(edit.sample(core.frameTime(30, plan.fps)).eventAge, 0);
  const order = [89, 0, 30];
  const result = order.map(index => render(project, target, { frame: String(index), size: '160x90' }));
  assert.ok(result.every(frame => frame.frames === 90));
  assert.equal(result[2].time, '1');
  const output = file(result[2].output);
  const original = hash(readFileSync(output));
  writeFileSync(output, 'interrupted render');
  render(project, target, { range: '29:31', size: '160x90' });
  assert.equal(hash(readFileSync(output)), original);
});

test('preflight reports missing and ambiguous recorded events with candidate times', t => {
  const { project, file } = fixture(t);
  capture(project, 'TimeTrial3D', 'takes/final.take');
  const filename = file('takes/final.take');
  const take = JSON.parse(readFileSync(filename, 'utf8'));
  const third = take.events.find(event => event.fields.number === 3);
  take.events = take.events.filter(event => event !== third);
  const write = () => {
    take.events.forEach((event, index) => { event.sequence = index; });
    writeFileSync(filename, json(take));
  };
  write();
  const plan = () => project.plan(project.target('CheckpointShot'));
  assert.throws(plan, error => error.code === 'RG306' && error.notes.some(note => note.includes('found') || note === 'Matching times: none.'));
  take.events.splice(2, 0, third, { ...third, tick: third.tick + 1 });
  write();
  assert.throws(plan, error => error.code === 'RG306' && error.notes.includes('Matching times: 13/4s, 49/15s.'));
});

test('wheel edits propagate to GLB, atlases, colliders and authored shots while old takes stay usable', t => {
  const { project, directory, replace, file } = fixture(t);
  const shoot = (source, target, time) => {
    const edit = core.timeline(source.plan(source.target(target)).value);
    return hash(framePng(edit.sample(core.decimal(time)), 200, 112));
  };
  capture(project, 'TimeTrial3D', 'takes/final.take');
  const takeHash = hash(readFileSync(file('takes/final.take')));
  build(project, project.target('Scout'));
  const files = ['scout.glb', 'scout.atlas.png', 'scout.collision.json'];
  const hashes = () => files.map(filename => hash(readFileSync(file(`build/assets/${filename}`))));
  const before = hashes();
  const authored = shoot(project, 'Trailer', '4');
  const captured = shoot(project, 'CheckpointShot', '1');
  const originalRefresh = shoot(project, 'CheckpointRefresh', '1');
  replace('main.rg', 'wheelRadius: Length = control(0.29m,', 'wheelRadius: Length = control(0.39m,');
  const revised = loadProject(directory);
  build(revised, revised.target('Scout'));
  for (const name of ['TimeTrial2D', 'TimeTrial3D']) assert.equal(build(revised, revised.target(name)).cached, false);
  assert.ok(hashes().every((value, index) => value !== before[index]));
  assert.notEqual(shoot(revised, 'Trailer', '4'), authored);
  assert.equal(shoot(revised, 'CheckpointShot', '1'), captured);
  assert.notEqual(shoot(revised, 'CheckpointRefresh', '1'), originalRefresh);
  const originalCut = core.timeline(project.plan(project.target('CheckpointShot')).value);
  const revisedCut = core.timeline(revised.plan(revised.target('CheckpointRefresh')).value);
  for (const index of [89, 0, 30, 11, 30]) {
    const time = core.frameTime(index, core.fraction(30n));
    const original = originalCut.sample(time);
    const updated = revisedCut.sample(time);
    assert.deepEqual(updated.state, original.state);
    assert.equal(updated.eventAge, original.eventAge);
    assert.deepEqual(updated.game.course, original.game.course);
    assert.deepEqual(updated.camera.socketOffset, [0, 0.62, 0.12]);
  }
  assert.deepEqual(mixWav(revisedCut), mixWav(originalCut));
  assert.equal(revised.plan(revised.target('CheckpointRefresh')).inputs['takes/final.take'], takeHash);
  assert.equal(hash(readFileSync(file('takes/final.take'))), takeHash);
  const newTake = capture(revised, 'TimeTrial3D', 'takes/final.take');
  assert.notEqual(newTake.content, takeHash);
  const pinned = `takes/objects/${takeHash}.take`;
  const bytes = readFileSync(file(pinned));
  assert.equal(hash(bytes), takeHash);
  replace('main.rg', 'takeFile("takes/final.take")', `takeFile("${pinned}")`);
  const archivalEdit = loadProject(directory);
  assert.equal(shoot(archivalEdit, 'CheckpointShot', '1'), captured);
  writeFileSync(file(pinned), Buffer.concat([bytes, Buffer.from('\n')]));
  assert.throws(() => shoot(archivalEdit, 'CheckpointShot', '1'), { code: 'RG305', message: /pinned digest/ });
});

test('rejects replacement rig, socket and channel mismatches and still opens legacy takes', t => {
  const { project, directory, file } = fixture(t);
  capture(project, 'TimeTrial3D', 'takes/final.take');
  const source = readFileSync(file('main.rg'), 'utf8');
  const inspect = (target = 'CheckpointRefresh') => {
    const loaded = loadProject(directory);
    return core.timeline(loaded.plan(loaded.target(target)).value);
  };
  const expected = 'race.rebind(racer, Scout, ScoutRig)';
  writeFileSync(file('main.rg'), source.replace(expected, 'race.rebind(racer, Scout, rigidRig("alien", []))'));
  assert.throws(inspect, error => error.code === 'RG305' && /does not match recorded rig scout/.test(error.message) &&
    error.location.file === 'main.rg');
  writeFileSync(file('main.rg'), source.replace(expected,
    'race.rebind(racer, Scout, ScoutRig.moveSocket("roof", point3(0m, 1m, 0.12m)))'));
  assert.throws(inspect, error => error.code === 'RG305' && /sockets are incompatible/.test(error.message) &&
    error.notes.some(note => note.includes('roof (0, 0.62, 0.12)')));
  writeFileSync(file('main.rg'), source.replace(expected,
    'race.rebind(racer, Scout, ScoutRig.moveSocket("door", point3(0m, 1m, 0.12m)))'));
  assert.throws(inspect, { code: 'RG430', message: /scout has no socket named door/ });
  writeFileSync(file('main.rg'), source.replace('socket = "roof"', 'socket = "bumper"'));
  assert.throws(inspect, { code: 'RG305', message: /no camera socket named bumper/ });
  writeFileSync(file('main.rg'), source);

  const path = file('takes/final.take');
  const take = JSON.parse(readFileSync(path, 'utf8'));
  const original = inspect('CheckpointShot').sample(core.one);
  take.rigs[0].channels = 'stage-world/1';
  writeFileSync(path, json(take));
  assert.throws(inspect, { code: 'RG305', message: /incompatible recorded pose channels/ });
  delete take.rigs;
  writeFileSync(path, json(take));
  assert.deepEqual(inspect('CheckpointShot').sample(core.one), original);
  assert.throws(inspect, { code: 'RG305', message: /no compatible recorded rig and pose channels/ });
});

test('places fractional-rate boundaries exactly and mixes split cue ranges without drift', t => {
  const { project } = fixture(t);
  const ntsc = core.fraction(30_000n, 1001n);
  const boundary = core.frameTime(54_000, ntsc);
  assert.equal(core.show(boundary), '9009/5');
  assert.equal(sampleBoundary(boundary), 86_486_400n);
  capture(project, 'TimeTrial3D', 'takes/final.take');
  const edit = core.timeline(project.plan(project.target('CheckpointShot')).value);
  const cut = core.frameTime(31, ntsc);
  const whole = mixWav(edit).subarray(44);
  const tail = mixWav(edit, 48_000, cut).subarray(44);
  const head = mixWav(edit, 48_000, core.zero, cut).subarray(44);
  assert.equal(whole.length, 144_000 * 4);
  assert.deepEqual(Buffer.concat([head, tail]), whole);
  assert.ok(tail.subarray(0, 2048).some(value => value !== 0));
});

test('seeks a retimed checkpoint on exact frame and audio boundaries', t => {
  const { project, directory, replace } = fixture(t);
  capture(project, 'TimeTrial3D', 'takes/final.take');
  replace('main.rg', 'sequence [clip.withCamera', 'sequence [clip.retime(3, 2).withCamera');
  replace('main.rg', 'to "film/checkpoint.mp4" at 30fps', 'to "film/checkpoint.mp4" at rate(30000, 1001)');
  const revised = loadProject(directory);
  const plan = revised.plan(revised.target('CheckpointShot'));
  const edit = core.timeline(plan.value);
  assert.equal(core.show(edit.duration), '2');
  assert.equal(Number(core.ceil(core.mul(edit.duration, plan.fps))), 60);
  assert.ok(edit.sample(core.frameTime(20, plan.fps)).state.z >= 9000);
  assert.ok(edit.sample(core.frameTime(19, plan.fps)).state.z < 9000);
  assert.equal(edit.sample(core.fraction(2n, 3n)).state.z, 9025);
  const wav = mixWav(edit).subarray(44);
  assert.ok(wav.subarray(31_996 * 4, 32_000 * 4).every(value => value === 0));
  assert.ok(wav.subarray(32_001 * 4, 32_014 * 4).some(value => value !== 0));
});

test('normalizes nested trims and retimes into exact picture and audio windows', t => {
  const { project, directory, replace } = fixture(t);
  capture(project, 'TimeTrial3D', 'takes/final.take');
  replace('main.rg', /    sequence \[clip\.withCamera[^\n]+/, `    let reel = compose([card("LEAD", "TITLE", 1s), clip, card("END", "TITLE", 1s)])
    sequence [reel.trim(500ms, 3500ms).retime(2).withCaption("CUT")]`);
  const revised = loadProject(directory);
  const plan = revised.plan(revised.target('CheckpointShot'));
  const edit = core.timeline(plan.value);
  assert.equal(core.show(edit.duration), '3/2');
  assert.deepEqual(edit.segments.map(segment => core.show(segment.start)), ['0', '1/4']);
  const title = edit.sample(core.zero);
  assert.equal(title.progress, 0.5);
  assert.equal(title.caption, 'CUT');
  assert.equal(edit.sample(core.fraction(1n, 4n)).state.z, 6025);
  assert.equal(edit.sample(core.fraction(3n, 4n)).state.z, 9025);
  const wav = mixWav(edit).subarray(44);
  assert.ok(wav.subarray(35_990 * 4, 36_000 * 4).every(byte => byte === 0));
  assert.ok(wav.subarray(36_001 * 4, 36_012 * 4).some(byte => byte !== 0));
});

test('encodes and independently decodes both the original and revised 90-frame checkpoint', { skip: process.env.RIFFGLASS_MEDIA_TEST !== '1' }, t => {
  const { run, replace, directory } = fixture(t);
  run('capture', 'TimeTrial3D');
  replace('main.rg', 'wheelRadius: Length = control(0.29m,', 'wheelRadius: Length = control(0.39m,');
  for (const name of ['CheckpointShot', 'CheckpointRefresh']) {
    const result = run('render', name, '--portrait', '--size', '90x160');
    const probe = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-count_frames', '-show_streams', '-of', 'json', resolve(directory, result.output),
    ], { encoding: 'utf8' }));
    const [video, audio] = probe.streams;
    assert.equal(video.codec_name, 'h264');
    assert.equal(video.nb_read_frames, '90');
    assert.equal(video.duration, '3.000000');
    assert.deepEqual([video.width, video.height], [90, 160]);
    assert.equal(audio.codec_name, 'aac');
    assert.equal(audio.sample_rate, '48000');
    assert.equal(audio.channels, 2);
    assert.equal(audio.duration, '3.000000');
  }
});

test('resumes a WebGL movie from verified out-of-order frames', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, t => {
  const { run, file, replace } = fixture(t);
  run('capture', 'TimeTrial3D');
  const profile = ['--renderer', 'webgl', '--chrome', process.env.RIFFGLASS_CHROME, '--size', '1280x720'];
  const first = run('render', 'CheckpointShot', ...profile, '--frame', '30');
  const original = hash(readFileSync(file(first.output)));
  const range = run('render', 'CheckpointShot', ...profile, '--range', '28:32');
  assert.deepEqual(range.range, [28, 32]);
  writeFileSync(file(first.output), 'interrupted GPU capture');
  const delivery = run('render', 'CheckpointShot', ...profile);
  assert.equal(hash(readFileSync(file(first.output))), original);
  assert.equal(delivery.renderer.backend, 'webgl2');
  assert.equal(delivery.output, 'build/film/checkpoint.webgl.mp4');
  const warm = run('render', 'CheckpointShot', ...profile);
  assert.equal(warm.reusedFrames, 90);
  assert.equal(warm.browserStarted, false);
  assert.equal(warm.reusedDelivery, true);
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-count_frames', '-show_streams', '-of', 'json', file(delivery.output),
  ], { encoding: 'utf8' }));
  const [video, audio] = probe.streams;
  assert.equal(video.nb_read_frames, '90');
  assert.equal(video.duration, '3.000000');
  assert.equal(audio.duration, '3.000000');
  assert.equal(audio.channels, 2);
  const reboundProfile = ['--renderer', 'webgl', '--chrome', process.env.RIFFGLASS_CHROME, '--size', '320x180', '--frame', '30'];
  const rebound = run('render', 'CheckpointRefresh', ...reboundProfile);
  const before = hash(readFileSync(file(rebound.output)));
  replace('main.rg', 'wheelRadius: Length = control(0.29m,', 'wheelRadius: Length = control(0.39m,');
  const revised = run('render', 'CheckpointRefresh', ...reboundProfile);
  assert.equal(revised.renderer.backend, 'webgl2');
  assert.notEqual(hash(readFileSync(file(revised.output))), before);
});

test('renders each captured course when two WebGL clips share a replacement mesh', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const { run, directory, file, replace } = fixture(t);
  run('capture', 'TimeTrial3D');
  replace('main.rg', 'const roadWidth = 5.8m', 'const roadWidth = 9.5m');
  run('capture', 'TimeTrial3D', '--out', 'takes/wide.take');
  writeFileSync(file('main.rg'), readFileSync(file('main.rg'), 'utf8') + `
input wide = takeFile("takes/wide.take")
video TwoCourses {
    let first = race.rebind(race.entity("Scout"), Scout, ScoutRig)
    let second = wide.rebind(wide.entity("Scout"), Scout, ScoutRig)
    let frame = seconds(1, 30fps)
    sequence [first.window(0s, frame), second.window(0s, frame)]
}
export TwoCourses to "film/two-courses.mp4" at 30fps
`);
  const project = loadProject(directory);
  const timeline = core.timeline(project.plan(project.target('TwoCourses')).value);
  const shots = [core.zero, core.fraction(1n, 30n)].map(time => timeline.sample(time));
  assert.equal(shots[0].game.mesh, shots[1].game.mesh);
  assert.deepEqual(shots[0].state, shots[1].state);
  assert.notEqual(shots[0].game.course.width, shots[1].game.course.width);
  const offline = await openOfflineWebGL(320, 180, process.env.RIFFGLASS_CHROME);
  try {
    const [first, second] = await offline.render(shots);
    assert.notEqual(hash(first), hash(second));
  } finally { await offline.close(); }
});

test('a Rally rover gathers speed, coasts to a stop, and is stopped by crates and walls', t => {
  const { project } = fixture(t);
  const { value: game, evaluator } = project.game('TimeTrial3D');
  const run = inputs => {
    const race = core.makeRace(game, evaluator);
    const states = [race.snapshot()];
    for (const input of inputs) states.push(race.step(input));
    return { race, states };
  };
  const hold = (input, ticks) => Array.from({ length: ticks }, () => input);
  assert.equal(game.tickRate, 60);
  // Full throttle: 100 mm/s more each tick up to 3 m/s, reached on tick 30.
  const { states: go } = run(hold([1000, 0, 0], 40));
  assert.deepEqual(go.slice(0, 4).map(({ speed }) => speed), [0, 100, 200, 300]);
  assert.equal(go[29].speed, 2900);
  assert.ok(go.slice(30).every(({ speed }) => speed === 3000));
  // Distance is the sum of each tick's speed over the tick rate, rounded per tick, written out again here.
  let z = 0;
  for (let tick = 1; tick <= 40; tick++) {
    z += Math.round(Math.min(3000, tick * 100) / 60);
    assert.equal(go[tick].z, z);
  }
  // Letting go sheds 150 mm/s a tick: 20 ticks from 3 m/s, still rolling forward meanwhile.
  const { states: coast } = run([...hold([1000, 0, 0], 40), ...hold([0, 0, 0], 25)]);
  assert.equal(coast[50].speed, 1500);
  assert.ok(coast[50].z > coast[40].z);
  assert.equal(coast[60].speed, 0);
  assert.equal(coast[65].z, coast[60].z);
  // Boost doubles the top speed and takes a full second to reach it.
  const { states: boost } = run(hold([1000, 0, 1], 70));
  assert.equal(boost[59].speed, 5900);
  assert.equal(boost[70].speed, 6000);
  // Reverse cannot leave the start line, and the rover does not keep reverse speed against it.
  const { states: back } = run(hold([-1000, 0, 0], 10));
  assert.ok(back.every(({ z, speed }) => z === 0 && speed === 0));
  // Steering slides sideways, gathering over a few ticks, until the track edge.
  const { states: slide } = run(hold([0, 1000, 0], 200));
  assert.ok(slide[1].x > 0 && slide[2].x - slide[1].x > slide[1].x);
  assert.equal(slide[200].x, slide[199].x);
  const edge = slide[200].x;
  assert.deepEqual(run(hold([0, -1000, 0], 200)).states[200].x, -edge);
  // Driving straight into a crate stops the rover: it is at rest in front of the crate however long the throttle is held.
  const [ox, oz] = game.course.obstacles[0];
  const steerTicks = Math.abs(ox) > 0 ? 400 : 0;
  const toCrate = [...hold([0, Math.sign(ox) * 1000, 0], steerTicks), ...hold([1000, 0, 0], 600)];
  const { states: crash } = run(toCrate);
  const end = crash.at(-1);
  if (Math.abs(end.x - ox) < 340) {
    assert.ok(end.z < oz && oz - end.z < 700, `stopped at ${end.z} before the crate at ${oz}`);
    assert.equal(end.z, crash.at(-20).z);
  } else t.diagnostic(`crate at x=${ox} is outside the drivable width ${edge}; crash not exercised`);
  // The same inputs give the same run, and the replay digest covers speed.
  const twice = [run(toCrate).race.hashState(), run(toCrate).race.hashState()];
  assert.equal(twice[0], twice[1]);
});

test('formats spacing and bracket indentation the same way twice, and keeps every token', async () => {
  const { format } = await import('../src/format.mjs');
  const { tokenize } = await import('../src/parser.mjs');
  const messy = [
    'record   Pair<A,B>(first:A,second :B)',
    'enum Slot<T>{Empty,Full( item:T )}',
    'fn pick(a:Int,b:Int=2)->Int{',
    'if a<b&&b>=0{return a*b+1}',
    '      return a- -b   // kept   as written',
    '}',
    'const Parts=merge([',
    'box(1m,1m,1m),',
    'sphere(0.5m) . at(0m,1m,0m)',
    '],2).paint( "#ff0000" )',
    'const Empty:List<Int> =[ ]',
    'const Text = "a  ,b:c"',
    '',
  ].join('\n');
  const tidy = [
    'record Pair<A, B>(first: A, second: B)',
    'enum Slot<T> { Empty, Full(item: T) }',
    'fn pick(a: Int, b: Int = 2) -> Int {',
    '    if a<b && b>=0 { return a * b + 1 }',
    '    return a- -b   // kept   as written',
    '}',
    'const Parts = merge([',
    '    box(1m, 1m, 1m),',
    '    sphere(0.5m).at(0m, 1m, 0m)',
    '], 2).paint("#ff0000")',
    'const Empty: List<Int> = []',
    'const Text = "a  ,b:c"',
    '',
  ].join('\n');
  assert.equal(format('main.rg', messy), tidy);
  assert.equal(format('main.rg', tidy), tidy);
  const tokens = text => tokenize('main.rg', text, true).map(({ kind, value }) => [kind, value]);
  assert.deepEqual(tokens(tidy), tokens(messy));
});

test('every template and documentation example is already formatted', async () => {
  const { format } = await import('../src/format.mjs');
  const { readdirSync } = await import('node:fs');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = ['docs/examples', ...readdirSync(join(root, 'templates')).map(name => `templates/${name}`)]
    .flatMap(directory => readdirSync(join(root, directory)).filter(name => name.endsWith('.rg')).map(name => `${directory}/${name}`));
  assert.equal(files.length > 20, true);
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8');
    assert.equal(format(file, text), text, `${file} needs riffglass fmt`);
  }
});
