import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Vector3 } from 'three';
import { assetFiles, encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { core } from '../src/project.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

function model(expression, bytes) {
  const { declarations } = compile('model.rg', () => `
    ${bytes ? 'input original: Mesh = meshFile("input.glb")' : ''}
    const Output = ${expression}
  `);
  const readMesh = () => importGlb(bytes, undefined, data => decodeStill(data, 512), textureFromPixels);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readMesh }).evaluate('model.rg#Output');
}
const documentOf = bytes => JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
async function valid(bytes) {
  const { issues } = await validator.validateBytes(Uint8Array.from(bytes));
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  return documentOf(bytes);
}
const encode = mesh => encodeGlb(meshBuffers(mesh), 'Model');
const shape = 'roundedBox(1.4m, 1.1m, 2.1m, 0.23m, 6).smooth().at(-0.42m, 1.2m, 0.18m)';

test('the same vertex rows decode with bounded displacement and normalized directions in Three.js', async () => {
  const plain = model(shape), reference = meshBuffers(plain);
  assert.equal(documentOf(encode(plain)).extensionsRequired, undefined);
  for (const bits of [8, 16]) {
    const mesh = model(shape + `.quantized(normalBits = ${bits})`);
    const { mesh: bytes, description } = assetFiles(mesh, 'Model');
    assert.ok(bytes.length < encode(plain).length);
    const doc = await valid(bytes);
    assert.deepEqual(doc.extensionsRequired, ['KHR_mesh_quantization']);
    assert.ok(doc.extensionsUsed.includes('KHR_mesh_quantization'));
    const { attributes } = doc.meshes[0].primitives[0];
    for (const [id, type, stride] of [[attributes.POSITION, 5122, 8], [attributes.NORMAL, bits === 8 ? 5120 : 5122, bits / 2]]) {
      const a = doc.accessors[id];
      assert.equal(a.type, 'VEC3');
      assert.equal(a.componentType, type);
      assert.equal(a.normalized, true);
      assert.equal(doc.bufferViews[a.bufferView].byteStride, stride);
    }
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
    scene.updateMatrixWorld();
    const node = scene.children[0], { position, normal } = node.geometry.attributes;
    assert.equal(position.count * 3, reference.positions.length);
    let worst = 0;
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
      const d = p.distanceTo(new Vector3().fromArray(reference.positions, i * 3));
      worst = Math.max(worst, d);
      const n = new Vector3().fromBufferAttribute(normal, i).normalize();
      const angle = n.angleTo(new Vector3().fromArray(reference.normals, i * 3));
      assert.ok(angle < (bits === 8 ? 0.008 : 0.00003), String(angle));
    }
    assert.ok(worst > 0 && worst < 0.0001);
    assert.ok(Math.abs(worst - description.quantization.maxPositionError) < 1e-12);
    const restored = meshBuffers(model('original', bytes));
    const a = reference.groups[0].indices, b = restored.groups[0].indices;
    assert.equal(b.length, a.length);
    for (let i = 0; i < a.length; i++) {
      const expected = new Vector3().fromArray(reference.positions, a[i] * 3);
      const actual = new Vector3().fromArray(restored.positions, b[i] * 3);
      assert.ok(actual.distanceTo(expected) <= 0.0001);
    }
  }
});

test('position packing falls back for a strict tolerance, collapsed details or an unmarked part', () => {
  const tiny = 'merge([box(280m, 1m, 1m), box(0.001m, 0.001m, 0.001m).at(0m, 1m, 0m)])';
  const triangleList = parts => meshBuffers(parts).groups.reduce((sum, group) => sum + group.indices.length, 0);
  for (const source of [shape + '.quantized(0.0000001m)', tiny + '.quantized(0.02m)']) {
    const original = model(source);
    const data = meshBuffers(original);
    assert.equal(data.quantization.positionBits, 32);
    assert.equal(data.quantization.maxPositionError, 0);
    const bytes = encode(original), doc = documentOf(bytes);
    assert.equal(doc.accessors[doc.meshes[0].primitives[0].attributes.POSITION].componentType, 5126);
    assert.equal(triangleList(original), triangleList(model('original', bytes)));
  }
  const both = meshBuffers(model('merge([sphere(0.21m).quantized(0.00002m, 8), box(1m,1m,1m).quantized(0.002m, 16)])'));
  assert.equal(both.quantization.normalBits, 16);
  assert.equal(both.quantization.tolerance, 0.00002);
  assert.equal(meshBuffers(model('merge([box(1m,1m,1m).quantized(), sphere(0.2m)])')).quantization, undefined);
  for (const args of ['0m', '1.2m', '0.05m, 12']) assert.throws(() => model(shape + `.quantized(${args})`), { code: 'RG302' });
});

test('normalized UVs, repeated UVs, authored tangents and vertex paint share a valid textured GLB', async () => {
  const texture = textureFromPixels(4, 4, Buffer.from(Array.from({ length: 16 }, () => [128, 128, 255, 255]).flat()));
  const [quad] = model('sheet(1m, 1m, 1, 1).vertexColors().material(0.1, 0.43).quantized()');
  const part = { ...quad, texture, normalMap: texture, normalScale: 1, repeat: [3, 2],
    tangents: [Array(4).fill([1, 0, 0, -1])], uvs1: quad.uvs,
    placements: { normalMap: { set: 1, shift: [0, 0, 0, 1, 1], wrap: false } } };
  const bytes = encode([part]), doc = await valid(bytes);
  const { attributes } = doc.meshes[0].primitives[0];
  const get = key => doc.accessors[attributes[key]];
  assert.equal(get('TANGENT').componentType, 5120);
  assert.equal(get('TEXCOORD_0').componentType, 5126);
  assert.equal(get('TEXCOORD_1').componentType, 5123);
  assert.equal(get('COLOR_0').componentType, 5123);
  const [restored] = model('original', bytes);
  assert.equal(restored.tangents[0][0][3], -1);
  assert.ok(restored.uvs1 && restored.colors);
  assert.ok(restored.uvs.flat(2).includes(3));
});

test('signed quantized attributes require the extension and normalized direction vectors', () => {
  const bytes = encode(model(shape + '.quantized()'));
  function change(edit) {
    const doc = documentOf(bytes);
    edit(doc, doc.meshes[0].primitives[0].attributes);
    const output = Buffer.from(bytes);
    const text = JSON.stringify(doc), length = bytes.readUInt32LE(12);
    assert.ok(Buffer.byteLength(text) <= length);
    output.fill(32, 20, 20 + length);
    output.write(text, 20);
    return output;
  }
  assert.throws(() => importGlb(change(doc => { delete doc.extensionsUsed; delete doc.extensionsRequired; })), /unsupported layout/);
  assert.throws(() => importGlb(change((doc, attr) => { delete doc.accessors[attr.NORMAL].normalized; })), /normalized signed/);
  assert.throws(() => importGlb(change((doc, attr) => { doc.bufferViews[doc.accessors[attr.POSITION].bufferView].byteStride = 3; })), /outside/);
});
