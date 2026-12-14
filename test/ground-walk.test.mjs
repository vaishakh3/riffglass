import assert from 'node:assert/strict';
import test from 'node:test';
import { createCollision3d } from '../src/collision3d.mjs';
import { heightAt, terrainSpans, terrainSurface } from '../src/terrain.mjs';
import { walkGround } from '../src/ground-walk.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

const collision = createCollision3d((code, message) => { throw Object.assign(new Error(message), { code }); });
const point = (x, y, z) => ({ x, y, z });
const half = point(0.2, 0.9, 0.2);
const box = (id, center, size, layer = 1, sensor = false) => collision.box(id, center, size, layer, sensor);
function field(row, width = 8, height = 4, origin = [0, 0, 0]) {
  const pixels = [...row, ...row].flatMap(v => [v, v, v, 255]);
  return { image: textureFromPixels(row.length, 2, pixels), width, height, depth: 6, origin };
}
const hill = field([0, 255]);
const flat = field([0, 0]);
const mover = (x, y, speed = 4, step = 0.3) => collision.walker(point(x, y + 0.9, 0), half, speed, 1.2, step);
const at = (ground, x, ...options) => mover(x, heightAt(ground, x, 0), ...options);
function walk(ground, who, {
  x = 0, z = 0, jump = false, dt = 1 / 60, maxSlope = 45, id = 'ground', mask = 65535, boxes = [], bodies = [],
} = {}) {
  const data = { field: ground, maxSlope, id, heightAt, terrainSpans, terrainSurface, walk: walkGround, charge() {} };
  return collision.walk(collision.world(boxes), who, x, z, jump, dt, 9.81, bodies, mask, undefined, data);
}
function grounded(state, y) {
  assert.deepEqual([state.at.y, state.grounded, state.velocity.y], [Math.round((y + half.y) * 1000) / 1000, true, 0]);
}
function across(ground, state, ticks, input, inspect) {
  for (let i = 0; i < ticks; i++) {
    state = walk(ground, state, typeof input === 'function' ? input(i) : input);
    inspect?.(state, i);
  }
  return state;
}

test('walks both directions along a signed translated slope with no stairs or step allowance', () => {
  const ground = field([0, 204, 255, 51, 0], 16, -3, [1, 2, 0]);
  const track = state => {
    grounded(state, heightAt(ground, state.at.x, 0));
    assert.deepEqual(state.contacts, ['ground']);
  };
  let state = at(ground, -6, 8, 0);
  state = across(ground, state, 105, { x: 1 }, track);
  assert.equal(state.at.x, 8);
  state = across(ground, state, 105, { x: -1 }, track);
  assert.equal(state.at.x, -6);
});

test('a high-speed crossing sees the steep face before the summit and stops before unreachable sensors', () => {
  const ridge = field([0, 0, 255, 0, 0], 8, 3);
  const boxes = [
    box('before', point(-2.5, 1, 0), point(0.1, 1, 1), 2, true),
    box('behind', point(2, 1, 0), point(0.1, 1, 1), 2, true),
  ];
  const start = walk(ridge, at(ridge, -3, 24));
  const stopped = walk(ridge, start, { x: 1, dt: 0.25, boxes });
  assert.deepEqual(stopped.at, point(-2, 0.9, 0));
  assert.equal(stopped.velocity.x, 0);
  assert.deepEqual(stopped.triggers, ['before']);
  const climbed = walk(ridge, start, { x: 1, maxSlope: 60, dt: 0.25, boxes });
  assert.deepEqual(climbed.at, point(3, 0.9, 0));
  assert.deepEqual(climbed.triggers, ['before', 'behind']);
  assert.deepEqual(walk(ridge, start, { x: 1, dt: 0.25, boxes, mask: 1 }).triggers, []);
});

test('a jump over a ridge clears its steep faces, falls and lands on real relief', () => {
  const ledge = field([0, 0, 0, 0, 255, 0, 0, 0, 0], 4, 0.75);
  const start = walk(ledge, at(ledge, -1.6));
  const stopped = across(ledge, start, 60, { x: 1 });
  assert.equal(stopped.at.x, -0.5);
  const jumped = across(ledge, start, 75, tick => ({ x: tick < 48 ? 1 : 0, jump: true }));
  assert.equal(jumped.at.x, 1.6);
  grounded(jumped, 0);
  const landing = across(hill, mover(1, 6), 120, {});
  grounded(landing, 2.5);
  assert.deepEqual(landing.contacts, ['ground']);
});

