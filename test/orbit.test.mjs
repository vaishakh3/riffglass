import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { core, hash, loadProject } from '../src/project.mjs';
import { framePng, graphics } from '../src/artifacts.mjs';
import { framing } from '../src/framing.mjs';
import { cameraCurve } from '../src/mcp/camera.mjs';
import { motionForGlb } from '../src/scene-glb.mjs';
import { compactReference } from '../src/reference.mjs';
import { webPackage } from '../src/web.mjs';

const root = fileURLToPath(new URL('../templates/asset/', import.meta.url));
const cube = 'box(1m, 1m, 1m)';
const model = 'merge([box(1m, 0.4m, 0.5m).paint("#22c2a7"), cylinder(0.1m, 0.25m).at(0.4m, 0.3m, 0m).paint("#ed9a38")])';

function film(mesh, call) {
  const source = `const Figure = ${mesh}
export Figure to "figure.glb"
video Film { sequence [Figure.${call}] }
export Film to "film.mp4" at 24fps`;
  const p = loadProject(root, new Map(), { overlay: new Map([['main.rg', source]]) });
  const item = p.target('Film'), plan = p.plan(item);
  const timeline = core.timeline(plan.value);
  return { timeline, fps: plan.fps, figure: p.plan(p.target('Figure')).value,
    curve: () => cameraCurve({ item, plan }, 0, false), scene: frame => timeline.sample(core.frameTime(frame, plan.fps)) };
}
function margins({ timeline, fps }, width, height, margin) {
  return framing({ timeline, fps, width, height, first: 0, last: 24, details: { target: 'Film' } },
    { subject: 'product', clearance: 0, margin }).samples.map(row => row.subject.extent);
}

test('the orbit moves only the camera, with positive yaw from +Z toward +X', () => {
  const { scene, timeline, figure, curve } = film(model, 'orbit(1s)');
  assert.equal(timeline.segments[0].clip.scene.nodes.length, 1);
  assert.equal(timeline.segments[0].clip.scene.nodes[0].keys, undefined);
  const first = scene(0), views = new Set();
  const radius = first.view.eye[2];
  assert.ok(radius > 0);
  const pixel = hash(framePng(scene(6), 128, 72));
  for (const i of [18, 0, 12, 6, 23]) {
    const frame = scene(i), angle = i * Math.PI / 12;
    assert.deepEqual(frame.light, first.light);
    assert.equal(frame.objects.length, 1);
    assert.deepEqual(frame.objects[0].mesh, figure);
    assert.deepEqual(frame.objects[0].position, [0, 0, 0]);
    assert.equal(frame.objects[0].yaw, 0);
    assert.equal(frame.objects[0].scale, 1);
    assert.deepEqual(frame.view.target, first.view.target);
    assert.equal(frame.view.eye[1], first.view.eye[1]);
    assert.ok(Math.abs(frame.view.eye[0] - radius * Math.sin(angle)) < 1e-10);
    assert.ok(Math.abs(frame.view.eye[2] - radius * Math.cos(angle)) < 1e-10);
    views.add(hash(framePng(frame, 128, 72)));
  }
  assert.equal(views.size, 5);
  assert.equal(hash(framePng(scene(6), 128, 72)), pixel);
  assert.equal(curve().path, 'orbit');
  for (const topic of ['camera', 'film']) assert.ok(compactReference(topic).signatures.some(s => s.startsWith('Mesh.orbit(')));
});

test('a circular fit keeps the inset between cardinal views where chords and splines cut corners', () => {
  const orbit = film(cube, 'orbit(1s, elevation = 0deg, aspect = 1, padding = 0.12)');
  const r = orbit.scene(0).view.eye[2];
  const keys = [[0, r], [r, 0], [0, -r], [-r, 0], [0, r]].map(([x, z], i) =>
    `viewKey(${250 * i}ms, perspective(point3(${x.toFixed(12)}m, 0m, ${z.toFixed(12)}m), point3(0m, 0m, 0m), 32deg), "linear")`);
  const misses = track => margins(track, 128, 128, 0.12).filter(row => row.outside.length).length;
  for (const path of ['straight', 'curved']) {
    const track = film(cube, `turntable(1s, yaw = 0deg).withViews([${keys.join(', ')}], "${path}")`);
    assert.ok(misses(track) > 0);
  }
  assert.equal(misses(orbit), 0);
});

