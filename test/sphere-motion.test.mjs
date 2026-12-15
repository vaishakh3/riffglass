import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { Box3, Vector3 } from 'three';
import { createCollision3d } from '../src/collision3d.mjs';
import { compile } from '../src/compiler.mjs';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function runtime(source) {
  const { declarations } = compile('main.rg', () => source);
  const plans = JSON.parse(JSON.stringify([...declarations]));
  const evaluator = core.createEvaluator(plans);
  return { plans, evaluator, get: id => evaluator.evaluate('main.rg#' + id),
    call: (id, state) => evaluator.layout('main.rg#' + id, state) };
}

// Enter through the compiler and the same evaluator calls used in a stage.
const { call } = runtime(`
record TestBody(id: String, at: Point3, r: Length, m: Float, e: Float, f: Float, k: Float, velocity: Point3)
fn create(b: TestBody) -> SphereBody {
    return sphereBody(b.id, b.at, b.r, b.m, b.e, b.f, b.k).withVelocity(b.velocity)
}
record Query(world: CollisionWorld, start: Point3, end: Point3, radius: Length, mask: Int, sensors: Bool)
fn cast(q: Query) -> Option<SphereHit> {
    return q.world.castSphere(q.start, q.end, q.radius, q.mask, q.sensors)
}
fn overlaps(q: Query) -> List<String> {
    return q.world.overlapSphere(q.start, q.radius, q.mask, q.sensors)
}
record Step(world: CollisionWorld, bodies: List<SphereBody>, dt: Time, gravity: Float, mask: Int)
fn step(s: Step) -> List<SphereBody> {
    return s.world.simulateSpheres(s.bodies, s.dt, s.gravity, s.mask)
}
fn spin(b: SphereBody) -> SphereBody { return b.withSpin(0deg, 360deg, 0deg) }
fn strike(b: SphereBody) -> SphereBody { return b.push(point3(4m, 0m, 0m)) }
fn teleport(b: SphereBody) -> SphereBody { return b.movedTo(point3(2m, 4m, 6m)) }
fn roll(b: SphereBody) -> Node3D { return b.node(sphere(b.radius)) }
`);

const boxes = createCollision3d((code, message) => { throw Object.assign(new Error(message), { code }); });
const p = (x, y, z) => ({ x, y, z });
const origin = p(0, 0, 0);
const box = (id, at, half, layer = 1, sensor = false) => boxes.box(id, at, half, layer, sensor);
const floor = box('floor', p(0, -0.5, 0), p(50, 0.5, 50));
const ground = boxes.world([floor]), free = boxes.world([]);
const cube = box('unit', origin, p(1, 1, 1));
const unit = boxes.world([cube]);
const ball = (id, at, velocity = origin, { r = 0.5, m = 1, e = 0, f = 0.5, k = 0 } = {}) =>
  call('create', { id, at, r, m, e, f, k, velocity });
const step = (world, bodies, seconds = 1 / 60, gravity = 9.81, mask = 65535) =>
  call('step', { world, bodies, dt: core.decimal(seconds), gravity, mask });
const cast = (world, start, end, radius = 0.5, mask = 65535, sensors = false) =>
  call('cast', { world, start, end, radius, mask, sensors }).values[0];
const overlap = (world, start, radius, mask = 65535, sensors = false) =>
  call('overlaps', { world, start, radius, mask, sensors });
const near = (a, b, epsilon = 1e-9) => assert.ok(Math.abs(a - b) <= epsilon, `${a} differs from ${b}`);
const normal = hit => [hit.normalX, hit.normalY, hit.normalZ];

