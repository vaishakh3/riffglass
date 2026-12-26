import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compareStudy, renderStudy } from '../benchmarks/lens-quality.mjs';
import { framePng, graphics } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { capture, estimateRender, prepareRender } from '../src/jobs.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { pictureQuality, sampledPng, shutterPose } from '../src/render-quality.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const study = `
const optics = perspective(point3(0m, 0m, 6m), point3(0m, 0m, 0m), fov = 50deg)
const flag = object3d("front", box(0.45m, 1m, 0.01m).paint("#ff0000"), point3(-0.45m, 0m, 3m))
const post = object3d("rear", box(0.9m, 2m, 0.01m).paint("#00ff00"), point3(0.9m, 0m, 0m))
const stageTest = scene3d([flag, post], optics, "#000000").lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 1)
const shotTest = sceneShot(stageTest, 4s)
const optical = shotTest.withLens(0.9m, samples = 16, blades = 6)
const rack = optical.withFocus([focusKey(1s, 3m), focusKey(3s, 6m, "linear")])
video Pull { sequence [rack] }
video Plain { sequence [shotTest] }
video Timing { sequence [rack.trim(1500ms, 3s).retime(2), shotTest] }
video Layer { sequence [shotTest.overlay(optical, at = 1s, x = 0.1, y = 0.1, width = 0.5, height = 0.5)] }
video Follow {
    sequence [optical, rack.focusedOn("front"), optical.aimedAt("front"), optical.withLens(0.03m, 2m)]
}
`;
function workspace(t, extra = '') {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-optics-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const source = study + extra;
  const exports = [...source.matchAll(/^video (\w+)/gm)].map(([, name]) => `export ${name} to "film/${name.toLowerCase()}.mp4" at 24fps`);
  appendFileSync(join(root, 'main.rg'), `\n${source}\n${exports.join('\n')}\n`);
  const project = loadProject(root);
  const prepare = (name, options) => prepareRender(project, project.target(name), options);
  return { root, project, prepare, edit: name => prepare(name).timeline };
}
const at = (edit, seconds) => edit.sample(core.decimal(seconds));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} vs ${expected}`);

test('a focus pull uses the picture clock, keeps its source time through trims and retimes, and tracks axial depth', t => {
  const { edit, prepare } = workspace(t);
  const pull = edit('Pull');
  const timing = edit('Timing');
  const follow = edit('Follow');
  const focus = (clip, seconds) => at(clip, seconds).view.lens.focus;
  for (const [seconds, expected] of [[3.4, 6], [0, 3], [2, 4.5], [1, 3], [2.5, 5.25]]) close(focus(pull, seconds), expected);
  close(focus(timing, 0), 3.75);
  close(focus(timing, 0.25), 4.5);
  assert.equal(at(timing, 0.75).view.lens, undefined);
  close(focus(follow, 0), 6);
  close(focus(follow, 4), 3);
  close(focus(follow, 8), Math.hypot(0.45, 3));
  assert.deepEqual(at(follow, 12).view.lens, { aperture: 0.03, focus: 2, samples: 16, blades: 0 });
  const options = { range: '17:19', temporal: 2, spatial: 2, size: '128x72' };
  const { work } = estimateRender(prepare('Timing', options), options);
  assert.equal(work.subframes, 4);
  assert.equal(work.lensViews, 32);
  assert.equal(work.rasterPixels, 256 * 144 * 34);
  const inset = { frame: '30', size: '128x72' };
  const layer = estimateRender(prepare('Layer', inset), inset);
  assert.equal(layer.work.lensViews, 16);
  assert.equal(layer.work.rasterPixels, 128 * 72 + 15 * 64 * 36);
});

test('render estimates retain prepared renderer, frame and audio settings', t => {
  const { prepare } = workspace(t);
  const frame = estimateRender(prepare('Pull', { frame: '3', renderer: 'webgl', temporal: 2 }));
  assert.equal(frame.renderer, 'webgl');
  assert.equal(frame.kind, 'png');
  assert.equal(frame.sampleTimes.length, 2);
  const sound = estimateRender(prepare('Pull', { audioOnly: true, range: '1:3' }));
  assert.equal(sound.kind, 'wave-pcm-s16le');
  assert.deepEqual(sound.sampleRange, [2000, 6000]);
  assert.equal(sound.pcmBytes, 16000);
});

test('a lens follows the moving world-space subject even when the camera and object have different parents', t => {
  const { edit } = workspace(t, `
