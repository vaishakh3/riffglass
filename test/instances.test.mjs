import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { stageForGlb } from '../src/scene-glb.mjs';

function project(extra = '', output = 'base.withInstances(props)') {
  const { declarations } = compile('main.rg', () => `
const block = box(0.4m, 0.6m, 0.5m)
const origin = point3(0m, 0m, 0m)
const eye = point3(0m, 0m, 5m)
const view = perspective(eye, origin)
const hero = object3d("hero", block, point3(-3m, 0m, 0m))
const base = scene3d([hero], view, "#263143")
${extra}
const output = ${output}
`);
  const evaluator = core.createEvaluator([...declarations]);
  return (key = 'output') => evaluator.evaluate('main.rg#' + key);
}
const prop = 'object3d("prop", block, origin)';
const district = `const props = range(4095).map(i =>
    object3d("tile" + text(i), block, point3(i * 0.5m, 0m, 0m)))`;
const sample = (value, time = '0') => core.sampleScene(value, core.decimal(time));

test('4,096 placements survive a round trip through the Khronos validator and Three.js', async () => {
  const read = project(district);
  const placed = read();
  assert.equal(placed.nodes.length, 4096);
  assert.equal(read('base').nodes.length, 1);
  const frame = sample(placed);
  assert.equal(frame.background, '#263143');
  assert.equal(frame.objects[0].id, 'hero');
  assert.equal(frame.objects[1].id, 'tile0');
  assert.equal(frame.objects.at(-1).id, 'tile4094');
  assert.equal(new Set(frame.objects.map(object => object.mesh)).size, 1);
  const { encode, description } = stageForGlb(frame, 320, 180);
  assert.equal(description.meshes, 1);
  assert.equal(description.triangles, 4096 * 12);
  assert.equal(description.storedTriangles, 12);
  const bytes = Uint8Array.from(encode());
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages.slice(0, 2)));
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer, '');
  const meshes = scene.children.filter(node => node.isMesh);
  assert.equal(meshes.length, 4096);
  assert.equal(new Set(meshes.map(node => node.geometry)).size, 1);
  assert.deepEqual(scene.getObjectByName('tile4094').position.toArray(), [2047, 0, 0]);
});

test('a rigid layer composes with hierarchy, motion, lights, LOD and exact surface queries', () => {
  const read = project(`
const stand = group3d("stand", point3(-2m, 0m, 0m))
    .motion([poseKey(0s, origin), poseKey(1s, point3(-2m, 0m, 0m))])
const rider = object3d("rider", block, point3(-1m, 0m, 0m), parent = "stand")
const props = [${prop}.withDetail(4m, block.paint("#db5544")),
    object3d("tilted", block, point3(2m, 0m, 0m), yaw = 22deg, pitch = 18deg)]
const pair = scene3d([rider, stand], view)
const first = pair.lit(eye).withInstances(props)
const second = pair.withInstances(props).lit(eye)
const plain = scene3d([rider, stand].concat(props), view).lit(eye)
const pick = first.pick(0.5, 0.5)
const ray = second.raycast(eye, origin)
const empty: List<Node3D> = []
`, 'first.withInstances(empty)');
  const first = read('first');
  assert.equal(read(), first);
  for (const t of ['0.8', '0', '1', '0.8']) {
    const actual = sample(first, t);
    assert.deepEqual(actual, sample(read('plain'), t));
    assert.deepEqual(actual, sample(read('second'), t));
    assert.equal(actual.objects[1].mesh[0].color, '#db5544');
    assert.equal(actual.objects[1].full, read('block'));
  }
  for (const query of ['pick', 'ray']) assert.equal(read(query).values[0].id, 'prop');
});

test('a cached group never bypasses limits or duplicate checks on a new base', () => {
  const read = project(district + `
const full = base.withInstances(props)
const clash = scene3d([object3d("tile4094", block, eye)], view).withInstances(props)
const extra = full.withInstances([${prop}])
`, 'full');
  assert.equal(read().nodes.length, 4096);
  assert.throws(() => read('clash'), /Duplicate object ID tile4094/);
  assert.throws(() => read('extra'), /4,096 nodes/);
  assert.throws(() => project('', `base.withInstances([${prop}, ${prop}])`)(), /Duplicate object ID prop/);
  assert.throws(() => project(district, 'scene3d(props, view)')(), /1–256 nodes/);
  assert.throws(() => project('', 'base.withInstances([block])')(), /Node3D/);
});

test('moving, dependent and deformed objects stay in scene3d()', () => {
  for (const entry of [
    'group3d("empty", origin)',
    'object3d("kid", block, origin, parent = "hero")',
    prop + '.tumbling(30deg)',
    prop + '.motion([poseKey(0s, origin), poseKey(1s, eye)])',
    'object3d("face", block.withShape("size", box(1m, 1m, 1m)), origin)',
    prop + '.withDetail(2m, block.withShape("size", box(1m, 1m, 1m)))',
  ]) assert.throws(() => project('', `base.withInstances([${entry}])`)(), /independent rigid objects/, entry);
});

test('hidden and distant levels count against distinct, expanded and triangle budgets', () => {
  for (const [count, model, detail] of [
    [1024, 'box(1m, 1m, 1m)', ''],
    [4095, 'five', ''],
    [2050, 'block', '.withDetail(500m, heavy)'],
  ]) {
    const read = project(`
const five = merge([block, block, block, block, block])
const heavy = sphere(0.5m, sides = 48, bands = 32)
const props = range(${count}).map(i =>
    object3d("far" + text(i), ${model}, point3(0m, 0m, -2500m))${detail})
`);
    assert.throws(() => read(), /1024 distinct mesh parts/, model);
  }
});

test('a stationary list is safe to reuse across changing actors, world queries and masks', () => {
  const read = project(`
const props = [${prop}, object3d("beacon", block, eye)]
const next = base.withInstances(props).withInstances([object3d("last", block, origin)])
const clipped = object3d("distant", block, point3(10000001m, 0m, 0m))
const outside = base.withInstances([clipped])
`);
  const scene = read(), held = sample(scene).objects;
  const next = sample(read('next')).objects;
  assert.deepEqual(next.map(o => o.id), ['hero', 'prop', 'beacon', 'last']);
  assert.equal(held.at(-1), sample(scene, '1').objects.at(-1));
  const t = core.decimal('0'), world = new Map();
  assert.deepEqual(core.sampleScene(scene, t, world).objects, held);
  assert.deepEqual(world.get('beacon').position, [0, 0, 5]);
  const mask = { hidden: new Set(['hero', 'beacon']) };
  assert.deepEqual(core.sampleScene(scene, t, undefined, scene.view, false, false, false, mask).objects, [held[1]]);
  assert.throws(() => sample(read('outside')), /Point coordinates must be finite and inside/);
});

test('camera-specific detail is resampled when the same object list is seen from a new view', () => {
  const read = project(`
const props = [${prop}.withDetail(3m, block.paint("#dd8899"))]
const close = scene3d([hero], perspective(point3(0m, 0m, 2m), origin)).withInstances(props)
`);
  const far = read();
  assert.equal(sample(far).objects[1].mesh[0].color, '#dd8899');
  assert.equal(sample(read('close')).objects[1].mesh, read('block'));
  assert.equal(sample(far).objects[1].mesh[0].color, '#dd8899');
});
