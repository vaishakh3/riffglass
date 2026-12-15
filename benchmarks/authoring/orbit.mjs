// Sample each native camera and replay the portable track in Three.js.
// Calibrate both five-key controls to the fitted native radius.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { AnimationMixer, REVISION, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { core, hash, loadProject } from '../../src/project.mjs';
import { motionForGlb } from '../../src/scene-glb.mjs';
import { framing } from '../../src/framing.mjs';
import { graphics } from '../../src/artifacts.mjs';

const template = fileURLToPath(new URL('../../templates/asset/', import.meta.url));
const cube = 'box(1m, 1m, 1m)';
const small = 'box(0.011m, 0.008m, 0.011m)';
const translated = small + '.at(8500m, 7730m, -9060m)';

function plan(call, mesh = cube) {
  const source = `const Figure = ${mesh}
export Figure to "figure.glb"
video Film { sequence [Figure.${call}] }
export Film to "film.mp4" at 24fps`;
  const project = loadProject(template, new Map(), { overlay: new Map([['main.rg', source]]) });
  const { value, fps } = project.plan(project.target('Film'));
  return { timeline: core.timeline(value), fps, sourceBytes: Buffer.byteLength(source) };
}

function orbit(padding, mesh) {
  return plan(`orbit(1s, elevation = 0deg, aspect = 1, padding = ${padding})`, mesh);
}

function native(track, margin) {
  const report = framing({ ...track, width: 128, height: 128, first: 0, last: 24, details: { target: 'Film' } },
    { subject: 'product', clearance: 0, margin });
  const extents = report.samples.map(row => row.subject.extent);
  assert.equal(extents.length, 24);
  return { sourceBytes: track.sourceBytes, missedInset: extents.filter(row => row.outside.length).length,
    minInset: Math.min(...extents.map(({ rect: [l, t, r, b] }) => Math.min(l, t, 1 - r, 1 - b))) };
}

function controls() {
  const circle = orbit(0.12);
  const radius = circle.timeline.cameraAt(core.zero).eye[2];
  const keys = [[0, radius], [radius, 0], [0, -radius], [-radius, 0], [0, radius]].map(([x, z], i) =>
    `viewKey(${250 * i}ms, perspective(point3(${x.toFixed(12)}m, 0m, ${z.toFixed(12)}m), point3(0m, 0m, 0m), 32deg), "linear")`);
  const paths = ['straight', 'curved', 'orbit'].map(path => {
    const track = path === 'orbit' ? circle : plan(`turntable(1s, yaw = 0deg).withViews([${keys.join(', ')}], "${path}")`);
    return { path, ...native(track, 0.12) };
  });
  assert.equal(paths.at(-1).missedInset, 0);
  return { radius, paths };
}

async function readback(track, subdivisions) {
  const { timeline, fps } = track;
  const bytes = motionForGlb(timeline, fps, 0, 24, 128, 128, 'Orbit', subdivisions, true).encode();
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  const { scene, animations: [clip], cameras: [camera] } =
    await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const mixer = new AnimationMixer(scene);
  assert.deepEqual(clip.tracks.map(t => t.name).sort(), ['Camera.position', 'Camera.quaternion']);
  mixer.clipAction(clip).play();
  scene.updateMatrixWorld(true);
  const vertices = [];
  scene.traverse(node => {
    if (!node.isMesh) return;
    const { position } = node.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      vertices.push(new Vector3().fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld));
    }
  });
  assert.ok(vertices.length);
  const samples = 24 * subdivisions;
  let worstAtSamples = 0, worstAtMidpoint = 0, forwardError = 0, minInset = 1;
  for (let i = 0; i < samples * 8; i++) {
    mixer.setTime(i / (8 * samples));
    const view = timeline.cameraAt(core.fraction(BigInt(i), BigInt(8 * samples)));
    const residual = camera.getWorldPosition(new Vector3()).distanceTo(new Vector3(...view.eye));
    if (i % 8 === 0) {
      worstAtSamples = Math.max(worstAtSamples, residual);
      const forward = new Vector3(...graphics.cameraBasis(view).forward);
      forwardError = Math.max(forwardError, camera.getWorldDirection(new Vector3()).distanceTo(forward));
    }
    if (i % 8 === 4) worstAtMidpoint = Math.max(worstAtMidpoint, residual);
    camera.updateMatrixWorld();
    for (const point of vertices) {
      const { x, y, z } = point.clone().project(camera);
      assert.ok(z >= -1 && z <= 1, 'Vertex outside depth range');
      minInset = Math.min(minInset, 0.5 * (1 - Math.abs(x)), 0.5 * (1 - Math.abs(y)));
    }
  }
  return { subdivisions, bytes: bytes.length, sha256: hash(bytes), errors: issues.numErrors, warnings: issues.numWarnings,
    worstAtSamples, worstAtMidpoint, forwardError, minInset };
}

const exports = [];
for (const padding of [0.12, 0.13]) {
  for (const [name, mesh] of Object.entries({ cube, small, translated })) {
    const track = orbit(padding, mesh);
    const measured = native(track, padding);
    assert.equal(measured.missedInset, 0);
    for (const divisions of name === 'cube' ? [1, 2, 8] : [2]) {
      exports.push({ name, padding, native: measured, ...await readback(track, divisions) });
    }
  }
}
console.log(JSON.stringify({ node: process.version, three: REVISION, controls: controls(), exports }, null, 2));
