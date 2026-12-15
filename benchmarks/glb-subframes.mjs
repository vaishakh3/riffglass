// Run from a checkout with dev dependencies, optionally naming a new directory
// for the four GLBs. CPU and wall times cover export only, after warm-up.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import validator from 'gltf-validator';
import { AnimationMixer, LoopOnce, Matrix4, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createBreeze } from '../docs/examples/breeze/create.mjs';
import { openProject } from '../src/api.mjs';

const rad = Math.PI / 180;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function replay(bytes, n) {
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  // Keep the desk textures intact for validation. Only geometry and pose
  // are inspected in Node, where a DOM image loader is not available.
  const loader = new GLTFLoader().register(() => ({ name: 'geometry-only', loadTexture: async () => new Texture() }));
  const { scene, animations: [clip] } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '');
  const keys = 95 * n + 2;
  for (const track of clip.tracks) {
    assert.equal(track.times.length, keys);
    for (let i = 0; i < 96; i++) assert.equal(track.times[i * n], Math.fround(i / 24));
  }
  assert.equal(clip.duration, 4);
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const rotor = scene.getObjectByName('rotor');
  scene.updateMatrixWorld(true);
  const points = new Map();
  for (const child of rotor.children) {
    assert.ok(child.isMesh && child.matrix.equals(new Matrix4()));
    for (const i of child.geometry.index.array) {
      const point = new Vector3().fromBufferAttribute(child.geometry.attributes.position, i);
      points.set(point.toArray().join(','), point);
    }
  }
  assert.ok(points.size > 0);
  const p = new Vector3(), q = new Vector3();
  const worstMm = { displayed: 0, halves: 0, quarters: 0, eighths: 0, sixteenths: 0, held: 0 };
  for (let i = 0; i <= 96 * 16; i++) {
    mixer.setTime(i / (16 * 24));
    scene.updateMatrixWorld(true);
    const seconds = Math.min(i / 16, 95) / 24;
    const expected = new Matrix4().makeRotationY((-26 + 90 * seconds) * rad).setPosition(0.139, 0.018, 0)
      .multiply(new Matrix4().makeTranslation(0, 0.242, 0.081))
      .multiply(new Matrix4().makeRotationZ((12 + 270 * (seconds + 0.037)) * rad));
    const group = i > 95 * 16 ? 'held' : i % 2 ? 'sixteenths' : i % 4 ? 'eighths' :
      i % 8 ? 'quarters' : i % 16 ? 'halves' : 'displayed';
    for (const point of points.values()) {
      const error = p.copy(point).applyMatrix4(expected).distanceTo(q.copy(point).applyMatrix4(rotor.matrixWorld));
      worstMm[group] = Math.max(worstMm[group], error * 1000);
    }
  }
  assert.ok(worstMm.displayed < 0.001 && worstMm.held < 0.001);
  return { vertices: points.size, keys, channels: clip.tracks.length, worstMm, maxMm: Math.max(...Object.values(worstMm)) };
}

const output = process.argv[2];
if (output) mkdirSync(output);
const tmp = mkdtempSync(join(tmpdir(), 'glb-sampling-'));
try {
  const film = openProject(createBreeze(join(tmp, 'breeze'))).film('Breeze');
  assert.deepEqual([film.frames, film.fps], [96, 24]);
  const reference = film.animationGlb();
  assert.deepEqual(film.animationGlb({ subdivisions: 1 }), reference);
  // Balanced presentation order. Hashing, writing and replay are outside the timing.
  const order = [[1, 2, 8, 4], [2, 4, 1, 8], [4, 8, 2, 1], [8, 1, 4, 2]];
  const results = {}, files = new Map();
  for (const n of order.flat()) {
    const before = process.cpuUsage(), start = performance.now();
    const bytes = film.animationGlb({ subdivisions: n });
    const wallMs = performance.now() - start, cpu = process.cpuUsage(before);
    const sha256 = sha(bytes);
    if (!files.has(n)) files.set(n, bytes);
    const result = results[n] ??= { bytes: bytes.length, sha256, cpuMs: [], wallMs: [] };
    assert.equal(sha256, result.sha256);
    result.wallMs.push(wallMs);
    result.cpuMs.push((cpu.user + cpu.system) / 1000);
  }
  let previous = Infinity;
  for (const n of [1, 2, 4, 8]) {
    const bytes = files.get(n);
    const report = await replay(bytes, n);
    assert.ok(report.maxMm < previous / 3, 'expected a reduction at ' + n + ' subdivisions');
    previous = report.maxMm;
    Object.assign(results[n], report);
    if (output) writeFileSync(join(output, 'breeze-' + n + '.glb'), bytes, { flag: 'wx' });
  }
  console.log(JSON.stringify({ node: process.version, order, samples: 1537, results, peakKiB: process.resourceUsage().maxRSS }, null, 2));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