test('translated, large and tiny subjects remain framed, including the near and far planes', () => {
  for (const [mesh, width, height, elevation, projection] of [
    [model + '.at(75m, -4m, 131m)', 320, 180, -89, 'perspective'],
    ['box(900m, 890m, 930m).at(1000m, -1000m, 0m)', 180, 320, 42, 'perspective'],
    ['box(0.003m, 0.006m, 0.003m).at(8500m, 7730m, -9060m)', 180, 320, -30, 'orthographic'],
    ['sphere(0.003m, 12)', 128, 128, 89, 'orthographic'],
  ]) {
    const track = film(mesh, `orbit(1s, aspect = ${width / height}, elevation = ${elevation}deg, padding = 0.14)`);
    assert.equal(track.scene(0).view.mode, projection);
    for (const row of margins(track, width, height, 0.14)) {
      assert.deepEqual(row.outside, [], mesh);
      assert.ok(row.depth[0] >= 0.05 && row.depth[1] <= 50000);
    }
  }
});

test('a reverse orbit retains its source phase through edits and yields to explicit views', () => {
  const source = 'orbit(2s, yaw = -720deg, start = 90deg, elevation = 0deg, id = "vase", background = "#fff7ed")';
  const { timeline, scene } = film(cube + '.at(73m, 8m, -3m)', source +
    '.trim(125ms, 1125ms).fitDuration(2s).shot("spin").withShutter(75deg)');
  assert.equal(timeline.shots[0].name, 'spin');
  assert.equal(scene(0).objects[0].id, 'vase');
  assert.equal(scene(0).background, '#fff7ed');
  for (const seconds of [1.99, 0, 1, 0.25, 0.125, 0.00375]) {
    const time = core.decimal(seconds);
    const view = timeline.cameraAt(time);
    assert.deepEqual(view, timeline.sample(time).view);
    assert.deepEqual(view.target, [73, 8, -3]);
    const angle = (45 - 180 * seconds) * Math.PI / 180;
    const [x, , z] = view.eye;
    const r = Math.hypot(x - 73, z + 3);
    assert.ok(Math.abs((x - 73) / r - Math.sin(angle)) < 1e-10);
    assert.ok(Math.abs((z + 3) / r - Math.cos(angle)) < 1e-10);
  }
  const still = film(cube, 'orbit(1s, yaw = 0deg, start = 90deg, elevation = 0deg)');
  assert.deepEqual(still.scene(0).view, still.scene(23).view);
  assert.ok(still.scene(0).view.eye[0] > 0 && Math.abs(still.scene(0).view.eye[2]) < 1e-10);
  const view = 'perspective(point3(0m, 0m, 5m), point3(0m, 0m, 0m))';
  const fixed = film(cube, source + `.withView(${view})`);
  assert.equal(fixed.curve().path, 'fixed');
  assert.deepEqual(fixed.scene(19).view.eye, [0, 0, 5]);
  const move = film(cube, source + `.moveView(${view}, ${view.replace('5m', '3m')})`);
  assert.equal(move.curve().path, 'straight');
  assert.deepEqual(move.scene(24).view.eye, [0, 0, 4]);
});

test('the complete circle must fit the coordinate limits even for a short arc', () => {
  for (const [mesh, args, message] of [
    [cube + '.at(-9999m, 0m, 0m)', '1s, yaw = 5deg', /scene limits/],
    [cube, '0s', /positive duration/], [cube, '1s, padding = 0.46', /padding/],
    [cube, '1s, elevation = 90deg', /elevation/], [cube, '1s, aspect = 0', /aspect/],
  ]) assert.throws(() => film(mesh, `orbit(${args})`), e => e.code === 'RG308' && e.location?.line === 3 && message.test(e.message));
  assert.throws(() => film(cube, 'orbit(1s, start = 1m)'), e => e.context?.expected === 'Angle');
  assert.throws(() => film('sphere(0.003m, 12)', 'orbit(1s).withLens(0.01m)'), { code: 'RG308', message: /perspective/ });
});

