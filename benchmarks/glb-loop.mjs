// Compare delivered motion in Three.js against the authored two-axis
// turntable. This is a geometry check, independent of lighting and images.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import validator from 'gltf-validator';
import { AnimationMixer, LoopRepeat, Matrix4, REVISION, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openProject } from 'riffglass';
import { createBreeze } from '../docs/examples/breeze/create.mjs';

const subdivisions = Number(process.argv[2] ?? 4), rpm = Number(process.argv[3] ?? 45);
const replayDirectory = process.argv[4];
assert.ok(Number.isInteger(subdivisions) && subdivisions >= 1 && subdivisions <= 8 &&
  Number.isInteger(rpm) && rpm >= 0 && rpm <= 90 && process.argv.length <= 5,
  'Use node benchmarks/glb-loop.mjs [subdivisions 1–8] [rpm 0–90] [existing Blender output folder]');
const radians = Math.PI / 180;
const ideal = t => new Matrix4().makeRotationY((-26 + 90 * t) * radians).setPosition(0.139, 0.260, 0)
  .multiply(new Matrix4().makeTranslation(0, 0, 0.081))
  .multiply(new Matrix4().makeRotationZ((12 + 6 * rpm * (t + 0.037)) * radians));

async function measure(film, loop) {
  const bytes = film.animationGlb({ subdivisions, loop });
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  // The GLB is intact. Node has no decoder for the desk textures.
  const loader = new GLTFLoader().register(() => ({ name: 'geometry-only', loadTexture: async () => new Texture() }));
  const { scene, animations: [clip] } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '');
  assert.equal(clip.duration, 4);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clip).setLoop(LoopRepeat, Infinity).play();
  const rotor = scene.getObjectByName('rotor');
  const tips = [1, 2, 3, 4].map(n => {
    const blade = rotor.children.find(mesh => mesh.material.userData.riffglassPart === 'copy' + n + '/vane');
    const point = new Vector3(), far = new Vector3();
    for (const i of blade.geometry.index.array) {
      point.fromBufferAttribute(blade.geometry.attributes.position, i);
      if (point.lengthSq() > far.lengthSq()) far.copy(point);
    }
    assert.ok(far.length() > 0.11);
    return far;
  });
  function at(frame) {
    mixer.setTime(frame / 24);
    scene.updateMatrixWorld(true);
    return tips.map(p => p.clone().applyMatrix4(rotor.matrixWorld));
  }
  const maxMm = (a, b) => 1000 * Math.max(...a.map((p, i) => p.distanceTo(b[i])));
  // Through the instant before wrap, compare with uninterrupted authored
  // motion. A mismatched spin rate deliberately exposes the closing blend.
  const error = frame => maxMm(at(frame), tips.map(p => p.clone().applyMatrix4(ideal(frame / 24))));
  const every = n => Array.from({ length: n }, (_, i) => i);
  const displayed = Math.max(...every(96).map(error));
  assert.ok(displayed < 0.001);
  const last = 96 - 1e-5;
  const output = {
    bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    samples: clip.tracks[0].times.length - 1, validation: { errors: issues.numErrors, warnings: issues.numWarnings },
    maxDisplayedErrorMm: displayed,
    maxInteriorErrorMm: Math.max(...every(95 * 16).map(i => error(i / 16))),
    maxLastFrameErrorMm: Math.max(error(last), ...every(16).map(i => error(95 + i / 16))),
    finalStepDisplacementMm: maxMm(at(96 - 1 / subdivisions), at(last)),
    wrapDisplacementMm: maxMm(at(last), at(96)),
  };
  assert.equal(output.samples, loop ? 96 * subdivisions : 95 * subdivisions + 1);
  if (replayDirectory !== undefined) {
    const name = `breeze-${rpm}-${subdivisions}-${loop ? 'loop' : 'hold'}.glb`;
    writeFileSync(join(replayDirectory, name), bytes, { flag: 'wx' });
    // Compare actual player interpolation before the final key, away from
    // single-precision clock rounding and different playback behavior at t = 4.
    output.finalStepQuarters = [3, 2, 1].map(i => at(96 - i / (4 * subdivisions)).map(p => p.toArray()));
  }
  return output;
}

const temp = mkdtempSync(join(tmpdir(), 'riffglass-loop-'));
try {
  const project = createBreeze(join(temp, 'showroom'));
  if (rpm !== 45) {
    const path = join(project, 'brief.rg');
    const text = readFileSync(path, 'utf8');
    assert.ok(text.includes('speed: Int = control(45,'));
    writeFileSync(path, text.replace('speed: Int = control(45,', 'speed: Int = control(' + rpm + ','));
  }
  const film = openProject(project).film('Breeze');
  assert.deepEqual([film.frames, film.fps], [96, 24]);
  const hold = await measure(film, false), loop = await measure(film, true);
  if (rpm === 45) assert.ok(loop.maxLastFrameErrorMm < 0.26 && hold.maxLastFrameErrorMm > 29);
  console.log(JSON.stringify({ three: REVISION, rpm, subdivisions, hold, loop }, null, 2));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
