import assert from 'node:assert/strict';
import test from 'node:test';
import { graphics } from '../src/artifacts.mjs';
import { createGamePictureKey } from '../src/authored-player.mjs';
import { compile } from '../src/compiler.mjs';
import { lensGeometry } from '../src/lens-depth.mjs';
import { core } from '../src/project.mjs';
import { skinPoint } from '../src/skeleton.mjs';
import { voice } from './fixtures/expressions.mjs';

const source = `
const head = ${voice.replace('.withShapeClip', '.morphNormals().withShapeClip').replace(']))', '], loop = false))')}
const block = box(0.44m, 0.25m, 0.18m).paint("#ffc37d").material(0.2, 0.33)
const bend = block.withShape("turn", block.rotate(0deg, 78deg, 0deg))
const plate = bend.withShape("slide", block.at(1.4m, 0m, 0m)).morphNormals()
const lens = orthographic(point3(0m, 0.7m, 5m), point3(0m, 0.7m, 0m), 2.2m)
const ensemble = scene3d([
    object3d("a", head, point3(-0.75m, 0m, 0m)).playing("call"),
    object3d("b", head, point3(0.4m, 0m, 0m)).playing("call", 125ms),
    object3d("c", head, point3(0.85m, 0m, 0m), roll = 9deg).playing("call"),
    object3d("d", plate, point3(1.8m, 0.75m, 0m))
        .shaping("slide", [shapeKey(0s, 0), shapeKey(1s, -1)])
        .shaping("turn", [shapeKey(0s, 0), shapeKey(1s, 2)]),
    object3d("floor", block, point3(0m, -0.2m, 0m))
], lens)
const hold = scene3d([object3d("one", head, point3(0m, 0m, 0m)).playing("call")
    .shaping("wide", [shapeKey(0s, 0), shapeKey(2s, 1)])], lens)
const defaultNormals = scene3d([object3d("one", bend, point3(0m, 0m, 0m))
    .shaping("turn", [shapeKey(0s, 0), shapeKey(1s, 1)])], lens)
`;

function study(program = source) {
  const { declarations } = compile('test.rg', () => program);
  const evaluator = core.createEvaluator([...declarations]);
  const read = name => evaluator.evaluate('test.rg#' + name);
  return { read, sample: (time, name = 'ensemble') => core.sampleScene(read(name), core.decimal(time)) };
}

test('GPU targets use a shared bind mesh, joint rows, signed weights and conservative bounds', () => {
  const { sample } = study(), pack = graphics.stageSkins();
  const initial = sample(0), first = pack(initial.objects);
  const inside = graphics.frustum(initial.view, 1);
  assert.deepEqual(first.morphs, { morphActors: 4, morphPoses: 2, morphMeshes: 2, morphTargets: 4, morphBytes: 96 * 48 });
  assert.equal(first.objects[0].mesh, first.objects[1].mesh);
  assert.equal(first.objects[0].jointBase, first.objects[2].jointBase);
  assert.equal(first.objects[0].jointBase, first.objects[1].jointBase);
  assert.ok(first.objects[0].jointBase < 0);
  assert.ok(!inside(first.objects[3]));
  assert.equal(first.objects[4], initial.objects[4]);
  assert.equal(pack(sample(0).objects).bytes, 0);
  for (const time of [0.1, 0.3, 0.5, 1, 0]) {
    const scene = sample(time), frame = pack(scene.objects);
    assert.equal(frame.morphs.morphBytes, 0);
    assert.equal(frame.objects[0].mesh, first.objects[0].mesh);
    assert.ok(frame.bytes > 0 && frame.bytes <= (frame.joints + 3) * 48);
    if (time > 0) {
      assert.notEqual(frame.objects[0].jointBase, frame.objects[1].jointBase);
      assert.equal(frame.morphs.morphPoses, 3);
    }
    if (time === 1) assert.ok(inside(frame.objects[3]));
    for (const [i, object] of scene.objects.slice(0, 4).entries()) {
      const { center, half } = frame.objects[i].skinBox;
      const mesh = object.instance?.mesh ?? object.mesh;
      for (const part of mesh) for (const { points } of graphics.faces(part)) {
        for (const point of points) for (let k = 0; k < 3; k++) assert.ok(Math.abs(point[k] - center[k]) <= half[k] + 1e-9);
      }
    }
    assert.equal(pack(scene.objects).bytes, 0);
  }
  const reordered = pack(initial.objects.toReversed());
  assert.equal(reordered.morphs.morphBytes, first.morphs.morphBytes);
  assert.equal(pack(initial.objects.toReversed()).bytes, 0);
});