video Rail {
    let move = group3d("arm", point3(0m, 0m, 0m)).motion([
        poseKey(0s, point3(0m, 0m, 0m)), poseKey(2s, point3(0m, 0m, 2m))])
    let child = object3d("tag", lattice, point3(2m, 0m, 1m), parent = "arm")
    sequence [sceneShot(scene3d([move, child], optics), 2s).withLens(0.2m).focusedOn("tag")]
}
`);
  const rail = edit('Rail');
  for (const seconds of [1.2, 0, 1.5, 0.25]) close(at(rail, seconds).view.lens.focus, 5 - seconds);
});

test('lens keys on a take count from the start of its window', t => {
  const { project, root } = workspace(t, `
video Recorded {
    let clip = docking.window(250ms, 1250ms).withView(optics).withLens(0.05m)
    sequence [clip.withFocus([focusKey(0s, 2m), focusKey(1s, 6m, "linear")]).trim(500ms, 1s), clip.focusedOn("cargo")]
}
`);
  capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  // A recording cannot supply its own unchecked film lens or internal projection shift.
  const forged = JSON.parse(readFileSync(join(root, 'takes/final.take')));
  forged.samples[0][0].lens = { samples: 129 };
  assert.throws(() => validateTake(forged, 'forged.take'), { code: 'RG305', message: /stage camera/ });
  delete forged.samples[0][0].lens;
  for (const roll of [-181, 180, '90', null, NaN]) {
    forged.samples[0][0].roll = roll;
    assert.throws(() => validateTake(forged, 'forged.take'), { code: 'RG305', message: /stage camera/ });
  }
  const built = loadProject(root);
  const edit = core.timeline(built.plan(built.target('Recorded')).value);
  close(at(edit, 0).view.lens.focus, 4);
  close(at(edit, 0.25).view.lens.focus, 5);
  const frame = at(edit, 0.8);
  close(frame.view.lens.focus, 6 - frame.objects.find(object => object.id === 'cargo').position[2]);
});

test('the camera banks clockwise and follows the shortest turn through straight and curved keys', t => {
  const { edit } = workspace(t, `
