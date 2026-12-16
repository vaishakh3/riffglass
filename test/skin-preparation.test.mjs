import assert from 'node:assert/strict';
import test from 'node:test';
import { createGraphics } from '../src/graphics.mjs';
import { createSkinMotion } from '../src/skin-motion.mjs';
import { skinPoint } from '../src/skeleton.mjs';

const skin = { joints: [{}], rig: {} };
const triangle = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
const part = { kind: 'solid', size: [1, 1, 0.001], center: [2, 3, 4], color: '#ffffff',
  polygons: [triangle], normals: [triangle.map(() => [0, 0, 1])], skin };

function study(mesh) {
  const graphics = createGraphics();
  const calls = [], weightsAt = [];
  const actor = createSkinMotion({
    createGraphics: () => ({ ...graphics, faces(piece) { calls.push(piece); return graphics.faces(piece); } }),
    weights(joints, point) { weightsAt.push(point); return [[0, 1]]; },
    // Keep absolute positions in the test so centering cannot mask an offset error.
    solid: (polygons, base) => ({ ...base, polygons }), triangleCount: () => 8, skinPoint,
    rigTransforms: () => [[[0, -1, 0, 1, 0, 0, 0, 0, 1], [10, 20, 30]]],
  });
  return { calls, weightsAt, pose: actor(mesh, { clip: {}, seconds: 0 }).pose };
}

test('authored normals and UVs allow binding and bending without cached faces', () => {
  const plain = { ...part, colors: [triangle] };
  const uv = [[0, 0], [0.2, 0], [0, 1]];
  const painted = { ...part, uvs: [uv], uvs1: [uv.toReversed()], normalMap: {},
    tangents: [triangle.map(() => [1, 0, 0, -1])], bind: [triangle.map(() => [[0, 1]])] };
  const { pose, calls, weightsAt } = study([plain, painted]);
  const [a, b] = pose.mesh;
  assert.deepEqual(weightsAt, [[2, 3, 4], [3, 3, 4], [2, 4, 4]]);
  assert.deepEqual(a.polygons, [[[7, 22, 34], [7, 23, 34], [6, 22, 34]]]);
  assert.deepEqual(a.polygons, b.polygons);
  assert.equal(a.colors[0], plain.colors[0]);
  assert.equal(b.uvs[0], painted.uvs[0]);
  assert.equal(b.uvs1[0], painted.uvs1[0]);
  assert.deepEqual(b.tangents[0][0], [0, 1, 0, -1]);
  assert.equal(calls.length, 0);
});

test('automatic UVs and missing normals still use rest faces and fans stay aligned', () => {
  const quad = [...triangle.slice(0, 2), [1, 1, 0], triangle[2]];
  const sheet = { ...part, polygons: [quad], normals: [quad.map(() => [0, 0, 1])], texture: {} };
  const flat = { ...part, normals: undefined };
  const { pose, calls } = study([sheet, flat]);
  const [a, b] = pose.mesh;
  assert.deepEqual(calls, [sheet, flat]);
  const [p, q, r, s] = createGraphics().faces(sheet)[0].uvs;
  assert.deepEqual(a.uvs, [[p, q, r], [p, r, s]]);
  assert.deepEqual(a.polygons[1], [[7, 22, 34], [6, 23, 34], [6, 22, 34]]);
  assert.deepEqual(b.normals, part.normals);
});