test('a held joint pose can change expressions without evaluating any vertices', () => {
  const { sample } = study(), picture = createGamePictureKey(), pack = graphics.stageSkins();
  function frame(time) {
    const scene = sample(time, 'hold'), [object] = scene.objects;
    Object.defineProperty(object, 'mesh', { get() { assert.fail('read posed mesh'); } });
    Object.defineProperty(object.actor, 'pose', { get() { assert.fail('read deformed rest mesh'); } });
    return { key: picture(scene), pose: object.actor.drawPose, data: pack([object]) };
  }
  const a = frame(1.3), b = frame(1.75);
  assert.equal(a.pose, b.pose);
  assert.notEqual(a.key, b.key);
  assert.equal(b.data.bytes, 48);
  assert.equal(b.data.morphs.morphBytes, 0);
  assert.equal(frame(1.75).data.bytes, 0);
  assert.equal(frame(1.3).key, a.key);
});

test('morphNormals() freezes the endpoint basis, preserves explicit directions and leaves default relighting intact', () => {
  const { sample, read } = study(source + `
const turn = plate.shaped("turn")
const repeated = plate.morphNormals()
const bad = block.morphNormals()
`);
  const [plate] = read('plate'), [turned] = read('turn');
  assert.ok(plate.uvs);
  assert.deepEqual(read('repeated'), [plate]);
  assert.throws(() => read('bad'), /needs a mesh with at least one shape/);
  for (const face of graphics.faces(turned)) for (const normal of face.normals) {
    assert.ok(normal.every((v, k) => Math.abs(v - face.normal[k]) < 1e-9));
  }
  const defaults = sample(0.5, 'defaultNormals');
  assert.equal(defaults.objects[0].mesh[0].normals, undefined);
  assert.equal(graphics.stageSkins()(defaults.objects).joints, 0);
  // A pattern with automatic coordinates that would move as it morphs
  // cannot use a static UV buffer.
  assert.equal(graphics.targets.layout([{ ...plate, uvs: undefined, texture: {} }]), undefined);
  assert.equal(graphics.targets.layout(Array(6000).fill(plate)), undefined);
});

test('indices split coincident rest corners if even the eighth displacement differs', () => {
  const triangle = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  const polygon = z => [[0, 0, z], [0, 0, 0], [0, 0, 0]];
  const half = [[0, 0, 1], [0, 0, 1], [0, 0, 1]];
  const rest = [{ kind: 'solid', color: '#ffc37d', center: [0, 0, 0], size: [1, 1, 0.01],
    polygons: [triangle, triangle], normals: [half, half],
    shapes: Array.from({ length: 8 }, (_, i) => ({ name: 'm' + i, moves: [polygon(0), polygon(i === 7 ? 1 : 0)] })) }];
  const object = { position: [0, 0, 0], yaw: 0, scale: 1, morph: { rest, amounts: [['m7', -0.6]] } };
  const pack = graphics.stageSkins();
  const frame = pack([object]);
  const { indices } = graphics.skinBuffers(frame.objects[0].mesh);
  assert.deepEqual([...indices], [0, 1, 2, 3, 1, 2]);
  // Two groups of four weights per corner. The last lane in the
  // Z column of the second group is the only nonzero displacement.
  assert.equal(frame.morphs.morphBytes, 4 * 2 * 48);
  assert.equal(frame.data[12 * (indices[3] * 2 + 1) + 11], 1);
  assert.equal(frame.data[12 * 4 * 2 + 7], Math.fround(-0.6));
  const held = pack([object, object]);
  assert.equal(held.objects[0].jointBase, held.objects[1].jointBase);
  assert.equal(held.bytes, 0);
});