test('finite sphere casts distinguish the center, closest point and normal on faces, edges and corners', () => {
  const hit = cast(unit, p(-2, 0, 0), p(-1.5, 0, 0));
  assert.equal(hit.fraction, 1);
  assert.equal(hit.distance, 0.5);
  assert.deepEqual(hit.at, p(-1.5, 0, 0));
  assert.deepEqual(hit.point, p(-1, 0, 0));
  assert.deepEqual(normal(hit), [-1, 0, 0]);
  const edge = cast(unit, p(-3, 1.3, 0), p(2, 1.3, 0));
  near(edge.at.x, -1.4);
  near(edge.fraction, 0.32);
  near(edge.normalX, -0.8);
  near(edge.normalY, 0.6);
  assert.deepEqual(edge.point, p(-1, 1, 0));
  const corner = cast(unit, p(-3, -3, -3), p(0, 0, 0));
  near(corner.distance, 2 * Math.sqrt(3) - 0.5);
  for (const n of normal(corner)) near(n, -1 / Math.sqrt(3));
  assert.deepEqual(corner.point, p(-1, -1, -1));
  // A sharp expanded box would catch this one in mid-air.
  assert.equal(cast(unit, p(-3, 1.4, 1.4), p(3, 1.4, 1.4)), undefined);
  assert.equal(cast(unit, p(-2, 1.5, 0), p(0, 1.5, 0)).fraction, 0.5);
  assert.equal(cast(unit, p(-2, 1.5000001, 0), p(0, 1.5000001, 0)), undefined);
  const tiny = cast(unit, p(10000, 1.0006, 1.0008), p(-10000, 1.0006, 1.0008), 0.001);
  near(tiny.distance, 9999);
  near(tiny.normalX, 0, 1e-8);
  near(tiny.normalY, 0.6);
  near(tiny.normalZ, 0.8);
});

test('a touching cast includes its start, an overlap requires penetration and a buried cast has no normal', () => {
  const start = p(-1.5, 0, 0);
  assert.deepEqual(overlap(unit, start, 0.5), []);
  assert.deepEqual(overlap(unit, p(-1.4999999, 0, 0), 0.5), ['unit']);
  assert.deepEqual(normal(cast(unit, start, start)), [-1, 0, 0]);
  assert.equal(cast(unit, start, p(-3, 0, 0)).distance, 0);
  assert.equal(cast(unit, p(2, 0, 0), p(2, 0, 0)), undefined);
  for (const a of [p(-1.4, 0, 0), origin]) {
    const hit = cast(unit, a, origin);
    assert.equal(hit.distance, 0);
    assert.deepEqual(normal(hit), [0, 0, 0]);
  }
});

test('the shared spatial index keeps lexical ties and applies masks and sensor rules per query', () => {
  const far = Array.from({ length: 47 }, (_, i) => box('extra-' + i, p(0, i % 2 ? 20 : -20, i - 24), p(1, 1, 1)));
  const half = p(0.25, 1, 1);
  const colliders = [box('z', origin, half), box('switch', p(-2, 0, 0), half, 4, true), box('a', origin, half, 2)];
  const a = p(-5, 0, 0), b = p(5, 0, 0);
  for (const world of [boxes.world(colliders), boxes.world([...far, ...colliders])]) {
    assert.equal(cast(world, a, b).id, 'a');
    assert.equal(cast(world, a, b, 0.5, 1).id, 'z');
    assert.equal(cast(world, a, b, 0.5, 4), undefined);
    assert.equal(cast(world, a, b, 0.5, 7, true).id, 'switch');
    assert.deepEqual(overlap(world, origin, 3), ['a', 'z']);
    assert.deepEqual(overlap(world, origin, 3, 7, true), ['switch']);
    assert.deepEqual(overlap(world, origin, 3, 0), []);
    assert.equal(boxes.ray(world, a, b, 7, false).values[0].id, 'a');
  }
});

test('sphere casts match a separate search over Three.js Box3 distance, including misses', () => {
  const bounds = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));
  const start = new Vector3(), end = new Vector3(), position = new Vector3(), n = new Vector3();
  let seed = 42, hits = 0;
  const rand = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
  const value = () => rand() * 8 - 4;
  const dist = t => bounds.distanceToPoint(position.lerpVectors(start, end, t));
  for (let i = 0; i < 3000; i++) {
    start.set(value(), value(), value());
    end.set(value(), value(), value());
    const r = 0.001 + 2 * rand();
    const found = cast(unit, start, end, r);
    // Distance to a convex box is convex along a segment. Find its
    // minimum, then bisect on the portion before that minimum.
    let lo = 0, hi = 1;
    for (let j = 0; j < 75; j++) {
      const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
      if (dist(a) < dist(b)) hi = b;
      else lo = a;
    }
    if (dist(hi) > r) {
      assert.equal(found, undefined);
      continue;
    }
    hits++;
    lo = 0;
    for (let j = 0; j < 55; j++) {
      const mid = (lo + hi) / 2;
      if (dist(mid) > r) lo = mid;
      else hi = mid;
    }
    near(found.fraction, hi);
    near(found.distance, start.distanceTo(end) * hi);
    if (found.fraction) {
      position.lerpVectors(start, end, hi);
      bounds.clampPoint(position, n).sub(position).normalize().negate();
      normal(found).forEach((v, i) => near(v, n.getComponent(i)));
    }
  }
  assert.ok(hits > 1400 && hits < 1650);
});

