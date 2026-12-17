import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { createCollision3d } from '../src/collision3d.mjs';
import { core } from '../src/project.mjs';

const collision = createCollision3d((code, message) => { throw Object.assign(new Error(message), { code }); });
const point = (x, y, z) => ({ x, y, z });
const at = point(0, 0.5, 0);
const half = point(0.25, 0.5, 0.25);
const box = (id, center, size, layer = 1, sensor = false) => collision.box(id, center, size, layer, sensor);

test('sweeps past sensors, stops at a thin wall, and keeps sliding along its face', () => {
  const wall = box('wall', point(2, 0.5, 2), point(0.001, 2, 5));
  const before = box('before', point(0.75, 0.5, 0.3), point(0.1, 0.2, 0.1), 2, true);
  const behind = box('behind', point(4, 0.5, 1.5), point(0.1, 0.2, 0.1), 2, true);
  const floor = box('floor', point(0, -0.5, 0), point(100, 0.5, 100));
  const world = collision.world([behind, wall, floor, before]);
  const move = collision.sweep(world, at, half, point(8, 0, 3), 3);
  assert.deepEqual(move, {
    at: point(1.749, 0.5, 3), blockedX: true, blockedY: false, blockedZ: false,
    grounded: true, contacts: ['wall'], triggers: ['before'],
  });
  assert.deepEqual(collision.sweep(world, move.at, half, point(-1, 0, -1), 3).at, point(0.749, 0.5, 2));
  assert.deepEqual(collision.sweep(world, move.at, half, point(0, 0, 2), 3).at, point(1.749, 0.5, 5));
  assert.deepEqual(collision.sweep(world, at, half, point(8, 0, 3), 2).triggers, ['before', 'behind']);
  assert.deepEqual(collision.overlap(world, point(0.75, 0.5, 0.3), half, 2, true), ['before']);
  assert.deepEqual(collision.overlap(world, move.at, half, 1, false), []);
});

test('resolves simultaneous corners and reports ground only at the final location', () => {
  const crossX = box('a-x', point(1.5, 0.5, 0), point(0.25, 1, 3));
  const crossZ = box('b-z', point(0, 0.5, 1.5), point(3, 1, 0.25));
  const move = scene => collision.sweep(collision.world(scene), at, half, point(3, 0, 3), 1);
  const a = move([crossZ, crossX]);
  assert.deepEqual(a, move([crossX, crossZ]));
  assert.deepEqual(a.at, point(1, 0.5, 1));
  assert.deepEqual(a.contacts, ['a-x', 'b-z']);
  assert.equal(a.blockedX && a.blockedZ, true);

  const floor = collision.world([box('ledge', point(0, -0.5, 0), point(1, 0.5, 1))]);
  const landed = collision.sweep(floor, point(0, 2, 0), half, point(0, -10, 0), 1);
  assert.equal(landed.at.y, 0.5);
  assert.equal(landed.blockedY && landed.grounded, true);
  const off = collision.sweep(floor, point(0, 0.55, 0), half, point(5, -2, 0), 1);
  assert.equal(off.blockedY, true);
  assert.equal(off.grounded, false);
  assert.throws(() => collision.sweep(floor, point(0, 0, 0), half, point(0, 1, 0), 1), /starts inside collider ledge/);
});

test('checks raycast types and orders hits by exact fraction and ID', () => {
  const source = `
    const Space = collisionWorld([
        boxCollider("b", point3(2m, 0m, 0m), point3(1m, 1m, 1m)),
        boxCollider("a", point3(2m, 0m, 0m), point3(1m, 1m, 1m)),
        boxCollider("sensor", point3(0.5m, 0m, 0m), point3(0.1m, 0.1m, 0.1m), layer = 2, sensor = true)
    ])
    fn hitId(hit: Option<RayHit>) -> String {
        match hit {
            Some(block) { return block.id }
            None { return "none" }
        }
    }
    const From = point3(0m, 0m, 0m)
    const To = point3(5m, 0m, 0m)
    const Wall = Space.raycast(From, To)
    const Name = hitId(Wall)
    const Sensor = hitId(Space.raycast(From, To, mask = 2, sensors = true))
    const Miss = hitId(Space.raycast(From, To, mask = 0))
  `;
  const compileSource = text => compile('main.rg', () => text);
  const evaluator = core.createEvaluator([...compileSource(source).declarations]);
  const get = name => evaluator.evaluate(`main.rg#${name}`);
  assert.equal(get('Name'), 'a');
  assert.equal(get('Sensor'), 'sensor');
  assert.equal(get('Miss'), 'none');
  assert.deepEqual(get('Wall').values[0], { id: 'a', at: point(1, 0, 0), distance: 1, normalX: -1, normalY: 0, normalZ: 0 });
  assert.throws(() => compileSource(source.replace('block.id', 'block.velocity')), { code: 'RG205' });
  const inside = collision.ray(collision.world([box('body', at, point(1, 1, 1))]), at, point(2, 0.5, 0), 1, false);
  assert.deepEqual(inside.values[0], { id: 'body', at, distance: 0, normalX: 0, normalY: 0, normalZ: 0 });
});