test('a four-weight dot product per attribute preserves all offset components and pads partial groups', () => {
  const triangle = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  const normals = triangle.map(() => [0, 0, 1]);
  const tangents = triangle.map(() => [1, 0, 0, 1]);
  const columns = ['moves', 'normalDeltas', 'tangentDeltas'];
  for (let count = 1; count <= 8; count++) for (let axes = 1; axes <= 3; axes++) {
    const shapes = Array.from({ length: count }, (_, i) => {
      const shape = { name: 'target-' + i };
      for (let field = 0; field < axes; field++) {
        shape[columns[field]] = [triangle.map((_, v) =>
          [0, 1, 2].map(k => (1000 * (i + 1) + 100 * field + 10 * v + k) / 16384))];
      }
      return shape;
    });
    const rest = [{ kind: 'solid', color: '#ffc37d', center: [0, 0, 0], size: [1, 1, 0.01],
      polygons: [triangle], normals: [normals], tangents: [tangents], shapes }];
    const amounts = shapes.map(({ name }, i) => [name, i % 2 ? (i + 1) / 4 : -(i + 1) / 8]);
    const frame = graphics.stageSkins()([{ position: [0, 0, 0], yaw: 0, scale: 1, morph: { rest, amounts } }]);
    const { indices, morphAxes, morphGroups } = graphics.skinBuffers(frame.objects[0].mesh);
    const rows = morphAxes ? morphAxes * morphGroups : count;
    assert.ok(rows <= count);
    assert.equal(frame.morphs.morphBytes, 3 * rows * 48);
    assert.equal(frame.data[3 * rows * 12 + 11], morphAxes);
    if (!morphAxes) continue;
    assert.equal(morphAxes, axes);
    assert.equal(morphGroups, Math.ceil(count / 4));
    const base = 3 * rows * 12;
    for (const [v, corner] of indices.entries()) for (let field = 0; field < axes; field++) {
      for (let k = 0; k < 3; k++) {
        let computed = 0, expected = 0;
        for (let i = 0; i < morphGroups * 4; i++) {
          const record = corner * rows + Math.floor(i / 4) * axes + field;
          const d = frame.data[record * 12 + k * 4 + i % 4];
          if (i < count) expected += shapes[i][columns[field]][0][v][k] * amounts[i][1];
          else assert.equal(d, 0);
          computed += frame.data[base + i] * d;
        }
        assert.equal(computed, expected);
      }
    }
  }
});

test('depth probes follow the same shapes before joint and instance rotations', () => {
  const { sample } = study();
  const frames = [sample(0.13), sample(0.77), sample(1.8)];
  function triangles(mesh) {
    return mesh.flatMap(part => graphics.faces(part).flatMap(({ points }) =>
      points.slice(2).flatMap((p, i) => [points[0], points[i + 1], p].flat())));
  }
  for (const scene of frames) {
    const objects = scene.objects.map(({ position, yaw, scale, morph, actor, instance }, i) => ({
      position, yaw, scale, spin: instance?.spin, morph,
      actor: actor && { drawPose: actor.drawPose }, mesh: morph?.rest ?? scene.objects[i].mesh,
    }));
    const depth = lensGeometry({ view: { lens: {} }, objects }, graphics, skinPoint);
    for (const [i, object] of scene.objects.entries()) {
      const a = triangles(object.mesh), b = triangles(depth.objects[i].mesh);
      assert.equal(a.length, b.length);
      assert.ok(a.length && a.every((value, i) => Math.abs(value - b[i]) < 1e-9));
    }
  }
});

test('a shape-only draw omits the joint attributes and uploads one weight record per distinct change', () => {
  const { sample } = study(), pack = graphics.stageSkins();
  const at = time => sample(time).objects[3];
  const batch = [at(0.1), at(0.4), at(0.7), at(0.1)];
  const frame = pack(batch);
  const buffers = graphics.skinBuffers(frame.objects[0].mesh);
  assert.ok(buffers.rigid && buffers.paint);
  assert.equal(buffers.stride, 6);
  assert.deepEqual([frame.joints, frame.actors, frame.poses], [0, 4, 3]);
  assert.equal(frame.objects[3].jointBase, frame.objects[0].jointBase);
  assert.equal(frame.bytes - frame.morphs.morphBytes, 3 * 48);
  assert.equal(pack(batch).bytes, 0);
  assert.equal(pack([at(0.1), at(0.45), at(0.7)]).bytes, 48);
  assert.equal(pack([at(0.15), at(0.55), at(0.8)]).bytes, 144);
});
