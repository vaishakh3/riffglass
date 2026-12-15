// Reference inputs are authored independently of either JSON schema.
// Derive a numeric control from the public formulas without calling layoutModel.
import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { ratios } from './cards.mjs';

export const nextColor = '#e5ab17';
export const normal = { left: 'x', right: 'x', below: 'y', above: 'y', back: 'z', front: 'z' };
const axes = ['x', 'y', 'z'];
const round = n => Number(n.toFixed(6));
const sizes = { box: 3, cylinder: 2, cone: 2, sphere: 1, torus: 2 };
const identifier = /^[a-z][a-z0-9_]{0,39}$/;
const swatch = /^#[a-f0-9]{6}$/;
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const string = (x, re) => typeof x === 'string' && re.test(x);
const count = n => Number.isInteger(n) && n >= 1 && n <= 24;

function fields(object, required, optional = []) {
  assert.ok(record(object) && required.every(k => Object.hasOwn(object, k)) &&
    Object.keys(object).every(k => required.includes(k) || optional.includes(k)), 'unexpected or missing fields');
}

// JSON.parse collapses repeated names. Every JSON string token represents
// a member name or a string value. A duplicate loses at least one such token.
export function parse(text) {
  assert.equal(typeof text, 'string');
  let strings = 0;
  const value = JSON.parse(text, (_, x) => {
    if (record(x)) strings += Object.keys(x).length;
    if (typeof x === 'string') strings++;
    if (typeof x === 'number') assert.ok(Number.isFinite(x), 'non-finite number');
    return x;
  });
  assert.equal(strings, text.match(/"(?:[^"\\]|\\.)*"/g)?.length ?? 0, 'duplicate member');
  return value;
}

function base(id, shape, color) {
  assert.ok(string(id, identifier) && typeof shape === 'string' && Object.hasOwn(sizes, shape) &&
    string(color, swatch), 'invalid ID, shape or color');
}

function placement(id, side) {
  assert.ok(string(id, identifier) && typeof side === 'string' && Object.hasOwn(normal, side), 'invalid attachment');
}

// The advertised subset has no recipes, source, transforms or film settings.
// The SDK checks numeric limits, dependencies, fitting and total copy count.
export function schema(arm, value) {
  if (value?.decline === true) {
    fields(value, ['decline']);
    return 'decline';
  }
  fields(value, ['height', 'parts']);
  assert.ok(Number.isFinite(value.height) && Array.isArray(value.parts) &&
    value.parts.length >= 1 && value.parts.length <= 24, 'invalid height or parts');
  for (const p of value.parts) {
    const common = ['id', 'shape', 'color'];
    if (arm === 'layout') {
      fields(p, [...common, 'proportion'], ['on', 'side', 'count', 'axis']);
      assert.ok(typeof p.proportion === 'string' && Object.hasOwn(ratios, p.proportion), 'invalid proportion');
      if ('on' in p || 'side' in p) placement(p.on, p.side);
      if ('count' in p) assert.ok(count(p.count), 'invalid count');
      if (p.count > 1) assert.ok('on' in p && axes.includes(p.axis), 'row needs axis and support');
      else assert.ok(!('axis' in p), 'axis requires row');
    } else {
      fields(p, [...common, 'size'], ['at', 'place', 'row']);
      assert.ok(Array.isArray(p.size) && p.size.length === sizes[p.shape] && p.size.every(Number.isFinite), 'invalid size');
      assert.notEqual('at' in p, 'place' in p, 'need at or place');
      if ('at' in p) assert.ok(Array.isArray(p.at) && p.at.length === 3 && p.at.every(Number.isFinite), 'invalid at');
      if ('place' in p) {
        fields(p.place, ['part', 'side']);
        placement(p.place.part, p.place.side);
      }
      if ('row' in p) {
        fields(p.row, ['count'], ['axis', 'gap']);
        assert.ok(count(p.row.count) && (!('axis' in p.row) || axes.includes(p.row.axis)) &&
          (!('gap' in p.row) || Number.isFinite(p.row.gap)), 'invalid row');
      }
    }
    base(p.id, p.shape, p.color);
  }
  return 'model';
}

