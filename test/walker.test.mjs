import assert from 'node:assert/strict';
import test from 'node:test';
import { createCollision3d } from '../src/collision3d.mjs';

const collision = createCollision3d((code, message) => { throw Object.assign(new Error(message), { code }); });
const point = (x, y, z) => ({ x, y, z });
const box = (id, center, size, layer = 1, sensor = false) => collision.box(id, center, size, layer, sensor);
const floor = box('floor', point(0, -0.5, 0), point(50, 0.5, 50));
const half = point(0.3, 0.9, 0.3);
const dt = 1 / 60;
const fresh = (at = point(0, 0.9, 0), options = {}) =>
  collision.walker(at, half, options.speed ?? 4, options.jump ?? 1.2, options.step ?? 0.3);

function run(world, mover, ticks, input = {}, each, bodies = []) {
  for (let tick = 0; tick < ticks; tick++) {
    const now = typeof input === 'function' ? input(tick, mover) : input;
    mover = collision.walk(world, mover, now.x ?? 0, now.z ?? 0, now.jump ?? false, dt, 9.81, bodies, 65535);
    each?.(mover, tick);
  }
  return mover;
}

test('walks at its speed, no faster on a diagonal, and stops at a wall', () => {
  const world = collision.world([floor, box('wall', point(10, 2, 0), point(0.5, 2, 50))]);
  const straight = run(world, fresh(), 60, { x: 1 });
  assert.ok(Math.abs(straight.at.x - 4) < 0.002, `one second covers 4m, got ${straight.at.x}`);
  assert.deepEqual([straight.at.y, straight.grounded, straight.velocity.x], [0.9, true, 4]);
  const diagonal = run(world, fresh(), 60, { x: 1, z: -1 });
  assert.ok(Math.abs(Math.hypot(diagonal.at.x, diagonal.at.z) - 4) < 0.003);
  const stopped = run(world, fresh(), 240, { x: 1, z: 0.5 });
  assert.equal(stopped.at.x, 9.2);
  assert.equal(stopped.velocity.x, 0);
  assert.ok(stopped.at.z > 7.1, 'it slides along the wall');
  assert.ok(stopped.contacts.includes('wall'));
});

test('jumps to the authored height, lower when the button is released early', () => {
  const world = collision.world([floor]);
  let peak = 0;
  const landed = run(world, fresh(), 120, tick => ({ jump: tick < 40 }), mover => { peak = Math.max(peak, mover.at.y - 0.9); });
  assert.ok(Math.abs(peak - 1.2) < 0.05, `a held jump peaks near 1.2m, got ${peak}`);
  assert.deepEqual([landed.at.y, landed.grounded, landed.velocity.y], [0.9, true, 0]);
  let short = 0;
  run(world, fresh(), 120, tick => ({ jump: tick < 4 }), mover => { short = Math.max(short, mover.at.y - 0.9); });
  assert.ok(short > 0.2 && short < 0.7, `a tapped jump is lower, got ${short}`);
  let jumps = 0;
  run(world, fresh(), 300, { jump: true }, (mover, tick) => { if (tick > 1 && mover.velocity.y > 4) jumps++; });
  assert.ok(jumps < 5, 'holding the button does not jump again on landing');
});

test('jumps just after leaving a ledge and just before landing', () => {
  const ledge = collision.world([floor, box('ledge', point(0, 1, 0), point(1, 1, 1))]);
  const start = () => run(ledge, fresh(point(0, 2.9, 0)), 1);
  // Walk off the edge at x = 1.3, then press jump four ticks later.
  let left;
  run(ledge, start(), 60, (tick, mover) => {
    if (left === undefined && !mover.grounded) left = tick;
    return { x: 1 };
  });
  assert.ok(left !== undefined);
  let high = 0;
  run(ledge, start(), 60, (tick, mover) => ({ x: 1, jump: tick >= left + 4 }), mover => { high = Math.max(high, mover.at.y); });
  assert.ok(high > 3.5, `a jump four ticks after the edge still happens, peak ${high}`);
  let none = 0;
  run(ledge, start(), 60, (tick, mover) => ({ x: 1, jump: tick >= left + 12 }), mover => { none = Math.max(none, mover.at.y); });
  assert.ok(none <= 2.9, 'a jump twelve ticks after the edge is too late');
  // Press four ticks before touching down: the jump fires on landing.
  const world = collision.world([floor]);
  const heights = [];
  run(world, fresh(point(0, 1.9, 0)), 90, tick => ({ jump: tick === 22 }), mover => heights.push(mover.at.y));
  const landing = heights.findIndex(y => y === 0.9);
  assert.ok(landing > 22 && landing <= 29, `lands shortly after the press, at tick ${landing}`);
  assert.ok(Math.max(...heights.slice(landing)) > 1.9, 'the early press still jumps');
});

