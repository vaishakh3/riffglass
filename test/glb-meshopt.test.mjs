import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { glbLimit, glbTriangleLimit, importGlb } from '../src/gltf-import.mjs';
import { unpackMeshopt } from '../src/meshopt.mjs';
import { loadProject, version } from '../src/project.mjs';
await MeshoptEncoder.ready;

const ext = 'EXT_meshopt_compression', khr = 'KHR_meshopt_compression';
const read = bytes => importGlb(bytes, undefined, undefined, undefined, undefined, { unpackMeshopt });
const word = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };

// Encode real streams every run. A trailing six-byte triangle list before
// the translations exercises alignment when repacking decoded views.
function model(edit = () => {}, { fallback = false, sequence = false, instances = false, codec = ext } = {}) {
  const views = [], chunks = [], copies = [], accessors = [];
  let length = 0, reserved = 0;
  function add(data, mode, type, extra, filter) {
    const plain = Buffer.from(data.buffer), count = data.length / (type === 'VEC3' ? 3 : 1);
    const byteStride = plain.length / count;
    const values = filter ? MeshoptEncoder.encodeFilterExp(data, count, byteStride, 20) : plain;
    const bytes = MeshoptEncoder.encodeGltfBuffer(values, count, byteStride, mode, codec === khr ? 1 : 0);
    const stream = { buffer: 0, byteOffset: length, byteLength: bytes.length, byteStride, count, mode, filter };
    const view = { buffer: fallback ? 0 : 1, byteOffset: reserved, byteLength: plain.length, extensions: { [codec]: stream } };
    const padding = Buffer.alloc((-plain.length) & 3);
    const bufferView = views.push(view) - 1;
    chunks.push(bytes);
    length += bytes.length;
    copies.push(plain, padding);
    reserved += plain.length + padding.length;
    return accessors.push({ bufferView, type, count, componentType: 5126, ...extra }) - 1;
  }
  const attributes = { POSITION: add(new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0]), 'ATTRIBUTES', 'VEC3',
    { min: [0, 0, 0], max: [2, 3, 0] }, 'EXPONENTIAL') };
  const indices = add(new Uint16Array([0, 1, 2]), sequence ? 'INDICES' : 'TRIANGLES', 'SCALAR', { componentType: 5123 });
  const node = { mesh: 0 }, extensionsRequired = fallback ? [] : [codec], extensionsUsed = [codec];
  if (instances) {
    const other = 'EXT_mesh_gpu_instancing';
    const TRANSLATION = add(new Float32Array([0, 0, 0, 4, 0, 0]), 'ATTRIBUTES', 'VEC3');
    node.extensions = { [other]: { attributes: { TRANSLATION } } };
    extensionsRequired.push(other);
    extensionsUsed.push(other);
  }
  const buffers = [{ byteLength: length }];
  if (fallback) {
    for (const view of views) view.extensions[codec].byteOffset += reserved;
    chunks.unshift(...copies);
    buffers[0].byteLength += reserved;
  } else {
    buffers.push({ byteLength: reserved, extensions: { [codec]: { fallback: true } } });
  }
  const doc = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [node],
    meshes: [{ primitives: [{ attributes, indices }] }], extensionsRequired, extensionsUsed, accessors, buffers, bufferViews: views };
  const bin = Buffer.concat(chunks);
  edit(doc, views[0].extensions[codec], views[1].extensions[codec], bin);
  const json = Buffer.from(JSON.stringify(doc)), pad = Buffer.alloc((-json.length) & 3, 32);
  const size = json.length + pad.length, end = Buffer.alloc((-bin.length) & 3);
  return Buffer.concat([Buffer.from('glTF'), word(2), word(28 + size + bin.length + end.length),
    word(size), Buffer.from('JSON'), json, pad, word(bin.length + end.length), Buffer.from('BIN\0'), bin, end]);
}

