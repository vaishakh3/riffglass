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

test('one rigid shape table stays equivalent to the mixed route across holds, edits and seeks', () => {
  const { sample } = study(), pack = graphics.stageSkins(), mixed = graphics.stageSkins();
  const first = sample(0.12).objects[3], last = sample(0.94).objects[3];
  const [fallback] = sample(0.42, 'defaultNormals').objects;
  const rest = first.morph.rest;
  const edited = { morph: { rest, amounts: [['slide', 1], ['turn', -0.25], ['slide', -0.5]] },
    position: first.position, yaw: first.yaw, scale: first.scale };
  const alias = { ...edited, morph: { rest, amounts: [['slide', -0.5], ['turn', -0.25]] } };
  const rows = frame => frame.objects.filter(o => o !== fallback).map(({ skinBox, jointBase }) => [skinBox, jointBase]);
  for (const group of [[first, last, first, edited, alias], [first, last, first, edited, alias],
    [last, first, fallback], [alias, edited], [first], [first, last, first, edited, alias]]) {
    const a = pack(group), b = mixed([...group, fallback]);
    assert.deepEqual(rows(a), rows(b));
    assert.deepEqual(a.data, b.data);
    for (const field of ['actors', 'poses', 'bytes', 'first', 'last', 'revision', 'morphs']) {
      assert.deepEqual(a[field], b[field], field);
    }
    if (group.length === 5) {
      assert.equal(a.poses, 3);
      assert.equal(a.objects[3].skinBox, a.objects[4].skinBox);
    }
  }
  assert.equal(pack([fallback, fallback]).objects[0], fallback);
});

test('rigid, skinned and fallback slots stay aligned, including a repeated object', () => {
  const { sample } = study(), pack = graphics.stageSkins();
  const [actor, , , first, floor] = sample(0.37).objects;
  const [fallback] = sample(0.37, 'defaultNormals').objects;
  const last = sample(0.81).objects[3];
  const objects = [first, floor, actor, fallback, first, last];
  const result = pack(objects);
  assert.equal(result.actors, 4);
  assert.equal(result.morphs.morphActors, 4);
  assert.equal(result.morphs.morphPoses, 3);
  assert.equal(result.objects[1], floor);
  assert.equal(result.objects[3], fallback);
  assert.equal(result.objects[0].jointBase, result.objects[4].jointBase);
  assert.equal(result.objects[0].skinBox, result.objects[4].skinBox);
  assert.notDeepEqual(result.objects[0].skinBox, result.objects[5].skinBox);
  assert.equal(pack(objects).bytes, 0);
  assert.deepEqual(pack([actor, first, last]).objects.map(item => item.skinBox),
    [2, 0, 5].map(i => result.objects[i].skinBox));
});

test('flat playback, tracking and hidden parents give the same final transforms', () => {
  const { read } = study(), scene = read('ensemble');
  const at = core.decimal(0.29), world = new Map();
  const tracked = core.sampleScene(scene, at, world);
  const flat = core.sampleScene(scene, at);
  assert.equal(world.size, scene.nodes.length);
  assert.deepEqual(flat.objects.map(o => o.morph?.amounts), tracked.objects.map(o => o.morph?.amounts));
  const carrier = { id: 'carrier', pose: { position: [1, 2, 3], yaw: 90, scale: 2 } };
  const child = { ...scene.nodes[3], parent: 'carrier' };
  const grouped = { ...scene, nodes: [carrier, child] };
  const [pose] = core.sampleScene(grouped, at).objects;
  const positions = new Map();
  core.sampleScene(grouped, at, positions, undefined, true);
  assert.deepEqual(pose.position, positions.get(child.id).position);
  assert.equal(pose.yaw, 90);
  assert.equal(pose.scale, 2);
  assert.ok(Math.abs(pose.position[2] + 0.6) < 1e-12);
});

test('equal numeric hashes never merge different poses, even below GPU precision', () => {
  const { sample } = study(), pack = graphics.stageSkins();
  const { morph: { rest }, position, yaw, scale } = sample(0).objects[3];
  assert.deepEqual(rest[0].shapes.map(s => s.name), ['turn', 'slide']);
  const at = (turn, slide, reverse = false) => {
    const amounts = [['turn', turn], ['slide', slide]];
    return { morph: { rest, amounts: reverse ? amounts.toReversed() : amounts }, position, yaw, scale };
  };
  // The first two poses both hash to zero. The next two round to the
  // same float32 header, but their CPU-space bounds must stay distinct.
  const zero = at(0, 0), extreme = at(1 / 32, -31 / 32);
  const poses = [zero, extreme, at(0, 1), at(0, 1 + Number.EPSILON), at(1 / 32, -31 / 32, true), zero];
  const frame = pack(poses);
  const [a, b, c, d, e, f] = frame.objects;
  assert.equal(frame.poses, 4);
  assert.equal(a.jointBase, f.jointBase);
  assert.equal(b.jointBase, e.jointBase);
  assert.notEqual(a.jointBase, b.jointBase);
  assert.notEqual(c.jointBase, d.jointBase);
  assert.notDeepEqual(a.skinBox, b.skinBox);
  const weights = object => frame.data.slice((-object.jointBase - 2) * 12, (-object.jointBase - 2) * 12 + 2);
  assert.deepEqual([...weights(a)], [0, 0]);
  assert.deepEqual([...weights(b)], [1 / 32, -31 / 32]);
  assert.deepEqual(weights(c), weights(d));
  assert.equal(pack(poses).bytes, 0);
});

