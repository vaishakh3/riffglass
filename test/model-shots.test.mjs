import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSource, composeModel, formatSource, openProject } from 'riffglass';
import { projectService } from '../src/mcp/project-service.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const project = { fps: 8, background: '#1a2340', aspect: 0.75, parts: [
  { id: 'shell', shape: 'box', size: [0.6, 0.4, 0.1], at: [0, 0, 0], color: '#126856' },
  { id: 'key', shape: 'box', size: [0.09, 0.06, 0.04], row: { count: 2, gap: 0.15 },
    at: [0, -0.1, 0.07], color: '#efbd64' },
] };
const shots = [
  { id: 'wide', duration: 0.5, start: -55, yaw: 70 },
  { id: 'fine-cut', duration: 0.75, part: 'copy2/key', start: 18, yaw: -36, elevation: 8, padding: 0.18 },
  { id: 'still', duration: 0.5, yaw: 0 },
];
const sequence = { ...project, shots };

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-shots-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const file = join(root, 'main.rg');
  return { root, read: () => readFileSync(file, 'utf8'), save: plan => writeFileSync(file, composeModel(plan)) };
}
const glbs = sdk => [false, true].map(editable => hash(sdk.modelGlb('Model', { editable })));
const ranges = service => service.inspect('Film').shots.map(({ name, range }) => [name, range]);

