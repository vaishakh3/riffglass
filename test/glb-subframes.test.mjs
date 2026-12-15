import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { AnimationMixer, LoopOnce, Matrix4, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openProject } from 'riffglass';
import { core, loadProject } from '../src/project.mjs';
import { motionForGlb } from '../src/scene-glb.mjs';
import { initializeProject } from '../src/templates.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'subframes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `const origin = point3(0m, 0m, 0m)
const view = perspective(point3(0m, 0m, 3m), origin, 45deg)
const mount = group3d("mount", origin).motion([
    poseKey(0s, origin, 0deg), poseKey(1s, origin, 90deg)
])
const rotor = object3d("rotor", box(0.24m, 0.02m, 0.01m), point3(0m, 0m, 0.081m), "mount")
    .tumbling(0deg, 270deg)
const shot = sceneShot(scene3d([mount, rotor], view, "#789abc"), 1s)
video Turn { sequence [shot, shot] }
export Turn to "turn.mp4" at rate(24000, 1001)
`);
  const project = loadProject(root), plan = project.plan(project.target('Turn'));
  return { api: openProject(root).film('Turn'), timeline: core.timeline(plan.value), fps: plan.fps };
}

const parse = bytes => JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
const summary = bytes => parse(bytes).scenes[0].extras.riffglass.animation;

test('GLB options preserve existing exports, reject invalid inputs and never sample across a cut', t => {
  const { api } = fixture(t);
  const original = api.animationGlb(5, 16, 720, 480);
  const options = { range: [5, 16], width: 720, height: 480 };
  assert.deepEqual(api.animationGlb(options), original);
  assert.deepEqual(api.animationGlb({ ...options, subdivisions: 1 }), original);
  assert.equal('subdivisions' in summary(original), false);
  const fails = (...args) => assert.throws(() => api.animationGlb(...args), { code: 'RG405' });
  for (const subdivisions of [0, 1.1, 9, null, NaN, Infinity, true, '2']) fails({ ...options, subdivisions });
  for (const range of [1, null, {}, [], [3], [3, 5, 9], [0, null], [2, 2], [-1, 2], [0, 2.5], [2, 50]]) fails({ range });
  for (const bad of [null, [], new Date(), { ...options, temporal: 2 }, { ...options, width: 0 }]) fails(bad);
  fails({ ...options, [Symbol('extra')]: 3 });
  fails(options, 6);
  assert.throws(() => api.animationGlb({ subdivisions: 4 }), { code: 'RG405', message: /single shot/ });
  const held = api.animationGlb({ range: [23, 24], subdivisions: 8 });
  assert.equal(parse(held).animations, undefined);
  assert.equal(summary(held).seconds, 1001 / 24000);
});

test('a trimmed GLB evaluates rational subframes and stops at its last displayed sample', t => {
  const { timeline, fps } = fixture(t);
  const calls = [];
  const sample = (time, options) => {
    calls.push(time);
    return timeline.sample(time, options);
  };
  motionForGlb({ ...timeline, sample }, fps, 21, 24, 640, 360, 'Turn', 3);
  assert.deepEqual(calls, Array.from({ length: 7 }, (_, i) => core.fraction(BigInt(63 + i) * 1001n, 72000n)));
});

test('a subframe-only change creates a real track or rejects an incompatible cast', t => {
  const { timeline, fps } = fixture(t);
  const rest = timeline.sample(core.zero, { animated: true });
  const peak = timeline.sample(core.fraction(1001n, 48000n), { animated: true });
  const sample = time => core.compare(time, core.fraction(1001n, 48000n)) === 0 ? peak : rest;
  const exportShot = n => motionForGlb({ ...timeline, sample }, fps, 0, 2, 640, 360, 'Turn', n);
  assert.equal(exportShot(1).description.animation.channels, 0);
  assert.ok(exportShot(2).description.animation.channels > 0);
  peak.objects[0] = { ...peak.objects[0], id: 'other' };
  assert.throws(() => exportShot(2), { code: 'RG405', message: /Frame 0\.5 changes/ });
});

test('dense GLB sampling guards allocation and requires increasing finite float times', t => {
  const { timeline, fps } = fixture(t);
  let calls = 0;
  const duration = core.fraction(10n ** 80n);
  const long = { duration, segments: [{ start: core.zero, end: duration }], sample() {
    calls++;
    return timeline.sample(core.zero, { animated: true });
  } };
  const exportRange = (count, rate = fps) => motionForGlb(long, rate, 0, count, 640, 360, 'Turn', 8);
  assert.throws(() => exportRange(Number.MAX_SAFE_INTEGER), { code: 'RG405', message: /64 MiB/ });
  assert.equal(calls, 0);
  assert.throws(() => exportRange(200_000), { code: 'RG405', message: /64 MiB/ });
  assert.equal(calls, 1);
  for (const rate of [core.fraction(10n ** 50n), core.fraction(1n, 10n ** 50n)]) {
    assert.throws(() => exportRange(2, rate), { code: 'RG405', message: /precision/ });
  }
});

test('Three.js reproduces displayed poses and reduces interpolation error between them', async t => {
  const { api } = fixture(t);
  let previous = Infinity;
  for (const subdivisions of [1, 2, 4, 8]) {
    const bytes = api.animationGlb({ range: [5, 16], subdivisions });
    const { issues } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    const { scene, animations: [clip] } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
    const times = clip.tracks[0].times;
    const step = 1001 / 24000;
    assert.equal(times.length, 10 * subdivisions + 2);
    for (let i = 0; i < times.length - 1; i++) assert.equal(times[i], Math.fround(i * 1001 / (24000 * subdivisions)));
    assert.equal(times.at(-1), Math.fround(11 * step));
    assert.equal(summary(bytes).subdivisions ?? 1, subdivisions);
    const mixer = new AnimationMixer(scene);
    const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    const rotor = scene.getObjectByName('rotor');
    const tip = new Vector3(0.12, 0.01, 0.005);
    let worst = 0;
    for (let i = 0; i <= 11 * 16; i++) {
      mixer.setTime(i * step / 16);
      scene.updateMatrixWorld(true);
      const t = (5 + Math.min(i / 16, 10)) * step;
      const expected = new Matrix4().makeRotationY(t * Math.PI / 2)
        .multiply(new Matrix4().makeTranslation(0, 0, 0.081))
        .multiply(new Matrix4().makeRotationZ(t * Math.PI * 1.5));
      const error = tip.clone().applyMatrix4(expected).distanceTo(tip.clone().applyMatrix4(rotor.matrixWorld));
      if (i % (16 / subdivisions) === 0 || i >= 160) assert.ok(error < 1e-6, 'key or hold at ' + i);
      worst = Math.max(worst, error);
    }
    assert.ok(worst < previous / 3, 'vertex error at ' + subdivisions + ' subdivisions: ' + worst);
    previous = worst;
  }
});