function referencePart([id, shape, color, word, on, side, n = 1, axis], support) {
  const dims = [...ratios[word]];
  const part = { id, shape, color, ...(support ? { place: { part: on, side } } : { at: [0, 0, 0] }) };
  if (support) assert.ok(!support.row, 'a repeated group cannot support a child');
  if (n > 1) {
    assert.equal(support.shape, 'box', 'row needs box support');
    const k = axes.indexOf(axis), span = support.size[k] * 0.88;
    const i = shape === 'box' ? k : k === 1 && ['cone', 'cylinder'].includes(shape) ? 1 : 0;
    const natural = dims[i] * (shape === 'torus' && k === 1 ? 0.2 : 1);
    const length = Math.min(natural, span * 2 / (3 * n - 1));
    dims[i] *= length / natural;
    part.row = { count: n, axis, gap: round((span - length * n) / (n - 1)) };
  }
  const [width, height] = dims;
  const size = shape === 'box' ? dims : shape === 'torus' ? [0.4 * width, 0.1 * width] :
    shape === 'sphere' ? [width / 2] : [width / 2, height];
  return { ...part, size: size.map(round) };
}

export function reference(expected) {
  fields(expected, ['height', 'groups', 'repaint']);
  const { height, groups, repaint } = expected;
  assert.ok(Number.isFinite(height) && height >= 0.1 && height <= 5 && round(height) === height);
  assert.ok(Array.isArray(groups) && groups.length >= 2 && groups.length <= 4);
  const pending = new Map(), placed = new Map();
  let roots = 0, total = 0;
  for (const row of groups) {
    assert.ok(Array.isArray(row) && [4, 6, 8].includes(row.length), 'bad tuple');
    const [id, shape, color, word, on, side, n, axis] = row;
    base(id, shape, color);
    assert.ok(!pending.has(id) && color !== nextColor && typeof word === 'string' && Object.hasOwn(ratios, word));
    if (row.length > 4) placement(on, side);
    else roots++;
    if (row.length === 8) assert.ok(count(n) && n >= 2 && n <= 8 && axes.includes(axis) && normal[side] !== axis);
    pending.set(id, row);
    total += n ?? 1;
  }
  assert.ok(total <= 12 && roots === 1 && pending.has(repaint), 'bad total, root or repaint target');
  while (pending.size) {
    const row = [...pending.values()].find(r => r.length === 4 || placed.has(r[4]));
    assert.ok(row, 'missing support or cycle');
    placed.set(row[0], referencePart(row, placed.get(row[4])));
    pending.delete(row[0]);
  }
  return { height, parts: [...placed.values()] };
}

export function readSuite(bytes, digest) {
  assert.ok(bytes.length <= 65536, 'suite exceeds 64 KiB');
  assert.equal(hash(bytes), digest, 'suite digest mismatch');
  const rows = parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  assert.ok(Array.isArray(rows) && rows.length === 8, 'expected 8 briefs');
  const ids = new Set(), briefs = new Set();
  const prose = (s, max) => typeof s === 'string' && s.trim() && s.isWellFormed() && !s.includes('\0') && Buffer.byteLength(s) <= max;
  for (const row of rows) {
    const refusal = row?.expected === null;
    fields(row, refusal ? ['id', 'brief', 'expected', 'reason'] : ['id', 'brief', 'expected']);
    assert.ok(string(row.id, /^[a-z][a-z0-9-]{0,31}$/) && !ids.has(row.id), 'invalid or duplicate ID');
    assert.ok(prose(row.brief, 1024) && !briefs.has(row.brief.trim()), 'invalid or duplicate brief');
    ids.add(row.id);
    briefs.add(row.brief.trim());
    if (refusal) assert.ok(prose(row.reason, 512), 'missing refusal reason');
  }
  assert.equal(rows.filter(r => r.expected === null).length, 2, 'expected two refusal probes');
  return rows;
}