const banking = [viewKey(0s, optics.rolled(170deg)), viewKey(2s, optics.rolled(-170deg), "linear")]
video Straight { sequence [shotTest.withViews(banking)] }
video Arc { sequence [shotTest.withViews(banking, "curved")] }
video Bank { sequence [shotTest.withView(optics.rolled(450deg)), shotTest.withView(optics.rolled(-360deg))] }
`);
  for (const track of [edit('Straight'), edit('Arc')]) {
    for (const [time, roll] of [[0, 170], [0.5, 175], [1, -180], [1.5, -175], [3, -170]]) {
      close(at(track, time).view.roll, roll);
    }
  }
  const bank = at(edit('Bank'), 0);
  const { right, up } = graphics.cameraBasis(bank.view);
  [0, 1, 0].forEach((v, i) => close(right[i], v));
  [-1, 0, 0].forEach((v, i) => close(up[i], v));
  assert.equal(software(bank)[(54 * 240 + 120) * 4], 255);
  assert.deepEqual(at(edit('Bank'), 4).view, at(edit('Plain'), 0).view);
});

test('aperture views converge on a plane even with a tilted camera and preserve the original view', () => {
  const base = { mode: 'perspective', eye: [4, 3, 2], target: [7, -2, -6], size: 45, roll: 47 };
  const { forward, right, up } = graphics.cameraBasis(base);
  const focus = 11;
  const point = base.eye.map((value, i) => value + forward[i] * focus + right[i] * 2 + up[i] * 0.8);
  for (const [samples, blades] of [[4, 0], [31, 5], [128, 8]]) {
    const view = { ...base, lens: { aperture: 0.7, samples, blades, focus } };
    const views = graphics.apertureViews(view);
    assert.equal(views.length, samples);
    assert.deepEqual(views, graphics.apertureViews(view));
    for (const { eye, target, shift = [0, 0], lens, roll } of views) {
      assert.equal(roll, base.roll);
      assert.equal(lens, undefined);
      const along = direction => point.reduce((sum, x, i) => sum + (x - eye[i]) * direction[i], 0);
      close(along(forward), focus);
      close(along(right) + shift[0] * focus, 2);
      close(along(up) + shift[1] * focus, 0.8);
      assert.ok(Math.hypot(...shift) * focus < 0.35);
      target.forEach((value, axis) => close(value - eye[axis], base.target[axis] - base.eye[axis]));
    }
  }
});

test('diagnoses invalid focus keys, projection, clip, sample count, object and aperture', t => {
  const cases = [
    ['shotTest.withLens(0m)', 'RG308', /aperture/],
    ['shotTest.withLens(1m, samples = 3)', 'RG308', /samples/],
    ['shotTest.withLens(1m, samples = 129)', 'RG308', /samples/],
    ['shotTest.withLens(1m, sampling = "other")', 'RG308', /sampling/],
    ['shotTest.withLens(1m, blades = 2)', 'RG308', /blades/],
    ['shotTest.withLens(1m, focus = 0.01m)', 'RG308', /Focus distance/],
    ['optical.withView(near)', 'RG308', /perspective/],
    ['shotTest.withFocus([focusKey(0s, 1m)])', 'RG305', /withLens/],
    ['optical.focusedOn("missing")', 'RG305', /missing/],
    ['optical.withFocus([focusKey(0s, 0m)])', 'RG308', /Focus distance/],
    ['optical.withFocus([focusKey(1s, 2m), focusKey(1s, 4m)])', 'RG308', /increasing times/],
    ['optical.withFocus([focusKey(0s, 2m, "constructor")])', 'RG308', /easing/],
    ['card("TEXT", "CARD", 1s).withLens(0.1m)', 'RG305', /scene shot/],
  ];
  const { edit } = workspace(t, cases.map(([code], i) => `video Bad${i} { sequence [${code}] }`).join('\n'));
  cases.forEach(([, code, message], i) => assert.throws(() => edit(`Bad${i}`), { code, message }));
});

function checkEdges(frames) {
  const width = 240;
  const edges = (pixels, channel) => Array.from({ length: width }, (_, x) => pixels[(80 * width + x) * 4 + channel])
    .filter(value => value > 0 && value < 255).length;
  const widths = frames.map(frame => [edges(frame, 0), edges(frame, 1)]);
  assert.ok(widths[0][0] <= 3 && widths[0][1] >= 28, JSON.stringify(widths));
  assert.ok(widths[1][0] >= 28 && widths[1][1] <= 3, JSON.stringify(widths));
  assert.ok(widths[2].every(n => n > 3), JSON.stringify(widths));
}
function software(scene) {
  const frame = graphics.raster(240, 160);
  graphics.draw(frame, scene);
  return frame.pixels;
}

test('the software lens swaps sharp planes and draws the same frame after a seek', t => {
  const pull = workspace(t).edit('Pull');
  const frames = [0, 3, 2].map(time => at(pull, time));
  checkEdges(frames.map(software));
  assert.deepEqual(framePng(frames[0], 240, 160), framePng(at(pull, 0), 240, 160));
});

test('a wider aperture reveals a hidden subject through parallax while the pinhole sees only the obstruction', t => {
  const { edit } = workspace(t, `
