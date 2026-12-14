import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { framePng, graphics } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { capture, replay } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const study = `
const home = point3(0m, 0m, 0m)
const lens = perspective(point3(4m, 3m, 8m), point3(0m, 1m, 0m), 50deg).rolled(12deg)
const spindle = box(0.5m, 1.4m, 0.24m).at(0.35m, 0.7m, 0m).paint("#fb5131")
const water = object3d("sea", sheet(9m, 9m, 6, 6).paint("#046a93").waving([wave(6m, 0.55m, 27deg, 0, 2)]), home)
const mount = group3d("mount", home).motion([
    poseKey(0s, home, 46deg, 1.1, pitch = 75deg, roll = 170deg),
    poseKey(1s, home, 92deg, 1.5, pitch = 115deg, roll = -127deg)
])
const middle = group3d("hinge", point3(1m, 0m, 0.3m), "mount", -14deg, pitch = 35deg, roll = 8deg)
const armNode = object3d("arm", spindle, point3(0.8m, -0.15m, 0m), "hinge", 22deg, 0.72, 8deg, -6deg)
const buoy = object3d("buoy", spindle, point3(-1.3m, 0.1m, -0.4m), yaw = 24deg, pitch = 12deg)
    .tumbling(60deg, 24deg).floating(water, 0.9)
const folded = box(0.8m, 0.3m, 0.6m).withShape("flare", box(1m, 0.6m, 1.2m))
const fin = object3d("fin", folded, point3(1m, 1m, 1m), roll = 23deg)
    .shaping("flare", [shapeKey(0s, 0), shapeKey(1s, 1)]).tumbling(24deg, 3600deg)
const PinRig = rigidRig("spindle", [socket3d("tip", point3(0.35m, 1.4m, 0m))])
const pin = object3d("pin", spindle, point3(-2m, 0m, 1m), roll = 22deg).tumbling(120deg).withRig(PinRig)
const dock = scene3d([water, buoy, armNode, middle, mount, fin, pin], lens, "#052134")
record Clock(n: Int)
system tick(state: Clock, input: WorldInput) -> Clock { return Clock(state.n + 1) }
fn showStage(state: Clock) -> Scene3D { return dock }
game Bank {
    initial = Clock(0)
    step = tick
    draw = showStage
    tickRate = 12
}
export Bank to "game.html"
input run = takeFile("takes/run.take")
video Held { sequence [run.window(0s, 1s)] }
video Flow { sequence [run.window(0s, 1s).interpolated()] }
video Model { sequence [sceneShot(dock, 1s)] }
video Swap {
    let alternate = run.rebind(run.object("pin"), spindle.paint("#0080ff"), PinRig)
    sequence [alternate.window(0s, 1s).interpolated()]
}
export Swap to "swap.mp4" at 24fps
export Held to "held.mp4" at 24fps
export Flow to "flow.mp4" at 24fps
export Model to "model.mp4" at 24fps
`;

function fixture(t, source = study) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-bank-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  writeFileSync(join(root, 'moves.json'), '{"commands":[{"keys":[],"ticks":12}]}');
  const project = loadProject(root);
  function edits() {
    const loaded = loadProject(root);
    return Object.fromEntries(['Held', 'Flow', 'Model', 'Swap'].map(id => [id, core.timeline(loaded.plan(loaded.target(id)).value)]));
  }
  const record = () => {
    const saved = capture(project, 'Bank', 'takes/run.take', undefined, 'moves.json');
    return { saved, data: JSON.parse(readFileSync(join(root, saved.output))) };
  };
  return { root, project, edits, record };
}

const get = (picture, id) => picture.objects.find(o => o.id === id);
const at = (clip, n, d = 24) => clip.sample(core.fraction(BigInt(n), BigInt(d)));
const q = (pitch, yaw, roll) => new Quaternion().setFromEuler(new Euler(...[pitch, yaw, roll].map(v => v * Math.PI / 180), 'YXZ'));
const matrix = (xyz, turn, scale = 1) => new Matrix4().compose(new Vector3(...xyz), turn, new Vector3(scale, scale, scale));
const near = (a, b) => assert.ok(a.distanceTo(b) < 1e-8, `${a.toArray()} vs ${b.toArray()}`);