test('meshFile decodes meshopt on Node and re-exports plain geometry matching GLTFLoader', async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-meshopt-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, entry: 'main.rg' }));
  writeFileSync(join(root, 'riffglass.lock.json'), JSON.stringify({ format: 1, toolchain: version, dependencies: [] }));
  writeFileSync(join(root, 'main.rg'), 'input prop: Mesh = meshFile("prop.glb")\nconst Sign = prop\nexport Sign to "sign.glb"\n');
  const bytes = model(undefined, { codec: khr });
  writeFileSync(join(root, 'prop.glb'), bytes);
  const project = loadProject(root);
  const result = meshBuffers(project.plan(project.target('Sign')).value);
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(Uint8Array.from(bytes).buffer, '');
  const { index, attributes } = scene.children[0].geometry;
  assert.deepEqual([...result.positions], [...attributes.position.array]);
  assert.deepEqual([...result.groups[0].indices], [...index.array]);
  const output = Buffer.from(encodeGlb(result, 'sign'));
  assert.ok(!output.includes(ext));
  assert.equal(importGlb(output)[0].polygons.length, 1);
  assert.throws(() => importGlb(bytes), { code: 'RG443', message: /KHR_meshopt_compression/ });
  writeFileSync(join(root, 'prop.glb'), model((doc, stream) => { stream.count--; }));
  assert.throws(() => project.plan(project.target('Sign')), error => error.code === 'RG443' && error.location.file === 'main.rg');
});

test('embedded fallback, sequences, repeated imports and instancing keep the same geometry', () => {
  for (const instances of [true, false]) {
    const bytes = model(undefined, { fallback: true, instances });
    const expected = importGlb(bytes);
    assert.deepEqual(read(bytes), expected);
    const compressed = model(undefined, { sequence: true, instances });
    const snapshot = Buffer.from(compressed);
    assert.deepEqual(read(compressed), expected);
    assert.deepEqual(read(compressed), expected);
    assert.deepEqual(read(model(undefined, { instances, codec: khr })), expected);
    assert.deepEqual(compressed, snapshot);
    assert.equal(expected[0].polygons.length, instances ? 2 : 1);
  }
});

test('attribute filters decode real packed normals, rotations and KHR colors', () => {
  const axes = new Float32Array([0, 0, 1, 1, -1, 0, 0, 1]);
  const q = new Float32Array([0, 0, 0, 1, 0, 0, 1, 0]);
  const paint = new Float32Array([0, 0, 0, 1, 1, 1, 1, 1]);
  for (const [filter, data, expected] of [
    ['OCTAHEDRAL', MeshoptEncoder.encodeFilterOct(axes, 2, 4, 8), new Int8Array(axes.map(n => n * 127))],
    ['QUATERNION', MeshoptEncoder.encodeFilterQuat(q, 2, 8, 12), new Int16Array(q.map(n => n * 32767))],
    ['COLOR', MeshoptEncoder.encodeFilterColor(paint, 2, 4, 8), new Uint8Array(paint.map(n => n * 255))],
  ]) {
    const name = filter === 'COLOR' ? khr : ext, byteStride = data.length / 2;
    const bytes = Buffer.from(MeshoptEncoder.encodeGltfBuffer(data, 2, byteStride, 'ATTRIBUTES', name === khr ? 1 : 0));
    const stream = { filter, mode: 'ATTRIBUTES', buffer: 0, count: 2, byteStride, byteLength: bytes.length };
    const view = { buffer: 1, byteLength: data.length, extensions: { [name]: stream } };
    const doc = { extensionsRequired: [name], extensionsUsed: [name], bufferViews: [view],
      buffers: [{ byteLength: bytes.length }, { byteLength: data.length }] };
    const decoded = unpackMeshopt(doc, bytes, glbLimit, 3 * glbTriangleLimit, assert.fail);
    assert.deepEqual(decoded.subarray(view.byteOffset), Buffer.from(expected.buffer), filter);
  }
});

