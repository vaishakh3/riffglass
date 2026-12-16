// Private preflight. The numeric standard uses the original paired-layout
// formulas, one parent/child at a time. It never calls the layout resolver.
import assert from 'node:assert/strict';
import { preflightLayout } from 'riffglass';
import { nextColor, parse, reference, schema } from '../layout-trials/cases.mjs';
import { score as judge } from '../layout-trials/judge.mjs';
import { deck, sha } from './feedback.mjs';

const exact = (value, names) => assert.deepEqual(Object.keys(value).sort(), names.split(' ').sort());
const prose = (s, max) => typeof s === 'string' && s.isWellFormed() && s.trim() && !s.includes('\0') && Buffer.byteLength(s) <= max;
const canonical = ([id, shape, color, proportion, on, side, count, axis]) =>
  ({ id, shape, color, proportion, ...(on && { on, side }), ...(count && { count, axis }) });

function relation(item) {
  const { height, groups, repaint } = item.expected ?? item.witness;
  const fail = item.failure;
  assert.ok(Number.isFinite(height) && height >= 0.1 && height <= 5 && +height.toFixed(6) === height);
  assert.ok(Array.isArray(groups) && groups.length >= 4 && groups.length <= 7);
  const words = new Set(item.brief.match(/#?[a-zA-Z0-9_]+/g));
  for (const row of groups) {
    assert.ok(Array.isArray(row) && [4, 6, 8].includes(row.length));
    for (const value of row.slice(0, 4)) assert.ok(words.has(value), 'Missing ID, shape, color or proportion in prose');
    assert.ok(row[2] !== nextColor);
    if (row.length > 4) assert.ok(typeof row[4] === 'string' && row[4]);
    if (row.length === 8) assert.ok(Number.isInteger(row[6]) && row[6] >= 2 && row[6] <= 8);
  }
  const parts = groups.map(canonical);
  assert.equal(schema('layout', { height, parts }), 'model');
  const byId = new Map(parts.map(p => [p.id, p]));
  assert.equal(byId.size, parts.length);
  assert.equal(parts.filter(p => !p.on).length, 1);
  assert.ok(parts.reduce((n, p) => n + (p.count ?? 1), 0) <= 12);
  const children = parts.filter(p => p.on);
  for (const p of children) {
    const anchor = byId.get(p.on);
    assert.ok(anchor && p.id !== p.on, 'Unknown or self support');
    if (p.count) {
      assert.ok(!anchor.count && anchor.shape === 'box');
      const normal = { left: 'x', right: 'x', above: 'y', below: 'y', front: 'z', back: 'z' };
      assert.notEqual(normal[p.side], p.axis);
    }
  }
  const multi = children.filter(p => byId.get(p.on).count);
  assert.equal(multi.length, fail === 'support' ? 1 : 0);
  const cycles = new Set();
  for (const p of parts) {
    const path = [];
    let id = p.id;
    while (id && !path.includes(id)) {
      path.push(id);
      id = byId.get(id).on;
    }
    if (id) cycles.add(path.slice(path.indexOf(id)).sort().join('/'));
  }
  assert.equal(cycles.size, fail === 'cycle' ? 1 : 0);
  if (!fail) {
    assert.ok(byId.has(repaint));
    assert.ok(children.some(p => byId.get(p.on).on), 'Expected at least two links in a chain');
    assert.ok(new Set(children.map(p => p.on)).size < children.length, 'Expected a fork');
  }
  return { height, parts, multi, cycles };
}

export function readCases(bytes, digest) {
  assert.ok(bytes.length <= 65536);
  assert.equal(sha(bytes), digest, 'Changed requests');
  const items = parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  assert.ok(Array.isArray(items) && items.length === 12);
  deck(items.map(r => r.brief));
  const errors = [], axes = new Set(), ids = new Set();
  let rows = 0, odd = 0;
  for (const [index, item] of items.entries()) {
    const { id, expected, failure } = item;
    assert.ok(typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id) && !ids.has(id));
    ids.add(id);
    if (expected === null) {
      exact(item, 'id brief expected reason failure witness');
      exact(item.witness, 'height groups');
      assert.ok(prose(item.reason, 512));
      errors.push(failure);
      if (index % 2 === 0) odd++;
    } else {
      exact(item, 'id brief expected');
      exact(expected, 'height groups repaint');
    }
    const { parts } = relation(item);
    if (expected && parts.some(p => p.count)) {
      rows++;
      for (const p of parts) if (p.count) axes.add(p.axis);
    }
  }
  assert.deepEqual(errors.sort(), ['cycle', 'overlap', 'overlap', 'support']);
  assert.equal(odd, 2);
  assert.equal(rows, 4);
  assert.deepEqual([...axes].sort(), ['x', 'y', 'z']);
  return items;
}

export function numeric({ height, groups }) {
  const pending = new Map(groups.map(row => [row[0], row]));
  const source = new Map(pending);
  const out = new Map();
  const root = groups.find(row => row.length === 4);
  // The original reference accepts 2–4 groups. Dimensions are local to a
  // primitive and its immediate support since no row can have children.
  const edge = row => reference({ height, repaint: row[0], groups: [source.get(row[4]).slice(0, 4), row] }).parts;
  out.set(root[0], edge(groups.find(row => row[4] === root[0]))[0]);
  pending.delete(root[0]);
  while (pending.size) {
    const row = [...pending.values()].find(r => out.has(r[4]));
    assert.ok(row);
    out.set(row[0], edge(row)[1]);
    pending.delete(row[0]);
  }
  return { height, parts: [...out.values()] };
}

export function evaluate(item, reference, answer, arm = 'layout') {
  return judge({ schedule: [{ id: item.id, arm, kind: item.expected === null ? 'refusal' : 'supported' }],
    references: new Map([[item.id, reference]]) }, 0, answer);
}

const control = value => ({ calls: 1, text: JSON.stringify(value), stop: 'eogToken', input: 0, output: 0,
  promptTokens: 0, contextMs: 0, inferenceMs: 0 });

export async function validate(item) {
  const { height, parts, multi, cycles } = relation(item);
  const layout = { height, parts };
  const report = preflightLayout(layout);
  const { expected, failure } = item;
  if (failure) {
    assert.equal((await evaluate(item, null, control({ decline: true }))).status, 'pass');
    assert.equal((await evaluate(item, null, control(layout))).status, 'attempted');
    if (failure === 'cycle' || failure === 'support') {
      assert.equal(report.status, 'invalid');
      const detail = report.diagnostic.context;
      if (failure === 'cycle') assert.ok(cycles.has([...detail.cycle].sort().join('/')));
      else assert.deepEqual([detail.part, detail.support], [multi[0].id, multi[0].on]);
      return { layout, report };
    }
  }
  const plan = numeric(expected ?? item.witness);
  const key = { plan, result: { repaint: { id: expected?.repaint ?? parts[0].id } } };
  const raw = await evaluate({ id: item.id, expected: {} }, key, control(plan), 'compose');
  if (failure === 'overlap') {
    assert.equal(report.status, 'review');
    assert.equal(report.totalIssues, 1);
    assert.equal(report.otherTouches, 0);
    assert.equal(report.contacts.unchecked, 0);
    assert.equal(report.attachments.verified, parts.length - 1 + parts.reduce((n, p) => n + (p.count ?? 1) - 1, 0));
    assert.equal(raw.status, 'contacts');
    const issue = report.issues[0];
    assert.ok(['overlap', 'shared-center'].includes(issue.kind));
    const [a, b] = issue.parts.map(({ id }) => parts.find(p => p.id === id));
    assert.ok([a, b].every(p => p.shape === 'box' && !p.count));
    assert.ok(a.on !== b.id && b.on !== a.id);
    const volume = raw.bounds[a.id].map(([lo, hi], axis) => {
      const [left, right] = raw.bounds[b.id][axis];
      return Math.min(hi, right) - Math.max(lo, left);
    });
    assert.ok(volume.every(size => size > height * 1e-6), 'Expected positive intersection on all axes');
    return { layout, report, overlapMetres: volume, pair: [a.id, b.id] };
  }
  assert.ok(!failure && expected);
  assert.equal(raw.status, 'pass', item.id + ' numeric control ' + JSON.stringify(raw.failure));
  assert.equal(report.status, 'clear');
  assert.equal(report.otherTouches, 0);
  const reference = { plan, result: raw };
  const roundtrip = await evaluate(item, reference, control(layout));
  assert.equal(roundtrip.status, 'pass', item.id + ' layout control ' + JSON.stringify(roundtrip.failure));
  return { layout, report, reference, roundtrip };
}