test('named shots fit the full model and a specific repeated part without changing either GLB', t => {
  const { root, read, save } = setup(t);
  save(project);
  const original = openProject(root);
  assert.match(read(), /Model\.turntable\(/);
  const binaries = glbs(original);
  save(sequence);
  const text = read();
  assert.equal(text, composeModel(structuredClone(sequence)));
  assert.equal(formatSource(text), text);
  assert.deepEqual(checkSource(text), []);
  const sdk = openProject(root), film = sdk.film('Film');
  assert.deepEqual(glbs(sdk), binaries);
  assert.deepEqual([film.fps, film.frames, film.seconds], [8, 14, 1.75]);
  assert.deepEqual(ranges(projectService(root)), [['wide', [0, 4]], ['fine-cut', [4, 10]], ['still', [10, 14]]]);
  const p = loadProject(root), plan = p.plan(p.target('Film'));
  const timeline = core.timeline(plan.value);
  const sample = frame => timeline.sample(core.frameTime(frame, plan.fps));
  for (const [frame, bearing] of [[0, -55], [2, -20], [4, 18], [7, 0], [9, -12], [10, 0], [13, 0]]) {
    const { objects, background, view } = sample(frame);
    assert.equal(background, project.background);
    assert.deepEqual(objects, sample(0).objects);
    const [x, y, z] = view.eye.map((v, i) => v - view.target[i]);
    const detail = frame >= 4 && frame < 10;
    assert.ok(Math.abs(Math.atan2(x, z) * 180 / Math.PI - bearing) < 1e-9);
    assert.ok(Math.abs(Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI - (detail ? 8 : 12)) < 1e-9);
    if (detail) {
      const center = objects[0].mesh.find(p => p.key === 'copy2/key').center;
      assert.ok(view.target.every((v, i) => Math.abs(v - center[i]) < 1e-12));
    }
  }
  const framing = film.framing({ shot: 'fine-cut', subject: 'product', part: 'copy2/key',
    size: '96x128', clearance: 0.05, margin: 0.18 });
  assert.deepEqual(framing.range, [4, 10]);
  assert.equal(framing.flagged, 0);
  assert.ok(framing.samples.every(s => s.shot === 'fine-cut' && s.subject.visibility === 1));
});

test('CLI and MCP compose the same source and only save the reviewed camera settings', t => {
  const { root, read } = setup(t);
  const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
  const text = JSON.stringify(sequence), initial = read();
  const result = spawnSync(process.execPath, [cli, 'compose', '-'], { input: text, cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, composeModel(sequence));
  const service = projectService(root);
  const request = { target: 'Film', mode: 'plan', path: 'main.rg', expectedSha256: hash(initial), text, frame: 7 };
  const { details, bytes } = service.patch(request);
  assert.equal(details.frames, 14);
  assert.equal(bytes.readUInt32BE(0), 0x89504e47);
  const save = { ...request, previewFingerprint: details.fingerprint };
  const altered = structuredClone(sequence);
  altered.shots[1].elevation = -19;
  assert.throws(() => service.patch({ ...save, text: JSON.stringify(altered) }, true), { code: 'RG426' });
  assert.equal(read(), initial);
  assert.ok(service.patch(save, true).details.applied);
  assert.equal(read(), result.stdout);
  assert.throws(() => service.patch(save, true), { code: 'RG411' });
});

test('a camera edit changes only its own shot, a duration edit shifts later cuts while preserving their pictures', t => {
  const { root, save, read } = setup(t);
  save(sequence);
  const before = read(), sdk = openProject(root), binaries = glbs(sdk);
  const controls = sdk.controls('Film');
  for (const shot of shots) {
    for (const [key, fallback, unit] of [['duration', 2, 's'], ['start', 0, 'deg'], ['yaw', 360, 'deg'],
      ['elevation', 12, 'deg'], ['padding', 0.1, '']]) {
      const name = key + '_' + shot.id.replaceAll('-', '_');
      const control = controls.find(c => c.name === name);
      assert.equal(control.label, shot.id + ' ' + key);
      assert.equal(control.value, shot[key] ?? fallback);
      assert.equal(control.unit, unit);
    }
  }
  const selection = { sheetRevision: sdk.controlSheet('Film').sheetRevision,
    selection: ['main.rg#elevation_fine_cut', -19], preserveTargets: ['Model'] };
  const options = { frames: [0, 3, 4, 7, 9, 10, 13], size: '96x128' };
  const proposed = sdk.previewControl('Film', selection, { ...options, compare: true });
  assert.equal(proposed.status, 'proposed');
  assert.deepEqual(proposed.affectedTargets, ['Film']);
  assert.deepEqual(proposed.comparison.changedPixels.map(n => n > 0), [false, false, true, true, true, false, false]);
  assert.equal(read(), before);
  const service = projectService(root);
  const { id, value, expectedSha256, revision, inspection, offset } = proposed;
  const input = { target: 'Film', id, value, expectedSha256, revision,
    previewFingerprint: inspection.report.fingerprint, apply: true };
  assert.throws(() => service.editControl({ ...input, value: 3 }), { code: 'RG411' });
  assert.equal(read(), before);
  assert.ok(service.editControl(input).details.applied);
  assert.equal(read(), before.slice(0, offset) + '-19deg' + before.slice(offset + '8deg'.length));
  const revised = structuredClone(sequence);
  revised.shots[1].elevation = -19;
  assert.equal(read(), composeModel(revised));
  assert.throws(() => service.editControl(input), { code: 'RG411' });
  const after = openProject(root);
  assert.deepEqual(glbs(after), binaries);
  assert.deepEqual(after.inspect('Film', options), inspection);
  const duration = after.controls('Film').find(c => c.name === 'duration_fine_cut');
  service.editControl({ target: 'Film', id: duration.id, value: 1, expectedSha256: duration.sha256, apply: true });
  revised.shots[1].duration = 1;
  assert.equal(read(), composeModel(revised));
  assert.deepEqual(ranges(service), [['wide', [0, 4]], ['fine-cut', [4, 12]], ['still', [12, 16]]]);
  const retimed = openProject(root);
  assert.deepEqual(glbs(retimed), binaries);
  const frame = (sdk, i) => hash(sdk.film('Film').framePng(i, 96, 128));
  for (const [old, now] of [[2, 2], [7, 8], [10, 12]]) assert.equal(frame(after, old), frame(retimed, now));
});

test('recipe part lookup uses the selected copy and fails without saving when its leaf is missing', t => {
  const { root, save, read } = setup(t);
  const parts = [{ id: 'pencil', recipe: 'CedarPencil', at: [0, 0, 0], row: { count: 2, gap: 0.05 } }];
  const plan = part => ({ parts, shots: [{ id: 'point', part }] });
  const key = 'copy2/pencil/lead';
  save(plan(key));
  const { frames, seconds } = openProject(root).film('Film');
  assert.deepEqual([frames, seconds], [48, 2]);
  const p = loadProject(root), film = p.plan(p.target('Film'));
  const { view, objects } = core.timeline(film.value).sample(core.zero);
  const lead = objects[0].mesh.find(p => p.key === key);
  assert.ok(view.target.every((v, i) => Math.abs(v - lead.center[i]) < 1e-12));
  const original = read();
  const change = { mode: 'plan', path: 'main.rg', target: 'Film', expectedSha256: hash(original),
    text: JSON.stringify(plan('copy2/pencil/missing')) };
  assert.throws(() => projectService(root).patch(change, true), { code: 'RG430' });
  assert.equal(read(), original);
});

test('eight named shots include the defaults and preserve exact fractional boundaries', t => {
  const { root, save, read } = setup(t);
  const longest = 's'.repeat(32);
  const cuts = [{ id: longest }, { id: 'second', start: -3600, yaw: 3600, elevation: -89, padding: 0.45 },
    ...Array.from({ length: 6 }, (_, i) => ({ id: 's' + i, duration: 0.1 }))];
  // At 8 fps the fifth tenth of a second maps to [36,36), so it cannot be rendered by name.
  assert.throws(() => composeModel({ ...project, shots: cuts }),
    e => e.code === 'RG446' && e.context?.parameter === 'shots[6].duration');
  save({ ...project, fps: 12, shots: cuts });
  assert.equal(read(), formatSource(read()));
  const sdk = openProject(root);
  const controls = new Map(sdk.controls('Film').map(c => [c.name, c.value]));
  for (const [key, value] of Object.entries({ duration: 2, start: 0, yaw: 360, elevation: 12, padding: 0.1 })) {
    assert.equal(controls.get(key + '_' + longest), value);
  }
  assert.deepEqual(ranges(projectService(root)), [[longest, [0, 24]], ['second', [24, 48]],
    ['s0', [48, 50]], ['s1', [50, 51]], ['s2', [51, 52]], ['s3', [52, 53]], ['s4', [53, 54]], ['s5', [54, 56]]]);
  // These three decimal values total exactly 60 s but add up to 60.00000000000001 in binary64.
  const limit = [8.3, 24.1, 27.6].map((duration, i) => ({ id: 'part' + i, duration }));
  save({ ...project, shots: limit });
  assert.equal(openProject(root).film('Film').seconds, 60);
  limit[2].duration = 27.600001;
  assert.throws(() => composeModel({ ...project, shots: limit }), e => e.code === 'RG446' && e.context.parameter === 'shots');
});

test('invalid shot settings, names, part paths and mixed camera modes give field-level errors', () => {
  const invalid = (shots, path, extra) => assert.throws(() => composeModel({ ...project, shots, ...extra }),
    e => e.code === 'RG446' && e.context?.parameter === path, path);
  const single = { id: 'front' };
  for (const bad of [null, 'cut', [], Array.from({ length: 9 }, (_, i) => ({ id: 's' + i }))]) invalid(bad, 'shots');
  invalid(new Array(1), 'shots[0]');
  invalid([single, single], 'shots[1].id');
  invalid([{}], 'shots[0].id');
  for (const bad of [null, [], { ...single, output: '../film.mp4' }, Object.create(single)]) invalid([bad], 'shots[0]');
  for (const field of ['duration', 'yaw', 'elevation', 'padding']) invalid([single], field, { [field]: 1 });
  for (const [key, values] of Object.entries({
    id: [null, 'Camera', 'fine_cut', 'x'.repeat(33), 'a\n', '1', 'a")'],
    start: [-3600.1, 3601, '1', null], yaw: [3601, -3601, Infinity], duration: [0, 0.099999, 60.000001, NaN],
    elevation: [89.01, -89.1], padding: [0.450001, -0.000001, 1e-7],
    part: [null, 1, '', 'key', 'shell/missing', 'copy0/key', 'copy3/key',
      'copy2//key', 'copy1/shell', 'copy2/KEY', '../key', 'shell")'],
  })) {
    for (const value of values) invalid([{ ...single, [key]: value }], 'shots[0].' + key);
  }
});