test('meshopt validates source, destination, codec, version and layout before expanding', () => {
  for (const edit of [
    doc => { doc.buffers[0].byteLength--; },
    doc => { doc.buffers[1].byteLength = 39; },
    doc => { doc.buffers[1].uri = 'never-read.bin'; },
    doc => { doc.buffers[0].extensions = doc.buffers[1].extensions; },
    doc => { doc.buffers[1].extensions[khr] = { fallback: true }; },
    doc => { doc.extensionsRequired = []; },
    doc => { doc.extensionsUsed = []; },
    doc => { doc.bufferViews[0].byteStride = 8; },
    doc => { doc.bufferViews[0].byteLength = 35; },
    doc => { doc.bufferViews[0].byteOffset = -1; },
    doc => { doc.bufferViews[0].byteOffset = 1; },
    doc => { doc.bufferViews[1].byteOffset = null; },
    doc => { doc.bufferViews[0].extensions[khr] = {}; },
    doc => { doc.bufferViews[0].extensions[ext] = null; },
    doc => { doc.bufferViews[1].extensions = {}; },
    doc => { doc.bufferViews.push({ buffer: 0, byteOffset: doc.buffers[0].byteLength, byteLength: 4 }); },
    doc => { doc.accessors[0].byteOffset = -4; },
    doc => { doc.accessors[0].byteOffset = null; },
    (doc, a) => { a.mode = 'constructor'; },
    (doc, a) => { a.filter = 'COLOR'; },
    (doc, a) => { a.filter = 'OCTAHEDRAL'; },
    (doc, a) => { a.filter = 'QUATERNION'; },
    (doc, a) => { a.byteOffset = Number.MAX_SAFE_INTEGER; },
    (doc, a) => { a.buffer = 1; },
    (doc, a) => { a.byteLength = 1; },
    (doc, a) => { a.byteLength = 0; },
    (doc, a) => { a.byteStride = 6; },
    (doc, a) => { a.count = -1; },
    (doc, a) => { a.count = 1.5; },
    (doc, a) => { a.count = '3'; },
    (doc, a) => { a.count = 0; },
    (doc, a) => { a.count = 3 * glbTriangleLimit + 1; },
    (doc, a, b) => { b.byteStride = 1; },
    (doc, a, b) => { b.filter = 'EXPONENTIAL'; },
    (doc, a, b) => { b.byteLength++; },
    (doc, a, b) => { b.count = 2; doc.bufferViews[1].byteLength = 4; },
    (doc, a, b, bytes) => { bytes[0] = 0xa1; },
    (doc, a, b, bytes) => { bytes[b.byteOffset] = 0xe0; },
    (doc, a, b, bytes) => { bytes[bytes.length - 1] = 3; },
  ]) assert.throws(() => read(model(edit)), { code: 'RG443' }, String(edit));
  const bad = model((doc, a) => { a.byteLength--; }, { fallback: true });
  assert.throws(() => read(bad), { code: 'RG443', message: /damaged compressed stream/ });
  assert.equal(importGlb(bad).length, 1);
  // A damaged plain fallback cannot silently replace the compressed data.
  const different = model((doc, a, b, bytes) => bytes.writeFloatLE(5, 12), { fallback: true });
  assert.deepEqual(read(different), read(model()));
  assert.notDeepEqual(importGlb(different), read(different));
});

test('expansion charges compressed aliases, aligned decoded ranges and tiny views separately', () => {
  for (const [size, repeats, source] of [[12, 4097, 0], [12, 257, 65536], [12 * glbTriangleLimit, 22, 0]]) {
    const doc = { extensionsRequired: [ext], extensionsUsed: [ext] };
    const stream = { buffer: 0, mode: 'ATTRIBUTES', byteLength: source || 4, count: size / 12, byteStride: 12 };
    const view = { buffer: 1, byteLength: size, extensions: { [ext]: stream } };
    const bin = Buffer.alloc(stream.byteLength, 0xa0);
    doc.buffers = [{ byteLength: bin.length }, { byteLength: size }];
    doc.bufferViews = Array(repeats).fill(view);
    assert.throws(() => unpackMeshopt(doc, bin, glbLimit, 3 * glbTriangleLimit, assert.fail), /budget exceeded/);
  }
});
