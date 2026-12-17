import assert from 'node:assert/strict';
import test from 'node:test';
import { createCollision3d } from '../src/collision3d.mjs';

const collision = createCollision3d((code, message) => { throw Object.assign(new Error(message), { code }); });
const point = (x, y, z) => ({ x, y, z });
const zero = point(0, 0, 0);
const cube = point(0.5, 0.5, 0.5);
const box = (id, center, size, layer = 1, sensor = false) => collision.box(id, center, size, layer, sensor);
const body = (id, at, { velocity = zero, mass = 1, bounce = 0, friction = 0.5, half = cube } = {}) =>
  collision.body(id, at, half, velocity, mass, bounce, friction);
const floor = box('floor', point(0, -0.5, 0), point(50, 0.5, 50));
const dt = 1 / 60;

function run(world, bodies, ticks, each) {
  for (let tick = 0; tick < ticks; tick++) {
    bodies = collision.simulate(world, bodies, dt, 9.81, 65535);
    each?.(bodies, tick);
  }
  return bodies;
}

test('surface properties affect a fixed support, leave bodies unchanged and respect masks', () => {
  const slick = collision.contact(floor, 0, 0, 1);
  const rough = collision.contact(floor, 0, 1);
  const crate = body('sled', point(0, 0.5, 0), { velocity: point(4, 0, 0), friction: 0.45 });
  const glide = surface => collision.simulate(collision.world([surface]), [crate], 0.1, 10, 1)[0];
  assert.equal(glide(slick).velocity.x, 4);
  assert.equal(glide(rough).velocity.x, 3);
  assert.equal(glide(floor).velocity.x, 3.55);
  assert.equal(glide(rough).friction, 0.45);
  assert.equal(floor.response, undefined);
  const wall = collision.contact(box('rail', point(2, 1, 0), point(0.5, 1, 4), 2), 0.75);
  const world = collision.world([slick, wall]);
  const player = body('hero', point(0.8, 0.5, 0), { velocity: point(4, 0, 0) });
  const bank = mask => collision.simulate(world, [player], 0.1, 0, mask)[0];
  assert.equal(bank(3).velocity.x, -3);
  assert.equal(bank(1).velocity.x, 4);
  assert.equal(bank(3).bounce, 0);
  const pad = collision.contact({ ...wall, id: 'air' }, 0);
  for (const pair of [[pad, wall], [wall, pad]]) {
    const [stopped] = collision.simulate(collision.world(pair), [player], 0.1, 0, 2);
    assert.equal(stopped.velocity.x, 0);
  }
});

function separate(bodies) {
  for (const a of bodies) for (const b of bodies) {
    if (a.id < b.id) assert.ok(['x', 'y', 'z'].some(axis => Math.abs(a.at[axis] - b.at[axis]) >= a.half[axis] + b.half[axis] - 1e-9), `${a.id} overlaps ${b.id}`);
  }
}

test('drops a body in free fall at the analytic rate and brings it to rest on the floor', () => {
  const world = collision.world([floor]);
  const falling = run(world, [body('crate', point(0, 10.5, 0))], 60);
  // One second of semi-implicit steps: 0.5·g·t²·(1 + 1/60).
  assert.ok(Math.abs(10.5 - falling[0].at.y - 0.5 * 9.81 * (1 + 1 / 60)) < 0.04);
  assert.ok(Math.abs(falling[0].velocity.y + 9.81) < 0.01);
  const resting = run(world, falling, 120);
  assert.deepEqual(resting[0].at, point(0, 0.5, 0));
  assert.deepEqual(resting[0].velocity, zero);
  assert.equal(resting[0].grounded, true);
  assert.deepEqual(resting[0].contacts, ['floor']);
});

test('bounces lower each time and never gains height', () => {
  const world = collision.world([floor]);
  const peaks = [];
  let top = 0;
  const rested = run(world, [body('ball', point(0, 5, 0), { bounce: 0.6 })], 900, ([ball]) => {
    if (ball.contacts.includes('floor')) {
      if (top > 0.51) peaks.push(top);
      top = 0;
    } else top = Math.max(top, ball.at.y);
  });
  assert.ok(peaks.length >= 4, JSON.stringify(peaks));
  for (let index = 1; index < peaks.length; index++) assert.ok(peaks[index] < peaks[index - 1]);
  // The first rebound keeps bounce² of the 4.5 m drop above the resting height.
  assert.ok(Math.abs(peaks[1] - 0.5 - 4.5 * 0.36) < 0.12, String(peaks[1]));
  assert.deepEqual(rested[0].at, point(0, 0.5, 0));
  assert.deepEqual(rested[0].velocity, zero);
});

