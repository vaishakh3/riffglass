import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix3, Matrix4, REVISION, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { glbTriangleLimit, importGlb } from '../src/gltf-import.mjs';
import { core } from '../src/project.mjs';

const extension = 'EXT_mesh_gpu_instancing';
const close = (a, b, eps = 1e-5) => assert.ok(a.every((n, i) => Math.abs(n - b[i]) < eps), a + ' vs ' + b);
const angle = Math.PI / 9;

// Shared geometry, two surfaces, nested nonuniform parent, and one regular
// child of the batch using the very same mesh. T/S share an interleaved view.
function file(edit = () => {}) {
  const views = [], accessors = [], chunks = [];
  let length = 0;
  function view(data, byteStride) {
    const bytes = Buffer.from(data.buffer), padding = Buffer.alloc((-bytes.length) & 3);
    const id = views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, byteStride }) - 1;
    length += bytes.length + padding.length;
    chunks.push(bytes, padding);
    return id;
  }
  const add = (bufferView, type, count, extra) => accessors.push({ type, bufferView, count, componentType: 5126, ...extra }) - 1;
  const attributes = {
    POSITION: add(view(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])), 'VEC3', 3, { min: [0, 0, 0], max: [1, 1, 0] }),
    NORMAL: add(view(new Float32Array(Array(3).fill([0, 0.6, 0.8]).flat())), 'VEC3', 3),
    TANGENT: add(view(new Float32Array(Array(3).fill([1, 0, 0, 1]).flat())), 'VEC4', 3),
    TEXCOORD_0: add(view(new Float32Array([0, 0, 1, 0, 0, 1])), 'VEC2', 3),
  };
  const indices = add(view(new Uint16Array([0, 1, 2])), 'SCALAR', 3, { componentType: 5123 });
  const trs = view(new Float32Array([0.4, -2, 1, 2, 0.5, 1, 0, 3, 2, -1, 1.2, 2]), 24);
  const rows = { TRANSLATION: add(trs, 'VEC3', 2), SCALE: add(trs, 'VEC3', 2, { byteOffset: 12 }),
    ROTATION: add(view(new Float32Array([0, 0, 0, 1, 0, Math.sin(angle), 0, Math.cos(angle)])), 'VEC4', 2) };
  const batch = { mesh: 0, name: 'Sign', translation: [3, -1, 0], children: [2],
    extensions: { [extension]: { attributes: rows } }, extras: { riffglassInstanceIds: ['east', 'west'] } };
  const mesh = { primitives: [0, 1].map(material => ({ attributes, material, indices })) };
  const doc = { asset: { version: '2.0' }, extensionsUsed: [extension], extensionsRequired: [extension],
    scenes: [{ nodes: [0] }], scene: 0, meshes: [mesh], materials: [{ name: 'front' }, { name: 'back' }],
    nodes: [{ rotation: [0, 0, Math.sin(angle), Math.cos(angle)], scale: [1, 2, 0.5], children: [1] },
      batch, { mesh: 0, translation: [0, 0, 2] }], accessors, bufferViews: views };
  edit({ doc, mesh, batch, rows, add, view, accessors, views, chunks, attributes });
  doc.buffers = [{ byteLength: length }];
  const json = Buffer.from(JSON.stringify(doc)), padding = Buffer.alloc((-json.length) & 3, 32);
  const word = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const size = json.length + padding.length;
  return Buffer.concat([Buffer.from('glTF'), word(2), word(28 + size + length), word(size), Buffer.from('JSON'),
    json, padding, word(length), Buffer.from('BIN\0'), ...chunks]);
}

