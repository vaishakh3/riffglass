// After capture, export the stable end of the crane shot and replay every
// pose with Three.js. This measures transforms, independently of shading.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AnimationMixer, Quaternion, REVISION, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { graphics } from '../src/artifacts.mjs';
import { prepareRender, renderPrepared } from '../src/jobs.mjs';
import { pngPixels } from '../src/png-input.mjs';
import { core, loadProject } from '../src/project.mjs';

// Decode only the embedded PNG in Node. GLTFLoader reads the scene and tracks.
globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async blob => {
  const png = Buffer.from(await blob.arrayBuffer());
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const data = pngPixels(png, width, height);
  assert.ok(data);
  return { width, height, data };
};

const root = resolve(process.argv[2] ?? 'docs/examples/tidelands');
const project = loadProject(root);
const options = { glb: true, range: '244:288', preset: 'proxy' };
const prepared = prepareRender(project, project.target('EveningService'), options);
const delivery = renderPrepared(project, prepared, options);
const data = readFileSync(join(root, delivery.output));
const { info, issues } = await validator.validateBytes(data);
assert.equal(issues.numErrors + issues.numWarnings, 0);
assert.equal(info.totalTriangleCount, delivery.scene.storedTriangles);
const { scene, animations, cameras } = await new GLTFLoader().parseAsync(Uint8Array.from(data).buffer, '');
const mixer = new AnimationMixer(scene);
assert.equal(cameras.length, 1);
assert.equal(animations.length, 1);
assert.equal(animations[0].tracks.length, delivery.scene.animation.channels);
mixer.clipAction(animations[0]).play();
const nodes = new Map(scene.children.map(node => [node.name, node]));
const point = new Vector3(), turn = new Quaternion();
let distance = 0, radians = 0, scaleError = 0, count = 0;
function compare(node, position, rotation, scale) {
  count++;
  distance = Math.max(distance, point.fromArray(position).distanceTo(node.position));
  radians = Math.max(radians, turn.fromArray(rotation).normalize().angleTo(node.quaternion.clone().normalize()));
  scaleError = Math.max(scaleError, ...node.scale.toArray().map(v => Math.abs(v - scale)));
}
for (let frame = prepared.first; frame < prepared.last; ++frame) {
  mixer.setTime((frame - prepared.first) / 24);
  scene.updateMatrixWorld(true);
  const expected = prepared.timeline.sample(core.frameTime(frame, prepared.fps), { animated: true });
  assert.equal(expected.objects.length, delivery.scene.objects);
  for (const o of expected.objects) {
    compare(nodes.get(o.id), o.position, core.rotation(o.yaw, o.instance?.spin), o.scale);
  }
  compare(cameras[0], expected.view.eye, core.basisTurn(graphics.cameraBasis(expected.view)), 1);
}
// Tolerances at the exported samples are 0.1 mm, 0.0001 radians and 0.0001 in scale.
assert.ok(distance < 0.0001 && radians < 0.0001 && scaleError < 0.0001, JSON.stringify({ distance, radians, scaleError }));
console.log(JSON.stringify({ threeRevision: REVISION, ...delivery, bytes: data.length,
  poses: count, maxDistanceMetres: distance, maxAngleRadians: radians, maxScaleError: scaleError }, null, 2));
