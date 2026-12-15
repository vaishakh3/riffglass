import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnimationMixer, LoopOnce, Matrix4, QuaternionKeyframeTrack, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { composeModel, openProject } from 'riffglass';
import { initializeProject } from '../../src/templates.mjs';
import { designs, extents } from '../authoring/portable/input.mjs';
import { hash, inspect } from '../authoring/portable/inspect.mjs';
import { bakeThree } from '../authoring/portable/bake.mjs';

const out = process.argv[2];
assert(out && process.argv.length === 3, 'Use node benchmarks/portable-subframes/run.mjs <new directory>');
const read = path => readFileSync(new URL(path, import.meta.url));
const proof = '../../docs/release/agent-proof/portable/';
const bench = '../authoring/portable/';
const study = JSON.parse(read(proof + 'results.json'));
const archived = JSON.parse(read(proof + 'blender.json'));
const controls = JSON.parse(read(proof + 'blender-24hz.json'));
const { sources } = study;
for (const [file, digest] of Object.entries(study.protocol)) assert.equal(hash(read(bench + file)), digest, file);
for (const [file, item] of Object.entries({ ...sources.adapters, ...sources.commonCode }))
  assert.equal(hash(read(bench + file)), item.sha256, file);
const files = ['run.mjs', 'readback.py', 'METHOD.md', '../../src/scene-glb.mjs', '../../src/api.mjs', '../../src/model-plan.mjs'];
const report = {
  protocol: 'portable-subframes/1', node: process.version, three: JSON.parse(read('../../node_modules/three/package.json')).version,
  validator: JSON.parse(read('../../node_modules/gltf-validator/package.json')).version,
  archiveCompiler: sources.shippedRiffglassPlanCompiler['../../../src/model-plan.mjs'].sha256,
  digests: Object.fromEntries(files.map(file => [file, hash(read(file))])), cases: [],
};
mkdirSync(out);
const folder = mkdtempSync(join(tmpdir(), 'turns-'));

// Match the archive's 24 Hz control exactly at n=1. Increase key density
// only in the last two views of this verified five-key Three.js GLB.
function bake(bytes, n) {
  const end = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, end)), binary = bytes.subarray(end + 8);
  const [clip] = doc.animations, [sampler] = clip.samplers;
  assert(clip.samplers.length === 1 && clip.channels.length === 1 && sampler.interpolation === 'LINEAR' &&
    clip.channels[0].target.path === 'rotation' && doc.nodes[clip.channels[0].target.node].name === 'product');
  const time = doc.accessors[sampler.input], rotation = doc.accessors[sampler.output];
  const a = doc.bufferViews[time.bufferView], b = doc.bufferViews[rotation.bufferView];
  assert(time.type === 'SCALAR' && rotation.type === 'VEC4');
  for (const accessor of [time, rotation]) {
    assert(accessor.count === 5 && accessor.componentType === 5126 && !accessor.byteOffset);
    accessor.count = 48 * n + 1;
  }
  assert(a.byteLength === 20 && b.byteLength === 80 && a.byteOffset + 20 === b.byteOffset &&
    b.byteOffset + 80 === binary.length && !a.byteStride && !b.byteStride);
  const values = view => Array.from({ length: view.byteLength / 4 }, (_, i) => binary.readFloatLE(view.byteOffset + 4 * i));
  const track = new QuaternionKeyframeTrack('product.quaternion', values(a), values(b));
  const interpolate = track.createInterpolant();
  a.byteLength = time.count * 4;
  b.byteOffset = a.byteOffset + a.byteLength;
  b.byteLength = time.count * 16;
  const data = Buffer.alloc(b.byteOffset + b.byteLength);
  binary.copy(data, 0, 0, a.byteOffset);
  for (let i = 0; i < time.count; i++) {
    const t = i / (24 * n);
    data.writeFloatLE(t, a.byteOffset + i * 4);
    interpolate.evaluate(t).forEach((v, j) => data.writeFloatLE(v, b.byteOffset + i * 16 + j * 4));
  }
  doc.buffers[0].byteLength = data.length;
  const json = Buffer.from(JSON.stringify(doc));
  const padding = Buffer.alloc((4 - json.length % 4) % 4, 32);
  const header = Buffer.from(bytes.subarray(0, 20));
  const chunk = Buffer.from(bytes.subarray(end, end + 8));
  header.writeUInt32LE(28 + json.length + padding.length + data.length, 8);
  header.writeUInt32LE(json.length + padding.length, 12);
  chunk.writeUInt32LE(data.length);
  return Buffer.concat([header, json, padding, chunk, data]);
}


function layout(bytes) {
  const end = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, end)), binary = bytes.subarray(end + 8);
  const [clip] = doc.animations, [sampler] = clip.samplers;
  assert.equal(clip.samplers.length, 1);
  const [time, rotation] = [sampler.input, sampler.output].map(i => doc.accessors[i]);
  assert.equal(time.count, rotation.count);
  const a = doc.bufferViews[time.bufferView], b = doc.bufferViews[rotation.bufferView];
  assert.equal(a.byteLength + b.byteLength, time.count * 20);
  const start = Math.min(a.byteOffset, b.byteOffset);
  assert.equal(start + time.count * 20, binary.length);
  return { keys: time.count, payload: 20 * time.count, data: hash(binary.subarray(0, start)) };
}

