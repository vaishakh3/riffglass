// A full wingbeat at 160 Hz. The authored 40 Hz angles are linear, while
// glTF uses shortest-arc quaternion interpolation. Compare every indexed
// position in model space, including the vertices between authored poses.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import validator from 'gltf-validator';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { core, loadProject } from '../src/project.mjs';
import { skinPoint } from '../src/skeleton.mjs';

const { values } = parseArgs({ options: { chrome: { type: 'string' }, blender: { type: 'string' } } });
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const project = loadProject(join(root, 'docs/examples/counterlight'));
const plan = name => project.plan(project.target(name)).value;
const film = core.timeline(plan('Counterlight'));
const references = new Map();
const assets = {};
const hz = 160;
const cases = [['Jewel', 49], ['Compact', 49], ['Flower', 1]];

function reference({ positions, weights, joints }, tick, matrices) {
  if (!joints) return Float64Array.from(positions);
  const transforms = matrices ?? film.sample(core.fraction(BigInt(tick), BigInt(hz))).objects.find(o => o.id === 'glint').actor.pose.transforms;
  const xyz = new Float64Array(positions.length);
  for (let index = 0; index < positions.length / 3; index++) {
    const influence = [];
    for (let slot = index * 4; slot < index * 4 + 4; slot++) {
      if (weights[slot]) influence.push([joints[slot], weights[slot]]);
    }
    xyz.set(skinPoint(positions.subarray(3 * index, 3 * index + 3), influence, transforms), 3 * index);
  }
  return xyz;
}

// Blender 4.3 synthesizes automatic handles instead of reading glTF
// CUBICSPLINE tangents. Check the actual imported bone transforms. Use
// the source weights on both sides so only the motion is under test.
function armature(name, bytes, data, ticks) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-bird-'));
  try {
    const glb = join(dir, 'bird.glb'), report = join(dir, 'motion.json');
    writeFileSync(glb, bytes);
    const runner = join(root, 'benchmarks/counterlight-blender.py');
    const job = spawnSync(values.blender, [
      '--factory-startup', '--background', '--threads', '1', '--python-exit-code', '1',
      '--python', runner, '--', glb, report, String(hz), String(ticks),
    ], { encoding: 'utf8' });
    if (job.error) throw job.error;
    assert.equal(job.status, 0, job.stdout + job.stderr);
    const { version, frames } = JSON.parse(readFileSync(report));
    const samples = frames.map((pose, tick) => {
      const transforms = data.skin.joints.map(({ name }) => {
        const rows = pose[name];
        return [rows.flatMap(line => line.slice(0, 3)), rows.map(line => line[3])];
      });
      const measured = reference(data, tick, transforms);
      const expected = references.get('/' + name + tick);
      let maxMm = 0;
      for (let i = 0; i < measured.length; i += 3) {
        maxMm = Math.max(maxMm, 1000 * Math.hypot(measured[i] - expected.readDoubleLE(8 * i),
          measured[i + 1] - expected.readDoubleLE(8 * i + 8), measured[i + 2] - expected.readDoubleLE(8 * i + 16)));
      }
      return { tick, maxMm };
    });
    assert.equal(samples.length, ticks);
    return { version, maxMm: Math.max(...samples.map(f => f.maxMm)), frames: samples };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [name, ticks] of cases) {
  const data = meshBuffers(plan(name));
  const bytes = encodeGlb(data, name);
  const { issues } = await validator.validateBytes(new Uint8Array(bytes));
  assert.deepEqual([issues.numErrors, issues.numWarnings], [0, 0]);
  references.set('/' + name + '.glb', bytes);
  const indices = Uint32Array.from(data.groups.flatMap(g => Array.from(g.indices)));
  references.set('/' + name + '.idx', Buffer.from(indices.buffer));
  for (let tick = 0; tick < ticks; tick++) {
    references.set('/' + name + tick, Buffer.from(reference(data, tick).buffer));
  }
  assets[name] = {
    ...(values.blender && data.skin && { armature: armature(name, bytes, data, ticks) }),
    bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    vertices: data.positions.length / 3, triangles: indices.length / 3, draws: data.groups.length,
    joints: data.skin?.joints.map(joint => joint.name) ?? [], errors: issues.numErrors, warnings: issues.numWarnings,
  };
}

