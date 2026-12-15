import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openProject } from 'riffglass';
import { pngPixels } from '../src/png-input.mjs';
import { selectFrames } from '../src/inspect-frames.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { inspectionWorker } from '../src/mcp/inspection-worker.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { initializeProject } from '../src/templates.mjs';
import { capture } from '../src/jobs.mjs';
import { inspectionInput } from '../src/workspace-input.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const source = `
const origin = point3(0m, 0m, 0m)
const lens = orthographic(point3(0m, 0m, 5m), origin, 4m)
const block = box(1m, 1m, 1m).paint("#e63742").namedPart("red")
const hidden = box(0.4m, 0.4m, 0.4m).paint("#2277aa").namedPart("core")
const knob = box(0.3m, 0.3m, 0.3m).place(block, "back").namedPart("handle")
const Prop = merge([block, hidden, knob]).at(13m, 2m, 7m)
const actor = object3d("lead", merge([block, hidden]), origin)
const screen = object3d("screen", box(2m, 2m, 0.2m), point3(0m, 0m, 2m))
const wall = sceneShot(scene3d([actor, screen], lens), 1s)
const plain = wall.onlyObjects(["lead"])
const spin = merge([block, hidden, knob]).turntable(2s)
const cube = block.turntable(1s)
const move = object3d("kite", block, origin).motion([
    poseKey(0s, origin), poseKey(500ms, point3(0.8m, 0m, 0m)), poseKey(1s, origin)
])
video Pass { sequence [plain.shot("open"), wall.shot("close"), plain.shot("return")] }
video Rotate { sequence [spin] }
video Bare { sequence [cube] }
video Slide { sequence [sceneShot(scene3d([move], lens), 1s)] }
const ground = object3d("ground", box(4m, 4m, 0.1m), point3(0m, 0m, -1m))
const cast = scene3d([move, ground], lens).lit(point3(-1m, 2m, 3m)).withShadows(0.8).withShadowMaps(512)
video Cast { sequence [sceneShot(cast, 1s)] }
export Cast to "cast.mp4" at 24fps
video Title { sequence [card("Hello", "There", 40ms)] }
video Pan { sequence [plain.withViews([viewKey(0s, lens), viewKey(1s, orthographic(point3(1m, 0m, 5m), origin, 4m))])] }
export Prop to "prop.glb"
export Pass to "pass.mp4" at 12fps
export Rotate to "spin.mp4" at 24fps
export Bare to "bare.mp4" at 24fps
export Slide to "slide.mp4" at 24fps
export Title to "title.mp4" at 24fps
export Pan to "pan.mp4" at 24fps
`;
function setup(t, template = 'asset') {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-inspect-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, template);
  if (template === 'asset') writeFileSync(join(root, 'main.rg'), source);
  return root;
}

test('inspection locates off-center assets and distinguishes hidden and rear-only named parts', t => {
  const root = setup(t), project = openProject(root);
  const { report, png } = project.inspect('Prop');
  assert.deepEqual(report.tiles.map(t => t.view), ['front', 'quarter', 'right', 'back', 'left', 'high']);
  assert.deepEqual(report.parts, ['red', 'core', 'handle']);
  assert.deepEqual(report.unsampledParts, [1]);
  assert.equal(report.pieces, 3);
  assert.equal(report.triangles, 36);
  assert.equal(report.flagged, 0);
  assert.ok(report.tiles.every(t => t.coverage > 0.02));
  assert.deepEqual(report.tiles[0].partIndices, [0]);
  assert.deepEqual(report.tiles[3].partIndices, [0, 2]);
  assert.equal(hash(png), report.sha256);
  assert.equal(pngPixels(png, report.width, report.height).length, 4 * report.width * report.height);
  assert.equal(project.inspect('Prop').report.sha256, report.sha256);
  assert.ok(!existsSync(join(root, 'build')));
  const two = project.inspect('Prop', { size: '128x128', views: ['low', 'rear'] });
  assert.equal(two.report.width, 256);
  assert.deepEqual(two.report.tiles.map(t => t.view), ['low', 'rear']);
});

test('explicit frames in any order are pixel-identical to single layout previews, with independent pose and visibility evidence', t => {
  const root = setup(t), service = projectService(root);
  const frames = [12, 0, 24, 36, 46], target = 'Rotate', size = '192x108', subject = 'product';
  const { report, png } = openProject(root).inspect(target, { frames, size, subject });
  assert.equal(report.probes, 0);
  assert.equal(report.frames, 48);
  assert.equal(report.cameraStates, 1);
  assert.equal(report.subjectPoses, 5);
  assert.deepEqual(report.visibleKeys, ['red', 'handle']);
  assert.deepEqual(report.unsampledKeys, ['core']);
  const sheet = pngPixels(png, report.width, report.height);
  const { width, height } = report.tile;
  for (const [i, tile] of report.tiles.entries()) {
    assert.equal(tile.frame, frames[i]);
    assert.equal(tile.pose.yaw, frames[i] * 7.5);
    assert.deepEqual(tile.visible, ['product']);
    const expected = pngPixels(service.frame(target, frames[i], width, height, undefined, 'layout').bytes, width, height);
    for (let y = 0; y < height; y++) {
      const pos = 4 * ((tile.y + y) * report.width + tile.x);
      assert.deepEqual(sheet.subarray(pos, pos + 4 * width), expected.subarray(4 * y * width, 4 * (y + 1) * width));
    }
  }
  const bare = openProject(root).inspect('Bare', { subject, frames: [0, 6, 12, 18] }).report;
  assert.equal(bare.distinctImages, 1);
  assert.equal(bare.subjectPoses, 4);
  assert.equal(bare.cameraStates, 1);
  assert.equal(service.inspection({ target, size, frames, subject, fingerprint: report.fingerprint }).report.sha256, report.sha256);
  assert.throws(() => service.inspection({ target, fingerprint: '0'.repeat(64) }), e => e.code === 'RG426');
});

test('automatic change detection caps sun maps only on private probes', t => {
  const root = setup(t), p = openProject(root);
  const size = '128x72';
  const a = p.inspect('Cast', { count: 4, size, subject: 'kite' });
  assert.equal(a.report.probeShadowLimit, 256);
  assert.ok(a.report.probes > 4);
  const frames = a.report.tiles.map(t => t.frame);
  const b = p.inspect('Cast', { frames, size, subject: 'kite' });
  assert.equal(b.report.probes, 0);
  assert.equal(b.report.probeShadowLimit, undefined);
  assert.deepEqual(a.png, b.png);
  const service = projectService(root);
  const pixels = pngPixels(a.png, a.report.width, a.report.height);
  for (const { x, y, frame } of a.report.tiles) {
    const expected = pngPixels(service.frame('Cast', frame, 128, 72, undefined, 'layout').bytes, 128, 72);
    for (let row = 0; row < 72; row++) {
      const start = 4 * ((y + row) * a.report.width + x);
      assert.deepEqual(pixels.subarray(start, start + 512), expected.subarray(row * 512, (row + 1) * 512));
    }
  }
});

test('auto-selection covers endpoints, both sides of a cut, key poses and thumbnails with visual changes', t => {
  const p = openProject(setup(t));
  const size = '128x72', subject = 'lead';
  const report = p.inspect('Pass', { count: 6, size, subject }).report;
  assert.equal(report.cuts, 2);
  assert.equal(report.tiles[0].frame, 0);
  assert.equal(report.tiles.at(-1).frame, 35);
  const index = report.tiles.findIndex((tile, i) => tile.reasons.includes('cut') &&
    report.tiles[i - 1]?.reasons.includes('before-cut') && report.tiles[i - 1].frame + 1 === tile.frame);
  assert.ok(index > 0);
  assert.equal(report.tiles[index].frame, report.tiles[index - 1].frame + 1);
  assert.ok(report.tiles[index - 1].reasons.includes('before-cut'));
  const blocked = p.inspect('Pass', { shot: 'close', count: 4, subject, size }).report;
  assert.deepEqual(blocked.range, [12, 24]);
  assert.equal(blocked.flagged, 4);
  assert.ok(blocked.tiles.every(t => t.shot === 'close' && t.flags.includes('blocked') &&
    t.subject.blockers[0].object === 'screen' && t.unsampled.includes(subject)));
  assert.deepEqual(blocked.unsampledKeys, ['red', 'core']);
  const missing = p.inspect('Pass', { subject: 'missing', frames: [0], size }).report;
  assert.deepEqual(missing.tiles[0].flags, ['missing']);
  const slide = p.inspect('Slide', { subject: 'kite', count: 5, size }).report;
  assert.ok(slide.tiles.some(t => t.frame === 12 && t.reasons.includes('key') && t.pose.position[0] === 0.8));
  assert.ok(slide.tiles.some(t => t.change > 0 && t.reasons.includes('change')));
  assert.ok(slide.probes <= 16);
  const pan = p.inspect('Pan', { subject, count: 3, size }).report;
  assert.equal(pan.subjectPoses, 1);
  assert.equal(pan.cameraStates, 3);
  const card = p.inspect('Title', { size }).report;
  assert.equal(card.tiles.length, 1);
  assert.deepEqual(card.tiles[0].flags, ['no-camera']);
  assert.deepEqual(card.tiles[0].reasons, ['start', 'end']);
});

test('recorded gameplay events use the trimmed timeline clock', t => {
  const root = setup(t, 'stage');
  capture(loadProject(root), 'DockingBay', 'takes/final.take', undefined, 'solve.json', { compact: true });
  const report = openProject(root).inspect('DockReview', { count: 5, size: '128x72' }).report;
  const marker = report.tiles.find(t => t.event?.id.endsWith('#ModuleDocked'));
  assert.ok(marker, JSON.stringify(report.tiles.map(t => t.event)));
  assert.equal(marker.event.tick, 11);
  assert.equal(marker.frame, 12);
  assert.equal(marker.time, '1/2');
});

test('contact timing respects fractions, same-tick order, trims, slow motion and take camera origins', () => {
  const t = core.tickTime, fps = core.fraction(100n, 1n);
  const events = [
    { id: 'fallback', tick: 1, fields: { other: true } },
    { id: 'end', tick: 2, fields: { u: 1 } },
    { id: 'hit', tick: 2, fields: { u: 0.25 } },
  ];
  const clip = { kind: 'take', start: t(1, 10), end: t(2, 10), speed: t(1, 8),
    viewOrigin: t(1, 10), viewKeys: [{ time: t(3, 40) }],
    cameraOrigin: t(1, 20), cameraKeys: [{ time: t(1, 10) }], take: { events, tickRate: 10 } };
  const timeline = { shots: [], segments: [{ start: core.zero, end: t(4, 5), clip }] };
  const prepared = { timeline, first: 0, last: 80, fps };
  const check = eventFraction => selectFrames(prepared, { frames: [0, 20, 40, 60], eventFraction });
  const { selection, eventFrames, keyFrames } = check('u');
  assert.equal(eventFrames, 2);
  assert.equal(keyFrames, 2);
  assert.equal(selection[0].event.id, 'fallback');
  assert.deepEqual(selection[1].event, { id: 'hit', tick: 2, fraction: 0.25 });
  assert.equal(selection[1].time, '1/5');
  assert.deepEqual(selection.slice(2).map(t => t.reasons), [['key'], ['key']]);
  assert.equal(check().eventFrames, 1);
  assert.equal(check('constructor').eventFrames, 1);
  for (const u of ['0.5', false, NaN, null, 1.01, -0.01]) {
    events[2].fields.u = u;
    assert.throws(() => check('u'), e => e.code === 'RG405');
  }
});

test('MCP film inspection keeps the selected part through schema validation and checks it on the subject', t => {
  const service = projectService(setup(t));
  const args = { target: 'Pass', frames: [0], subject: 'lead', part: 'core' };
  const { report } = service.inspection(inspectionInput.parse(args));
  assert.equal(report.part, 'core');
  assert.deepEqual(report.tiles[0].flags, ['blocked']);
  assert.equal(report.tiles[0].subject.blockers[0].part, 'red');
  const missing = service.inspection(inspectionInput.parse({ ...args, part: 'absent' }));
  assert.deepEqual(missing.report.tiles[0].flags, ['missing-part']);
  assert.throws(() => service.inspection(inspectionInput.parse({ ...args, subject: undefined })), { code: 'RG405' });
  for (const part of [false, '', 'a'.repeat(129)]) assert.equal(inspectionInput.safeParse({ ...args, part }).success, false);
});

test('sheet worker bounds concurrency and time, supports cancellation, and releases the slot after an error', async t => {
  const root = setup(t), request = { target: 'Prop', views: ['front'], size: '96x96' };
  const worker = inspectionWorker(root);
  t.after(() => worker.close());
  const controller = new AbortController();
  const started = worker.inspect(request, controller.signal);
  await assert.rejects(worker.inspect(request), { code: 'RG410', message: /running/ });
  controller.abort();
  await assert.rejects(started, { code: 'RG410', message: /cancelled/ });
  await assert.rejects(worker.inspect(request, controller.signal), { code: 'RG410', message: /cancelled/ });
  await assert.rejects(worker.inspect({ ...request, fingerprint: 'f'.repeat(64) }), { code: 'RG426' });
  const result = await worker.inspect(request);
  assert.equal(result.report.sha256, hash(result.png));
  assert.ok(Buffer.isBuffer(result.png));
  const expired = inspectionWorker(root, { timeoutMs: 1 });
  await assert.rejects(expired.inspect(request), { code: 'RG410', message: /time limit/ });
  await expired.close();
  const interrupted = assert.rejects(worker.inspect(request), { code: 'RG410', message: /cancelled/ });
  await worker.close();
  await interrupted;
  await assert.rejects(worker.inspect(request), { code: 'RG410', message: /cancelled/ });
  assert.equal(existsSync(join(root, 'build')), false);
});

test('inspection bounds work before writing, scopes paths, and refuses inapplicable and invalid options', t => {
  const root = setup(t), project = openProject(root);
  for (const options of [{ views: ['front'] }, { frames: [1, 1] }, { frames: [36] }, { frames: [8], shot: 'close' },
    { frames: [] }, { size: '128x89' }, { count: 9 }, { size: '1024x1024' }, { count: 2, frames: [1] },
    { margin: 0.4 }, { subject: '', margin: 0.05 }, { subject: 'lead', margin: -1 }, { count: 1 }, { frames: Array(9).fill(1) },
    { frames: new Array(4) }, { eventFraction: '' }, { eventFraction: true }, { eventFraction: ['u'] }, { renderer: 'webgl' }]) {
    assert.throws(() => project.inspect('Pass', options), e => e.code === 'RG405');
  }
  for (const opts of [{ views: [] }, { frames: [0] }, { views: ['front', 'front'] }, { views: ['__proto__'] }]) {
    assert.throws(() => project.inspect('Prop', opts), e => e.code === 'RG405');
  }
  function cliInspect(...args) {
    return spawnSync(process.execPath, [cli, 'inspect', '--project', root, '--json', ...args], { encoding: 'utf8' });
  }
  for (const args of [['Prop', '--out', 'build/../file.png'], ['Pass', '--frames', '1,2,'], ['Pass', '--count', '30']]) {
    assert.notEqual(cliInspect(...args).status, 0);
  }
  assert.equal(existsSync(join(root, 'build')), false);
  const done = cliInspect('Pass', '--subject', 'lead', '--frames', '0,12,24', '--size', '160x90');
  assert.equal(done.status, 0, done.stderr);
  const report = JSON.parse(done.stdout);
  assert.equal(report.output, 'build/_inspection/Pass.png');
  const same = project.inspect('Pass', { subject: 'lead', frames: [0,12,24], size: '160x90' });
  assert.equal(hash(readFileSync(join(root, report.output))), same.report.sha256);
  assert.equal(report.flagged, 1);
});

test('automatic selection respects text that fits the film tile but overflows on thumbnails', () => {
  const project = openProject(fileURLToPath(new URL('../templates/motion', import.meta.url)));
  for (const size of [undefined, '192x108', '108x192', '226x134']) {
    const { png, report } = project.inspect('OrbitStudy', { size, count: 5 });
    assert.ok(report.textProbes > 0 && report.textProbes <= report.probes && report.probes <= 16);
    assert.equal(report.tiles.length, 5);
    const frames = report.tiles.map(tile => tile.frame);
    const manual = project.inspect('OrbitStudy', { size, frames });
    assert.equal(manual.report.probes, 0);
    assert.equal(manual.report.textProbes, undefined);
    assert.deepEqual(png, manual.png);
  }
  for (const selection of [{ count: 5 }, { frames: [321, 0, 60, 449] }]) {
    assert.throws(() => project.inspect('OrbitStudy', { size: '64x64', ...selection }), error =>
      error.code === 'RG438' && error.context?.kind === 'text-overflow');
  }
});