async function replay(bytes, hold) {
  const { scene, animations: [clip] } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  mixer.setTime(0);
  scene.updateMatrixWorld(true);
  const vertices = [];
  scene.traverse(node => {
    if (!node.isMesh) return;
    const { index, attributes } = node.geometry;
    const used = index ? new Set(index.array) : Array.from({ length: attributes.position.count }, (_, i) => i);
    for (const i of used) {
      const local = new Vector3().fromBufferAttribute(attributes.position, i);
      vertices.push({ node, local, rest: local.clone().applyMatrix4(node.matrixWorld) });
    }
  });
  assert(vertices.length);
  const groups = { displayed: [0, 0], interior: [0, 0], tail: [0, 0] };
  const turn = new Matrix4(), actual = new Vector3(), expected = new Vector3();
  for (let i = 0; i <= 48 * 16; i++) {
    const frame = i / 16;
    mixer.setTime(frame / 24);
    scene.updateMatrixWorld(true);
    turn.makeRotationY(2 * Math.PI * (hold ? Math.min(frame, 47) : frame) / 48);
    const stats = frame > 47 ? groups.tail : i % 16 ? groups.interior : groups.displayed;
    for (const { node, local, rest } of vertices) {
      const mm = actual.copy(local).applyMatrix4(node.matrixWorld).distanceTo(expected.copy(rest).applyMatrix4(turn)) * 1000;
      assert(Number.isFinite(mm));
      if (mm > stats[0]) { stats[0] = mm; stats[1] = frame; }
    }
  }
  return groups;
}

async function one(design, variant) {
  const id = design.id + '-' + variant;
  const input = variant === 'initial' ? design.input : design.edited;
  assert.equal(hash(JSON.stringify(input)), sources.payloads[design.id][variant].sha256);
  const parts = Object.fromEntries(input.parts.map(p => [p.id, { color: p.color, bounds: extents(p) }]));
  const item = { id, parts, parents: {}, rows: [] };
  const originals = {};
  for (const engine of ['riffglass', 'three', 'blender']) {
    const name = ['1', design.id, engine, variant].join('-');
    const frozen = study.trials.find(t => t.path === name);
    const blender = archived.trials.find(t => t.name === name);
    const original = read(proof + name + '/turn.glb');
    const rest = read(proof + name + '/model.glb');
    assert.equal(hash(rest), frozen.rest.sha256);
    assert.equal(hash(original), frozen.turn.sha256);
    assert.deepEqual({ model: hash(rest), turn: hash(original) }, blender.digests);
    originals[engine] = { original, rest, frozen };
    item.parents[engine] = { path: name, motion: hash(original), model: hash(rest), blender: blender.turn };
  }
  const { riffglass, three, blender } = originals;
  const source = composeModel(input);
  item.source = hash(source);
  assert.equal(item.source, riffglass.frozen.generated.sha256);
  writeFileSync(join(folder, 'main.rg'), source);
  const sdk = openProject(folder);
  assert.deepEqual(sdk.modelGlb('Model'), riffglass.rest);
  const film = sdk.film('Film');
  assert.deepEqual(film.animationGlb(0, 48, 320, 180), riffglass.original);
  const control = controls.trials.find(t => t.name === three.frozen.path);
  const baked = bakeThree(three.original);
  assert.equal(hash(baked), control.baked.sha256);
  item.parents.three.baked = { sha256: hash(baked), blender: control.turn };

  async function sample(family, parent, n, bytes, reference) {
    const { original, frozen } = parent;
    const layoutInfo = layout(bytes);
    assert.equal(layoutInfo.data, layout(original).data);
    const checked = await inspect(bytes, input, true);
    for (const key of ['geometry', 'surface', 'triangles']) assert.equal(checked[key], frozen.turn[key]);
    if (reference) assert.equal(checked.sha256, reference);
    const file = id + '-' + family + n + '.glb';
    writeFileSync(join(out, file), bytes, { flag: 'wx' });
    const hold = family === 'riffglass';
    const extra = await replay(bytes, hold);
    item.rows.push({ file, family, n, hold, sha256: checked.sha256, bytes: bytes.length, ...layoutInfo,
      triangles: checked.triangles, warnings: checked.warnings, angularTrack: checked.motion.sha256,
      threeOriginalMm: checked.motion.maxVertexErrorMetres * 1000, three: extra });
  }
  await sample('sparse', three, 0, three.original, three.frozen.turn.sha256);
  await sample('blender', blender, 1, blender.original, blender.frozen.turn.sha256);
  for (const n of [1, 2, 4, 8]) {
    await sample('riffglass', riffglass, n, film.animationGlb({ width: 320, height: 180, range: [0, 48], subdivisions: n }),
      n === 1 ? riffglass.frozen.turn.sha256 : undefined);
    await sample('three', three, n, bake(three.original, n), n === 1 ? hash(baked) : undefined);
  }
  return item;
}

try {
  initializeProject(folder, 'asset');
  for (const task of designs()) for (const variant of ['initial', 'revised']) {
    const item = await one(task, variant);
    report.cases.push(item);
    console.log(item.id, item.rows.length);
  }
  assert.equal(report.cases.length, 6);
  for (let i = 0; i < report.cases.length; i += 2) {
    const a = report.cases[i], b = report.cases[i + 1];
    assert.deepEqual(a.rows.map(row => row.angularTrack), b.rows.map(row => row.angularTrack));
  }
  writeFileSync(join(out, 'three.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
} finally {
  rmSync(folder, { recursive: true, force: true });
  console.log('Peak KiB', process.resourceUsage().maxRSS);
}
