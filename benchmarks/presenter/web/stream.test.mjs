import assert from 'node:assert/strict';
import test from 'node:test';
import { createGraphics } from '../../../src/graphics.mjs';
import { compileTake, deserialize, openTake, serialize } from './stream.mjs';

const points = [[-.4, -.4, 0], [.4, -.4, 0], [0, .4, 0]];
function model(name, skin) {
  const base = { kind: 'solid', color: '#654321', size: [1, 1, .001], center: [0, 0, 0], polygons: [points],
    material: { roughness: .5, metallic: 0, emissive: '#000000' },
    uvs: [[[0, 1], [1, 1], [.5, 0]]], normals: [points.map(() => [0, 0, 1])],
    texture: { id: name || 'hair', width: 1, height: 1, decoded: Uint8Array.from([46, 27, 16, 255]) } };
  if (name) base.shapes = [{ name, moves: [[[0, 0, 0], [0, 0, 0], [0, .2, 0]]] }];
  if (skin) base.bind = [points.map(() => [[0, 1]])];
  return [base];
}
const blouse = model('inhale'), hair = model(null, true), face = model('smile', true);
function sample(index) {
  const base = { position: [0, .01 * index, 0], scale: 1, yaw: 0 };
  const motion = geometry => {
    const pose = { geometry, rows: new Float64Array([1, 0, 0, .02 * index, 0, 1, 0, 0, 0, 0, 1, 0]) };
    return { rest: geometry, drawPose: pose, pose };
  };
  return { kind: 'scene3d', view: { mode: 'perspective', size: 25, eye: [0, 0, 3], target: [0, 0, 0] },
    light: { sunStrength: .7 }, background: '#262629', objects: [
      { ...base, id: 'blouse', morph: { rest: blouse, amounts: [['inhale', .1]] } },
      { ...base, id: 'hair', actor: motion(hair) },
      { ...base, id: 'face', actor: motion(face), morph: { rest: face, amounts: [['smile', .4 * index]] } },
    ] };
}
test('packed mixed playback preserves native GPU bytes across seeks, smile edits and a closed mouth', () => {
  const g = createGraphics();
  const take = deserialize(serialize(compileTake(g, 3, sample)).buffer);
  const preview = createGraphics();
  const read = openTake(preview, take), live = preview.stageSkins(), reference = g.stageSkins();
  for (const [i, amount] of [[0, 1], [2, 1], [2, 0], [1, .5], [0, 0], [2, 1]]) {
    const scene = sample(i);
    scene.objects[2].morph.amounts[0][1] *= amount;
    const a = reference(scene.objects), b = live(read(i, amount).objects);
    assert.deepEqual(b.data, a.data);
    assert.deepEqual(b.morphs, a.morphs);
    assert.equal(b.bytes, a.bytes);
    for (let k = 0; k < a.objects.length; k++) {
      assert.equal(a.objects[k].jointBase, b.objects[k].jointBase);
      const source = g.drawBuffers(a.objects[k].mesh, true);
      const packed = preview.drawBuffers(b.objects[k].mesh, true);
      assert.deepEqual(packed.vertices, source.vertices);
      assert.deepEqual(packed.indices, source.indices);
      assert.deepEqual(packed.ranges[0].texture.decoded, source.ranges[0].texture.decoded);
    }
  }
  assert.throws(() => read(-1), /Invalid/);
  assert.throws(() => read(3), /Invalid/);
});

test('a handheld phone preserves perspective and parallax on seeks', () => {
  function frame(i) {
    const scene = sample(i);
    scene.view.eye[0] += i * .003;
    scene.view.target[1] -= i * .004;
    return scene;
  }
  assert.throws(() => compileTake(createGraphics(), 3, frame), /one camera/);
  const take = compileTake(createGraphics(), 3, frame, { handheld: true });
  const packed = deserialize(serialize(take).buffer);
  const read = openTake(createGraphics(), packed);
  for (const i of [2, 0, 1, 2]) assert.deepEqual(read(i, 0).view, frame(i).view);
  assert.throws(() => openTake(createGraphics(), { ...packed, views: [] }), /Unsupported/);
  assert.throws(() => compileTake(createGraphics(), 2, i => {
    const scene = frame(i);
    scene.view.size += i;
    return scene;
  }, { handheld: true }), /one camera/);
});

test('the aggregate table cap and locked stage are enforced before publication', () => {
  const graphics = createGraphics();
  // Lower the publication limit, leaving the native single-mesh checks alone.
  graphics.targets.limit = 4;
  assert.throws(() => compileTake(graphics, 1, sample), /Combined morph table/);
  assert.throws(() => compileTake(createGraphics(), 2, i => {
    const scene = sample(i);
    scene.view.size += i;
    return scene;
  }), /one camera/);
  assert.throws(() => compileTake(createGraphics(), 1, i => ({ ...sample(i), tracing: {} })), /lit portrait/);
});

