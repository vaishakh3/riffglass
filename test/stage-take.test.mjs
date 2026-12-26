import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { capture, replay } from '../src/jobs.mjs';
import { core, hash, loadProject, validateTake } from '../src/project.mjs';
import { packStageTake, unpackStageTake, samePose } from '../src/stage-take.mjs';
import { initializeProject } from '../src/templates.mjs';

function forest(t, moving = false) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-stage-take-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `
const oak = box(0.2m, 1.2m, 0.2m)
fn grove(time: Int) -> List<Node3D> {
    var nodes: List<Node3D> = []
    for i in range(170) {
        nodes = nodes.append(object3d("tree" + text(i), oak, point3(i * 1m, time * 1m, 0m)))
    }
    return nodes
}
const trees = grove(0)
record State(t: Int)
system tick(s: State, keys: WorldInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> Scene3D {
    let traveler = object3d("traveler", oak, point3(s.t * 0.01m, 0m, 1m), pitch = 13deg)
    let view = perspective(point3(0m, 4m, 4m), point3(0m, 0m, 0m))
    return scene3d(${moving ? 'grove(s.t)' : 'trees'}.append(traveler), view)
}
game Forest { initial = State(0) step = tick draw = draw tickRate = 30 }
export Forest to "forest.html"
input visit = takeFile("takes/walk.take")
video Walk { sequence [visit.window(0s, 1s).interpolated()] }
export Walk to "walk.mp4" at 24fps
`);
  writeFileSync(join(root, 'walk.json'), JSON.stringify({ commands: [{ ticks: 500, keys: [] }] }));
  return root;
}