test('a 2 mm wall reflects a fast ball twice without reporting sensors beyond its actual route', () => {
  const gate = (id, x, sensor = false) => box(id, p(x, 0, 0), p(0.001, 1, 1), sensor ? 2 : 1, sensor);
  const room = boxes.world([gate('right', 1.101), gate('left', -1.101),
    gate('out', 0.75, true), gate('back', -0.75, true), gate('past', 1.4, true), gate('start', 0, true)]);
  const cue = ball('cue', origin, p(500, 0, 0), { r: 0.1, e: 1 });
  const [moved] = step(room, [cue], 0.008, 0);
  assert.deepEqual(moved.contacts, ['left', 'right']);
  assert.deepEqual(moved.triggers, ['back', 'out', 'start']);
  near(moved.at.x, 0);
  near(moved.velocity.x, 500);
  assert.deepEqual(moved.impacts.map(h => h.id), ['right', 'left']);
  for (const [i, hit] of moved.impacts.entries()) {
    near(hit.fraction, i === 0 ? 0.25 : 0.75);
    near(hit.point.x, i === 0 ? 1.1 : -1.1);
    near(hit.impulse, 1000);
    near(hit.speed, 500);
  }
  const [pass] = step(room, [cue], 0.008, 0, 2);
  assert.deepEqual(pass.triggers, ['out', 'past', 'start']);
  near(pass.at.x, 4);
  const [fast] = step(room, [cue], 0.08, 0);
  assert.equal(fast.impacts.length, 20);
  near(fast.at.x, 0);
  near(fast.velocity.x, 500);
  assert.deepEqual(cue.at, origin);
  assert.deepEqual(cue.impacts, []);
});

test('elastic and inelastic collisions use relative speed and both masses, independent of input order', () => {
  for (const e of [0, 0.35, 1]) for (const m of [1, 2, 8]) {
    const a = ball('a', p(-1, 0, 0), p(6, 0, 0), { m, e });
    const b = ball('b', p(1, 0, 0), p(-2, 0, 0));
    const [after, other] = step(free, [a, b], 0.25, 0);
    assert.deepEqual(step(free, [b, a], 0.25, 0), [other, after]);
    near(after.velocity.x * m + other.velocity.x, 6 * m - 2);
    near(other.velocity.x - after.velocity.x, 8 * e);
    near(after.at.x, -0.25 + after.velocity.x / 8);
    near(other.at.x, 0.75 + other.velocity.x / 8);
    assert.equal(after.impacts.length, 1);
    near(after.impacts[0].fraction, 0.5);
    near(after.impacts[0].impulse, (1 + e) * 8 * m / (1 + m));
    near(other.impacts[0].impulse, after.impacts[0].impulse);
    near(after.impacts[0].point.x, 0.25);
    near(other.impacts[0].point.x, 0.25);
    assert.equal(after.impacts[0].id, 'b');
    assert.equal(other.impacts[0].id, 'a');
    assert.equal(after.impacts[0].normalX, -other.impacts[0].normalX);
  }
});