const detailModel = 'merge([box(1m, 1m, 0.4m).namedPart("case"), ' +
  'merge([box(0.04m, 0.02m, 0.02m).at(0.1m, 0.2m, 0.21m), ' +
  'box(0.02m, 0.02m, 0.02m).at(0.2m, 0.2m, 0.21m)]).namedPart("stud").namespaceParts("face")])';

test('detail fits every piece with the exact key without moving or hiding anything', () => {
  const full = film(detailModel, 'orbit(1s)');
  const track = film(detailModel, 'orbit(1s, yaw = 28deg, start = -14deg, part = "face/stud")');
  assert.deepEqual(track.scene(0).objects, full.scene(0).objects);
  assert.deepEqual(track.scene(17).light, full.scene(0).light);
  assert.equal(track.scene(0).objects[0].mesh.length, 3);
  const center = track.scene(0).view.target;
  assert.ok(Math.abs(center[0] - 0.145) < 1e-12);
  assert.deepEqual(center.slice(1), [0.2, 0.21]);
  const { timeline, fps } = track;
  const { samples, flagged } = framing({ timeline, fps, width: 320, height: 180, first: 0, last: 24, details: { target: 'Film' } },
    { subject: 'product', part: 'face/stud', clearance: 0.05, margin: 0.1 });
  assert.equal(flagged, 0);
  for (const { subject } of samples) {
    assert.equal(subject.visibility, 1);
    const [left, , right] = subject.extent.rect;
    assert.ok(left < 0.25 && right > 0.75);
  }
  const empty = film(detailModel, 'orbit(1s, part = "")');
  assert.deepEqual(empty.scene(15), full.scene(15));
  assert.deepEqual(empty.curve(), full.curve());
});

test('detail avoids the rest of the model on a full circle and on signed arcs crossing zero', () => {
  const model = 'merge([box(0.08m, 0.08m, 0.08m).namedPart("face"), ' +
    'box(0.2m, 0.2m, 0.2m).at(0m, 0m, 0.4m), box(1m, 1m, 1m).at(0m, 0m, -5m)])';
  const front = Math.hypot(0.1, 0.5), back = Math.hypot(0.5, 5.5);
  const side = 0.1 * Math.sin(80 * Math.PI / 180) + 0.5 * Math.cos(80 * Math.PI / 180);
  for (const [start, yaw, reach] of [
    [30, -61, front], [330, 61, front], [80, 0, side], [0, 720, back],
    [0, -360, back], [150, 40, back], [25, -20, front],
  ]) {
    const { timeline, fps, scene } = film(model, `orbit(1s, elevation = 0deg, start = ${start}deg, yaw = ${yaw}deg, part = "face")`);
    const view = scene(0).view, distance = Math.hypot(...view.eye);
    assert.ok(Math.abs(distance - reach - 0.051) < 1e-10, [start, yaw, distance]);
    assert.ok(view.size >= 10 && view.size <= 32);
    if (reach === back) assert.equal(view.size, 10);
    else assert.ok(view.size < 32);
    for (const row of margins({ timeline, fps }, 160, 90, 0)) assert.ok(row.depth[0] >= 0.05);
    const { samples } = framing({ timeline, fps, width: 160, height: 90, first: 0, last: 24, details: { target: 'Film' } },
      { subject: 'product', part: 'face', margin: 0.1, clearance: 0.05 });
    for (const row of samples) assert.deepEqual(row.subject.extent.outside, []);
    if (start === 0) {
      assert.ok(samples[0].flags.includes('blocked'));
      assert.equal(samples[0].subject.visible, 0);
    }
  }
});