test('unsupported compact CLI requests preserve the existing take', t => {
  const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
  const root = mkdtempSync(join(tmpdir(), 'riffglass-compact-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  mkdirSync(join(root, 'takes'), { recursive: true });
  const path = join(root, 'takes', 'final.take');
  writeFileSync(path, 'original recording');
  const run = (...args) => spawnSync(process.execPath,
    [cli, '--json', '--project', root, ...args, '--compact'], { encoding: 'utf8' });
  const grid = run('capture', 'Switchyard', '--input', 'solve.json');
  assert.equal(grid.status, 1, grid.stderr);
  assert.equal(JSON.parse(grid.stderr).code, 'RG405');
  assert.match(grid.stderr, /3D game/);
  const misplaced = run('build', 'Switchyard');
  assert.equal(misplaced.status, 2, misplaced.stderr);
  assert.equal(JSON.parse(misplaced.stderr).code, 'RG000');
  assert.equal(readFileSync(path, 'utf8'), 'original recording');
});

test('compact capture is opt-in, stable and restores the ordered stage exactly', t => {
  const root = forest(t);
  writeFileSync(join(root, 'walk.json'), JSON.stringify({ commands: [{ ticks: 30, keys: [] }] }));
  const run = compact => capture(loadProject(root), 'Forest', 'takes/walk.take', undefined, 'walk.json', { compact });
  const original = run(false);
  const compact = run(true);
  const raw = readFileSync(join(root, original.object));
  const packed = readFileSync(join(root, compact.object));
  assert.equal(JSON.parse(raw).format, 'riffglass.stage-take/1');
  assert.equal(JSON.parse(packed).format, 'riffglass.stage-take/3');
  assert.ok(packed.length < raw.length / 2);
  assert.deepEqual(validateTake(JSON.parse(packed), compact.output), JSON.parse(raw));
  assert.deepEqual(readFileSync(join(root, compact.replay)), readFileSync(join(root, original.replay)));
  assert.equal(run(true).content, compact.content);
  assert.equal(run(undefined).content, original.content);
});

test('authored shots read held world positions and interval speeds from JSON and compact stage takes', t => {
  const root = forest(t);
  writeFileSync(join(root, 'main.rg'), `
const origin = point3(0m, 0m, 0m)
const camera = perspective(point3(0m, 4m, 4m), origin)
const chassis = box(0.3m, 0.2m, 0.5m)
const spare = box(0.4m, 0.2m, 0.5m)
const marker = object3d("marker", box(0.1m, 0.1m, 0.1m), origin)
record Clock(tick: Int)
system advance(s: Clock, input: WorldInput) -> Clock { return Clock(s.tick + 1) }
fn draw(s: Clock) -> Scene3D {
    let rig = group3d("rig", point3(s.tick * 0.3m, 0m, s.tick * 0.4m))
    let model = object3d("car", chassis, point3(0m, 0.2m, 0m), "rig")
    if s.tick == 3 { return scene3d([marker], camera) }
    if s.tick >= 5 {
        return scene3d([marker, rig, object3d("car", spare, point3(0m, 0.2m, 0m), "rig")], camera)
    }
    if s.tick == 1 { return scene3d([marker, rig, model], camera) }
    return scene3d([rig, model, marker], camera)
}
game Course { initial = Clock(0) step = advance draw = draw tickRate = 30 }
export Course to "course.html"
input run = takeFile("takes/walk.take")
fn sample(id: String, time: Time) -> Clip {
    var p = point3(-1m, -1m, -1m)
    var s = -1.0
    match run.positionAt(id, time) {
        Some(position) { p = position }
        None {}
    }
    match run.speedAt(id, time) {
        Some(speed) { s = speed }
        None {}
    }
    return sceneShot(scene3d([
        object3d("position", chassis, p),
        object3d("speed", chassis, point3(s * 1m, 0m, 0m))
    ], camera), 1s)
}
video Measure {
    sequence [
        sample("car", 0s),
        sample("car", seconds(1, 60fps)),
        sample("car", seconds(1, 30fps)),
        sample("car", seconds(2, 30fps)),
        sample("car", seconds(3, 30fps)),
        sample("car", seconds(4, 30fps)),
        sample("car", seconds(5, 30fps)),
        sample("car", run.endTime()),
        sample("car", run.endTime() + 1ms),
        sample("car", -1ms),
        sample("unknown", 0s),
        sample("marker", 0s)
    ]
}
export Measure to "measure.mp4" at 24fps
`);
  writeFileSync(join(root, 'walk.json'), JSON.stringify({ commands: [{ ticks: 6, keys: [] }] }));
  const miss = [-1, -1, -1];
  const expected = [
    [[0, 0.2, 0], 15],
    [[0, 0.2, 0], 15],
    [[0.3, 0.2, 0.4], 15],
    [[0.6, 0.2, 0.8], -1],
    [miss, -1],
    [[1.2, 0.2, 1.6], -1],
    [[1.5, 0.2, 2], 15],
    [[1.8, 0.2, 2.4], -1],
    [miss, -1],
    [miss, -1],
    [miss, -1],
    [[0, 0, 0], 0],
  ];
  for (const compact of [false, true]) {
    const saved = capture(loadProject(root), 'Course', 'takes/walk.take', undefined, 'walk.json', { compact });
    const recording = readFileSync(join(root, saved.output));
    assert.equal(JSON.parse(recording).format, compact ? 'riffglass.stage-take/3' : 'riffglass.stage-take/1');
    const project = loadProject(root);
    const film = core.timeline(project.plan(project.target('Measure')).value);
    for (const index of [7, 1, 3, 4, 0, 10, 8, 9, 2, 11, 6, 5, 1]) {
      const { objects } = film.sample(core.decimal(index));
      const [position, speed] = expected[index];
      assert.ok(objects[0].position.every((value, axis) => Math.abs(value - position[axis]) < 1e-12), `position at shot ${index}`);
      assert.ok(Math.abs(objects[1].position[0] - speed) < 1e-12, `speed at shot ${index}`);
    }
    assert.deepEqual(readFileSync(join(root, saved.output)), recording);
    assert.equal(replay(project, 'Course', saved.replay).ticks, 6);
  }
});

test('a forest in a large stage recording persists once alongside the changing poses', t => {
  const root = forest(t);
  const result = capture(loadProject(root), 'Forest', 'takes/walk.take', undefined, 'walk.json');
  const bytes = readFileSync(join(root, result.output));
  assert.equal(hash(bytes), result.content);
  assert.deepEqual(readFileSync(join(root, result.object)), bytes);
  const take = JSON.parse(bytes);
  assert.equal(take.format, 'riffglass.stage-take/2');
  assert.equal(take.samples[0][2].length, 171);
  assert.equal(take.samples.flatMap(frame => frame[2]).filter(Boolean).length, 671);
  const loaded = loadProject(root);
  assert.equal(replay(loaded, 'Forest', result.replay).ticks, 500);
  const data = validateTake(take, 'walk.take', undefined, { hydrate: true });
  assert.equal(data.format, 'riffglass.stage-take/1');
  const raw = Buffer.from(JSON.stringify(data.scene.assets));
  assert.deepEqual(take.scene, {
    codec: 'deflate-json', bytes: raw.length, digest: hash(raw),
    data: deflateSync(raw, { level: 6 }).toString('base64'),
  });
  assert.deepEqual(take.samples[1][2].slice(0, 170), Array(170).fill(null));
  assert.equal(data.samples[500][2][0], data.samples[0][2][0]);
  assert.equal(data.samples[500][2][170][2], 5);
  const film = core.timeline(loaded.plan(loaded.target('Walk')).value);
  const frame = film.sample(core.decimal(0.25), false);
  assert.equal(frame.objects.length, 171);
  assert.equal(frame.objects[0].id, 'tree0');
  assert.equal(frame.objects[170].id, 'traveler');
  assert.ok(Math.abs(frame.objects[170].position[0] - 0.075) < 1e-9);
  const legacy = { ...take, format: data.format, scene: data.scene, samples: data.samples };
  assert.throws(() => validateTake(legacy, 'oversized.take'), { code: 'RG305', message: /frame/ });
  const small = { ...legacy, endTick: 4, samples: data.samples.slice(0, 5) };
  validateTake(small, 'old.take');
  assert.deepEqual(packStageTake(small).samples, take.samples.slice(0, 5));
});

test('85,000 changed poses remain a hard bound even with repeated assets', t => {
  const root = forest(t, true);
  assert.throws(() => capture(loadProject(root), 'Forest', 'takes/walk.take', undefined, 'walk.json'),
    { code: 'RG405', message: /85,000 changed/ });
});

const row = ['actor', 0, 0, 0, 0, 0, 1];
const follower = ['follower', ...row.slice(1)];
const clip = { clip: 'swim', from: '0', blend: { clip: 'glide', from: '0', amount: 0.1 } };
const turns = { tilt: [0, 0, 0, 1] };

test('a held pose retains its identity, time, shapes and turns until that slot changes', () => {
  const actor = [...row, clip, turns];
  const morph = [...row, [['wave', 0.2]]];
  assert.equal(samePose(actor, structuredClone(actor)), true);
  assert.equal(samePose(actor, [...row, { ...clip, from: '1/4' }, turns]), false);
  assert.equal(samePose(actor, [...row, { ...clip, blend: { ...clip.blend, amount: 0.5 } }, turns]), false);
  assert.equal(samePose(actor, [...row, clip, { tilt: [1, 0, 0, 0] }]), false);
  assert.equal(samePose(morph, [...row, [['wave', 0.3]]]), false);
  const samples = [[actor, follower], [structuredClone(actor), follower], [follower, morph],
    [follower], [follower, morph], [follower, row]].map(rows => [{}, '#000000', rows, { sky: '#eeeeee' }]);
  const original = { format: 'riffglass.stage-take/1', endTick: 5, scene: { assets: [] }, samples };
  const packed = packStageTake(original);
  assert.deepEqual(packed.samples.map(frame => frame[2]), [
    [actor, follower], [null, null], [follower, morph], [null], [null, morph], [null, row],
  ]);
  assert.deepEqual(unpackStageTake(packed, assert.fail), original);
});

test('compact takes reject oversized, corrupt, trailing or dangling data before sampling', () => {
  const packed = packStageTake({ endTick: 1, scene: { assets: [[{}]] }, samples: [[{}, '', [row]], [{}, '', [row]]] });
  const broken = (change, message) => assert.throws(() => validateTake({ ...packed, ...change }, 'bad.take'),
    { code: 'RG305', message });
  const badAssets = (change, message) => broken({ scene: { ...packed.scene, ...change } }, message);
  badAssets({ codec: 'gzip' }, /compressed/);
  badAssets({ extra: 1 }, /compressed/);
  badAssets({ bytes: 96 * 1024 * 1024 + 1 }, /compressed/);
  badAssets({ bytes: packed.scene.bytes - 1 }, /decompress/);
  badAssets({ bytes: packed.scene.bytes + 1 }, /size/);
  badAssets({ digest: '0'.repeat(64) }, /digest/);
  badAssets({ data: packed.scene.data + ' ' }, /compressed/);
  badAssets({ data: 'AA==' }, /decompress/);
  const raw = Buffer.from(packed.scene.data, 'base64');
  badAssets({ data: Buffer.concat([raw, raw]).toString('base64') }, /size/);
  for (const bytes of [Buffer.from('no JSON'), Buffer.from([0x22, 0x80, 0x22])]) {
    badAssets({ data: deflateSync(bytes).toString('base64'), bytes: bytes.length, digest: hash(bytes) }, /JSON/);
  }
  const badSamples = (samples, message) => broken({ endTick: samples.length - 1, samples }, message);
  badSamples([[{}, '', [null]], [{}, '', [row]]], /previous/);
  badSamples([[{}, '', [row]], [{}, '', []], [{}, '', [null]]], /previous/);
  badSamples([[{}, '', Array(257).fill(row)]], /compact stage frame/);
  badSamples(Array(2050).fill([{}, '', []]), /track length/);
  badSamples(Array(501).fill([{}, '', Array(170).fill(row)]), /changed/);
});

test('the recorder follows an unchanged tree across draw slots even when every slot shifts', t => {
  const root = forest(t);
  const path = join(root, 'main.rg');
  const code = readFileSync(path, 'utf8').replace('    return scene3d(trees.append(traveler), view)', `
    if s.t % 2 == 0 { return scene3d([traveler].concat(trees), view) }
    return scene3d(trees.append(traveler), view)`);
  writeFileSync(path, code);
  const result = capture(loadProject(root), 'Forest', 'takes/walk.take', undefined, 'walk.json');
  const take = JSON.parse(readFileSync(join(root, result.output)));
  assert.equal(take.format, 'riffglass.stage-take/3');
  assert.equal(take.scene.codec, 'br-json');
  assert.equal(take.samples[1][2][0], 1);
  assert.equal(take.samples[2][2][1], 0);
  assert.equal(take.samples.flatMap(frame => frame[2]).filter(Array.isArray).length, 671);
  const data = validateTake(take, 'walk.take', undefined, { hydrate: true });
  assert.equal(data.samples[499][2][0], data.samples[0][2][1]);
  assert.equal(data.samples[500][2][0][0], 'traveler');
  assert.equal(data.samples[500][2][0][2], 5);
  assert.equal(replay(loadProject(root), 'Forest', result.replay).ticks, 500);
  const loaded = loadProject(root);
  const film = core.timeline(loaded.plan(loaded.target('Walk')).value);
  const frame = film.sample(core.decimal(0.25), false);
  assert.equal(frame.objects[0].id, 'tree0');
  assert.equal(frame.objects.at(-1).id, 'traveler');
  assert.ok(Math.abs(frame.objects.at(-1).position[0] - 0.075) < 1e-9);
});

test('a changing mesh counts against the total part budget, not the number of objects in a frame', t => {
  const root = forest(t);
  const path = join(root, 'main.rg');
  writeFileSync(path, readFileSync(path, 'utf8')
    .replace('"traveler", oak,', '"traveler", box(0.5m, 0.54m + s.t * 0.001m, 0.5m),')
    .replace('trees.append(traveler)', '[traveler]'));
  const result = capture(loadProject(root), 'Forest', 'takes/walk.take', undefined, 'walk.json');
  const take = JSON.parse(readFileSync(join(root, result.output)));
  assert.equal(take.format, 'riffglass.stage-take/3');
  const expanded = validateTake(take, 'walk.take', undefined, { hydrate: true });
  assert.equal(expanded.scene.assets.length, 501);
  assert.equal(expanded.scene.assets[500][0].size[1], 1.04);
  assert.equal(replay(loadProject(root), 'Forest', result.replay).ticks, 500);
  const loaded = loadProject(root);
  const frame = core.timeline(loaded.plan(loaded.target('Walk')).value).sample(core.decimal(0.9), false);
  assert.ok(Math.abs(frame.objects[0].instance.mesh[0].size[1] - 0.567) < 1e-8);
  assert.throws(() => validateTake(expanded, 'not-legacy.take'), /mesh assets/);
  const tooMany = Array(8193).fill(expanded.scene.assets[0]);
  for (const assets of [tooMany, Array(17).fill(tooMany.slice(0, 512))]) {
    const bad = packStageTake({ ...expanded, scene: { assets } }, { indexed: true });
    assert.throws(() => validateTake(bad, 'large.take'), /mesh assets/);
  }
  const wrong = samples => assert.throws(() => validateTake({ ...take, samples }, 'bad.take'),
    { code: 'RG305', message: /previous|invalid captured object/ });
  const first = take.samples[0];
  const change = rows => [first[0], first[1], rows];
  for (const from of [-1, 0.5, 1, 256]) wrong([first, change([from]), ...take.samples.slice(2)]);
  wrong([change([0]), ...take.samples.slice(1)]);
  wrong([first, change([]), change([0]), ...take.samples.slice(3)]);
  wrong([first, change([0, 0]), ...take.samples.slice(2)]);
  const raw = Buffer.from(take.scene.data, 'base64');
  for (const change of [
    { codec: 'deflate-json' }, { data: Buffer.concat([raw, raw]).toString('base64') },
    { bytes: take.scene.bytes - 1 }, { bytes: take.scene.bytes + 1 }, { digest: '0'.repeat(64) },
  ]) {
    assert.throws(() => validateTake({ ...take, scene: { ...take.scene, ...change } }, 'bad.take'), { code: 'RG305' });
  }
});
