import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { core } from '../src/project.mjs';

// A single face. Two rows replace the implicit zero vector or a strided
// base. The packed sparse data use nonzero offsets inside their own views.
function fixture({ kind = 5121, base = false, rows = [0, 2], count = 3, shapes = 1, edit } = {}) {
  const views = [], chunks = [];
  let size = 0;
  function view(chunk, extra) {
    const id = views.push({ buffer: 0, byteOffset: size, byteLength: chunk.length, ...extra }) - 1;
    const pad = (4 - chunk.length % 4) % 4;
    size += chunk.length + pad;
    chunks.push(chunk, Buffer.alloc(pad));
    return id;
  }
  const positions = Buffer.alloc(count * 12);
  positions.writeFloatLE(1, 12);
  positions.writeFloatLE(1, 28);
  const attrs = { componentType: 5126, count, type: 'VEC3', min: [0, 0, 0] };
  const position = { ...attrs, bufferView: view(positions), max: [1, 1, 0] };
  const indices = { componentType: 5121, type: 'SCALAR', count: 3, bufferView: view(Buffer.from([0, 1, 2])) };
  const width = { 5121: 1, 5123: 2, 5125: 4 }[kind];
  const packed = Buffer.alloc(4 + 2 * width);
  rows.forEach((row, i) => packed.writeUIntLE(row, 4 + i * width, width));
  const values = Buffer.alloc(28);
  values.writeFloatLE(0.5, 4);
  values.writeFloatLE(0.25, 24);
  const sparse = { count: 2, indices: { bufferView: view(packed), componentType: kind, byteOffset: 4 },
    values: { bufferView: view(values), byteOffset: 4 } };
  const delta = { ...attrs, max: [0.5, base ? 1 : 0, 0.25], sparse };
  if (base) {
    const initial = Buffer.alloc(count * 16);
    for (let i = 0; i < count; i++) initial.writeFloatLE(1, 4 + i * 16);
    delta.bufferView = view(initial, { byteStride: 16 });
  }
  const targets = Array.from({ length: shapes }, () => ({ POSITION: 2 }));
  const doc = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, targets }] }],
    accessors: [position, indices, delta], bufferViews: views, buffers: [{ byteLength: size }] };
  edit?.({ doc, sparse, delta, views, values, position });
  const json = Buffer.from(JSON.stringify(doc)), padding = Buffer.alloc((4 - json.length % 4) % 4, 32);
  const length = json.length + padding.length;
  const word = n => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(n); return bytes; };
  return Buffer.concat([Buffer.from('glTF'), word(2), word(28 + length + size), word(length), Buffer.from('JSON'),
    json, padding, word(size), Buffer.from('BIN\0'), ...chunks]);
}

test('sparse morph rows override a zero or strided base and re-export as dense targets', async () => {
  const { declarations } = compile('panel.rg', () => 'input panel: Mesh = meshFile("panel.glb")');
  for (const kind of [5121, 5123, 5125]) for (const base of [false, true]) {
    const input = fixture({ kind, base });
    const parts = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), {
      readMesh: () => importGlb(input),
    }).evaluate('panel.rg#panel');
    const expected = [[[0.5, 0, 0], [0, base ? 1 : 0, 0], [0, 0, 0.25]]];
    assert.deepEqual(parts[0].shapes[0].moves, expected);
    const output = encodeGlb(meshBuffers(parts), 'Panel');
    assert.deepEqual(importGlb(output)[0].shapes[0].moves, expected);
    for (const bytes of [input, output]) {
      const { issues } = await validator.validateBytes(bytes);
      assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    }
  }
});

test('sparse morph indices, offsets, ranges and decoded values are checked before use', () => {
  const reject = options => assert.throws(() => importGlb(fixture(options)), { code: 'RG443' });
  for (const rows of [[0, 0], [2, 1], [1, 3]]) reject({ rows });
  for (const count of [0, -1, 1.5, 4, 2 ** 30]) reject({ edit: ({ sparse }) => { sparse.count = count; } });
  for (const byteOffset of [null, -4, 0.5, 2, 8, 2 ** 40]) {
    for (const key of ['indices', 'values']) {
      reject({ kind: 5125, edit: ({ sparse }) => { sparse[key].byteOffset = byteOffset; } });
    }
  }
  for (const edit of [
    ({ delta }) => { delta.count = 2 ** 30; },
    ({ delta }) => { delta.byteOffset = 0; },
    ({ delta }) => { delta.sparse = null; },
    ({ delta }) => { delta.componentType = 5122; },
    ({ sparse }) => { sparse.indices.componentType = 5120; },
    ({ sparse }) => { delete sparse.values; },
    ({ views, sparse }) => { views[sparse.values.bufferView].byteStride = 12; },
    ({ views, sparse }) => { views[sparse.indices.bufferView].byteOffset = -4; },
    ({ views, sparse }) => { views[sparse.values.bufferView].byteLength--; },
    ({ doc }) => { doc.buffers[0].byteLength--; },
    ({ values }) => { values.writeFloatLE(Infinity, 4); },
    ({ position, sparse }) => { position.sparse = sparse; },
  ]) reject({ edit });
  reject({ base: true, edit: ({ delta }) => { delta.byteOffset = -4; } });
});

test('sparse morph expansion charges every decoded table against the file budget', () => {
  assert.throws(() => importGlb(fixture({ count: 175_000, shapes: 8 })),
    { code: 'RG443', message: /Expanded sparse GLB morph targets exceed 16 MiB/ });
});