test('slides to a stop under friction over the expected distance and keeps going without it', () => {
  const world = collision.world([floor]);
  const [sled] = run(world, [body('sled', point(0, 0.5, 0), { velocity: point(4, 0, 0), friction: 0.5 })], 240);
  // v² / (2·μ·g) = 1.63 m.
  assert.ok(Math.abs(sled.at.x - 16 / (2 * 0.5 * 9.81)) < 0.06, String(sled.at.x));
  assert.deepEqual(sled.velocity, zero);
  const [puck] = run(world, [body('puck', point(0, 0.5, 0), { velocity: point(4, 0, 0), friction: 0 })], 60);
  assert.ok(Math.abs(puck.at.x - 4) < 0.01);
  assert.equal(puck.velocity.x, 4);
});

test('conserves momentum when bodies strike each other, for equal and unequal masses', () => {
  const world = collision.world([floor]);
  const strike = (massA, massB, bounce) => {
    let hit;
    run(world, [
      body('a', point(-2, 0.5, 0), { velocity: point(3, 0, 0), mass: massA, bounce, friction: 0 }),
      body('b', point(0, 0.5, 0), { mass: massB, bounce, friction: 0 }),
    ], 60, bodies => { if (!hit && bodies[0].contacts.includes('b')) hit = bodies; separate(bodies); });
    assert.ok(hit);
    assert.deepEqual(hit[1].contacts, ['a', 'floor']);
    return hit.map(item => item.velocity.x);
  };
  assert.deepEqual(strike(1, 1, 1), [0, 3]);
  assert.deepEqual(strike(1, 1, 0), [1.5, 1.5]);
  const [light, heavy] = strike(1, 3, 1);
  assert.ok(Math.abs(light + 1.5) < 0.002 && Math.abs(heavy - 1.5) < 0.002);
  assert.ok(Math.abs(light + 3 * heavy - 3) < 0.004);
});

test('stacks boxes without overlap or drift and carries a rider on a moving box', () => {
  const world = collision.world([floor, box('wall', point(6, 1, 0), point(0.5, 2, 5))]);
  const tower = Array.from({ length: 6 }, (_, level) => body(`level-${level}`, point(0, 0.6 + level * 1.2, 0)));
  const settled = run(world, tower, 240, separate);
  settled.forEach((item, level) => {
    assert.deepEqual(item.at, point(0, 0.5 + level, 0));
    assert.deepEqual(item.velocity, zero);
    assert.equal(item.grounded, true);
  });
  assert.deepEqual(run(world, settled, 600), settled);

  const moving = run(world, [
    body('cart', point(0, 0.5, 0), { velocity: point(2, 0, 0), friction: 0 }),
    body('rider', point(0, 1.5, 0), { velocity: point(2, 0, 0), friction: 1 }),
  ], 60, separate);
  assert.ok(Math.abs(moving[0].at.x - 2) < 0.01 && Math.abs(moving[1].at.x - 2) < 0.01);
  let struck = false;
  const stopped = run(world, moving, 240, bodies => { separate(bodies); struck ||= bodies[0].contacts.includes('wall'); });
  assert.equal(stopped[0].at.x, 5);
  assert.ok(struck);
  assert.ok(stopped[1].at.x <= 5.5 && stopped[1].velocity.x === 0, 'the rider stops with or slides off the cart');
});

test('gives identical results for identical input, reports sensors, and holds 64 bodies apart', () => {
  const world = collision.world([floor, box('goal', point(0, 2, 0), point(3, 0.2, 3), 2, true),
    box('west', point(-4.5, 5, 0), point(0.5, 6, 5)), box('east', point(4.5, 5, 0), point(0.5, 6, 5)),
    box('north', point(0, 5, -4.5), point(5, 6, 0.5)), box('south', point(0, 5, 4.5), point(5, 6, 0.5))]);
  let seed = 7;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  const pile = Array.from({ length: 64 }, (_, index) => body(`b${index}`,
    point((index % 4 - 1.5) * 1.6, 1 + Math.floor(index / 16) * 2.4, (Math.floor(index / 4) % 4 - 1.5) * 1.6), {
      velocity: point(random() * 6 - 3, random() * 2, random() * 6 - 3), bounce: random() * 0.8, mass: 0.5 + random() * 4,
      half: point(0.2 + random() * 0.3, 0.2 + random() * 0.3, 0.2 + random() * 0.3),
    }));
  let sensed = false;
  const a = run(world, pile, 600, bodies => {
    separate(bodies);
    sensed ||= bodies.some(item => item.triggers.includes('goal'));
    for (const item of bodies) assert.ok(Math.abs(item.at.x) <= 4 && Math.abs(item.at.z) <= 4 && item.at.y >= 0.2, item.id);
  });
  assert.ok(sensed);
  assert.deepEqual(run(world, pile, 600), a);
  const moving = a.filter(item => Math.hypot(item.velocity.x, item.velocity.y, item.velocity.z) > 0.05);
  assert.ok(moving.length <= 3, `${moving.length} bodies still move after ten seconds`);
});