test('glancing blows preserve tangential speed, a tangent passes, and a rounded corner deflects', () => {
  const a = ball('a', p(-2, 0.6, 0), p(12, 0, 0), { f: 0, e: 1 });
  const b = ball('b', origin);
  const [left, right] = step(free, [a, b], 0.2, 0);
  near(left.velocity.x, 4.32);
  near(left.velocity.y, 5.76);
  near(right.velocity.x, 7.68);
  near(right.velocity.y, -5.76);
  near(left.impacts[0].fraction, 0.5);
  const [touch] = step(free, [{ ...a, at: p(-2, 1, 0) }, b], 0.2, 0);
  assert.equal(touch.impacts.length, 0);
  near(touch.at.x, 0.4);
  const [corner] = step(unit, [{ ...a, at: p(-2, 1.3, 0) }], 0.1, 0);
  near(corner.velocity.x, -3.36);
  near(corner.velocity.y, 11.52);
  near(corner.impacts[0].fraction, 0.5);
  const [miss] = step(unit, [{ ...a, at: p(-2, 1.4, 1.4) }], 0.2, 0);
  assert.deepEqual(miss.impacts, []);
  near(miss.at.x, 0.4);
});

test('surface friction turns a sliding sphere into a no-slip roll, then rolling resistance stops it', () => {
  let marble = ball('marble', p(0, 0.5, 0), p(7, 0, 0));
  for (let tick = 0; tick < 120; tick++) [marble] = step(ground, [marble]);
  // Conserving angular momentum about the contact gives 5/7 of the original speed.
  near(marble.velocity.x, 5);
  near(marble.spinZ * Math.PI / 180, -10);
  assert.equal(marble.grounded, true);
  assert.deepEqual(marble.impacts, []);
  const x = marble.at.x;
  marble = { ...marble, rolling: 0.25 };
  for (let tick = 0; tick < 130; tick++) {
    [marble] = step(ground, [marble]);
    near(marble.velocity.x + marble.radius * marble.spinZ * Math.PI / 180, 0);
    near(marble.at.y, 0.5);
  }
  near(marble.at.x - x, 25 / (2 * 9.81 * 0.25), 0.05);
  near(marble.velocity.x, 0);
  near(marble.spinZ, 0);
  const [slip] = step(ground, [ball('ice', p(0, 0.5, 0), p(7, 0, 0), { f: 0 })]);
  near(slip.velocity.x, 7);
  near(slip.spinZ, 0);
});

test('one ball can stick to felt, coast on glass and rebound from a rubber rail', () => {
  const { get } = runtime(`
const origin = point3(0m, -0.5m, 0m)
const floor = boxCollider("floor", origin, point3(5m, 0.5m, 5m))
const ice = floor.withContact(friction = 0, rolling = 0)
const cloth = ice.withContact(bounce = 0, friction = 1).withContact(rolling = 0.25)
const pad = boxCollider("pad", point3(2m, 0.5m, 0m), point3(0.5m, 0.5m, 4m)).withContact(0.75, 0)
const glass = collisionWorld([ice])
const baize = collisionWorld([cloth])
const world = collisionWorld([cloth, pad])
`);
  const falling = ball('cue', p(0, 0.8, 0), p(0, -4, 0), { e: 1, f: 0.5 });
  const land = w => step(get(w), [falling], 0.1, 10)[0];
  assert.equal(land('glass').velocity.y, 5);
  const flat = land('baize');
  assert.ok(flat.grounded);
  near(flat.at.y, 0.5);
  near(flat.velocity.y, 0);
  near(flat.impacts[0].fraction, 0.6);
  near(flat.impacts[0].impulse, 5);
  const sliding = ball('marble', p(0, 0.5, 0), p(7, 0, 0), { f: 0, k: 1 });
  const [coast] = step(get('glass'), [sliding], 0.1, 10);
  near(coast.velocity.x, 7);
  near(coast.spinZ, 0);
  const [slow] = step(get('baize'), [sliding], 0.1, 10);
  near(slow.velocity.x, 5.75);
  assert.ok(slow.spinZ < 0);
  const hard = { ...falling, at: p(0.5, 0.5, 0), velocity: p(8, 0, 0), spinZ: -90 };
  const [rebound] = step(get('world'), [hard], 0.1, 0);
  near(rebound.velocity.x, -6);
  near(rebound.velocity.y, 0);
  near(rebound.impacts[0].fraction, 0.625);
  near(rebound.impacts[0].impulse, 14);
  near(rebound.spinZ, -90);
  assert.equal(rebound.bounce, 1);
  assert.equal(rebound.friction, 0.5);
  assert.deepEqual(get('floor'), box('floor', p(0, -0.5, 0), p(5, 0.5, 5)));
});