test('nested scene poses and a key track over vertical match independent Three.js rotations', t => {
  const { project } = fixture(t);
  const Model = core.timeline(project.plan(project.target('Model')).value);
  for (const tick of [0, 23, 12, 5, 16]) {
    const phase = tick / 24;
    const pose = get(at(Model, tick), 'arm');
    const root = q(75, 46, 170).slerp(q(115, 92, -127), phase);
    const expected = matrix([0, 0, 0], root, 1.1 + 0.4 * phase)
      .multiply(matrix([1, 0, 0.3], q(35, -14, 8)))
      .multiply(matrix([0.8, -0.15, 0], q(8, 22, -6), 0.72));
    near(new Vector3(...pose.position), new Vector3().setFromMatrixPosition(expected));
    const shown = matrix(pose.position, q(0, pose.yaw, 0), pose.scale);
    near(new Vector3(...pose.mesh[0].center).applyMatrix4(shown), new Vector3(0.35, 0.7, 0).applyMatrix4(expected));
  }
});

test('one source mesh serves rotating children, floaters and spinning shapes through a captured run', t => {
  const { edits, record, project } = fixture(t);
  const { saved, data } = record();
  assert.equal(record().saved.content, saved.content);
  assert.equal(replay(project, 'Bank', saved.replay).ticks, 12);
  assert.equal(data.scene.assets.length, 3);
  for (const [camera, , rows] of data.samples) {
    assert.equal(camera.roll, 12);
    const byId = id => rows.find(row => row[0] === id);
    assert.equal(byId('arm')[1], byId('buoy')[1]);
    assert.equal(byId('arm')[7], null);
    assert.ok(byId('buoy')[8].lean.length === 2);
    assert.deepEqual(byId('fin')[8].tumble, [24, 3600]);
  }
  const { Held, Flow, Model, Swap } = edits();
  const { value, evaluator } = project.game('Bank');
  const game = core.makeAuthoredGame(value, evaluator);
  for (let tick = 0; tick < 12; tick++) {
    const live = game.snapshot().scene;
    for (const clip of [Held, Flow, Model]) {
      const view = at(clip, tick, 12);
      assert.deepEqual(framePng(view, 128, 72), framePng(live, 128, 72));
    }
    game.step({});
  }
  for (const tick of [7, 1, 23, 5, 7]) {
    const held = at(Held, tick), smooth = at(Flow, tick), direct = at(Model, tick);
    for (const id of ['fin', 'pin']) {
      assert.deepEqual(get(held, id).mesh, get(at(Model, tick - 1), id).mesh);
      // Interpolating a recorded shape amount can round differently from sampling the original curve.
      const vertices = scene => get(scene, id).mesh.flatMap(part => part.polygons.flat(2));
      const expected = vertices(direct);
      const got = vertices(smooth);
      assert.equal(got.length, expected.length);
      assert.ok(got.every((x, i) => Math.abs(x - expected[i]) < 1e-12));
      const isolated = scene => framePng({ ...scene, objects: [get(scene, id)] }, 128, 72);
      assert.deepEqual(isolated(smooth), isolated(direct));
    }
    assert.deepEqual(get(at(Swap, tick), 'pin').mesh, get(direct, 'pin').mesh.map(part => ({ ...part, color: '#0080ff' })));
    assert.deepEqual(get(smooth, 'sea').mesh, get(direct, 'sea').mesh);
    assert.equal(get(smooth, 'sea').wave, tick / 24);
  }
});

test('a sound directly above the listener pans right when the view is banked 90 degrees', t => {
  const { project } = fixture(t, study
    .replace('point3(4m, 3m, 8m), point3(0m, 1m, 0m), 50deg).rolled(12deg)', 'point3(0m, 0m, 8m), home, 50deg).rolled(90deg)')
    .replace('system tick', 'sound Bell = tone(440, 100ms)\nsystem tick')
    .replace('return Clock(state.n + 1)', 'playSoundAt(Bell, point3(0m, 2m, 8m), 4m)\n    return Clock(state.n + 1)'));
  const { value, evaluator } = project.game('Bank');
  const [cue] = core.makeAuthoredGame(value, evaluator).step({}).cues;
  assert.equal(cue.pan, 1);
  assert.equal(cue.gain, 0.5);
});

test('invalid recorded rotations are rejected before sampling', t => {
  const { data } = fixture(t).record();
  const row = data.samples[0][2].find(([id]) => id === 'arm');
  for (const bad of [null, {}, [], false, { tilt: [0, 0, 0, 0] }, { tilt: [1, 0, 0, 0.1] }, { lean: [0, 181] },
    { tumble: [NaN, 1] }, { tumble: [0, 3601] }, { lean: [0] }, { yaw: [0, 1] }, { tilt: [0, 0, '1', 0] }]) {
    row[8] = bad;
    assert.throws(() => validateTake(data, 'changed.take'), { code: 'RG305', message: /rotation/ });
  }
  row.pop();
  assert.throws(() => validateTake(data, 'changed.take'), { code: 'RG305', message: /shape amounts/ });
});