test('offset clocks agree bit for bit with the reduced fraction across starts, seeks and large common factors', () => {
  const { read } = study();
  const template = read('ensemble'), node = template.nodes[3];
  const times = [core.zero, core.fraction(1n, 60n), core.fraction(17n, 24n), core.decimal(0.12500000000000003),
    core.fraction(36000000000000001n, 72000000000000000n), core.fraction(9203731953692569n, 9007199254740993n)];
  for (let i = 0; i < 32; i++) times.push(core.decimal((i * 0.61803398875 % 1) / 2));
  const seconds = (t, start) => Math.min(1, Math.max(0, core.asNumber(core.sub(t, start))));
  for (const shapingFrom of times) {
    const scene = { ...template, nodes: [{ ...node, shapingFrom }] };
    for (const t of times) {
      const prop = core.sampleScene(scene, t).objects[0];
      const raw = new Map(prop.morph.amounts);
      const want = seconds(t, shapingFrom);
      assert.equal(raw.get('turn'), 2 * want);
      assert.equal(raw.get('slide'), want ? -want : 0);
    }
  }
  const item = core.sampleScene({ ...template, nodes: [node] }, times[1]).objects[0];
  assert.equal(item.mesh, item.mesh);
  assert.deepEqual(Object.keys(item), ['id', 'mesh', 'shaped', 'position', 'yaw', 'scale']);
  assert.equal(Object.hasOwn(item, 'morph'), true);
  assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(item)), 'morph'), false);
});

test('shared clock factors preserve independent shapes and joint blends after seeks and eviction', () => {
  const { read } = study(), ensemble = read('ensemble');
  const [actor, , , rigid] = ensemble.nodes;
  const starts = Array.from({ length: 39 }, (_, i) => core.fraction(-1n, BigInt(18 + i)));
  // Some pairs need a second reduction after cancelling the denominators.
  // Others reduce once, even with products beyond Number.MAX_SAFE_INTEGER.
  starts.push(core.fraction(-1n, 9007199254740993n), core.fraction(-1n, 30n), core.decimal(-0.12500000000000003));
  const times = Array.from({ length: 20 }, (_, i) => core.fraction(1n, BigInt(9 + i)));
  times.unshift(core.fraction(11n, 60n), core.fraction(17n, 60n));
  const nodes = starts.map((shapingFrom, i) => ({ ...rigid, id: 'plate' + i, shapingFrom }));
  const from = starts.at(-3), blend = { clip: 'rest', from: starts.at(-1), amount: 0.25 };
  nodes.push({ ...actor, play: { ...actor.play, from, blend } });
  const scene = { ...ensemble, nodes };
  const channels = actor.mesh[0].shapeClips.find(clip => clip.name === actor.play.clip).tracks;
  for (const t of [...times, ...times.toReversed()]) {
    const elapsed = start => core.asNumber(core.sub(t, start));
    const { objects } = core.sampleScene(scene, t);
    for (const [i, start] of starts.entries()) {
      const seconds = elapsed(start);
      assert.deepEqual(objects[i].morph.amounts, [['slide', -seconds], ['turn', 2 * seconds]]);
    }
    const { actor: pose, morph } = objects.at(-1);
    assert.equal(pose.seconds, elapsed(from));
    assert.equal(pose.blend.seconds, elapsed(blend.from));
    assert.deepEqual(morph.amounts, channels.map(track => [track.shape, core.shapeAmount(track, elapsed(from)) * 0.75]));
  }
});

test('adjacent shape channels can change grids, hold a single key and step at a shared knot', () => {
  const { read } = study(), template = read('ensemble'), node = template.nodes[3];
  const channels = [
    { shape: 'slide', easing: 'linear', keys: [{ time: 0, amount: 0 }, { time: 0.5, amount: 1 }, { time: 1, amount: 0 }] },
    { shape: 'turn', easing: 'step', keys: [{ time: 0.25, amount: -1 }, { time: 0.5, amount: 0 }, { time: 0.75, amount: 2 }] },
    { shape: 'slide', easing: 'smooth', keys: [{ time: 0, amount: 2 }, { time: 0.75, amount: 0 }] },
    { shape: 'turn', easing: 'cubic', keys: [{ time: 0.5, amount: 0.25 }] },
  ];
  for (const region of [[0, 1], [1, 2], [2, 3], [3, 0]]) {
    const shaping = region.map(i => channels[i]);
    const scene = { ...template, nodes: [{ ...node, shaping }] };
    for (const tick of [16, 7, 8, 9, 0, 1, 4, 12, 11, 13, 24]) {
      const prop = core.sampleScene(scene, core.fraction(BigInt(tick), 16n)).objects[0];
      const expected = shaping.map(track => [track.shape, core.shapeAmount(track, tick / 16)]);
      assert.deepEqual(prop.morph.amounts, expected);
      const step = prop.morph.amounts.find(([name]) => name === 'turn');
      if (region.includes(1)) assert.equal(step[1], tick < 8 ? -1 : tick < 12 ? 0 : 2);
    }
  }
});

