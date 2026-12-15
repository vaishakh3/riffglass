import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';
import { AnimationMixer, LoopRepeat, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openProject } from 'riffglass';
import { importGlb } from '../src/gltf-import.mjs';
import { core, loadProject } from '../src/project.mjs';
import { motionForGlb } from '../src/scene-glb.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = `const home = point3(0m, 0m, 0m)
const view = perspective(point3(0m, 0m, 4m), home, 35deg)
const vane = box(0.24m, 0.01m, 0.02m)
const blade = object3d("blade", vane, home).tumbling(0deg, 360deg)
const setup = scene3d([blade], view)
const spin = sceneShot(setup, 1s)
video Spin { sequence [spin.shot("one"), spin] }
video Cut { sequence [sceneShot(setup, 990ms), spin] }
video Label { sequence [spin.overlay(card("End", "", 2ms), at = 993ms)] }
video Zoom {
    let tight = perspective(point3(0m, 0m, 3m), home, 26deg)
    sequence [spin.withViews([viewKey(0s, view), viewKey(500ms, tight), viewKey(1s, view)])]
}
video Signal {
    let bar = vane.withShape("pulse", vane.scale(1, 2, 1))
    let sign = object3d("bar", bar, home).shaping("pulse", [
        shapeKey(0s, 0), shapeKey(150ms, 1), shapeKey(300ms, 0)
    ], "smooth")
    sequence [sceneShot(scene3d([sign], view), 300ms)]
}
export Zoom to "zoom.mp4" at 24fps
export Spin to "spin.mp4" at 24fps
export Cut to "cut.mp4" at 24fps
export Label to "caption.mp4" at 24fps
export Signal to "signal.mp4" at 20fps`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-loop-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  return root;
}

async function check(bytes) {
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
}

test('a four-step turn ends on the first orientation with continuous quaternion signs and repeat playback', async t => {
  const film = openProject(fixture(t)).film('Spin');
  const options = { range: [0, 24], subdivisions: 4 };
  assert.deepEqual(film.animationGlb({ ...options, loop: false }), film.animationGlb(options));
  const bytes = film.animationGlb({ ...options, loop: true });
  const doc = await check(bytes);
  assert.equal(doc.scenes[0].extras.riffglass.animation.loop, true);
  assert.deepEqual(doc.animations[0].extras, { riffglassLoop: true });
  const { scene, animations: [clip] } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const [{ values, times }] = clip.tracks;
  assert.equal(times.length, 97);
  assert.equal(times.at(-1), 1);
  // One full revolution ends on the antipodal quaternion.
  assert.equal(values.at(-1), -values[3]);
  for (let i = 4; i < values.length; i += 4) {
    assert.ok(values.slice(i, i + 4).reduce((a, b, j) => a + b * values[i + j - 4], 0) > 0.999);
  }
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clip).setLoop(LoopRepeat, Infinity).play();
  const blade = scene.getObjectByName('blade');
  for (const time of [0, 0.25, 0.958, 0.988, 0.997, 1, 1.002, 2.999]) {
    mixer.setTime(time);
    const actual = new Vector3(1, 0, 0).applyQuaternion(blade.quaternion);
    const expected = new Vector3(Math.cos(time * 2 * Math.PI), Math.sin(time * 2 * Math.PI), 0);
    assert.ok(actual.distanceTo(expected) < 1e-6);
  }
});

test('closing an eased morph preserves the decimal period on GLB re-import', async t => {
  const root = fixture(t);
  const film = openProject(root).film('Signal');
  const bytes = film.animationGlb({ subdivisions: 4, loop: true });
  const doc = await check(bytes);
  assert.deepEqual(doc.animations[0].extras, { riffglassLoop: true, riffglassPeriod: 0.3 });
  const [clip] = importGlb(bytes)[0].shapeClips;
  assert.equal(clip.loop, true);
  const [track] = clip.tracks;
  assert.equal(track.keys.length, 25);
  assert.equal(track.keys.at(-1).time, 0.3);
  for (const [i, { amount }] of track.keys.entries()) {
    const t = 1 - Math.abs(i / 12 - 1);
    assert.ok(Math.abs(amount - t * t * (3 - 2 * t)) < 1e-6);
  }
  writeFileSync(join(root, 'pulse.glb'), bytes);
  writeFileSync(join(root, 'main.rg'), 'input Echo: Mesh = meshFile("pulse.glb")\nexport Echo to "echo.glb"\n');
  const copy = openProject(root).modelGlb('Echo');
  await check(copy);
  assert.deepEqual(importGlb(copy)[0].shapeClips, [clip]);
});

test('a trimmed loop closes the camera and lens on the selected start', async t => {
  const f = openProject(fixture(t)).film('Zoom');
  const bytes = f.animationGlb({ range: [4, 16], loop: true });
  const doc = await check(bytes), [animation] = doc.animations;
  const values = path => {
    const channel = animation.channels.find(c => c.target.path === path);
    const output = doc.accessors[animation.samplers[channel.sampler].output];
    const offset = 28 + bytes.readUInt32LE(12) + doc.bufferViews[output.bufferView].byteOffset;
    return Array.from({ length: output.count * (path === 'pointer' ? 1 : 3) }, (_, i) => bytes.readFloatLE(offset + 4 * i));
  };
  const yfov = values('pointer'), eye = values('translation');
  assert.equal(yfov.length, 13);
  // Default inOut easing at one third of the opening camera move.
  const phase = 4 * (1 / 3) ** 3;
  assert.equal(yfov[0], Math.fround((35 - 9 * phase) * Math.PI / 180));
  assert.equal(eye[2], Math.fround(4 - phase));
  assert.equal(yfov.at(-1), yfov[0]);
  assert.deepEqual(eye.slice(-3), eye.slice(0, 3));
  assert.notEqual(yfov.at(-2), yfov[0]);
});

test('looping requires complete frames inside one shot, even between adjacent sample times', t => {
  const root = fixture(t), sdk = openProject(root);
  const spin = sdk.film('Spin');
  const fail = { code: 'RG405' };
  for (const loop of [1, null, 'true', {}, []]) assert.throws(() => spin.animationGlb({ range: [0, 24], loop }), fail);
  assert.throws(() => spin.animationGlb({ range: [2, 3], loop: true }), { ...fail, message: /two frames/ });
  assert.throws(() => spin.animationGlb({ loop: true }), { ...fail, message: /single shot/ });
  const end = sdk.film('Cut');
  assert.ok(end.animationGlb({ range: [0, 24] }));
  assert.throws(() => end.animationGlb({ range: [0, 24], loop: true }), { ...fail, message: /complete frames/ });
  assert.throws(() => sdk.film('Label').animationGlb({ loop: true }), { ...fail, message: /picture layers/ });
  const project = loadProject(root);
  const timeline = core.timeline(project.plan(project.target('Spin')).value);
  const times = [];
  function sample(time, options) {
    times.push(time);
    return timeline.sample(time, options);
  }
  const fps = core.fraction(24n);
  motionForGlb({ ...timeline, sample }, fps, 20, 24, 640, 360, 'Spin', 3, true);
  assert.deepEqual(times, Array.from({ length: 12 }, (_, i) => core.fraction(BigInt(60 + i), 72n)));
  const changes = time => {
    const s = timeline.sample(time, { animated: true });
    if (core.compare(time, core.fraction(95n, 96n)) === 0) s.objects = [{ ...s.objects[0], id: 'new' }];
    return s;
  };
  assert.throws(() => motionForGlb({ ...timeline, sample: changes }, fps, 0, 24, 640, 360, 'Spin', 4, true),
    { ...fail, message: /Frame 23.75 changes/ });
});

test('the CLI checks the loop flag, charges the complete grid and writes a separate GLB', t => {
  const root = fixture(t);
  const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
  function run(args, code) {
    const result = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, code === 'RG000' ? 2 : code ? 1 : 0, result.stderr);
    const data = JSON.parse(code ? result.stderr : result.stdout);
    if (code) assert.equal(data.code, code);
    return data;
  }
  const args = ['render', 'Spin', '--glb', '--glb-subdivisions', '4', '--shot', 'one'];
  const loop = [...args, '--glb-loop'];
  run(['build', '--glb-loop'], 'RG000');
  run([...loop, '--glb-loop'], 'RG000');
  run(['render', 'Spin', '--glb-loop'], 'RG405');
  run(['render', 'Spin', '--glb', '--glb-loop', '--frame', '1'], 'RG405');
  run([...loop, '--budget', 'subframes=95'], 'RG442');
  const preflight = run([...loop, '--budget', 'subframes=96', '--check']);
  assert.equal(preflight.usage.subframes, 96);
  assert.equal(preflight.scene.animation.loop, true);
  assert.equal(existsSync(join(root, 'build')), false);
  const ordinary = run(args);
  const saved = run(loop);
  assert.match(saved.output, /\.sub4\.loop\.glb$/);
  assert.notEqual(ordinary.output, saved.output);
  assert.notEqual(ordinary.manifest, saved.manifest);
  assert.deepEqual(saved.scene, preflight.scene);
  const sdk = openProject(root).film('Spin');
  assert.deepEqual(readFileSync(join(root, saved.output)), sdk.animationGlb({ range: [0, 24], subdivisions: 4, loop: true }));
  assert.deepEqual(readFileSync(join(root, ordinary.output)), sdk.animationGlb({ range: [0, 24], subdivisions: 4 }));
});