test('offline WebGL receives rigid rotations for scene and take frames without reading the turned mesh', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 180_000,
}, async t => {
  const { record, edits } = fixture(t);
  record();
  const { Model, Flow } = edits();
  const renderer = await openOfflineWebGL(192, 108, process.env.RIFFGLASS_CHROME);
  t.after(() => renderer.close());
  const cases = [at(Model, 3), at(Flow, 7), at(Model, 14), at(Flow, 10)];
  const reference = await renderer.render(structuredClone(cases));
  // A JSON clone sees ordinary fully posed coordinates. Every WebGL path can use the same resting prop instead.
  for (const scene of cases) {
    assert.equal(get(scene, 'arm').instance.mesh, get(scene, 'pin').instance.mesh);
    for (const object of scene.objects.filter(o => o.instance)) {
      Object.defineProperty(object, 'mesh', { get: () => assert.fail('rebuilt a rotating mesh') });
    }
  }
  const actual = await renderer.render(cases);
  for (const [i, png] of actual.entries()) {
    const expected = decodeStill(reference[i], 192).pixels;
    const pixels = decodeStill(png, 192).pixels;
    const diff = pixels.reduce((sum, value, j) => sum + Math.abs(value - expected[j]), 0);
    assert.ok(diff / (192 * 108 * 3) < 0.15, String(diff));
  }
});

test('unwrapped tracks carry a child through signed turns on all axes between shutter samples', t => {
  const version = study.replace('92deg, 1.5, pitch = 115deg, roll = -127deg)\n])',
    '812deg, 1.5, pitch = -605deg, roll = 593deg)\n], "smooth", rotation = "unwrapped")');
  const { edits, record } = fixture(t, version);
  record();
  const { Model, Held } = edits();
  for (const i of [5, 0, 43, 39, 17, 5, 6, 32, 22]) {
    const time = i / 48;
    const phase = time * time * (3 - 2 * time);
    const root = q(75 - 680 * phase, 46 + 766 * phase, 170 + 423 * phase);
    const expected = matrix([0, 0, 0], root, 1.1 + 0.4 * phase)
      .multiply(matrix([1, 0, 0.3], q(35, -14, 8)))
      .multiply(matrix([0.8, -0.15, 0], q(8, 22, -6), 0.72));
    const child = get(at(Model, i, 48), 'arm');
    near(new Vector3(...child.position), new Vector3().setFromMatrixPosition(expected));
    if (i % 4 === 0) near(new Vector3(...get(at(Held, i, 48), 'arm').position), new Vector3(...child.position));
  }
  const bad = fixture(t, version.replace('"unwrapped"', '"wrapping"')).project;
  assert.throws(() => bad.plan(bad.target('Model')), { code: 'RG308', message: /unwrapped/ });
});

test('a rigid camera mount inherits the orientation of nested groups, with world-sized offsets and a stable horizon', t => {
  const { project } = fixture(t, study + `
const localLens = perspective(point3(0m, 0m, 2m), home, 46deg).rolled(20deg)
const ride = sceneShot(dock, 1s).withView(localLens).mountedOn("hinge").withoutObjects(["arm"])
video Boom { sequence [ride] }
video Closer { sequence [ride.trim(200ms, 900ms).retime(2).withLens(0.02m)] }
video Horizon { sequence [ride.travelingWith("hinge")] }
video Spot { sequence [ride.aimedAt("pin").withLens(0.02m).focusedOn("pin")] }
video Wrong { sequence [ride.mountedOn("unknown")] }
export Boom to "boom.mp4" at 24fps
export Closer to "boom-cut.mp4" at 24fps
export Horizon to "horizon.mp4" at 24fps
export Spot to "spot.mp4" at 24fps
export Wrong to "wrong.mp4" at 24fps
`);
  const film = name => core.timeline(project.plan(project.target(name)).value);
  const boom = film('Boom'), short = film('Closer'), level = film('Horizon'), spot = film('Spot');
  const up = new Vector3(0, 1, 0).applyQuaternion(q(0, 0, 20));
  for (const tick of [73, 0, 95, 31, 50, 84, 67, 32]) {
    const phase = tick / 100;
    const root = q(75, 46, 170).slerp(q(115, 92, -127), phase);
    const tilt = root.clone().multiply(q(35, -14, 8));
    const pivot = new Vector3(1, 0, 0.3).multiplyScalar(1.1 + 0.4 * phase).applyQuaternion(root);
    const expectedEye = new Vector3(0, 0, 2).applyQuaternion(tilt).add(pivot);
    const frame = at(boom, tick, 100);
    near(new Vector3(...frame.view.eye), expectedEye);
    near(new Vector3(...frame.view.target), pivot);
    near(new Vector3(...graphics.cameraBasis(frame.view).up), up.clone().applyQuaternion(tilt));
    near(new Vector3(...at(level, tick, 100).view.eye), pivot.clone().add(new Vector3(0, 0, 2)));
    const follow = at(spot, tick, 100).view;
    near(new Vector3(...follow.eye), expectedEye);
    near(new Vector3(...follow.target), new Vector3(-2, 0, 1));
    assert.ok(Math.abs(follow.lens.focus - expectedEye.distanceTo(new Vector3(-2, 0, 1))) < 1e-8);
    if (tick >= 20 && tick < 90) {
      const cut = at(short, tick - 20, 200);
      near(new Vector3(...graphics.cameraBasis(cut.view).up), up.clone().applyQuaternion(tilt));
      assert.ok(Math.abs(cut.view.lens.focus - 2) < 1e-9);
      assert.deepEqual(cut.view, short.cameraAt(core.tickTime(tick - 20, 200)));
    }
  }
  assert.throws(() => film('Wrong'), { code: 'RG305', message: /unknown/ });
});