video Parallax {
    let cover = object3d("cover", box(0.2m, 0.8m, 0.02m).paint("#00ff00"), point3(0m, 0m, 3m))
    let hidden = object3d("hidden", box(0.24m, 0.24m, 0.02m).paint("#ff0000"), point3(0m, 0m, 0m))
    let view = scene3d([cover, hidden], optics, "#000000").lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 1)
    let clip = sceneShot(view, 1s)
    sequence [clip, clip.withLens(0.9m, samples = 32)]
}
`);
  const track = edit('Parallax');
  const sharp = software(at(track, 0));
  const through = software(at(track, 1));
  const center = (80 * 240 + 120) * 4;
  assert.equal(sharp.some((value, at) => at % 4 === 0 && value > 0), false);
  assert.ok(through[center] > 100 && through[center + 1] > 100);
  assert.equal(through[center + 4 * 6], 0);
});

test('reconstruction reduces error on far lights and preserves the sharp foreground', t => {
  const { edit } = workspace(t, `video Raw { sequence [shotTest.withLens(0.9m, samples = 16, blades = 6, smooth = false)] }`);
  assert.equal(at(edit('Raw'), 0).view.lens.raw, true);
  const reference = renderStudy(512, false);
  const raw = compareStudy(renderStudy(32, false), reference);
  const smooth = compareStudy(renderStudy(32, true), reference);
  assert.ok(smooth.meanRGB < raw.meanRGB / 2);
  assert.ok(smooth.linearRMSE < raw.linearRMSE / 2);
  assert.ok(smooth.worstLeft <= raw.worstLeft);
  assert.ok(smooth.worst < raw.worst);
});

test('a wide macro lens fills the gaps between distant glints without bleeding across a focused edge', () => {
  const width = 288, height = 144;
  const tile = (position, size, color) => ({ position, yaw: 0, scale: 1,
    mesh: [{ kind: 'box', center: [0, 0, 0], size, color }] });
  const objects = [tile([-0.09, 0, -0.6], [0.015, 0.08, 0.001], '#ff0000'),
    tile([0.4, 0, -9], [0.09, 0.09, 0.001], '#ffffff')];
  function render(samples, raw) {
    const view = { mode: 'perspective', eye: [0, 0, 0], target: [0, 0, -0.6], size: 14,
      lens: { aperture: 0.125, focus: 0.6, samples, raw, blades: 0 } };
    const frame = graphics.raster(width, height);
    graphics.draw(frame, { kind: 'scene3d', objects, view, background: '#000000' });
    return frame.pixels;
  }
  // The white source projects a disc over 110 pixels wide at the far plane.
  const reference = render(512, true);
  const raw = render(12, true);
  const smooth = render(12, false);
  let before = 0, after = 0;
  for (let i = 0; i < smooth.length; i += 4) {
    if (i / 4 % width < 90) assert.equal(smooth[i], reference[i]);
    before += Math.abs(reference[i + 1] - raw[i + 1]);
    after += Math.abs(reference[i + 1] - smooth[i + 1]);
  }
  assert.ok(before > 0 && after < before * 0.45);
});

test('the WebGL lens resolves before the caption, follows the same focus planes and does not leak into the next frame', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const { edit } = workspace(t);
  const renderer = await openOfflineWebGL(240, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => renderer.close());
  const pull = edit('Pull');
  const plain = at(edit('Plain'), 0);
  const frames = [0, 3, 2].map(time => at(pull, time));
  frames.push({ ...plain, view: { ...plain.view, roll: 90 } },
    { ...plain, view: { ...plain.view, mode: 'orthographic', size: 5, roll: -58 } });
  const [before] = await renderer.render([plain]);
  const results = await renderer.render([...frames, { ...frames[0], caption: 'FOCUS' }, plain]);
  const bytes = results.map(result => decodeStill(result, 240).pixels);
  checkEdges(bytes.slice(0, 3));
  assert.deepEqual(results.at(-1), before);
  assert.notDeepEqual(results[0], results[frames.length]);
  for (const [index, frame] of frames.entries()) {
    const expected = software(frame);
    let error = 0;
    for (let at = 0; at < expected.length; at++) error += Math.abs(expected[at] - bytes[index][at]);
    assert.ok(error / expected.length < 2, `RGB and alpha error ${error / expected.length}`);
  }
});

test('camera curves map view and focus keys back to the trimmed picture and match the rendered pose', t => {
  const { root, edit } = workspace(t, `