function castSample(split = false) {
  const channels = {
    outfit: ['inhale'], hair: [],
    face: ['open', 'wide', 'round', 'seal', 'smile', 'blink', 'brow'],
    brows: ['brow'], eyes: ['look', 'up', 'smile', 'blink'],
    oral: ['open', 'wide', 'round', 'seal', 'smile'],
  };
  if (split) {
    channels.face.push('cheek');
    channels.eyes[2] = 'cheek';
  }
  const cast = Object.entries(channels).map(([id, names]) => {
    const mesh = model(undefined, id !== 'outfit');
    const [part] = mesh;
    part.doubleSided = true;
    part.colors = [[[.14, .05, .08], [.24, .15, .17], [.16, .07, .12]]];
    part.tangents = [points.map(() => [1, 0, 0, 1])];
    part.normalMap = { id: id + '-normal', width: 1, height: 1, decoded: Uint8Array.of(127, 128, 254, 255) };
    part.normalScale = .37;
    if (names.length) part.shapes = names.map((name, k) => ({
      name, moves: [points.map((_, j) => [0, .006 * (k + 1), j * .003])],
      normalDeltas: [points.map(() => [0, .012, -.002])],
      ...(['outfit', 'face'].includes(id) && { tangentDeltas: [points.map(() => [0, .021, .001])] }),
    }));
    return { id, names, mesh };
  });
  return (index, smile = 1) => {
    const scene = sample(index);
    scene.objects = cast.map(({ id, mesh, names }) => {
      const base = { id, position: [0, .001 * index, 0], yaw: 0, scale: 1, spin: [0, 0, 0, 1] };
      const pose = { geometry: mesh, rows: new Float64Array([1, 0, 0, .002 * index, 0, 1, 0, 0, 0, 0, 1, 0]) };
      if (id !== 'outfit') base.actor = { rest: mesh, pose, drawPose: pose };
      const amounts = names.map(name => [name,
        name === 'inhale' ? (index - 1) * .44 : name === 'smile' ? smile * index * .35 :
          name === 'cheek' ? smile * (.2 + index * .025) :
          name === 'look' ? -.3 : name === 'up' ? .08 : .001 * index]);
      if (names.length) base.morph = { rest: mesh, amounts };
      return base;
    });
    return scene;
  };
}

for (const split of [false, true]) test('all six actors carry expression and material data across seeks, split=' + split, () => {
  const source = createGraphics(), preview = createGraphics();
  const frame = castSample(split);
  const take = deserialize(serialize(compileTake(source, 3, frame)).buffer);
  const read = openTake(preview, take);
  const reference = source.stageSkins(), live = preview.stageSkins();
  assert.equal(take.targetCount, split ? 19 : 18);
  for (const [i, smile] of [[2, 1], [0, 1], [2, .15], [1, 0], [2, 1]]) {
    const original = frame(i, smile);
    const recovered = read(i, smile);
    assert.equal(recovered.objects[0].morph.header[0], (i - 1) * .44);
    assert.deepEqual(recovered.objects[0].position, original.objects[0].position);
    const expected = reference(original.objects), actual = live(recovered.objects);
    assert.deepEqual(actual.data, expected.data);
    assert.deepEqual(actual.morphs, expected.morphs);
    assert.deepEqual(actual.objects[0].skinBox, expected.objects[0].skinBox);
    assert.deepEqual(actual.objects[0].spin, expected.objects[0].spin);
    for (const [slot, object] of expected.objects.entries()) {
      const a = source.drawBuffers(object.mesh, true), b = preview.drawBuffers(actual.objects[slot].mesh, true);
      assert.deepEqual(b.vertices, a.vertices);
      assert.deepEqual(b.indices, a.indices);
      assert.ok(b.tangentData && b.vertexColors);
      assert.equal(b.ranges[0].normalScale, .37);
      assert.equal(b.ranges[0].doubleSided, true);
      for (const map of ['normalMap', 'texture']) assert.deepEqual(b.ranges[0][map], a.ranges[0][map]);
    }
  }
});

test('the exporter rejects an unrecognized outfit shape weight', () => {
  assert.throws(() => compileTake(createGraphics(), 1, () => {
    const scene = sample(0);
    scene.objects[0].morph.amounts = [['inhlae', -.3]];
    return scene;
  }), /shape weight on blouse/);
});
