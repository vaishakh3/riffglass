import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationMixer, Vector3, Vector4 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { encodeGlbScene } from '../src/artifacts.mjs';
import { morphTangents } from '../docs/examples/three-tangents.mjs';

// A two-sided seam, a normal-only middle slot and two independently posed
// instances. Both primitives share the model's table of vertex attributes.
function sample(quantized = false) {
  const skin = { joints: [{ name: 'root', at: [0, 0, 0] }], blend: 0 };
  const row = value => [Array(3).fill(value)];
  const still = row([0, 0, 0]);
  const part = hand => ({
    kind: 'solid', size: [1, 1, 0.001], center: [0, 0, 0], color: '#ffffff', skin,
    key: hand > 0 ? 'right' : 'left',
    polygons: [[[0, 0, 0], [hand, 0, 0], [0, hand, 0]]],
    normals: row([0, 0, 1]), tangents: row([1, 0, 0, hand]),
    ...(quantized && { quantization: { normalBits: 8, tolerance: 0.00001 } }),
    shapes: [
      { name: 'up', moves: still, tangentDeltas: row([-1, 1, 0]) },
      { name: 'tilt', moves: still, normalDeltas: row([0, 0.6, -0.2]) },
      { name: 'down', moves: still, tangentDeltas: row([-1, -1, 0]) },
    ],
  });
  const turn = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
  return encodeGlbScene({
    models: [{ name: 'Patch', mesh: [part(1), part(-1)], rigged: true, shapes: ['up', 'tilt', 'down'] }],
    nodes: [{ name: 'First', mesh: 0, weights: [0, 0, 0] }, { name: 'Second', mesh: 0, weights: [0, 0, 1] }],
    rigs: [[0, [{ joint: 0, path: 'rotation', value: turn }]], [1, []]],
    animation: {
      times: Float32Array.of(0, 1), summary: { name: 'Turn', seconds: 1 },
      tracks: [{ node: 0, path: 'weights', data: Float32Array.of(0, 0, 0, 2, 1, -0.5) }],
    },
  });
}

async function load(quantized) {
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(sample(quantized)).buffer, '');
  const meshes = [];
  gltf.scene.traverse(node => { if (node.isMesh) meshes.push(node); });
  const mixer = new AnimationMixer(gltf.scene);
  mixer.clipAction(gltf.animations[0]).play();
  return { gltf, meshes, mixer };
}

const tangent = mesh => mesh.geometry.attributes.tangent;
const first = mesh => mesh.geometry.index.getX(0);
function checkDirection(attribute, mesh, x, y, w) {
  const i = first(mesh);
  const actual = new Vector3().fromBufferAttribute(attribute, i);
  const expected = new Vector3(x, y, 0).normalize();
  assert.ok(actual.distanceTo(expected) < 1e-6, actual.toArray() + ' vs ' + expected.toArray());
  assert.equal(attribute.getW(i), w);
}

for (const packed of [false, true]) test('r187 skips tangent targets, the helper blends signed weights before skinning' +
  (packed ? ' with packed bases' : ''), async () => {
  const { gltf, meshes, mixer } = await load(packed);
  const [a, b, c, d] = meshes;
  const base = tangent(a);
  assert.equal(meshes.length, 4);
  assert.equal(tangent(b), base);
  assert.equal(a.geometry, c.geometry);
  assert.equal(a.geometry.morphAttributes.tangent, undefined);
  mixer.setTime(0.75);
  assert.deepEqual(a.morphTargetInfluences, [1.5, 0.75, -0.375]);
  checkDirection(base, a, 1, 0, 1);

  const preview = await morphTangents(gltf, { attach: false });
  const attributes = preview();
  checkDirection(attributes.get(a), a, -0.125, 1.875, 1);
  assert.equal(tangent(a), base);
  assert.equal(a.geometry, c.geometry);

  const update = await morphTangents(gltf);
  assert.notEqual(a.geometry, c.geometry);
  assert.notEqual(tangent(a), tangent(b));
  for (const t of [0.75, 0, 0.5, 0.125]) {
    mixer.setTime(t);
    gltf.scene.updateMatrixWorld(true);
    update();
    const x = 1 - 1.5 * t, y = 2.5 * t;
    checkDirection(tangent(a), a, x, y, 1);
    checkDirection(tangent(b), b, x, y, -1);
    checkDirection(tangent(c), c, 0, -1, 1);
    checkDirection(tangent(d), d, 0, -1, -1);
    checkDirection(base, a, 1, 0, 1);
    const axis = new Vector4().fromBufferAttribute(tangent(a), first(a));
    axis.w = 0;
    a.applyBoneTransform(first(a), axis);
    assert.ok(new Vector3(axis.x, axis.y, axis.z).distanceTo(new Vector3(-y, x, 0).normalize()) < 1e-6);
    const version = tangent(a).version;
    update();
    assert.equal(tangent(a).version, version);
  }
});

test('a collapsed sum uses the base and a file without tangent targets needs no changes', async () => {
  const { gltf, meshes: [a, , c] } = await load();
  const base = tangent(a);
  a.morphTargetInfluences.splice(0, 3, 0.5, 0, 0.5);
  const preview = await morphTangents(gltf, { attach: false });
  checkDirection(preview().get(a), a, 1, 0, 1);
  for (const primitive of gltf.parser.json.meshes[0].primitives) {
    for (const target of primitive.targets) delete target.TANGENT;
  }
  const update = await morphTangents(gltf);
  assert.equal(update().size, 0);
  assert.equal(a.geometry, c.geometry);
  assert.equal(tangent(a), base);
});

test('bad data fails before attachment and invalid weights fail before any upload', async () => {
  const { gltf, meshes: [a, b, c, d] } = await load();
  const base = tangent(a);
  const { parser } = gltf, { json } = parser;
  const primitive = json.meshes[0].primitives[1];
  const id = primitive.targets[2].TANGENT;
  const delta = await parser.getDependency('accessor', id);
  const change = async (object, key, value, diagnostic) => {
    const old = object[key], had = Object.hasOwn(object, key);
    object[key] = value;
    await assert.rejects(morphTangents(gltf), diagnostic);
    if (had) object[key] = old;
    else delete object[key];
    assert.equal(a.geometry, c.geometry);
    assert.equal(tangent(a), base);
    assert.equal(tangent(b), base);
  };
  await change(json.buffers[0], 'uri', 'external.bin', /embedded buffer/);
  await change(json.accessors[id], 'count', 2, /offset per position/);
  await change(json.accessors[id], 'sparse', {}, /offset per position/);
  await change(delta.array, 0, NaN, /invalid tangent offset/);
  await change(base.array, 3, 0, /handedness/);
  await change(b.geometry.attributes, 'tangent', undefined, /base tangent/);
  await change(b.geometry.morphAttributes, 'tangent', [delta], /already provides/);
  await change(primitive.targets[2], 'TANGENT', 999, /offset per position/);
  await change(d, 'morphTargetInfluences', [0], /matching weights/);
  const update = await morphTangents(gltf);
  const version = tangent(a).version;
  a.morphTargetInfluences[0] = 1;
  d.morphTargetInfluences[0] = Infinity;
  assert.throws(update, /finite float32/);
  assert.equal(tangent(a).version, version);
  d.morphTargetInfluences[0] = 0;
  update();
  assert.equal(tangent(a).version, version + 1);
  await assert.rejects(morphTangents(gltf), /already replaced/);
});
