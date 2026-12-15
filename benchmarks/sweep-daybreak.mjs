// Compare the authored Daybreak shot to stock Three.js playback. Supply a
// project made from docs/examples/crown.rg and docs/examples/crown/daybreak.rg.
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { AnimationMixer, REVISION, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { scenePointers } from '../docs/examples/three-scene.mjs';
import { graphics } from '../src/artifacts.mjs';
import { prepareRender } from '../src/jobs.mjs';
import { pngPixels } from '../src/png-input.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

const { values, positionals } = parseArgs({
  options: { pointers: { type: 'boolean' }, capture: { type: 'string' } }, allowPositionals: true,
});
assert.ok(positionals.length <= 1, 'Pass a project directory, then optional --pointers or --capture zoom.jpg');
const project = loadProject(positionals[0] ?? '.');
const target = project.target('Daybreak');
const shot = prepareRender(project, target, { size: '960x540', glb: true });
const bytes = shot.stage.encode();
const { issues } = await validator.validateBytes(bytes);
assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));

// Use the real baked texture. Node lacks the browser ImageBitmap decoder.
globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async blob => {
  const buffer = Buffer.from(await blob.arrayBuffer());
  const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20);
  const data = pngPixels(buffer, width, height);
  assert.ok(data);
  return { data, width, height };
};
const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
const { scene, cameras: [camera], animations: [animation] } = gltf;
const mixer = new AnimationMixer(scene);
mixer.clipAction(animation).play();
const petals = [];
scene.getObjectByName('flower').traverse(node => {
  if (node.isMesh && node.material.userData.riffglassPart?.endsWith('/petal')) petals.push(node);
});
assert.equal(petals.length, 27);
assert.equal(animation.duration, 3.5);

// GLTFLoader does not play KHR_animation_pointer. Check the authored lens
// against the exported float32 data separately from position and rotation.
const jsonEnd = bytes.readUInt32LE(12) + 20;
const doc = JSON.parse(bytes.toString('utf8', 20, jsonEnd));
const clip = doc.animations[0];
const zoom = clip.channels.find(c => c.target.extensions?.KHR_animation_pointer?.pointer === '/cameras/0/perspective/yfov');
const { timeline, fps, last } = shot;
function scalar(index) {
  const a = doc.accessors[index], view = doc.bufferViews[a.bufferView];
  assert.deepEqual([a.componentType, a.type, a.count], [5126, 'SCALAR', last + 1]);
  const start = jsonEnd + 8 + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  return tick => bytes.readFloatLE(start + (view.byteStride ?? 4) * tick);
}
const sampler = clip.samplers[zoom.sampler];
const time = scalar(sampler.input), yfov = scalar(sampler.output);
assert.equal(time(last), animation.duration);
assert.equal(yfov(last), yfov(last - 1)); // Hold the last pose until the end.
const initialFov = camera.fov;
let staticLens = true, animatedLens = true;
let pollenSamples = 0, weightSamples = 0;
const maxError = {};
const lens = [];
function compare(kind, error) {
  maxError[kind] = Math.max(maxError[kind] ?? 0, error);
  assert.ok(error < 1e-6, kind + ' error ' + error);
}
for (let tick = 0; tick < last; tick++) {
  const { objects, view } = timeline.sample(core.frameTime(tick, fps));
  mixer.setTime(tick / 24);
  scene.updateMatrixWorld(true);
  compare('eyeMetres', camera.position.distanceTo(new Vector3(...view.eye)));
  const basis = graphics.cameraBasis(view);
  compare('forwardDirection', camera.getWorldDirection(new Vector3()).distanceTo(new Vector3(...basis.forward)));
  compare('upDirection', new Vector3(0, 1, 0).applyQuaternion(camera.quaternion).distanceTo(new Vector3(...basis.up)));
  compare('timeSeconds', Math.abs(time(tick) - tick / 24));
  compare('storedFovRadians', Math.abs(yfov(tick) - view.size * Math.PI / 180));
  lens.push({ angle: view.size * Math.PI / 180, stock: camera.fov * Math.PI / 180,
    stockProjection: camera.projectionMatrix.elements[5] });
  staticLens &&= Math.abs(camera.fov - initialFov) < 1e-5;
  animatedLens &&= Math.abs(camera.fov - view.size) < 1e-5;
  for (const grain of objects.filter(o => o.id.startsWith('dust'))) {
    const mesh = scene.getObjectByName(grain.id);
    compare('grainMetres', mesh.position.distanceTo(new Vector3(...grain.position)));
    compare('grainScale', Math.abs(mesh.scale.x - grain.scale));
    pollenSamples++;
  }
  const amount = objects.find(o => o.id === 'flower').morph.amounts[0][1];
  for (const petal of petals) {
    assert.ok(petal.material.map?.image?.data?.length);
    compare('spread', Math.abs(petal.morphTargetInfluences[petal.morphTargetDictionary.spread] - amount));
    weightSamples++;
  }
}
assert.equal(last, 84);
assert.ok(Math.abs(initialFov - yfov(0) * 180 / Math.PI) < 1e-5);
assert.ok(Math.abs(yfov(last) - yfov(0)) > 0.1);
assert.ok(staticLens || animatedLens);
assert.equal(pollenSamples, 61 * last);
assert.equal(weightSamples, 27 * last);
// Keep stock playback independent. Now measure the optional helper on the
// same loaded scene, in reverse order to exercise nonsequential scrubbing.
let zoomCheck, capture;
if (values.pointers || values.capture) {
  const { duration, seek } = await scenePointers(gltf);
  assert.equal(duration, animation.duration);
  const peak = { stockRadians: 0, helperRadians: 0, stockPixels: 0, helperPixels: 0 };
  for (let tick = last - 1; tick >= 0; tick--) {
    const { angle, stock, stockProjection } = lens[tick];
    mixer.setTime(tick / 24);
    seek(tick / 24);
    // A point on the authored top edge, projected onto a 540-pixel frame.
    const miss = scale => Math.abs(1 - Math.tan(angle / 2) * scale) * 270;
    peak.stockRadians = Math.max(peak.stockRadians, Math.abs(stock - angle));
    peak.stockPixels = Math.max(peak.stockPixels, miss(stockProjection));
    peak.helperRadians = Math.max(peak.helperRadians, Math.abs(camera.fov * Math.PI / 180 - angle));
    peak.helperPixels = Math.max(peak.helperPixels, miss(camera.projectionMatrix.elements[5]));
  }
  assert.ok(peak.helperRadians < 1e-6 && peak.helperPixels < 0.001);
  zoomCheck = { duration, samples: lens.length, peak };
}
if (values.capture) {
  const { captureZoom } = await import('./sweep-zoom.mjs');
  capture = await captureZoom(bytes, values.capture);
}
console.log(JSON.stringify({
  three: REVISION, validator: validator.version(), errors: issues.numErrors, warnings: issues.numWarnings, infos: issues.numInfos,
  infoCodes: [...new Set(issues.messages.filter(m => m.severity === 2).map(m => m.code))],
  fovPlayback: animatedLens ? 'animated' : 'initial',
  bytes: bytes.length, sha256: hash(bytes), scene: shot.stage.description,
  cameraSamples: last, pollenSamples, weightSamples, maxError, zoomCheck, capture,
}, null, 2));