test('meshFile matches Three GLTFLoader world corners, normals, hand and UV seams in instance order', async t => {
  const bytes = file();
  const { declarations } = compile('sign.rg', () => 'input sign: Mesh = meshFile("sign.glb")');
  const parts = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), {
    readMesh: () => importGlb(bytes),
  }).evaluate('sign.rg#sign');
  assert.deepEqual(parts.map(p => [p.key, p.polygons.length]), [['front', 2], ['back', 2], ['front', 1], ['back', 1]]);
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  scene.updateMatrixWorld(true);
  let surface = 0, corners = 0, positionError = 0, normalError = 0;
  scene.traverse(object => {
    if (!object.isMesh) return;
    const part = parts[surface++], { position, normal, uv } = object.geometry.attributes;
    assert.equal(part.key, object.material.name);
    assert.equal(part.polygons.length, object.isInstancedMesh ? object.count : 1);
    for (let i = 0; i < part.polygons.length; i++) {
      const instance = new Matrix4();
      if (object.isInstancedMesh) object.getMatrixAt(i, instance);
      const world = new Matrix4().multiplyMatrices(object.matrixWorld, instance);
      const turn = new Matrix3().getNormalMatrix(world), hand = Math.sign(world.determinant());
      for (const [corner, at] of (hand < 0 ? [0, 2, 1] : [0, 1, 2]).entries()) {
        const index = object.geometry.index.getX(at);
        const vertex = new Vector3().fromArray(part.polygons[i][corner]).add(new Vector3().fromArray(part.center));
        const lean = new Vector3().fromArray(part.normals[i][corner]);
        positionError = Math.max(positionError, vertex.distanceTo(new Vector3().fromBufferAttribute(position, index).applyMatrix4(world)));
        normalError = Math.max(normalError, lean.distanceTo(new Vector3().fromBufferAttribute(normal, index).applyNormalMatrix(turn)));
        corners++;
        assert.equal(part.tangents[i][corner][3], hand);
        assert.deepEqual(part.uvs[i][corner], [uv.getX(index), uv.getY(index)]);
      }
    }
  });
  assert.equal(surface, 4);
  assert.equal(corners, 18);
  t.diagnostic(`Three.js r${REVISION}, ${corners} corners, max position error ${positionError} m, max normal error ${normalError}`);
  assert.ok(positionError < 1e-6 && normalError < 1e-5);
  const roundTrip = importGlb(encodeGlb(meshBuffers(parts), 'Signs'));
  assert.equal(roundTrip.reduce((n, p) => n + p.polygons.length, 0), 6);
});

test('one optional instance can omit rotation and scale, without changing part identity', () => {
  const parts = importGlb(file(({ doc, batch, rows, accessors }) => {
    delete doc.extensionsRequired;
    delete rows.SCALE;
    delete rows.ROTATION;
    accessors[rows.TRANSLATION].count = 1;
    doc.nodes[0] = { children: [1] };
    delete batch.children;
    batch.extras = { riffglassPart: 'posts/tall', riffglassInstanceIds: ['east'] };
  }));
  assert.deepEqual(parts.map(p => p.key), ['posts/tall', 'posts/tall']);
  for (const part of parts) {
    assert.equal(part.polygons.length, 1);
    close(part.polygons[0][1], [4.4, -3, 1]);
  }
});

test('signed normalized rotation accessors renormalize byte and short rounding without adding a base copy', () => {
  for (const [cls, componentType, value] of [[Int8Array, 5120, 90], [Int16Array, 5122, 23170]]) {
    const [part] = importGlb(file(({ doc, batch, rows, add, view }) => {
      doc.nodes[0] = { children: [1] };
      delete rows.TRANSLATION;
      delete rows.SCALE;
      rows.ROTATION = add(view(new cls([0, 0, value, value])), 'VEC4', 1, { componentType, normalized: true });
      delete batch.children;
    }));
    assert.equal(part.polygons.length, 1);
    close(part.polygons[0][1], [3, 0, 0], 1e-10);
  }
});

test('the same unindexed mesh can supply two independent instance batches and a regular child', () => {
  const parts = importGlb(file(({ doc, mesh, rows }) => {
    for (const primitive of mesh.primitives) delete primitive.indices;
    doc.nodes[0] = { children: [1, 3] };
    doc.nodes.push({ mesh: 0, matrix: new Matrix4().makeTranslation(1, 2, 3).toArray(),
      extensions: { [extension]: { attributes: { SCALE: rows.SCALE } } } });
  }));
  assert.deepEqual(parts.map(p => p.polygons.length), [2, 2, 1, 1, 2, 2]);
  close(parts[4].polygons[0][1], [3, 2, 3]);
  close(parts[4].polygons[1][2], [0, 2, 3]);
});

