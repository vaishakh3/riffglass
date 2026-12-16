import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { AnimationMixer, LoopOnce } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openProject } from 'riffglass';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

// A held lip contact whose release falls between 24 fps pictures.
const source = `const home = point3(0m, 0m, 0m)
const lens = perspective(point3(0m, 0m, 3m), home, 30deg)
const block = box(0.08m, 0.01m, 0.02m)
const head = skeleton([joint("head", home)])
const nod = jointMotion(2s, [
    jointKey(0s, "head"), jointKey(875ms, "head", pitch = 5deg), jointKey(2s, "head")
], loop = false)
const lip = block.withShape("seal", block.scale(1, 2, 1))
    .withShapeClip("line", "seal", [
        shapeKey(0ms, 0), shapeKey(1125ms, 1), shapeKey(1267ms, 1), shapeKey(1270ms, 0.9888),
        shapeKey(1275ms, 0.9259), shapeKey(1280ms, 0.8197), shapeKey(1300ms, 0.2319), shapeKey(1315ms, 0)
    ]).skinned(head).withClip("line", nod)
const face = object3d("face", lip, home).playing("line")
const shot = sceneShot(scene3d([face], lens), 2s)
video Speech { sequence [shot] }
export Speech to "speech.mp4" at 24fps
`;

function fixture(t, text = source) {
  const root = mkdtempSync(join(tmpdir(), 'glb-keys-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), text);
  const project = loadProject(root), plan = project.plan(project.target('Speech'));
  const timeline = core.timeline(plan.value);
  return { film: openProject(root).film('Speech'), weight(seconds) {
    const scene = timeline.sample(core.decimal(seconds), { animated: true });
    return new Map(scene.objects[0].shaped.amounts).get('seal');
  } };
}

async function playback(bytes) {
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  const { scene, animations: [clip] } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const mesh = scene.getObjectByProperty('isSkinnedMesh', true);
  const times = clip.tracks.find(t => t.name.endsWith('morphTargetInfluences')).times;
  return { times, weight(time) {
    mixer.setTime(time);
    return mesh.morphTargetInfluences[mesh.morphTargetDictionary.seal];
  } };
}

test('the displayed poses alone release a seal early between frames', async t => {
  const { film, weight } = fixture(t);
  const ordinary = await playback(film.animationGlb());
  const contact = 60705 / 48000;
  assert.equal(weight(contact), 1);
  assert.ok(Math.abs(ordinary.weight(1.25) - weight(1.25)) < 1e-6);
  assert.ok(Math.abs(ordinary.weight(contact) - 0.81558) < 1e-5);
});

test('motionKeys keeps the seal across the authored contact and release', async t => {
  const { film, weight } = fixture(t);
  const ordinary = film.animationGlb();
  assert.deepEqual(film.animationGlb({ motionKeys: false }), ordinary);
  const exact = await playback(film.animationGlb({ motionKeys: true }));
  assert.equal(exact.weight(60705 / 48000), 1);
  for (let i = 1240; i <= 1320; i++) {
    assert.ok(Math.abs(exact.weight(i / 1000) - weight(i / 1000)) < 2e-6, 'seal at ' + i);
  }
  assert.equal(exact.times.length, 49 + 6);
});

test('merge clocks across a shot cut, retime, playback offset and trimmed range', async t => {
  const text = source.replace('.playing("line")', '.playing("line", 100ms)')
    .replace('875ms', '777ms').replace('[face], lens', '[face.motion([poseKey(0s, home), poseKey(960ms, home)])], lens')
    .replace('sequence [shot]', 'sequence [shot, shot.trim(250ms, 1750ms).retime(2)]');
  const { film, weight } = fixture(t, text);
  const range = [54, 66], start = 54 / 24;
  const exact = await playback(film.animationGlb({ motionKeys: true, range, subdivisions: 2 }));
  for (const ms of [877, 960, 1225, 1367, 1370, 1375, 1380, 1400, 1415]) {
    const offset = (ms - 750) / 2000;
    assert.ok(exact.times.includes(Math.fround(offset)), 'key at ' + ms);
    assert.ok(Math.abs(exact.weight(offset) - weight(start + offset)) < 2e-6);
  }
  assert.equal(exact.times.at(-2), Math.fround(11 / 24));
  assert.equal(exact.times.at(-1), 0.5);
});

test('skip coincident frame keys, honor the final hold and reject ambiguous or excessive clocks', async t => {
  const { film } = fixture(t, source
    .replace('1125ms', '1s / 24').replace('1315ms, 0)', '1315ms, 0), shapeKey(1990ms, 0.5)'));
  const exact = await playback(film.animationGlb({ motionKeys: true }));
  assert.equal(exact.times.length, 49 + 6);
  assert.ok(!exact.times.includes(Math.fround(1.99)));
  for (const motionKeys of ['true', null, 1, {}]) assert.throws(() => film.animationGlb({ motionKeys }), { code: 'RG405' });
  assert.throws(() => film.animationGlb({ motionKeys: true, subdivisions: 8 }), { code: 'RG405', message: /budget/ });
  const clash = fixture(t, source.replace('1270ms', '1267.00001ms'));
  assert.throws(() => clash.film.animationGlb({ motionKeys: true }), { code: 'RG405', message: /precision/ });
  const loop = fixture(t, source.replace('loop = false', 'loop = true'));
  assert.throws(() => loop.film.animationGlb({ motionKeys: true }), { code: 'RG405', message: /non-looping/ });
});

test('a pose and a direct shape at the same fractional time share one sample', async t => {
  const text = source.replace('scene3d([face], lens)', `scene3d([face,
    object3d("upper", block.withShape("blink", block.scale(1, 2, 1)), home)
        .motion([poseKey(0s, home), poseKey(1s / 7, home)])
        .shaping("blink", [shapeKey(0s, 0), shapeKey(1s / 7, 1)])
  ], lens)`);
  const { film } = fixture(t, text);
  const bytes = film.animationGlb({ motionKeys: true });
  const exact = await playback(bytes);
  assert.equal(exact.times.length, 49 + 7);
  assert.ok(exact.times.includes(Math.fround(1 / 7)));
  const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
  assert.equal(doc.scenes[0].extras.riffglass.animation.addedKeys, 7);
  const step = fixture(t, text.replace('1s / 7, 1)])', '1s / 7, 1)], "step")'));
  assert.throws(() => step.film.animationGlb({ motionKeys: true }), { code: 'RG405', message: /linear/ });
});