video Trimmed {
    let motion = optical.withViews([viewKey(0s, optics.rolled(170deg)),
        viewKey(2s, optics.rolled(-170deg), "linear"), viewKey(4s, optics)], "curved")
        .withFocus([focusKey(1s, 3m), focusKey(2.5s, 6m, "linear"), focusKey(3s, 4m)])
    sequence [card("Chapter", "A", 500ms), motion.trim(1s, 3s).retime(2), shotTest]
}
video Long { sequence [optical.retime(1, 2)] }
`);
  const service = projectService(root);
  const { fingerprint } = service.inspect('Trimmed');
  const data = service.camera('Trimmed', 18, fingerprint);
  assert.deepEqual([data.firstFrame, data.lastFrame, data.path], [12, 35, 'curved']);
  assert.deepEqual(data.keys.map(({ track, frame }) => [track, frame]),
    [['view', undefined], ['view', 24], ['view', undefined], ['focus', 12], ['focus', 30], ['focus', undefined]]);
  assert.equal(data.current.focus, 4);
  assert.equal(data.current.roll, -175);
  assert.equal(data.current.fov, 50);
  const timeline = edit('Trimmed');
  for (const { frame, focus, roll } of data.samples) {
    const time = core.frameTime(frame, core.decimal(24));
    const view = timeline.sample(time).view;
    assert.deepEqual(timeline.cameraAt(time), view);
    assert.ok(Math.abs(focus - view.lens.focus) < 1e-6);
    assert.ok(Math.abs(roll - view.roll) < 1e-6);
  }
  assert.throws(() => service.camera('Trimmed', 0), { code: 'RG404' });
  assert.throws(() => service.camera('Trimmed', 132), { code: 'RG405' });
  assert.throws(() => service.camera('Trimmed', 18, '0'.repeat(64)), { code: 'RG426' });
  const long = service.camera('Long', 56);
  assert.equal(long.samples.length, 120);
  const now = service.camera('Long', 56, undefined, true);
  assert.equal(now.samples, undefined);
  assert.deepEqual(now.current, long.current);
});

test('camera-only sampling follows captured interpolation, lag and focus with the original window clock', t => {
  const { project, root, edit } = workspace(t, `
video Trip {
    let clip = docking.window(250ms, 1250ms).interpolated()
        .withViews([viewKey(0s, optics), viewKey(750ms, optics.rolled(22deg))])
        .withLens(0.08m).travelingWith("cargo").aimedAt("cargo", 0.2m, 100ms)
    let pull = clip.withFocus([focusKey(0s, 2m), focusKey(750ms, 5m, "linear")])
    sequence [pull.trim(500ms, 1s), clip.focusedOn("cargo")]
}
`);
  capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const timeline = edit('Trip');
  const service = projectService(root);
  const curve = service.camera('Trip', 0);
  assert.deepEqual(curve.keys.map(key => key.frame), [undefined, 6, undefined, 6]);
  assert.equal(curve.current.focus, 4);
  assert.equal(curve.travel, 'cargo');
  assert.deepEqual(curve.aim, { object: 'cargo', lift: 0.2, lag: '1/10' });
  assert.equal(service.camera('Trip', 12).focus.object, 'cargo');
  for (let frame = 0; frame < 36; frame++) {
    const time = core.frameTime(frame, core.decimal(24));
    assert.deepEqual(timeline.cameraAt(time), timeline.sample(time).view);
  }
});

test('joint lens poses partition the pupil, preserve the camera and report exact work across cuts and layers', t => {
  const { edit, prepare } = workspace(t, `
