import assert from 'node:assert/strict';
import test from 'node:test';
import { importGlb } from '../src/gltf-import.mjs';

// Two triangles and two incidences of the mesh, one reflected and stretched.
// Use different offsets on each corner to catch accidental face-order reuse.
function fixture() {
  const chunks = [], accessors = [], bufferViews = [];
  let size = 0;
  function field(type, width, values) {
    const data = type === 'SCALAR' ? Uint16Array.from(values) : Float32Array.from(values);
    const bufferView = bufferViews.push({ buffer: 0, byteOffset: size, byteLength: data.byteLength }) - 1;
    chunks.push(Buffer.from(data.buffer));
    size += data.byteLength;
    return accessors.push({ bufferView, type, count: values.length / width,
      componentType: type === 'SCALAR' ? 5123 : 5126 }) - 1;
  }
  const POSITION = field('VEC3', 3, [0,0,0, 1,0,0, 1,1,0, 0,1,0]);
  const NORMAL = field('VEC3', 3, Array(4).fill([0,0,1]).flat());
  const TANGENT = field('VEC4', 4, Array(4).fill([1,0,0,1]).flat());
  const offset = field('VEC3', 3, [1,1,1, 2,2,2, 3,3,3, 4,4,4]);
  const indices = field('SCALAR', 1, [0,1,2, 0,2,3]);
  const primitive = { attributes: { POSITION, NORMAL, TANGENT }, indices,
    targets: [{ POSITION: offset, NORMAL: offset, TANGENT: offset }, { NORMAL: offset }] };
  const doc = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { mesh: 0, scale: [-2, 1, 1] }], meshes: [{ primitives: [primitive] }],
    buffers: [{ byteLength: size }], bufferViews, accessors };
  const bytes = Buffer.from(JSON.stringify(doc)), pad = Buffer.alloc((4 - bytes.length % 4) % 4, 32);
  const length = bytes.length + pad.length;
  const word = value => { const b = Buffer.alloc(4); b.writeUInt32LE(value); return b; };
  return Buffer.concat([Buffer.from('glTF'), word(2), word(28 + length + size), word(length),
    Buffer.from('JSON'), bytes, pad, word(size), Buffer.from('BIN\0'), ...chunks]);
}

test('indexed morph deltas are shared by vertex within each transformed primitive', () => {
  const [plain, mirrored] = importGlb(fixture());
  const [a, b] = [plain, mirrored].map(part => part.shapes[0]);
  for (const channel of ['moves', 'normalDeltas', 'tangentDeltas']) {
    assert.equal(new Set(a[channel].flat()).size, 4);
    assert.equal(new Set(b[channel].flat()).size, 4);
    assert.deepEqual(a[channel][0][2], [3, 3, 3]);
    assert.equal(a[channel][0][2], a[channel][1][1]);
    assert.equal(b[channel][0][1], b[channel][1][2]);
  }
  assert.deepEqual(b.moves[0][1], [-6, 3, 3]);
  assert.deepEqual(b.normalDeltas[0][1], [-1.5, 3, 3]);
  assert.deepEqual(b.tangentDeltas[0][1], [-3, 1.5, 1.5]);
  assert.deepEqual(mirrored.shapes[1].moves[0][1], [0, 0, 0]);
});