test('a hidden camera mount follows water, tumbling, held ticks and interpolated captured poses', t => {
  const version = study + `
const local = perspective(point3(0m, 0m, 1m), home, 46deg)
fn rig(clip: Clip) -> Clip {
    return clip.withView(local).mountedOn("buoy").withoutObjects(["buoy"])
}
video Live { sequence [rig(sceneShot(dock, 1s))] }
video Ride { sequence [rig(run.window(0s, 1s))] }
video Smooth { sequence [rig(run.window(0s, 1s).interpolated())] }
export Live to "live.mp4" at 24fps
export Ride to "ride.mp4" at 24fps
export Smooth to "smooth.mp4" at 24fps
`;
  const { root, record, edits } = fixture(t, version);
  const { data, saved } = record();
  const references = edits();
  const project = loadProject(root);
  for (const [name, reference] of [['Live', 'Model'], ['Ride', 'Held'], ['Smooth', 'Flow']]) {
    const film = core.timeline(project.plan(project.target(name)).value);
    for (const tick of [1, 13, 18, 0, 9, 5, 23, 13]) {
      const model = get(at(references[reference], tick), 'buoy');
      const spin = q(0, model.yaw, 0).multiply(new Quaternion(...model.instance.spin));
      const frame = at(film, tick);
      assert.equal(get(frame, 'buoy'), undefined);
      near(new Vector3(...frame.view.eye), new Vector3(0, 0, 1).applyQuaternion(spin).add(new Vector3(...model.position)));
      near(new Vector3(...graphics.cameraBasis(frame.view).right), new Vector3(1, 0, 0).applyQuaternion(spin));
    }
  }
  data.samples[0][2] = data.samples[0][2].filter(([id]) => id !== 'buoy');
  writeFileSync(join(root, saved.output), JSON.stringify(data));
  const missing = loadProject(root);
  assert.throws(() => at(core.timeline(missing.plan(missing.target('Ride')).value), 0), { code: 'RG305', message: /mount buoy is missing/ });
});

test('a full loop over the zenith carries the camera up vector through both poles', t => {
  const { project } = fixture(t, study + `
const spinner = group3d("head", home).motion([
    poseKey(0s, home), poseKey(1s, home, pitch = 360deg)
], rotation = "unwrapped")
const lens2 = perspective(point3(0m, 0m, 3m), home, 39deg)
video Turn { sequence [sceneShot(scene3d([spinner, fin], lens2), 1s).mountedOn("head")] }
export Turn to "turn.mp4" at 48fps
`);
  const film = core.timeline(project.plan(project.target('Turn')).value);
  for (const i of [0, 24999, 25000, 25001, 50000, 74999, 75000, 75001, 99999]) {
    const axes = graphics.cameraBasis(film.cameraAt(core.tickTime(i, 100000)));
    const angle = 2 * Math.PI * i / 100000;
    near(new Vector3(...axes.up), new Vector3(0, Math.cos(angle), Math.sin(angle)));
    near(new Vector3(...axes.right), new Vector3(1, 0, 0));
  }
});