test('contact response rejects sensors and out-of-range coefficients at the call site', () => {
  const expr = 'boxCollider("ice", point3(0m, 1m, 0m), point3(1m, 1m, 1m)';
  for (const [sensor, args] of [[true, '1'], [false, '-0.1'], [false, 'friction = 1.01'], [false, 'rolling = -0.01']]) {
    const { get } = runtime(`const surface = ${expr}, sensor = ${sensor}).withContact(${args})`);
    assert.throws(() => get('surface'), { code: 'RG428' });
  }
  assert.throws(() => runtime(`const wall = ${expr}).withContact(1m)`), /Float/);
});

test('push changes velocity by impulse over mass, spin drives the mesh, and teleport resets contact state', () => {
  const input = ball('mark', p(0, 0.5, 0), origin, { f: 0, m: 2 });
  const [moved] = step(ground, [call('strike', call('spin', input))], 0.25);
  const node = call('roll', moved);
  assert.deepEqual(node.pose.position, [0.5, 0.5, 0]);
  assert.equal(node.id, 'mark');
  const [x, y, z] = core.rotated(node.pose.tilt, [1, 0, 0]);
  near(x, 0);
  near(y, 0);
  near(z, -1);
  const reset = call('teleport', moved);
  assert.deepEqual(reset.at, p(2, 4, 6));
  assert.deepEqual(reset.velocity, moved.velocity);
  assert.equal(reset.grounded, false);
  assert.deepEqual(reset.contacts, []);
  assert.deepEqual(call('roll', reset).pose.tilt, node.pose.tilt);
  assert.deepEqual(input.velocity, origin);
  assert.deepEqual(input.contacts, []);
});

test('simultaneous contacts and supported stacks are stable without changing list order', () => {
  const bodies = Array.from({ length: 32 }, (_, i) => ball('orb-' + i, p(0, i + 0.5, 0)));
  let result = bodies;
  for (let tick = 0; tick < 60; tick++) result = step(ground, result);
  assert.ok(result.every((b, i) => b.grounded && !b.impacts.length && b.at.y === i + 0.5 && b.velocity.y === 0));
  assert.deepEqual(step(ground, bodies.slice().reverse()).reverse(), result);
  const corner = boxes.world([box('side', p(2, 0, 0), p(0.5, 1, 5)), box('back', p(0, 0, 2), p(5, 1, 0.5))]);
  const [cue] = step(corner, [ball('cue', origin, p(10, 0, 10), { e: 1, f: 0 })], 0.2, 0);
  near(cue.at.x, 0);
  near(cue.at.z, 0);
  near(cue.velocity.x, -10);
  near(cue.velocity.z, -10);
  assert.deepEqual(cue.contacts, ['back', 'side']);
  assert.equal(cue.impacts.length, 2);
  for (const hit of cue.impacts) near(hit.fraction, 0.5);
});

test('invalid starts and excessive work give diagnostics before state can escape', () => {
  const cue = ball('cue', origin);
  const rejects = fn => assert.throws(fn, { code: 'RG428' });
  for (const opt of [{ r: 0.0001 }, { m: 0 }, { f: -1 }, { e: 1.1 }, { k: 2 }]) rejects(() => ball('x', origin, origin, opt));
  rejects(() => ball('a b', origin));
  rejects(() => ball('too_fast', origin, p(1001, 0, 0)));
  rejects(() => cast(unit, origin, origin, 0));
  rejects(() => overlap(unit, origin, 0.01, 65536));
  rejects(() => step(free, [cue], 0));
  rejects(() => step(free, [cue], 0.251));
  rejects(() => step(free, [cue], 0.01, 1001));
  rejects(() => step(free, [cue, cue]));
  rejects(() => step(free, [cue, { ...cue, id: 'second' }]));
  rejects(() => step(free, Array(33).fill(cue)));
  rejects(() => step(unit, [cue]));
  rejects(() => step(unit, [{ ...cue, id: 'unit', at: p(5, 0, 0) }]));
  rejects(() => step(free, [{ ...cue, qw: 0 }]));
  const cage = boxes.world([box('l', p(-1.1, 0, 0), p(0.5, 1, 1)), box('r', p(1.1, 0, 0), p(0.5, 1, 1))]);
  rejects(() => step(cage, [ball('fast', origin, p(500, 0, 0), { e: 1 })], 0.25, 0));
  assert.throws(() => runtime('const x = sphereBody("x", point3(0m, 0m, 0m), 0.5)'), /Length/);
});