test('refuses overlapping starts, repeated IDs and values outside the limits', () => {
  const world = collision.world([floor]);
  const fails = action => assert.throws(action, { code: 'RG428' });
  fails(() => run(world, [body('sunk', point(0, 0.2, 0))], 1));
  fails(() => run(world, [body('a', point(0, 2, 0)), body('b', point(0.5, 2, 0))], 1));
  fails(() => run(world, [body('a', point(0, 2, 0)), body('a', point(3, 2, 0))], 1));
  fails(() => run(world, [body('floor', point(0, 2, 0))], 1));
  fails(() => body('a', point(0, 2, 0), { mass: 0 }));
  fails(() => body('a', point(0, 2, 0), { bounce: 1.1 }));
  fails(() => body('a', point(0, 2, 0), { velocity: point(2000, 0, 0) }));
  fails(() => collision.simulate(world, [body('a', point(0, 2, 0))], 0.5, 9.81, 65535));
  fails(() => collision.simulate(world, Array.from({ length: 65 }, (_, index) => body(`b${index}`, point(index * 2, 2, 0))), dt, 9.81, 65535));
});

test('plays the authored crate yard the same way twice, delivers a crate, and saves and restores its bodies', async t => {
  const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { core, loadProject } = await import('../src/project.mjs');
  const { createGameSaveCodec } = await import('../src/game-saves.mjs');
  const { initializeProject } = await import('../src/templates.mjs');
  const root = mkdtempSync(join(tmpdir(), 'riffglass-bodies-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  const source = readFileSync(new URL('../docs/examples/crates.rg', import.meta.url), 'utf8');
  writeFileSync(join(root, 'main.rg'), source.replace('tickRate = 60', 'tickRate = 60\n    saveVersion = 1'));
  const plan = loadProject(root).game('CrateYard');
  const play = (world, ticks, input) => {
    let last;
    const events = [];
    for (let tick = 0; tick < ticks; tick++) events.push(...(last = world.step(input)).events);
    return { last, events };
  };
  const world = core.makeAuthoredGame(plan.value, plan.evaluator);
  const jump = play(world, 20, { action: true });
  assert.ok(jump.last.state.bodies[0].at.y > 1, 'the player jumps from the floor');
  const pushed = play(world, 100, { right: true });
  const codec = createGameSaveCodec(JSON.parse(plan.language), plan.value, core);
  const saved = codec.encode(pushed.last);
  const resumed = core.makeAuthoredGame(plan.value, plan.evaluator, codec.decode(saved));
  const rest = play(world, 200, { right: true });
  assert.deepEqual(play(resumed, 200, { right: true }).last.state, rest.last.state);
  assert.deepEqual(rest.events.map(event => [event.id, event.fields]), [['main.rg#CrateDelivered', { crate: 'crate-0' }]]);
  assert.equal(rest.last.state.delivered, true);
  assert.equal(rest.last.hud[0].text, 'Crate delivered');
  const [player, ...crates] = rest.last.state.bodies;
  separate(rest.last.state.bodies);
  assert.ok(crates.every(crate => crate.grounded && crate.velocity.x === 0));
  assert.deepEqual([player.at.x, crates[0].at.x], [6.8, 7.6], 'the player holds the first crate against the east wall');

  const again = core.makeAuthoredGame(plan.value, plan.evaluator);
  play(again, 20, { action: true });
  play(again, 100, { right: true });
  assert.deepEqual(play(again, 200, { right: true }).last.state, rest.last.state);
});

test('a following body sees both the vacated and occupied positions of an earlier mover in the same step', () => {
  const world = collision.world([floor]);
  const lead = body('lead', point(0, 0.5, 0), { velocity: point(4, 0, 0) });
  const follow = body('follow', point(-1, 0.5, 0), { velocity: point(8, 0, 0) });
  const step = () => collision.simulate(world, [lead, follow], 0.25, 0, 1);
  const [first, second] = step();
  assert.deepEqual([first.at.x, second.at.x], [1, 0]);
  assert.deepEqual([first.velocity.x, second.velocity.x], [6, 6]);
  assert.deepEqual([first.contacts, second.contacts], [['follow'], ['lead']]);
  assert.deepEqual([lead.at.x, follow.at.x], [0, -1]);
  assert.deepEqual(step(), [first, second]);
  assert.deepEqual(world.colliders, [floor]);
});