test('climbs stairs within its step, is stopped by a taller one, and stays grounded going down', () => {
  const stairs = [1, 2, 3, 4].map(n => box(`stair-${n}`, point(1 + n * 0.5, n * 0.125, 0), point(0.25, n * 0.125, 2)));
  const world = collision.world([floor, ...stairs, box('curb', point(-3, 0.25, 0), point(0.5, 0.25, 2))]);
  const air = [];
  const top = run(world, fresh(), 42, { x: 1 }, mover => air.push(mover.grounded));
  assert.equal(top.at.y, 1.9, 'it stands on the fourth stair');
  assert.ok(air.every(Boolean), 'it is grounded on every tick of the climb');
  const back = [];
  const bottom = run(world, top, 80, { x: -1 }, mover => back.push(mover.grounded));
  assert.equal(bottom.at.y, 0.9);
  assert.ok(back.every(Boolean), 'it does not leave the ground walking down');
  const curb = run(world, fresh(), 120, { x: -1 });
  assert.deepEqual([curb.at.x, curb.at.y], [-2.2, 0.9], 'a 0.5m curb is taller than the 0.3m step');
  assert.equal(run(world, fresh(point(0, 0.9, 0), { step: 0.5 }), 45, { x: -1 }).at.y, 1.4);
  const flying = run(world, fresh(), 8, { x: 1 });
  const fallen = run(world, run(world, flying, 1, { x: 1, jump: true }), 3, { x: 1 });
  assert.equal(fallen.grounded, false, 'a jump is not pulled back to the ground');
});

test('walks up and down a ramp and reports sensors crossed on the way', () => {
  const ramp = collision.ramp('ramp', point(4, 0.5, 0), point(2, 0.5, 1), 'x+', 16, 1);
  assert.equal(ramp.length, 16);
  assert.deepEqual([ramp[0].low, ramp[0].high], [[2000, 0, -1000], [2250, 63, 1000]]);
  assert.deepEqual([ramp[15].low, ramp[15].high], [[5750, 0, -1000], [6000, 1000, 1000]]);
  const west = collision.ramp('west', point(0, 1, 0), point(1, 1, 1), 'x-', 2, 1);
  assert.deepEqual(west.map(step => [step.low[0], step.high[0], step.high[1]]), [[0, 1000, 1000], [-1000, 0, 2000]]);
  const world = collision.world([floor, ...ramp, box('deck', point(8, 0.5, 0), point(2, 0.5, 1)),
    box('gate', point(4, 1, 0), point(0.1, 1, 1), 2, true)]);
  const seen = new Set();
  const grounded = [];
  const up = run(world, fresh(), 120, { x: 1 }, mover => { grounded.push(mover.grounded); for (const id of mover.triggers) seen.add(id); });
  assert.equal(up.at.y, 1.9);
  assert.ok(grounded.every(Boolean));
  assert.deepEqual([...seen], ['gate']);
  assert.equal(run(world, up, 140, { x: -1 }).at.y, 0.9);
  assert.throws(() => collision.ramp('r', point(0, 0, 0), half, 'up', 8, 1), /rises toward/);
  assert.throws(() => collision.ramp('r', point(0, 0, 0), half, 'x+', 1, 1), /2 to 64 steps/);
});