test('builds collision proxies per mesh part and rejects malformed world inputs', () => {
  const mesh = [
    { center: [0, 0, -2], size: [1, 1, 2] },
    { center: [0, 0, 2], size: [1, 1, 2] },
  ];
  const scene = collision.fromMesh('bridge', mesh, point(1, 0, 0), 1, false);
  assert.deepEqual(scene.map(({ id, low, high }) => [id, low, high]), [
    ['bridge_0', [500, -500, -3000], [1500, 500, -1000]],
    ['bridge_1', [500, -500, 1000], [1500, 500, 3000]],
  ]);
  const world = collision.world(scene);
  assert.equal(collision.ray(world, point(0, 0, 0), point(3, 0, 0), 1, false).variant, 'None');
  assert.throws(() => collision.world([...scene, ...scene]), /Duplicate collider ID bridge_0/);
  assert.throws(() => collision.sweep(world, at, half, point(1, 0, 0), 65_536), /Query masks/);
  assert.throws(() => box('zero', at, point(0, 1, 1)), /at least 1mm/);
});

test('keeps exact endpoint and ID tie rules across spatial index branches', () => {
  const extent = point(0.5, 1, 2);
  const crossing = [
    box('z-far', point(2, 0, -1.5), extent),
    box('a-near', point(2, 0, 1.5), extent),
  ];
  const surround = Array.from({ length: 16 }, (_, index) =>
    box('tile-' + index, point(2, 0, index < 8 ? -5 - index : 5 + index), extent));
  const sensor = box('before', point(1, 0, 0), point(0.5, 1, 1), 4, true);
  const world = collision.world([...surround.reverse(), ...crossing, sensor]);
  const hit = (end, mask = 1, sensors = false) =>
    collision.ray(world, point(0, 0, 0), point(end, 0, 0), mask, sensors);
  assert.equal(hit(1.499).variant, 'None');
  assert.deepEqual(hit(1.5).values[0], { id: 'a-near', at: point(1.5, 0, 0), distance: 1.5, normalX: -1, normalY: 0, normalZ: 0 });
  assert.equal(hit(2, 5, true).values[0].id, 'before');
  assert.equal(hit(2, 5, false).values[0].id, 'a-near');
  const from = point(2, 0, 0);
  const inside = collision.ray(world, from, from, 1, false);
  assert.deepEqual(inside.values[0], { id: 'a-near', at: from, distance: 0, normalX: 0, normalY: 0, normalZ: 0 });
});

test('keeps the final millimeter of support and a sensor touching only the end of a slide', () => {
  const wall = box('wall', point(1.5, 1, 0), point(0.25, 1, 4));
  const floor = box('floor', point(0, -0.5, 0), point(4, 0.5, 4));
  const tip = (id, z) => box(id, point(1.251, 1.002, z), point(0.001, 0.001, 0.001), 2, true);
  const world = collision.world([tip('past', 2.252), tip('corner', 2.251), wall, floor]);
  const start = point(0, 0.501, 0);
  // The wall changes the path. At rest only the corner touches the sensor.
  const moved = collision.sweep(world, start, half, point(4, 0, 2), 3);
  assert.deepEqual(moved.at, point(1, 0.501, 2));
  assert.deepEqual(moved.contacts, ['wall']);
  assert.deepEqual(moved.triggers, ['corner']);
  assert.equal(moved.grounded, true);
  const idle = (y, mask) => collision.sweep(world, point(1, y, 2), half, point(0, 0, 0), mask);
  assert.deepEqual(idle(0.501, 3).triggers, ['corner']);
  assert.deepEqual(idle(0.501, 1).triggers, []);
  assert.equal(idle(0.501, 1).grounded, true);
  assert.equal(idle(0.502, 1).grounded, false);
});