test('bad or unsupported batches cannot quietly load as one untransformed mesh', () => {
  for (const edit of [
    ({ batch }) => delete batch.mesh,
    ({ batch }) => batch.extensions[extension] = null,
    ({ batch }) => batch.extensions[extension].attributes = {},
    ({ rows }) => rows._ID = rows.TRANSLATION,
    ({ rows }) => rows._COLOR_0 = rows.ROTATION,
    ({ rows }) => rows.TRANSLATION = 999,
    ({ rows, accessors }) => accessors[rows.ROTATION].count = 1,
    ({ rows, accessors }) => accessors[rows.TRANSLATION].count = 0,
    ({ rows, accessors }) => accessors[rows.SCALE].normalized = true,
    ({ rows, accessors }) => accessors[rows.SCALE].byteOffset = -4,
    ({ rows, accessors }) => accessors[rows.SCALE].byteOffset = 2,
    ({ rows, accessors, views }) => views[accessors[rows.SCALE].bufferView].byteOffset = -4,
    ({ doc, batch }) => { doc.extensions = batch.extensions; delete batch.extensions; },
    ({ mesh, batch }) => { mesh.extensions = batch.extensions; delete batch.extensions; },
    ({ mesh, batch }) => { mesh.primitives[0].extensions = batch.extensions; delete batch.extensions; },
    ({ rows, accessors }) => accessors[rows.SCALE].sparse = {},
    ({ rows, accessors }) => accessors[rows.ROTATION].type = 'VEC3',
    ({ rows, accessors }) => accessors[rows.ROTATION].componentType = 5122,
    ({ rows, accessors }) => accessors[rows.ROTATION].componentType = 5123,
    ({ rows, accessors, views }) => views[accessors[rows.SCALE].bufferView].target = 34963,
    ({ rows, accessors, views }) => views[accessors[rows.SCALE].bufferView].byteStride = 13,
    ({ rows, accessors, views }) => views[accessors[rows.SCALE].bufferView].byteLength--,
    ({ rows, accessors, chunks }) => chunks[accessors[rows.SCALE].bufferView * 2].writeFloatLE(0, 12),
    ({ rows, accessors, chunks }) => chunks[accessors[rows.TRANSLATION].bufferView * 2].writeFloatLE(NaN, 24),
    ({ rows, accessors, chunks }) => chunks[accessors[rows.TRANSLATION].bufferView * 2].writeFloatLE(900, 24),
    ({ rows, accessors, chunks }) => chunks[accessors[rows.ROTATION].bufferView * 2].writeFloatLE(0, 12),
    ({ rows, accessors, chunks }) => chunks[accessors[rows.ROTATION].bufferView * 2].writeFloatLE(2, 12),
    ({ batch }) => batch.skin = 0,
    ({ mesh }) => mesh.primitives[0].targets = [{ POSITION: 0 }],
    ({ doc }) => doc.animations = [{ channels: [{ target: { node: 0, path: 'rotation' } }] }],
    ({ doc }) => doc.nodes[0].matrix = new Matrix4().toArray(),
    ({ doc, batch }) => { batch.extras.riffglassPart = 'same'; doc.nodes[2].extras = { riffglassPart: 'same' }; },
  ]) assert.throws(() => importGlb(file(edit)), { code: 'RG443' }, edit.toString());
});

test('charge the full instance expansion before decoding large or repeated primitive references', () => {
  for (const edit of [
    ({ rows, accessors }) => accessors[rows.TRANSLATION].count = glbTriangleLimit + 1,
    ({ attributes, accessors }) => accessors[attributes.POSITION].count = 3 * glbTriangleLimit / 2 + 1,
    ({ mesh, accessors }) => accessors[mesh.primitives[0].indices].count = 3 * glbTriangleLimit,
    // Both material primitives share the indices. Either alone fits.
    ({ mesh, accessors }) => accessors[mesh.primitives[0].indices].count = 3 * (glbTriangleLimit / 4 + 1),
  ]) assert.throws(() => importGlb(file(edit)), { code: 'RG443', message: /instance/ });
});