const browser = await chromium.launch({ executablePath: values.chrome ?? process.env.RIFFGLASS_CHROME, headless: true });
try {
  const page = await browser.newPage();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://motion.test') return route.abort();
    const path = url.pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>' });
    const asset = references.get(path);
    if (asset) return route.fulfill({ contentType: 'application/octet-stream', body: asset });
    if (!/^\/(build|examples\/jsm)\/[\w./-]+\.js$/.test(path)) return route.abort();
    return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'node_modules/three', path)) });
  });
  await page.goto('http://motion.test/');
  const playback = await page.evaluate(async ({ cases, hz }) => {
    const { AnimationMixer, Vector3, REVISION } = await import('three');
    const { GLTFLoader } = await import('/examples/jsm/loaders/GLTFLoader.js');
    const read = path => fetch(path).then(r => r.arrayBuffer());
    const results = {};
    for (const [name, ticks] of cases) {
      const { scene, animations } = await new GLTFLoader().parseAsync(await read(name + '.glb'), '');
      const mixer = new AnimationMixer(scene);
      if (animations.length) mixer.clipAction(animations[0]).play();
      const parts = [];
      scene.traverse(node => { if (node.isMesh) parts.push(node); });
      const indices = new Uint32Array(await read(name + '.idx'));
      const groups = [];
      const count = parts[0].geometry.getAttribute('position').count;
      const seen = new Uint8Array(count);
      let corner = 0;
      for (const part of parts) {
        const vertices = [];
        for (const index of part.geometry.index.array) {
          if (index !== indices[corner++]) throw new Error('Triangle layout changed');
          if (!seen[index]) vertices.push(index);
          seen[index] = 1;
        }
        groups.push([part, vertices]);
      }
      if (corner !== indices.length || seen.includes(0)) throw new Error('Unmatched vertices');
      const point = new Vector3();
      const frames = [];
      for (let tick = 0; tick < ticks; tick++) {
        const xyz = new Float64Array(await read(name + tick));
        mixer.setTime(tick / hz);
        scene.updateMatrixWorld(true);
        let max = 0, squared = 0;
        for (const [part, vertices] of groups) for (const i of vertices) {
          part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld);
          const delta = Math.hypot(point.x - xyz[3 * i], point.y - xyz[3 * i + 1], point.z - xyz[3 * i + 2]) * 1000;
          max = Math.max(max, delta);
          squared += delta * delta;
        }
        frames.push({ tick, maxMm: max, rmsMm: Math.sqrt(squared / count) });
      }
      results[name] = {
        vertices: count, draws: parts.length,
        joints: parts[0].skeleton?.bones.map(bone => bone.name) ?? [],
        clips: animations.map(clip => clip.name), textured: parts.filter(p => p.material.map?.image).length,
        maxMm: Math.max(...frames.map(f => f.maxMm)), frames,
      };
    }
    return { revision: REVISION, results };
  }, { cases, hz });
  for (const [name, data] of Object.entries(assets)) {
    const model = playback.results[name];
    for (const field of ['vertices', 'draws', 'joints']) assert.deepEqual(model[field], data[field], name);
    assert.ok(model.textured > 0);
    assert.ok(Number.isFinite(model.maxMm));
  }
  for (const name of ['Jewel', 'Compact']) {
    const result = playback.results[name];
    assert.deepEqual(result.clips, ['hover']);
    assert.ok(result.maxMm < 0.01, name);
  }
  assert.ok(playback.results.Flower.maxMm <= 0.05);
  if (values.blender) assert.ok(assets.Jewel.armature.maxMm < 0.02);
  console.log(JSON.stringify({ browser: browser.version(), hz, assets, ...playback }, null, 2));
} finally {
  await browser.close();
}
