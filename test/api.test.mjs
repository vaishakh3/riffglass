import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createHash } from 'node:crypto';
import * as api from 'riffglass';
import { projectService } from '../src/mcp/project-service.mjs';
import { initializeProject } from '../src/templates.mjs';

const exporter = fileURLToPath(new URL('../docs/examples/tools/to-obj.mjs', import.meta.url));

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-api-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  return root;
}

test('the package exports only its supported interface', () => {
  assert.deepEqual(Object.keys(api).sort(), ['Diagnostic', 'checkSource', 'composeModel', 'draftLayout', 'draftModel', 'formatSource', 'language', 'layoutModel', 'linkLayout', 'openProject', 'packTakeStorage', 'preflightLayout', 'repaintModel', 'unpackTakeStorage', 'verifyFilm', 'version']);
  assert.equal(api.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
  assert.throws(() => import.meta.resolve('riffglass/src/core.mjs'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
});

test('repaint a drafted model by face, retaining mesh geometry and all other finishes', t => {
  const root = project(t);
  const { plan } = api.draftModel('A box #88cee5. A sphere #e5a924 on the front of the box. A sphere #e5a924 on the back of the box.');
  const mesh = data => {
    writeFileSync(join(root, 'main.rg'), api.composeModel(data));
    return api.openProject(root).mesh('Model');
  };
  const before = mesh(plan);
  const edit = api.repaintModel(plan, 'Repaint the front sphere #ffee00.');
  assert.equal(edit.id, plan.parts.find(p => p.place?.side === 'front').id);
  assert.equal(edit.before, '#e5a924');
  assert.equal(edit.after, '#ffee00');
  assert.equal(before.groups.find(g => g.part === edit.id).color, edit.before);
  const after = mesh(edit.plan);
  assert.deepEqual(after.positions, before.positions);
  assert.deepEqual(after.normals, before.normals);
  assert.deepEqual(after.groups, before.groups.map(g => g.part === edit.id ? { ...g, color: edit.after } : g));
});

test('opens a project, lists its targets, and hands over a model as triangles grouped by surface', t => {
  const root = project(t);
  const opened = api.openProject(root);
  assert.equal(opened.name, 'Footbridge');
  assert.deepEqual(opened.targets().map(({ name, kind }) => [name, kind]), [['CreekCrossing', 'model'], ['CanalCrossing', 'model']]);
  const mesh = opened.mesh('CreekCrossing');
  assert.equal(mesh.positions.length, mesh.normals.length);
  assert.deepEqual(mesh.bounds.min.map(value => Math.round(value * 1000) / 1000), [-1, -0.1, -2.5]);
  assert.deepEqual(mesh.groups.map(group => group.part), ['deck', 'west/rail', 'west/posts', 'east/rail', 'east/posts']);
  for (const group of mesh.groups) {
    assert.match(group.color, /^#[\da-f]{6}$/);
    assert.equal(group.indices.length % 3, 0);
    assert.ok(group.indices.every(index => index < mesh.positions.length / 3));
  }
  assert.equal(opened.build('CreekCrossing').output, 'build/assets/creek-crossing.glb');
  assert.throws(() => opened.mesh('Nowhere'), error => error instanceof api.Diagnostic && error.code === 'RG404');
  writeFileSync(join(root, 'main.rg'), 'const A = box(1m, 1m)\nexport A to "a.glb"\n');
  assert.throws(() => api.openProject(root), error => error instanceof api.Diagnostic && error.code === 'RG206');
});

test('a surface group can show the back of a thin material without extra triangles', t => {
  const root = project(t);
  writeFileSync(join(root, 'main.rg'), `
const panel = sheet(1m, 1m, 1, 1)
const Model = merge([panel, panel.doubleSided().at(1m, 0m, 0m)])
export Model to "model.glb"
`);
  const { groups } = api.openProject(root).mesh('Model');
  assert.deepEqual(groups.map(g => [g.doubleSided, g.indices.length]), [[undefined, 6], [true, 6]]);
});

test('mesh exposes normalized vertex color data without retaining edits to the returned buffer', t => {
  const root = project(t);
  writeFileSync(join(root, 'main.rg'), `
const Base = box(1m, 1m, 1m).paint("#ff0017")
const Model = Base.vertexColors()
export Base to "base.glb"
export Model to "model.glb"
`);
  const opened = api.openProject(root);
  assert.equal(opened.mesh('Base').colors, undefined);
  const result = opened.mesh('Model');
  assert.ok(result.colors instanceof Uint16Array);
  assert.equal(result.positions.length / 3, result.colors.length / 4);
  assert.deepEqual([...result.colors.slice(0, 2)], [65535, 0]);
  assert.equal(result.colors[3], 65535);
  result.colors[0] = 0;
  assert.equal(opened.mesh('Model').colors[0], 65535);
});

test('checks and formats one module without a project', () => {
  assert.deepEqual(api.checkSource('const A = box(1m, 1m, 1m)\n'), []);
  const [problem] = api.checkSource('const A = box(1m, 1m)\n');
  assert.equal(problem.code, 'RG206');
  assert.deepEqual(problem.location, { file: 'main.rg', line: 1, column: 11, length: 3 });
  assert.equal(api.checkSource('use "parts.rg"\n')[0].code, 'RG402');
  assert.equal(api.formatSource('const   A = box(1m,1m,1m)'), 'const A = box(1m, 1m, 1m)\n');
});

test('the example OBJ exporter writes a model another tool can read back face for face', t => {
  const root = project(t);
  const output = join(root, 'bridge.obj');
  execFileSync(process.execPath, [exporter, root, 'CreekCrossing', output]);
  const obj = readFileSync(output, 'utf8').split('\n');
  const mesh = api.openProject(root).mesh('CreekCrossing');
  const points = obj.filter(line => line.startsWith('v ')).map(line => line.split(' ').slice(1).map(Number));
  const faces = obj.filter(line => line.startsWith('f ')).map(line => line.split(' ').slice(1).map(corner => Number(corner.split('/')[0]) - 1));
  assert.equal(points.length, mesh.positions.length / 3);
  assert.equal(faces.length, mesh.groups.reduce((sum, group) => sum + group.indices.length / 3, 0));
  assert.deepEqual(faces[0].map(index => points[index]), [0, 1, 2].map(corner => [...mesh.positions.subarray(mesh.groups[0].indices[corner] * 3, mesh.groups[0].indices[corner] * 3 + 3)]));
  assert.match(readFileSync(join(root, 'bridge.mtl'), 'utf8'), /^newmtl surface0\nKd 0\.3020 0\.6627 0\.5529\n/);
  assert.ok(obj.includes('g west/posts'));
});

test('film estimates reuse the frame inputs but isolate each request, even after an asset edit', t => {
  const root = project(t);
  const source = join(root, 'main.rg');
  const asset = join(root, 'prop.glb');
  writeFileSync(source, `
const Red = box(1m, 1m, 1m).paint("#ff0000")
const Blue = box(1m, 1m, 1m).paint("#0000ff")
export Red to "red.glb"
export Blue to "blue.glb"
`);
  const colors = api.openProject(root);
  writeFileSync(asset, colors.modelGlb('Red'));
  writeFileSync(source, `
input prop: Mesh = meshFile("prop.glb")
const optics = perspective(point3(0m, 0m, 4m), point3(0m, 0m, 0m), fov = 50deg)
const stage = scene3d([object3d("prop", prop, point3(0m, 0m, 0m))], optics, "#060406")
video Take { sequence [sceneShot(stage, 1s)] }
export Take to "take.mp4" at 24fps
`);
  const opened = api.openProject(root);
  const film = opened.film('Take');
  const options = { size: '64x64', frame: 1, spatial: 2 };
  const expected = structuredClone(film.estimate(options));
  const png = film.framePng(1, 64, 64);
  const edited = film.estimate(options);
  edited.quality.rasterSize[0] = 0;
  edited.range[0] = 0;
  edited.usage.samplePixels = 0;
  assert.throws(() => film.estimate({ ...options, budget: { samplePixels: 1 } }), { code: 'RG442' });
  assert.throws(() => film.estimate({ ...options, frame: 24 }), { code: 'RG405' });
  assert.equal(film.estimate().usage.frames, 24);
  writeFileSync(asset, colors.modelGlb('Blue'));
  assert.deepEqual(film.estimate(options), expected);
  assert.deepEqual(film.framePng(1, 64, 64), png);
  const fresh = opened.film('Take');
  assert.notEqual(fresh.estimate(options).fingerprint, expected.fingerprint);
  assert.notDeepEqual(fresh.framePng(1, 64, 64), png);
});

test('hands over a film\'s timing and the frames the MCP preview draws', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-api-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const film = api.openProject(root).film('KineticSignal');
  assert.deepEqual([film.frames, film.fps, film.seconds], [150, 30, 5]);
  const { width, height, pixels } = film.frame(40, 64, 36);
  assert.equal(pixels.length, width * height * 4);
  assert.ok(new Set(pixels).size > 8, 'the frame is not one flat color');
  const preview = projectService(root).frame('KineticSignal', 40, 64, 36);
  assert.equal(createHash('sha256').update(film.framePng(40, 64, 36)).digest('hex'), preview.meta.sha256);
  for (const bad of [[150, 64, 36], [-1, 64, 36], [0.5, 64, 36], [0, 0, 36], [0, 64, 9000]]) {
    assert.throws(() => film.frame(...bad), error => error.code === 'RG405', String(bad));
  }
  assert.throws(() => api.openProject(root).film('DockingBay'), error => error.code === 'RG404');
});

test('hands over a film\'s sound as samples, and delivers the film', { timeout: 120_000 }, t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-api-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  // One second of a 440 Hz tone at 3000 of 32768, stored the way `riffglass ingest` stores sound.
  const payload = Buffer.alloc(48_000 * 4);
  for (let sample = 0; sample < 48_000; sample++) {
    const value = Math.round(3000 * Math.sin(2 * Math.PI * 440 * sample / 48_000));
    payload.writeInt16LE(value, sample * 4);
    payload.writeInt16LE(value, sample * 4 + 2);
  }
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const info = { format: 'riffglass.media/1', source: digest(payload), kind: 'audio', frames: 0, samples: 48_000, width: 0, height: 0 };
  const media = Buffer.concat([Buffer.from(JSON.stringify(info) + '\n'), payload]);
  mkdirSync(join(root, 'media/objects'), { recursive: true });
  writeFileSync(join(root, `media/objects/${digest(media)}.rgmedia`), media);
  writeFileSync(join(root, 'main.rg'), `input hum: Media = mediaFile("media/objects/${digest(media)}.rgmedia")
video Sung {
    sequence [card("RIFF", "HUM", 1s).narrate(hum, at = 0s, pan = -1)]
}
export Sung to "film/sung.mp4" at 30fps
`);
  const film = api.openProject(root).film('Sung');
  const { sampleRate, left, right } = film.sound();
  assert.deepEqual([sampleRate, left.length, right.length], [48_000, 48_000, 48_000]);
  // A quarter of the way through its first cycle the tone stands at its peak, and the pan leaves the right silent.
  assert.ok(Math.abs(left[27] - 3000 / 32768) < 0.001, String(left[27]));
  assert.ok(right.every(value => value === 0));
  assert.equal(film.sound(8000).left.length, 8000);
  assert.throws(() => film.sound(100), error => error.code === 'RG405');

  const mix = film.deliver({ audioOnly: true });
  const wav = readFileSync(join(root, mix.output));
  assert.equal(wav.readInt16LE(44 + 27 * 4) / 32768, left[27]);
  assert.throws(() => film.deliver({ shot: 'missing' }), error => error instanceof api.Diagnostic);
  if (process.env.RIFFGLASS_MEDIA_TEST) {
    const delivered = film.deliver({ size: '128x72' });
    assert.equal(delivered.output, 'build/film/sung.mp4');
    assert.ok(readFileSync(join(root, delivered.output)).length > 1000);
    assert.equal(film.deliver({ size: '128x72' }).reusedDelivery, true);
  }
});

test('plays a game tick by tick and tells its state, HUD and picture', t => {
  const roots = ['game', 'stage', 'rover-rally'].map(template => {
    const root = mkdtempSync(join(tmpdir(), 'riffglass-api-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    initializeProject(root, template);
    return root;
  });
  const yard = api.openProject(roots[0]).game('Switchyard');
  assert.deepEqual([yard.kind, yard.tickRate, yard.keys], ['grid', 8, ['up', 'down', 'left', 'right', 'action']]);
  const run = yard.start();
  assert.deepEqual(run.snapshot().state, { x: 2, y: 4, north: false, south: false, moves: 0, done: false });
  // The template's own solution, the script `riffglass capture` plays.
  let told;
  for (const { ticks, keys } of JSON.parse(readFileSync(join(roots[0], 'solve.json'), 'utf8')).commands) {
    for (let tick = 0; tick < ticks; tick++) told = run.step(keys);
  }
  assert.equal(told.tick, 24);
  assert.equal(told.state.done, true);
  assert.ok(told.hud.some(item => item.text === 'Yard clear'));
  assert.ok(told.tiles.length > 0 && told.tiles.every(tile => /^#[\da-f]{6}/.test(tile.color)));
  // What is handed over is a copy: changing it does not change the game, and a second run starts afresh.
  told.state.moves = 999;
  assert.equal(run.snapshot().state.moves, 14);
  assert.equal(yard.start().snapshot().tick, 0);
  assert.throws(() => run.step(['jump']), error => error.code === 'RG405');
  assert.throws(() => run.framePng(64, 36), error => error.code === 'RG404');

  const bay = api.openProject(roots[1]).game('DockingBay').start();
  const before = bay.framePng(96, 54);
  assert.equal(before.subarray(1, 4).toString(), 'PNG');
  const start = bay.snapshot().state.x;
  for (let tick = 0; tick < 10; tick++) bay.step(['right']);
  assert.ok(bay.snapshot().state.x > start);
  assert.notDeepEqual(bay.framePng(96, 54), before);
  assert.throws(() => bay.framePng(0, 54), error => error.code === 'RG405');

  const rally = api.openProject(roots[2]);
  const name = rally.targets().find(target => target.kind === 'game').name;
  assert.throws(() => rally.game(name), error => error.code === 'RG404');
  assert.throws(() => api.openProject(roots[1]).game('KineticSignal'), error => error.code === 'RG404');
});