test('repeated tiny contacts cannot trap a lighter ball between another ball and a wall', () => {
  const room = boxes.world([floor, box('d', p(0, 3, -4.5), p(5, 5, 0.5))]);
  const a = ball('b3', p(-2.327802, 0.620955, -3.005435), p(-0.239052, -2.277691, -0.298692),
    { m: 3.467959, r: 0.36, f: 0.18296, k: 0.025, e: 0.83715 });
  const b = ball('b5', p(-2.554272, 0.361122, -3.637741), p(-1.305974, -1.346795, -2.249741),
    { m: 0.158183, r: 0.36, f: 0.51767, k: 0.025, e: 0.56605 });
  let pair = [{ ...a, spinX: 113.545, spinY: -20.069, spinZ: -181.944 },
    { ...b, spinX: 106.467, spinY: 46.081, spinZ: 12.186 }];
  for (let tick = 0; tick < 60; tick++) {
    const next = step(room, pair);
    assert.deepEqual(next, step(room, pair.slice().reverse()).reverse());
    assert.ok(next.every(s => s.at.y >= 0.36 - 1e-9 && s.at.z >= -3.64 - 1e-9));
    const [l, r] = next.map(s => s.at);
    assert.ok(Math.hypot(l.x - r.x, l.y - r.y, l.z - r.z) >= 0.72 - 1e-9);
    if (!tick) assert.ok(next[1].impacts.length > 10);
    pair = next;
  }
});

const gameSource = `
const ground = boxCollider("floor", point3(0m, -0.5m, 0m), point3(8m, 0.5m, 4m)).withContact(bounce = 0.1)
const cushion = boxCollider("end", point3(2m, 0.3m, 0m), point3(0.1m, 0.3m, 4m))
const stop = boxCollider("start", point3(-2m, 0.3m, 0m), point3(0.1m, 0.3m, 4m))
const table = collisionWorld([ground, cushion, stop])
const start = point3(1m, 0.1m, 0m)
const ball = sphereBody("cue", start, 0.1m, bounce = 0.8, rolling = 0.015)
const launch = ball.withVelocity(point3(6m, 0m, 0m))
const aim = table.castSphere(point3(1m, 0.2m, 0m), point3(3m, 0.2m, 0m), 0.1m)
const marble = sphere(0.1m)

event Contact(id: String, fraction: Float, impulse: Float)
record Bed(balls: List<SphereBody>, line: Option<SphereHit>, energy: Float)
const view = perspective(point3(0m, 3m, 4m), point3(0m, 0m, 0m))
const other = sphereBody("red", point3(1.55m, 0.1m, 0m), 0.1m, bounce = 0.94)
system tick(old: Bed, input: WorldInput) -> Bed {
    let updated = table.simulateSpheres(old.balls, input.dt)
    var energy = old.energy
    for ball in updated {
        for hit in ball.impacts {
            energy = energy + hit.speed * hit.impulse
            emit Contact(hit.id, hit.fraction, hit.impulse)
        }
    }
    return Bed(updated, old.line, energy)
}
fn draw(state: Bed) -> Scene3D {
    var nodes: List<Node3D> = []
    for item in state.balls { nodes = nodes.append(item.node(marble)) }
    return scene3d(nodes, view)
}
game Cue {
    initial = Bed([launch.withSpin(0deg, 3deg, 0deg), other], aim, 0.0)
    tickRate = 60
    saveVersion = 1
    step = tick
    draw = draw
}
export Cue to "cue.html"
`;

