// The runner accepts no scene paths or executable submissions. This closed
// subset is the complete input contract for all three local fixture adapters.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url)));
const { trials, simple } = read('../briefs.json');
const fixtures = read('fixtures.json');

function fields(obj, keys) {
  assert(obj && Object.getPrototypeOf(obj) === Object.prototype, 'Expected plain object');
  assert.deepEqual(Object.keys(obj).sort(), keys.slice().sort(), 'Unexpected or missing field');
}

function vector(a, n, min = -5) {
  assert(Array.isArray(a) && a.length === n, 'Wrong number of coordinates');
  for (const v of a) assert(Number.isFinite(v) && v >= min && v <= 5, 'Invalid coordinate');
}

const color = s => typeof s === 'string' && /^#[a-f0-9]{6}$/.test(s);
export function validate(input) {
  fields(input, ['parts']);
  assert(Array.isArray(input.parts) && input.parts.length >= 3 && input.parts.length <= 24, 'Part count');
  const names = new Set(['product']);
  for (const p of input.parts) {
    fields(p, ['id', 'shape', 'size', 'at', 'color']);
    assert(typeof p.id === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(p.id) && !names.has(p.id), 'Part ID');
    names.add(p.id);
    assert(['box', 'cylinder', 'sphere'].includes(p.shape), 'Unknown shape');
    vector(p.at, 3);
    vector(p.size, { box: 3, cylinder: 2, sphere: 1 }[p.shape], 0.01);
    assert(color(p.color), 'Expected hex color');
  }
  assert(Buffer.byteLength(JSON.stringify(input)) <= trials.sourceBytes, 'Payload too long');
  return input;
}

export function revise(input, edit) {
  validate(input);
  fields(edit, ['id', 'color']);
  assert(color(edit.color), 'Expected hex color');
  const changed = structuredClone(input);
  const target = changed.parts.find(p => p.id === edit.id);
  assert(target && target.color !== edit.color, 'Edit must recolor one part');
  target.color = edit.color;
  return changed;
}

export function extents({ at, size, shape }) {
  const r = size[0];
  const span = shape === 'box' ? size : [r * 2, shape === 'sphere' ? r * 2 : size[1], r * 2];
  return at.map((v, i) => [v - span[i] / 2, v + span[i] / 2]);
}

export function matchBrief(input, brief) {
  const { parts } = validate(input);
  assert.deepEqual(parts.map(p => [p.shape, p.color]), brief.parts, 'Brief shape/color mismatch');
  const bounds = parts.map(extents);
  const span = i => Math.max(...bounds.map(b => b[i][1])) - Math.min(...bounds.map(b => b[i][0]));
  assert(span(1) >= brief.height[0] && span(1) <= brief.height[1], 'Brief height');
  const [a, b, c, tab] = parts;
  const touch = (i, j) => bounds[i].every(([lo, hi], axis) =>
    Math.min(hi, bounds[j][axis][1]) >= Math.max(lo, bounds[j][axis][0]) - 1e-8);
  for (const test of brief.tests) {
    if (test === 'ascending') {
      assert(a.at[1] < b.at[1] && b.at[1] < c.at[1] && touch(0, 1) && touch(1, 2), 'Disconnected stack');
    } else if (test === 'taper') {
      assert(a.size[0] > b.size[0] && b.size[0] > c.size[0], 'Expected taper');
      assert([b, c].every(p => [0, 2].every(i => p.at[i] === a.at[i])), 'Stack misaligned');
    } else if (test === 'side-tab') {
      const dx = Math.abs(tab.at[0] - a.at[0]), dz = Math.abs(tab.at[2] - a.at[2]);
      const distance = Math.hypot(Math.max(0, dx - tab.size[0] / 2), Math.max(0, dz - tab.size[2] / 2));
      assert(touch(0, 3) && distance <= a.size[0] && Math.hypot(dx, dz) > a.size[0], 'Exposed side tab');
    } else if (test === 'bench') {
      assert(span(0) > span(1) && a.size[1] < Math.min(a.size[0], a.size[2]), 'Flat bench');
      assert(b.at[0] < 0 && c.at[0] > 0 && bounds[1][0][1] < bounds[2][0][0], 'Support gap');
      assert([b, c].every(p => p.at[1] < a.at[1]) && touch(0, 1) && touch(0, 2), 'Supports below seat');
    } else if (test === 'sign') {
      assert(b.size[0] < Math.min(a.size[0], b.size[1], c.size[0]) && c.at[0] > b.at[0], 'Sign offset');
    } else assert.fail('Unknown brief rule');
  }
}

export function designs() {
  assert.deepEqual(trials.pilot, Object.keys(fixtures));
  assert.equal(trials.size, '320x180');
  assert.equal(trials.triangles, 20_000);
  return trials.pilot.map(id => {
    const { parts, camera, revision } = fixtures[id];
    const input = { parts };
    matchBrief(input, simple.find(b => b.id === id));
    vector([camera.center, camera.distance / 2], 2, 0.1);
    return { id, input, camera, revision, edited: revise(input, revision) };
  });
}