const spread = shotTest.withLens(0.9m, samples = 17, blades = 6, sampling = "joint")
video Split { sequence [spread.trim(0s, 750ms), optical] }
video Over { sequence [shotTest.overlay(spread, at = 1s, x = 0.1, y = 0.1, width = 0.5, height = 0.5)] }
`);
  const original = at(edit('Split'), 0);
  assert.equal(original.view.lens.joint, true);
  assert.equal(shutterPose(original, 0, 1), original);
  const traced = { ...original, tracing: {} };
  assert.equal(shutterPose(traced, 1, 3), traced);
  for (const samples of [4, 8, 11, 17, 64, 127, 128]) for (let count = 2; count <= 32; count++) {
    const view = { ...original.view, lens: { ...original.view.lens, samples } };
    const scene = { ...original, view };
    const perPose = Math.ceil(samples / count);
    const views = [];
    for (let i = 0; i < count; i++) {
      const pose = shutterPose(scene, count + i, count);
      const slice = graphics.apertureViews(pose.view);
      assert.equal(slice.length, perPose);
      assert.equal(graphics.apertureViews(pose.view, true).length, count * perPose);
      views.push(...slice.map(v => JSON.stringify(v.shift)));
    }
    const full = graphics.apertureViews({ ...view, lens: { ...view.lens, samples: perPose * count } });
    assert.deepEqual(views.sort(), full.map(v => JSON.stringify(v.shift)).sort());
    assert.equal(view.lens.samples, samples);
    assert.equal(view.lens.phase, undefined);
  }
  const options = { range: '17:19', temporal: 4, size: '128x72' };
  const { work } = estimateRender(prepare('Split', options), options);
  assert.equal(work.lensViews, 20 + 64);
  assert.equal(work.rasterPixels, (20 + 64) * 128 * 72);
  const layer = { frame: '30', temporal: 3, size: '128x72' };
  const over = estimateRender(prepare('Over', layer), layer);
  assert.equal(over.work.lensViews, 18);
  assert.equal(over.work.rasterPixels, 3 * 128 * 72 + 15 * 64 * 36);
  const composite = at(edit('Over'), 1.25);
  const current = shutterPose(composite, 1, 3);
  assert.equal(current.base, composite.base);
  assert.equal(graphics.apertureViews(current.layers[0].scene.view).length, 6);
  assert.equal(composite.layers[0].scene.view.lens.phase, undefined);
});

const moving = `
const glide = perspective(point3(0.8m, 0.45m, 6m), point3(0m, 0m, 0m), 48deg)
const move = shotTest.withViews([viewKey(0s, optics), viewKey(0.2s, glide, "linear")])
video Single { sequence [move.withLens(0.9m, 4.7m, 4, 6, smooth = false, sampling = "joint")] }
video Gather { sequence [move.withLens(0.9m, 4.7m, 16, 6, sampling = "joint")] }
video Product { sequence [move.withLens(0.9m, 4.7m, 16, 6)] }
video Still { sequence [shotTest.withLens(0.9m, 4.7m, 16, 6, sampling = "joint")] }
`;

const filmError = (a, b) => {
  let delta = 0, worst = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    worst = Math.max(worst, d);
    delta += d;
  }
  return { mean: delta * 4 / (3 * a.length), worst };
};

test('a joint static exposure retains the original aperture and a moving one follows the intended light samples', t => {
  const { edit } = workspace(t, moving);
  const width = 160, height = 96;
  const quality = pictureQuality({ temporal: 4 }, width, height);
  const times = [0.043, 0.048, 0.053, 0.058].map(s => core.decimal(s));
  const read = bytes => decodeStill(bytes, width).pixels;
  const draw = (name, stamps = times) => read(sampledPng(edit(name), stamps, width, height, quality));
  const still = filmError(draw('Still'), draw('Still', [times[0]]));
  const image = draw('Gather');
  const motion = filmError(image, draw('Product'));
  t.diagnostic(JSON.stringify({ still, motion }));
  assert.ok(still.mean < 0.15 && still.worst <= 2);
  assert.ok(motion.mean < 1.5);
  assert.ok(motion.mean > 0);
  assert.deepEqual(image, draw('Gather'));
});

for (const renderer of ['webgl', 'webgpu']) {
  test(renderer + ' joint aperture uses every shutter index again on the next frame and seek', {
    skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
    timeout: 90000,
  }, async t => {
    const { edit } = workspace(t, moving);
    const width = 160, height = 96, temporal = 4;
    const quality = pictureQuality({ temporal }, width, height);
    const browser = await openOfflineWebGL(width, height, process.env.RIFFGLASS_CHROME,
      { renderer, temporal, antialias: false }).catch(error => {
      if (renderer !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST ||
        !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
      t.skip('No WebGPU adapter on this host.');
    });
    if (!browser) return;
    t.after(() => browser.close());
    const film = edit('Gather');
    const times = [0.043, 0.048, 0.053, 0.058].map(s => core.decimal(s));
    const shots = times.map(time => film.sample(time));
    const [one, plain, two] = await browser.render([...shots, ...times.map(t => edit('Plain').sample(t)), ...shots]);
    assert.deepEqual(one, two);
    assert.notDeepEqual(one, plain);
    const [seek] = await browser.render(shots);
    assert.deepEqual(one, seek);
    const raw = times.map(time => edit('Single').sample(time));
    const explicit = raw.map((shot, i) => {
      const pinholes = graphics.apertureViews(shutterPose(shot, i, temporal).view);
      assert.equal(pinholes.length, 1);
      return { ...shot, view: pinholes[0] };
    });
    const [single, reference] = await browser.render([...raw, ...explicit]);
    assert.deepEqual(single, reference);
    assert.notDeepEqual(single, plain);
    const decode = png => decodeStill(png, width).pixels;
    const diff = filmError(decode(one), decode(sampledPng(film, times, width, height, quality)));
    t.diagnostic(JSON.stringify(diff));
    assert.ok(diff.mean < 2);
  });
}

test('pupil depth matches the color raster through shifts, clipping, alpha and back faces', () => {
  const camera = { mode: 'perspective', eye: [0, 0, 0], target: [0, 0, -1], size: 51, roll: -17,
    lens: { focus: 0.72, aperture: 0.026, samples: 8, blades: 5 } };
  const item = (part, position, yaw = 0, scale = 1) => ({
    mesh: [{ kind: 'box', color: '#cc0000', center: [0, 0, 0], ...part }], position, scale, yaw,
  });
  const backdrop = item({ size: [32000, 26000, 1700] }, [9000, 200, -49740], 19, 1.2);
  const wing = item({ kind: 'solid', size: [0.1, 0.1, 0.1], doubleSided: true, polygons: [[
    [-0.15, -0.01, -0.15], [-0.02, 0.027, -0.02], [0.02, 0.035, -0.11], [-0.02, -0.01, -0.17],
  ]] }, [0, 0, 0]);
  const panel = item({ size: [0.28, 0.32, 0.03] }, [0.24, -0.11, -1], -22, 1.1);
  const pane = item({ ...panel.mesh[0], opacity: 0.5 }, panel.position, panel.yaw, panel.scale);
  const film = item({ size: [2, 2, 0.01], opacity: 0.499 }, [0, 0, -0.06]);
  const probe = graphics.raster(120, 72, true);
  for (const view of graphics.apertureViews(camera)) {
    const reference = graphics.raster(120, 72);
    graphics.draw(reference, { kind: 'scene3d', view, background: '#091e21', objects: [wing, panel, backdrop] });
    graphics.depthProbe(probe, [wing, pane, backdrop, film], view);
    assert.deepEqual(probe.depth(), reference.depth());
    for (const [low, high] of [[0, 0.0001], [0.5, 2], [5, 20]]) {
      assert.ok(probe.depth().some(value => value > low && value < high));
    }
  }
  graphics.depthProbe(probe, [], camera);
  assert.ok(probe.depth().every(value => value === -Infinity));
});