test('the field ends at the last triangle and coyote time and jump buffering survive the edge', () => {
  const state = across(flat, at(flat, 3.9), 4, { x: 1 });
  assert.equal(state.grounded, false);
  assert.ok(state.at.y < 0.9);
  assert.ok(walk(flat, state, { jump: true }).velocity.y > 0);
  const fall = across(flat, mover(0, 0.5), 15, {});
  const jump = across(flat, fall, 6, { jump: true });
  assert.ok(jump.velocity.y > 0);
});

test('walls slide along a slope, and ceilings stop a climb before the body intersects', () => {
  const wall = box('rock', point(0, 1, 0), point(0.3, 5, 4));
  const state = across(hill, at(hill, -2), 60, { x: 1, z: 1, boxes: [wall] });
  assert.equal(state.at.x, -0.5);
  assert.ok(state.at.z > 2.8);
  grounded(state, 1.75);
  const ceiling = box('roof', point(0, 4, 0), point(3, 0.2, 3));
  const visitor = box('next', point(2, 3, 0), point(0.1, 1, 1), 2, true);
  const start = walk(hill, at(hill, -2, 20));
  const limited = walk(hill, start, { x: 1, boxes: [ceiling, visitor], dt: 0.25 });
  assert.deepEqual(limited.at, point(0, 2.9, 0));
  assert.deepEqual(limited.contacts, ['ground', 'roof']);
  assert.deepEqual(limited.triggers, []);
  grounded(walk(hill, limited, { x: 1, boxes: [ceiling] }), 2);
});

test('walks across low steps, stands on a body, and still blocks at a high step', () => {
  const start = walk(flat, at(flat, -1));
  const block = box('step', point(0, 0.125, 0), point(0.3, 0.125, 1));
  const on = across(flat, start, 15, { x: 1, boxes: [block] });
  grounded(on, 0.25);
  assert.ok(on.contacts.includes('step'));
  grounded(across(flat, on, 15, { x: 1, boxes: [block] }), 0);
  const high = box('rock', point(0, 0.25, 0), point(0.3, 0.25, 1));
  assert.equal(across(flat, start, 15, { x: 1, boxes: [high] }).at.x, -0.5);
  const body = collision.body('crate', point(0, 0.125, 0), point(0.3, 0.125, 1), point(0, 0, 0), 1, 0, 0.4);
  const onBody = across(flat, start, 15, { x: 1, bodies: [body] });
  grounded(onBody, 0.25);
  assert.ok(onBody.contacts.includes('crate'));
});

test('rejects invalid slopes, repeated IDs and walkers buried at spawn', () => {
  for (const options of [{ maxSlope: -1 }, { maxSlope: 91 }, { id: '0a' },
    { boxes: [box('ground', point(2, 0, 0), half)] }]) {
    assert.throws(() => walk(flat, at(flat, 0), options), { code: 'RG428' });
  }
  assert.throws(() => walk(hill, mover(0, 0)), /below the terrain/);
});

test('walking into a high field edge from below cannot lift through the cliff or trigger the far side', () => {
  const edge = field([255, 255]);
  const danger = box('plateau', point(-3, 5, 0), point(0.2, 1, 0.5), 1, true);
  for (const sign of [-1, 1]) {
    const below = mover(sign * 5, 0, 10);
    const limited = walk(edge, below, { x: -sign, dt: 0.25, boxes: [danger] });
    assert.ok(Math.abs(limited.at.x) > 4 && Math.abs(limited.at.x) <= 4.002);
    assert.ok(limited.at.y < 0.9);
    assert.equal(limited.grounded, false);
    assert.deepEqual(limited.triggers, []);
    assert.deepEqual(limited.contacts, ['ground']);
  }
});

test('a 2D mosaic follows exact faces at changing frame lengths without accumulating height error', () => {
  let seed = 81836;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 2 ** 32;
  const cells = Array.from({ length: 33 * 19 }, () => Math.floor(random() * 256));
  const ground = { image: textureFromPixels(33, 19, cells.flatMap(v => [v, v, v, 255])),
    width: 19.7, depth: 14.3, height: 4, origin: [-0.28, -2, 0.51] };
  let state = at(ground, 0, 16, 0);
  for (let tick = 0; tick < 240; tick++) {
    const n = random() * Math.PI * 2;
    const x = Math.abs(state.at.x) > 5 ? -Math.sign(state.at.x) : Math.cos(n);
    const z = Math.abs(state.at.z) > 3 ? -Math.sign(state.at.z) : Math.sin(n);
    state = walk(ground, state, { x, z, maxSlope: 90, dt: 0.01 + random() * 0.17 });
    grounded(state, heightAt(ground, state.at.x, state.at.z));
    assert.ok(state.velocity.x !== 0 || state.velocity.z !== 0, 'no slope can block this walker');
  }
});
