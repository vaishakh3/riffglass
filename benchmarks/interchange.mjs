// Compare the two layouts of the same authored model. No frame-rate claim.
// A Blender pass also edits the dial and re-exports the assets with custom properties.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { AnimationMixer, Box3, REVISION, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { composeModel, openProject, version } from 'riffglass';
import { importGlb } from '../src/gltf-import.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { pngPixels } from '../src/png-input.mjs';
import { initializeProject } from '../src/templates.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

const { values: options } = parseArgs({ options: { crown: { type: 'boolean' }, out: { type: 'string' }, 'three-only': { type: 'boolean' } } });
const path = file => fileURLToPath(new URL(file, import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => readFileSync(path(file), 'utf8');
const output = { riffglass: version, node: process.version, three: REVISION, validator: validator.version(), cases: [] };
const folder = mkdtempSync(join(tmpdir(), 'riffglass-interchange-'));

// Node has no ImageBitmap. Supply decoded RGBA pixels for these embedded
// PNGs only, leaving glTF parsing, animation and geometry to GLTFLoader.
globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async blob => {
  const bytes = Buffer.from(await blob.arrayBuffer());
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  const data = pngPixels(bytes, width, height);
  assert.ok(data);
  return { width, height, data };
};

function projectFor(name, source) {
  const root = join(folder, name);
  initializeProject(root, 'asset');
  if (source) writeFileSync(join(root, 'main.rg'), source);
  return openProject(root);
}

function groups(scene) {
  const parts = new Map();
  let objects = 0, tight = 0, slots = 0;
  const point = new Vector3();
  scene.traverse(node => {
    if (node.userData.riffglassPart) objects++;
    if (!node.isMesh) return;
    const { geometry, material } = node;
    const id = material.userData.riffglassPart;
    assert.ok(id && geometry.userData.riffglassPart === id);
    for (const map of [material.map, material.normalMap]) if (map) assert.ok(map.image?.data?.length);
    if (!parts.has(id)) parts.set(id, { draws: [], actual: new Box3(), declared: new Box3() });
    const entry = parts.get(id);
    entry.draws.push(node);
    slots++;
    entry.declared.union(geometry.boundingBox);
    const { index, attributes } = geometry;
    for (let i = 0; i < index.count; i++) entry.actual.expandByPoint(point.fromBufferAttribute(attributes.position, index.getX(i)));
  });
  for (const { actual, declared } of parts.values()) {
    if (actual.min.distanceTo(declared.min) < 1e-7 && actual.max.distanceTo(declared.max) < 1e-7) tight++;
  }
  return { parts, objects, tight, slots };
}

async function inspect(project, name, editable) {
  const bytes = project.modelGlb(name, { editable });
  writeFileSync(join(folder, name + (editable ? '-editable' : '') + '.glb'), bytes);
  const { issues, info } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const { parts, objects, tight, slots } = groups(scene);
  const mixer = new AnimationMixer(scene);
  for (const animation of animations) mixer.clipAction(animation).play();
  const counts = { bytes: bytes.length, sha256: hash(bytes), errors: issues.numErrors, warnings: issues.numWarnings,
    triangles: info.totalTriangleCount, draws: slots, partNodes: objects,
    ...(!animations.length && { tightPartBounds: tight }), clips: animations.map(a => a.name) };
  return { counts, parts, pose(t) { mixer.setTime(t); scene.updateMatrixWorld(true); } };
}

async function compare(project, name, frames) {
  const base = await inspect(project, name, false);
  const edit = await inspect(project, name, true);
  const keys = [...base.parts.keys()].sort();
  assert.deepEqual([...edit.parts.keys()].sort(), keys);
  assert.equal(edit.counts.partNodes, keys.length);
  if (!base.counts.clips.length) assert.equal(edit.counts.tightPartBounds, keys.length);
  for (const field of ['triangles', 'draws', 'clips']) assert.deepEqual(edit.counts[field], base.counts[field]);
  let worst = 0, samples = 0, movement = 0;
  let start;
  const a = new Vector3(), b = new Vector3();
  for (const frame of frames) {
    base.pose(frame / 100);
    edit.pose(frame / 100);
    const pose = [];
    for (const [key, { draws }] of base.parts) {
      const split = edit.parts.get(key).draws;
      assert.equal(draws.length, split.length);
      for (const [i, before] of draws.entries()) {
        const after = split[i];
        const left = before.geometry.index, right = after.geometry.index;
        assert.equal(left.count, right.count);
        assert.deepEqual(before.material.color, after.material.color);
        assert.equal(before.material.metalness, after.material.metalness);
        assert.equal(before.material.roughness, after.material.roughness);
        for (let j = 0; j < left.count; j++) {
          before.getVertexPosition(left.getX(j), a).applyMatrix4(before.matrixWorld);
          after.getVertexPosition(right.getX(j), b).applyMatrix4(after.matrixWorld);
          worst = Math.max(worst, a.distanceTo(b));
          if (frames.length > 1) {
            if (start) movement = Math.max(movement, Math.hypot(a.x - start[pose.length],
              a.y - start[pose.length + 1], a.z - start[pose.length + 2]));
            pose.push(a.x, a.y, a.z);
          }
          samples++;
        }
      }
    }
    start ??= pose;
  }
  assert.ok(worst < 1e-6, `${name} moved ${worst} metres`);
  if (frames.length > 1) assert.ok(movement > 0.01, name + ' failed to animate');
  return { name, keys, framesAt100Hz: frames, standard: base.counts, editable: edit.counts,
    three: { indexedCornerSamples: samples, maxDistanceMetres: worst, motionFromFirstMetres: movement } };
}

function returnedMesh(bytes) {
  const parts = importGlb(bytes, undefined, image => decodeStill(image, 512), textureFromPixels);
  const ids = [...new Set(parts.map(p => p.key))].sort();
  const clips = [...new Set(parts.flatMap(p => [...p.skin?.clips ?? [], ...p.shapeClips ?? []].map(c => c.name)))];
  const counts = {
    triangles: parts.reduce((sum, p) => sum + p.polygons.length, 0), ids: ids.length, clips,
    joints: parts[0].skin?.joints.length ?? 0, shapes: parts[0].shapes?.map(s => s.name) ?? [],
    paintMaps: new Set(parts.flatMap(p => p.texture ? [p.texture.id] : [])).size,
  };
  const bounds = new Map(ids.map(id => [id, new Box3()]));
  const vector = new Vector3();
  for (const part of parts) for (const polygon of part.polygons) {
    for (const xyz of polygon) bounds.get(part.key).expandByPoint(vector.fromArray(xyz));
  }
  return { ids, counts, bounds };
}

async function blender() {
  writeFileSync(join(folder, 'cases.json'), JSON.stringify(output.cases));
  const args = [path('./interchange-blender.py'), '--', folder];
  const python = process.env.RIFFGLASS_BLENDER;
  const child = spawnSync(python ?? 'blender', python ? args :
    ['--factory-startup', '--background', '--threads', '1', '--python-exit-code', '1', '--python', ...args],
  { encoding: 'utf8', timeout: 240_000 });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, child.stderr + child.stdout.slice(-2500));
  const report = JSON.parse(readFileSync(join(folder, 'blender.json')));
  output.blender = report.version;
  for (const item of output.cases) {
    const file = join(folder, item.name + '-back.glb');
    const back = readFileSync(file);
    const { issues } = await validator.validateBytes(back);
    assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
    const sent = returnedMesh(readFileSync(join(folder, item.name + '-editable.glb')));
    const returned = returnedMesh(back);
    assert.deepEqual(returned.ids, item.keys);
    assert.deepEqual(returned.counts, sent.counts);
    assert.equal(returned.counts.triangles, item.standard.triangles);
    assert.deepEqual(returned.counts.clips, item.standard.clips);
    item.blender = report.results[item.name];
    item.reimport = { ...returned.counts, errors: issues.numErrors, warnings: issues.numWarnings,
      warningCodes: [...new Set(issues.messages.filter(m => m.severity === 1).map(m => m.code))] };
    let worst = 0;
    for (const key of returned.ids) {
      const a = sent.bounds.get(key), b = returned.bounds.get(key);
      if (item.name === 'Model' && key === 'dial') {
        item.reimport.dialShiftMetres = b.getCenter(new Vector3()).x - a.getCenter(new Vector3()).x;
        a.translate(new Vector3(0.05, 0, 0));
      }
      worst = Math.max(worst, a.min.distanceTo(b.min), a.max.distanceTo(b.max));
    }
    assert.ok(worst < 1e-6, `${item.name} bind bounds moved ${worst} metres`);
    item.reimport.maxExpectedBoundsErrorMetres = worst;
  }
}

try {
  if (options.crown) {
    const crown = projectFor('flower', read('../docs/examples/crown.rg'));
    output.cases.push(await compare(crown, 'Crown', [0, 53, 105, 158, 209]));
  } else {
    const radio = projectFor('radio', composeModel(JSON.parse(read('../docs/examples/radio.json'))));
    const bridge = projectFor('bridge');
    const chime = projectFor('chime', read('./interchange-chime.rg'));
    const bird = openProject(path('../docs/examples/counterlight'));
    output.cases.push(await compare(radio, 'Model', [0]));
    output.cases.push(await compare(bridge, 'CreekCrossing', [0]));
    output.cases.push(await compare(chime, 'Chime', [0, 18, 50, 74, 99]));
    output.cases.push(await compare(bird, 'Jewel', [0, 3, 8, 15, 26]));
  }
  if (!options['three-only']) await blender();
  const json = JSON.stringify(output, null, 2) + '\n';
  if (options.out) writeFileSync(options.out, json);
  else process.stdout.write(json);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
