import assert from 'node:assert/strict';
import test from 'node:test';
import { openThree } from '../benchmarks/rig-motion/three.mjs';

const lift = { name: 'lift', period: 1000, triangles: 2 };

// An independent GLB with two indexed draws. The top edge slides with a
// second joint. A named shape raises all four corners along the z axis.
function pennant({ skin = true, morph = true, frozen, disabled, unkeyed, swap, bad } = {}) {
  const accessors = [], bufferViews = [], chunks = [];
  let byteLength = 0;
  function add(array, type, count, bounds = {}, target) {
    const bytes = Buffer.from(array.buffer);
    const bufferView = bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length, target }) - 1;
    chunks.push(bytes);
    byteLength += bytes.length;
    const componentType = array instanceof Float32Array ? 5126 : array instanceof Uint8Array ? 5121 : 5125;
    return accessors.push({ type, count, componentType, bufferView, ...bounds }) - 1;
  }
  const floats = (...values) => Float32Array.of(...values);
  const attribute = (array, type, bounds) => add(array, type, 4, bounds, 34962);
  const attributes = {
    POSITION: attribute(floats(0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 1, 0), 'VEC3', { min: [0, 0, 0], max: [2, 1, 0] }),
  };
  if (skin) {
    attributes.JOINTS_0 = attribute(Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0), 'VEC4');
    attributes.WEIGHTS_0 = attribute(floats(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0), 'VEC4');
  }
  const targets = morph ? [{ POSITION: attribute(floats(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
    'VEC3', { min: [0, 0, 1], max: [0, 0, 1] }) }] : undefined;
  const primitives = [[2, 0, 1], [2, 3, 0]].map((indices, material) =>
    ({ attributes, targets, indices: add(Uint32Array.from(indices), 'SCALAR', 3, {}, 34963), material }));
  const input = add(floats(0, 0.5, 1), 'SCALAR', 3, { min: [0], max: [1] });
  function clip(name, dx) {
    if (frozen) dx = 0;
    const output = add(floats(0, 0, 0, bad ? NaN : dx, 0, 0, dx * 2, 0, 0), 'VEC3', 3);
    const samplers = [{ input, output }];
    const channels = [{ sampler: 0, target: { node: 2, path: 'translation' } }];
    if (morph && !unkeyed) {
      const values = disabled || frozen ? floats(0, 0, 0) : floats(0.25, 0.75, 0.5);
      samplers.push({ input, output: add(values, 'SCALAR', 3) });
      channels.push({ sampler: 1, target: { node: 0, path: 'weights' } });
    }
    return { name, samplers, channels };
  }
  // Deliberately list the other action first. The nonidentity mesh transform
  // cancels when applying skinning in world space as required by glTF.
  const animations = [clip('drop', swap ? 0.125 : -0.5), clip('lift', swap ? -0.5 : 0.125)];
  const json = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: 'fabric', mesh: 0, skin: skin ? 0 : undefined, translation: [4, 0, 0] },
      { name: 'pin', children: [2] }, { name: 'edge' }],
    skins: skin ? [{ joints: [1, 2] }] : undefined,
    meshes: [{ primitives, ...(morph && { weights: [0.875], extras: { targetNames: ['billow'] } }) }],
    materials: [{ name: 'red' }, { name: 'blue' }], animations,
    accessors, bufferViews, buffers: [{ byteLength }],
  });
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const words = (...n) => Buffer.from(Uint32Array.from(n).buffer);
  return Buffer.concat([words(0x46546c67, 2, 28 + text.length + byteLength, text.length, 0x4e4f534a),
    text, words(byteLength, 0x004e4942), ...chunks]);
}

function corners(dx, z) {
  return Float64Array.of(2 + dx, 1, z, 0, 0, z, 2, 0, z, 2 + dx, 1, z, dx, 1, z, 0, 0, z);
}

test('Three reads indexed world corners, zero-weight bind and one clamped action at exact times', async () => {
  const { bind, pose, metadata } = await openThree(pennant(), lift);
  const snapshot = JSON.parse(JSON.stringify(metadata));
  assert.deepEqual(bind, corners(0, 0));
  assert.equal(metadata.action, 'lift');
  assert.equal(metadata.durationMs, 1000);
  assert.deepEqual(metadata.materials, ['red', 'blue']);
  assert.deepEqual(metadata.joints, [{ name: 'pin', parent: null }, { name: 'edge', parent: 'pin' }]);
  assert.equal(metadata.morphTimeMs, 500);
  assert.deepEqual(metadata.morphWeights, { billow: 0.75 });
  const first = pose(0);
  assert.deepEqual(pose(500), corners(0.125, 0.75));
  assert.deepEqual(pose(1000), corners(0.25, 0.5));
  assert.deepEqual(pose(250), corners(0.0625, 0.5));
  assert.deepEqual(first, corners(0, 0.25));
  assert.notEqual(first, pose(0));
  assert.deepEqual(bind, corners(0, 0));
  assert.deepEqual(metadata, snapshot);
  assert.throws(() => pose(NaN), /sample time/);
});

test('a swapped clip produces the wrong motion despite identical counts and duration', async () => {
  const drop = await openThree(pennant(), { ...lift, name: 'drop' });
  const swapped = await openThree(pennant({ swap: true }), lift);
  assert.deepEqual(drop.pose(500), corners(-0.5, 0.75));
  assert.deepEqual(swapped.pose(500), drop.pose(500));
  assert.notDeepEqual(swapped.pose(500), corners(0.125, 0.75));
});

test('missing and disabled morphs, and a frozen rig, stay visible to the scorer', async () => {
  const missing = await openThree(pennant({ morph: false }), lift);
  const disabled = await openThree(pennant({ disabled: true }), lift);
  assert.deepEqual(missing.metadata.morphWeights, {});
  assert.deepEqual(disabled.metadata.morphWeights, { billow: 0 });
  for (const reader of [missing, disabled]) assert.deepEqual(reader.pose(500), corners(0.125, 0));
  const unkeyed = await openThree(pennant({ unkeyed: true }), lift);
  assert.deepEqual(unkeyed.bind, corners(0, 0));
  assert.deepEqual(unkeyed.pose(500), corners(0.125, 0.875));
  const still = await openThree(pennant({ frozen: true }), lift);
  for (const t of [0, 250, 500, 999, 1000]) assert.deepEqual(still.pose(t), still.bind);
});

test('Three rejects missing skin, wrong clip, duration, triangle count and nonfinite transforms', async () => {
  await assert.rejects(openThree(pennant({ skin: false }), lift), /skin/);
  await assert.rejects(openThree(pennant(), { ...lift, name: 'absent' }), /clip/);
  await assert.rejects(openThree(pennant(), { ...lift, period: 1000.02 }), /duration/);
  await assert.rejects(openThree(pennant(), { ...lift, triangles: 1 }), /triangle count/);
  await assert.rejects(openThree(pennant({ bad: true }), lift), /Nonfinite world transform/);
});
