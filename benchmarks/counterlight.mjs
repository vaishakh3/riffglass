// A full wingbeat at 160 Hz. The authored 40 Hz angles are linear, while
// glTF uses shortest-arc quaternion interpolation. Compare every indexed
// position in model space, including the vertices between authored poses.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import validator from 'gltf-validator';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { core, loadProject } from '../src/project.mjs';
import { skinPoint } from '../src/skeleton.mjs';

const { values } = parseArgs({ options: { chrome: { type: 'string' } } });
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const project = loadProject(join(root, 'docs/examples/counterlight'));
const plan = name => project.plan(project.target(name)).value;
const film = core.timeline(plan('Counterlight'));
const references = new Map();
const assets = {};
const hz = 160;
const cases = [['Jewel', 49], ['Flower', 1]];

function reference({ positions, weights, joints }, tick) {
  if (!joints) return Float64Array.from(positions);
  const pose = film.sample(core.fraction(BigInt(tick), BigInt(hz))).objects.find(o => o.id === 'glint').actor.pose;
  const xyz = new Float64Array(positions.length);
  for (let index = 0; index < positions.length / 3; index++) {
    const influence = [];
    for (let slot = index * 4; slot < index * 4 + 4; slot++) {
      if (weights[slot]) influence.push([joints[slot], weights[slot]]);
    }
    xyz.set(skinPoint(positions.subarray(3 * index, 3 * index + 3), influence, pose.transforms), 3 * index);
  }
  return xyz;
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
  assert.deepEqual(playback.results.Jewel.clips, ['hover']);
  console.log(JSON.stringify({ browser: browser.version(), hz, assets, ...playback }, null, 2));
} finally {
  await browser.close();
}