test('stands on and is blocked by bodies, and ignores one that moved into it', () => {
  const world = collision.world([floor]);
  const crate = collision.body('crate', point(2, 0.5, 0), point(0.5, 0.5, 0.5), point(0, 0, 0), 1, 0, 0.5);
  const blocked = run(world, fresh(), 60, { x: 1 }, undefined, [crate]);
  assert.equal(blocked.at.x, 1.2);
  assert.deepEqual(blocked.contacts, ['crate', 'floor']);
  const onTop = run(world, fresh(point(2, 3, 0)), 90, {}, undefined, [crate]);
  assert.deepEqual([onTop.at.y, onTop.grounded], [1.9, true]);
  const inside = collision.body('crate', point(0.2, 0.5, 0), point(0.5, 0.5, 0.5), point(0, 0, 0), 1, 0, 0.5);
  assert.equal(run(world, fresh(), 60, { x: 1 }, undefined, [inside]).at.x > 3.9, true);
  assert.throws(() => run(world, fresh(), 1, {}, undefined, [{ ...crate, id: 'floor' }]), /repeats the ID/);
});

test('repeats exactly and refuses inputs outside its limits', () => {
  const world = collision.world([floor, ...collision.ramp('ramp', point(4, 0.5, 0), point(2, 0.5, 1), 'x+', 16, 1)]);
  const input = tick => ({ x: Math.sin(tick / 7), z: Math.cos(tick / 11) * 0.6, jump: tick % 45 < 6 });
  assert.deepEqual(run(world, fresh(), 400, input), run(world, fresh(), 400, input));
  assert.throws(() => collision.walker(point(0, 1, 0), half, 101, 1, 0.3), /0 to 100 m\/s/);
  assert.throws(() => collision.walk(world, fresh(), 2, 0, false, dt, 9.81, [], 65535), /−1 to 1/);
  assert.throws(() => collision.walk(world, fresh(), 0, 0, false, 1, 9.81, [], 65535), /250ms/);
  assert.throws(() => collision.walk(world, fresh(), 0, 0, false, dt, -1, [], 65535), /gravity/);
  assert.throws(() => collision.walk(world, fresh(point(0, 0, 0)), 0, 0, false, dt, 9.81, [], 65535), /starts inside/);
});

test('plays the authored ridge the same way twice, reaches the beacon, and saves and restores its walker', async t => {
  const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { core, loadProject } = await import('../src/project.mjs');
  const { createGameSaveCodec } = await import('../src/game-saves.mjs');
  const { initializeProject } = await import('../src/templates.mjs');
  const root = mkdtempSync(join(tmpdir(), 'riffglass-walker-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  const source = readFileSync(new URL('../docs/examples/ridge.rg', import.meta.url), 'utf8');
  writeFileSync(join(root, 'main.rg'), source.replace('tickRate = 60', 'tickRate = 60\n    saveVersion = 1'));
  const plan = loadProject(root).game('Ridge');
  const play = (world, ticks, input) => {
    let last;
    const events = [];
    for (let tick = 0; tick < ticks; tick++) events.push(...(last = world.step(input)).events);
    return { last, events };
  };
  const route = world => {
    const climbed = play(world, 150, { right: true });
    const crossed = play(world, 130, { right: true, action: true });
    return { climbed, crossed };
  };
  const world = core.makeAuthoredGame(plan.value, plan.evaluator);
  const climbed = play(world, 150, { right: true });
  assert.deepEqual([climbed.last.state.hiker.at.y, climbed.last.state.hiker.grounded], [1.8, true], 'the ramp is climbed onto the deck');
  const codec = createGameSaveCodec(JSON.parse(plan.language), plan.value, core);
  const resumed = core.makeAuthoredGame(plan.value, plan.evaluator, codec.decode(codec.encode(climbed.last)));
  const crossed = play(world, 130, { right: true, action: true });
  assert.deepEqual(play(resumed, 130, { right: true, action: true }).last.state, crossed.last.state);
  assert.deepEqual(crossed.events.map(event => event.id), ['main.rg#BeaconReached']);
  assert.equal(crossed.last.state.reached, true);
  assert.equal(crossed.last.hud[0].text, 'Beacon reached');
  assert.deepEqual([crossed.last.state.hiker.at.x, crossed.last.state.hiker.at.y], [8.7, 1.8], 'it stands on the ledge against the east wall');
  assert.deepEqual(route(core.makeAuthoredGame(plan.value, plan.evaluator)).crossed.last.state, crossed.last.state);
  const fallen = play(core.makeAuthoredGame(plan.value, plan.evaluator), 280, { right: true });
  assert.deepEqual([fallen.last.state.hiker.at.y, fallen.last.state.reached], [0.8, false], 'without a jump it drops into the gap');
});