test('a very small off-centre part remains clear in portrait through a full revolution', () => {
  const model = 'merge([box(0.002m, 0.004m, 0.002m).namedPart("gem").at(0.5m, 0.64m, 0.04m), box(1m, 1m, 1m)])' +
    '.at(4531m, -7300m, 8623m)';
  for (const elevation of [-69, 48]) {
    const track = film(model, `orbit(1s, elevation = ${elevation}deg, aspect = 0.5625, part = "gem")`);
    assert.equal(track.scene(3).view.mode, 'orthographic');
    for (const row of margins(track, 180, 320, 0)) assert.ok(row.depth[0] >= 0.05);
    const { timeline, fps } = track;
    const { samples } = framing({ timeline, fps, width: 180, height: 320, first: 0, last: 24, details: { target: 'Film' } },
      { subject: 'product', part: 'gem', margin: 0.1 });
    for (const row of samples) assert.deepEqual(row.subject.extent.outside, []);
  }
});

test('invalid detail keys fail at the orbit and missing names list available keys', () => {
  for (const key of ['a//b', 'a'.repeat(65), 'a/b/', 'a/'.repeat(65) + 'c', 'a b']) {
    assert.throws(() => film(detailModel, `orbit(1s, part = "${key}")`), e => e.code === 'RG430' && e.location?.line === 3);
  }
  for (const key of ['face', 'Face/stud', 'stud']) {
    assert.throws(() => film(detailModel, `orbit(1s, part = "${key}")`),
      e => e.code === 'RG430' && e.notes.some(note => note.includes('case, face/stud')));
  }
  assert.throws(() => film(cube, 'orbit(1s, part = "face")'), e => e.notes.some(note => note.includes('none')));
  assert.throws(() => film(cube, 'orbit(1s, part = 12)'), e => e.context?.expected === 'String');
});

test('a packaged game includes the fitted camera and light only when a branch uses the orbit', () => {
  const folder = new URL('../templates/game/', import.meta.url);
  const source = readFileSync(new URL('main.rg', folder), 'utf8');
  const build = text => webPackage(loadProject(fileURLToPath(folder), new Map(),
    { overlay: new Map([['main.rg', text]]) }).game('Switchyard'));
  const original = build(source);
  const revised = build(source.replace('if state.done { return state }',
    'if state.moves == 2 { let shot = box(1m, 1m, 1m).orbit(1s) }\n    if state.done { return state }'));
  for (const name of ['turntableView', 'createLighting']) {
    assert.ok(!original.includes('function ' + name + '('));
    assert.ok(revised.includes('function ' + name + '('));
  }
});

test('a looped GLB animates only the camera and matches the native subframe poses', async () => {
  await checkLoop(model, 'orbit(1s, start = -30deg, id = "Camera")');
  await checkLoop(detailModel, 'orbit(1s, start = -30deg, id = "Camera", part = "face/stud")');
});

async function checkLoop(mesh, call) {
  const { timeline, fps } = film(mesh, call);
  const glb = motionForGlb(timeline, fps, 0, 24, 160, 90, 'Circle', 2, true);
  const bytes = glb.encode();
  const { default: validator } = await import('gltf-validator');
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  const { AnimationMixer, Vector3 } = await import('three');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { scene, animations: [clip], cameras: [camera] } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  assert.deepEqual(clip.tracks.map(track => track.name).sort(), ['Camera-2.position', 'Camera-2.quaternion']);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clip).play();
  for (let i = 0; i <= 96; i++) {
    mixer.setTime(i / 48);
    const view = timeline.cameraAt(core.fraction(BigInt(i % 48), 48n));
    assert.ok(Math.abs(view.size - camera.fov) < 1e-5);
    assert.ok(camera.position.distanceTo(new Vector3(...view.eye)) < 1e-6);
    assert.ok(camera.getWorldDirection(new Vector3()).distanceTo(new Vector3(...graphics.cameraBasis(view).forward)) < 1e-6);
  }
}