test('a saved pose, sphere hit and impact list resume identically at every tick', () => {
  const { get, evaluator, plans } = runtime(gameSource);
  const game = { id: 'main.rg#Cue', ...get('Cue') };
  const codec = createGameSaveCodec(plans, game, core, evaluator);
  const continuous = core.makeAuthoredGame(game, evaluator);
  let resumed = core.makeAuthoredGame(game, evaluator);
  let count = 0;
  for (let i = 0; i < 240; i++) {
    const ref = continuous.step({});
    const { state, tick } = resumed.step({});
    const saved = codec.decode(codec.encode({ tick, state }));
    assert.deepEqual(saved.state, ref.state);
    assert.equal(saved.tick, ref.tick);
    resumed = core.makeAuthoredGame(game, evaluator, saved);
    const scene = resumed.snapshot().scene;
    assert.deepEqual(scene.objects.map(o => o.turns), ref.scene.objects.map(o => o.turns));
    for (const o of scene.objects) near(Math.hypot(...o.turns.tilt), 1);
    assert.equal(state.line.values[0].id, 'end');
    count += state.balls.reduce((c, b) => c + b.impacts.length, 0);
  }
  assert.ok(count > 6);
});

function packaged(t, source = gameSource) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-marble-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  const path = join(root, build(project, project.target('Cue')).output);
  return { root, project, path };
}

test('the offline player only embeds the solver on demand and a compact capture replays every impact', t => {
  const { root, path, project } = packaged(t);
  assert.match(readFileSync(path, 'utf8'), /function createSphereMotion/);
  const { path: plain } = packaged(t, `
record State(amount: Int)
system tick(old: State, input: WorldInput) -> State { return old }
fn draw(s: State) -> Scene3D {
    let p = point3(0m, 0m, 0m)
    return scene3d([object3d("bead", sphere(0.1m), p)], perspective(point3(0m, 0m, 3m), p))
}
game Cue { initial = State(1) step = tick draw = draw }
export Cue to "cue.html"
`);
  assert.doesNotMatch(readFileSync(plain, 'utf8'), /function createSphereMotion/);
  writeFileSync(join(root, 'play.json'), JSON.stringify({ commands: [{ ticks: 120, keys: [] }] }));
  const saved = capture(project, 'Cue', 'takes/played.take', undefined, 'play.json', { compact: true });
  const { events } = JSON.parse(readFileSync(join(root, saved.output)));
  assert.ok(events.length >= 8);
  assert.equal(events[0].fields.id, 'red');
  assert.ok(events[0].fields.fraction > 0 && events[0].fields.fraction < 1);
  assert.equal(replay(project, 'Cue', saved.replay).ticks, 120);
});

test('a browser save after impact agrees with the CLI including orientation and spin', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 120000,
}, async t => {
  const { chromium } = await import('playwright');
  const { root, path, project } = packaged(t);
  const { value: game, evaluator } = project.game('Cue');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(path).href);
  await page.click('#menu-play');
  await page.waitForFunction(() => Number(document.getElementById('ticks').textContent.replace(/\D/g, '')) >= 25);
  await page.keyboard.press('Escape');
  await page.locator('#saves summary').click();
  const pending = page.waitForEvent('download');
  await page.click('#download-save');
  const file = join(root, 'cue.rgsave');
  await (await pending).saveAs(file);
  const saved = JSON.parse(readFileSync(file));
  assert.equal(saved.game, game.id);
  assert.ok(saved.tick >= 25);
  const session = core.makeAuthoredGame(game, evaluator);
  for (let i = 0; i < saved.tick; i++) session.step({});
  const reference = session.snapshot().state;
  assert.ok(reference.energy > 0);
  near(saved.state.energy, reference.energy, 1e-6);
  for (const [i, b] of reference.balls.entries()) {
    const other = saved.state.balls[i];
    for (const key of ['spinX', 'spinY', 'spinZ', 'qx', 'qy', 'qz', 'qw']) near(Number(other[key]), b[key], 1e-7);
    for (const key of ['x', 'y', 'z']) near(Number(other.at[key]), b.at[key]);
  }
  assert.deepEqual(errors, []);
});