test('combined skin and expression objects retain lazy public geometry and stable recording fields', () => {
  const { sample } = study();
  const scene = sample(0.42), item = scene.objects[0];
  assert.deepEqual(Object.keys(item), ['id', 'mesh', 'shaped', 'position', 'yaw', 'scale']);
  assert.ok(Object.hasOwn(item, 'actor') && Object.hasOwn(item, 'morph'));
  assert.equal(item.shaped, item.morph);
  const saved = JSON.parse(JSON.stringify(item));
  assert.equal(saved.actor, undefined);
  assert.equal(saved.morph, undefined);
  assert.deepEqual(saved.mesh, JSON.parse(JSON.stringify(item.actor.pose.mesh)));
  Object.defineProperty(item, 'mesh', { get() { throw Error('Baked the actor during live playback.'); } });
  const pack = graphics.stageSkins();
  assert.equal(pack(scene.objects).morphs.morphActors, 4);
});

test('distinct rigid shape tables and their weight records survive fallback switches and reordering', () => {
  const { sample } = study();
  const shape = sample(0.42).objects[3], other = { ...shape.morph, rest: shape.morph.rest.slice() };
  const fallback = sample(0.42, 'defaultNormals').objects[0];
  const pack = graphics.stageSkins(), mixed = graphics.stageSkins();
  const a = { morph: shape.morph, position: shape.position, yaw: shape.yaw, scale: shape.scale, spin: [0, 0, 1, 0] };
  const b = { ...a, morph: other, instance: { spin: [0, 1, 0, 0] } };
  const c = { ...a, morph: sample(0.27).objects[3].morph };
  const d = { ...a, morph: { rest: other.rest, amounts: c.morph.amounts.toReversed() } };
  const frames = [[a, b, c, a, d], [a, b, c, a, d], [d, c, a, b, c], [d, c], [c, c], [a, b, a]];
  let saved, before;
  for (const objects of frames) {
    const frame = pack(objects);
    // The unsupported mesh keeps the second pack on its general path.
    // The other placements must still use exactly the same matrix slots.
    const baseline = mixed([fallback, ...objects]);
    assert.equal(baseline.objects[0], fallback);
    const runs = result => result.objects.filter(o => o !== fallback).map(({ spin, skinBox, jointBase }) => ({ spin, skinBox, jointBase }));
    assert.deepEqual(runs(frame), runs(baseline));
    assert.deepEqual(frame.data, baseline.data);
    for (const field of ['poses', 'actors', 'joints', 'bytes', 'morphs', 'first', 'last', 'grow', 'revision']) {
      assert.deepEqual(frame[field], baseline[field], field);
    }
    if (!saved) {
      assert.equal(frame.morphs.morphMeshes, 2);
      assert.equal(frame.morphs.morphPoses, 4);
      const first = frame.morphs.morphBytes / 48;
      assert.deepEqual(frame.objects.map(o => -o.jointBase - first - 2), [0, 1, 2, 0, 3]);
      assert.equal(frame.objects[0].skinBox, frame.objects[3].skinBox);
      assert.equal(frame.objects[0].spin, a.spin);
      assert.equal(frame.objects[1].spin, b.instance.spin);
      saved = frame.objects.map(o => o.skinBox);
      before = structuredClone(saved);
    } else assert.deepEqual(saved, before);
  }
});

test('rigid shapes enforce the header budget by distinct pose and recover after overflow', () => {
  const { sample } = study();
  const { morph: { rest }, position, yaw, scale } = sample(0).objects[3];
  const actor = weight => ({ position, yaw, scale, morph: { rest, amounts: [['slide', weight]] } });
  const copies = Array.from({ length: 256 }, (_, i) => actor((i - 128) / 128));
  const pack = graphics.stageSkins();
  const held = pack([...copies, actor(0), copies[0]]);
  assert.equal(held.actors, 258);
  assert.equal(held.poses, 256);
  assert.equal(held.objects[128].jointBase, held.objects[256].jointBase);
  assert.equal(held.objects[0].jointBase, held.objects[257].jointBase);
  assert.throws(() => pack([...copies, actor(1)]), /Too many joint transforms/);
  assert.equal(pack(copies).bytes, 0);
  assert.equal(pack([actor(0)]).bytes, 48);
  const narrowed = pack([actor(-0)]);
  assert.equal(narrowed.bytes, 0);
  assert.equal(narrowed.data[(-narrowed.objects[0].jointBase - 2) * 12 + 1], 0);
  assert.equal(pack([actor(0)]).bytes, 0);
});
