// Read-only SDK replay. The hand-written plan supplies the numerical oracle.
// Use the same compiler, contact query and in-memory GLB writer for all arms.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as sdk from 'riffglass';
import { encodeGlb, graphics, meshBuffers } from '../../../src/artifacts.mjs';
import { compile, reachable } from '../../../src/compiler.mjs';
import { partContacts } from '../../../src/part-contact.mjs';
import { core, hash } from '../../../src/project.mjs';

const fixture = readFileSync(new URL('cases.json', import.meta.url));
const sha256 = hash(fixture);
assert.equal(sha256, '651f1c02dfddc7ab64978f48907b4885e1bd95903fea5c9933ddd7740e10ab1b');
const { valid, invalid } = JSON.parse(fixture);
assert.equal(valid.length, 8);
assert.equal(invalid.length, 8);
const args = process.argv.slice(2);
assert.ok(!args.length || args.length === 1 && args[0] === '--baseline', 'Use run.mjs [--baseline].');
const baseline = !!args.length;
const available = !baseline && typeof sdk.layoutModel === 'function';
const normal = { left: 0, right: 0, below: 1, above: 1, back: 2, front: 2 };
const axes = 'xyz';
const center = ([a, b]) => (a + b) / 2;
const span = ([a, b]) => b - a;
const keys = p => p.count > 1 ? Array.from({ length: p.count }, (_, i) => 'copy' + (i + 1) + '/' + p.id) : [p.id];
const near = (x, y, eps, label) => assert.ok(Math.abs(x - y) <= eps, label + ' expected ' + y + ', got ' + x);

function evaluate(plan) {
  const source = sdk.composeModel(plan);
  const program = compile('main.rg', () => source);
  function get(name) {
    const { id } = program.exports.get(name);
    return core.createEvaluator([...reachable(program, id)]).evaluate(id);
  }
  return { source, mesh: get('Model'), film: () => core.timeline(get('Film')) };
}

function inputSize(value) {
  if (typeof value === 'string') return { bytes: Buffer.byteLength(value) };
  let numbers = 0;
  const json = JSON.stringify(value, (_, x) => {
    if (typeof x === 'number') numbers++;
    return x;
  });
  return { bytes: Buffer.byteLength(json), numbers };
}

function generate(row, arm) {
  const input = structuredClone(row[arm]);
  const make = () => {
    if (arm === 'plan') return structuredClone(input);
    if (arm === 'brief') return sdk.draftModel(input).plan;
    return sdk.layoutModel(input);
  };
  const plan = make();
  assert.deepEqual(input, row[arm], 'mutated input');
  const saved = structuredClone(plan);
  assert.deepEqual(make(), saved, 'unstable plan');
  assert.deepEqual(input, row[arm], 'mutated input on replay');
  assert.deepEqual(plan, saved);
  const { parts, height = 1 } = row.layout;
  assert.equal(plan.height, height, 'target height');
  assert.equal(plan.parts.length, parts.length, 'group count');
  const ids = plan.parts.map(p => p.id);
  if (arm === 'layout') assert.deepEqual(ids, row.plan.parts.map(p => p.id), 'dependency or sibling order');
  for (const p of parts) {
    const q = plan.parts.find(g => g.id === p.id);
    assert.ok(q, 'missing group ' + p.id);
    assert.equal(q.shape, p.shape, p.id + ' shape');
    assert.equal(q.color, p.color, p.id + ' swatch');
    assert.equal(q.radial, undefined);
    assert.equal(q.row?.count ?? 1, p.count ?? 1, p.id + ' count');
    if (p.count > 1) assert.equal(q.row.axis ?? 'x', p.axis, p.id + ' axis');
    if (!p.on) assert.deepEqual(q.at, [0, 0, 0], p.id + ' origin');
    else {
      assert.equal(q.place?.part, p.on, p.id + ' support');
      assert.equal(q.place?.side, p.side, p.id + ' side');
    }
  }
  return plan;
}

function geometry({ parts, height = 1 }, mesh, reference) {
  const eps = Math.max(1e-10, 1e-6 * height);
  const byKey = new Map(mesh.map(p => [p.key, p]));
  assert.deepEqual(mesh.map(p => p.key).sort(), parts.flatMap(keys).sort(), 'physical keys');
  near(span(graphics.bounds(mesh)[1]), height, 1e-8 * height, 'model height');
  const bounds = new Map();
  for (const p of parts) for (const key of keys(p)) {
    const part = byKey.get(key);
    assert.equal(part.color, p.color, key + ' color');
    const box = graphics.bounds([part]);
    bounds.set(key, box);
    if (reference) box.flat().forEach((v, i) => near(v, reference.get(key).flat()[i], eps, key + ' bounds'));
  }
  for (const p of parts) {
    if (!p.on) continue;
    const axis = normal[p.side], support = bounds.get(p.on);
    const group = graphics.bounds(keys(p).map(key => byKey.get(key)));
    const positive = Number(['above', 'right', 'front'].includes(p.side));
    for (const key of keys(p)) {
      near(bounds.get(key)[axis][1 - positive], support[axis][positive], eps, key + ' face');
    }
    for (let k = 0; k < 3; k++) {
      if (k !== axis) near(center(group[k]), center(support[k]), eps, p.id + ' centering');
    }
    if (p.count > 1) {
      const k = axes.indexOf(p.axis);
      const width = span(support[k]);
      near(span(group[k]), 0.88 * width, 1e-5 * width, p.id + ' coverage');
      const copies = keys(p).map(key => bounds.get(key)[k]);
      const gap = copies[1][0] - copies[0][1];
      assert.ok(gap > 0, p.id + ' gap');
      for (let j = 2; j < copies.length; j++) near(copies[j][0] - copies[j - 1][1], gap, eps, p.id + ' spacing');
    }
  }
  return bounds;
}

function contacts({ parts }, mesh) {
  const pieces = parts.flatMap(p => keys(p).map(key => ({ key, on: p.on, side: p.side })));
  let touches = 0, gaps = 0;
  for (const [i, a] of pieces.entries()) for (const b of pieces.slice(i + 1)) {
    const pair = [a.key, b.key], label = pair.join(' / ');
    const child = a.on === b.key ? a : b.on === a.key ? b : null;
    const result = partContacts(mesh, pair);
    assert.equal(result.checked, 1, label + ' unchecked');
    assert.equal(result.unchecked, 0, label + ' incomplete');
    const [hit] = result.shown;
    assert.equal(hit.kind, child ? 'touch' : 'gap', label + ' relation');
    if (child) {
      assert.deepEqual(hit.touchAxes, [axes[normal[child.side]]], label + ' normal');
      touches++;
    } else gaps++;
  }
  assert.equal(touches, pieces.length - 1);
  assert.equal(touches + gaps, pieces.length * (pieces.length - 1) / 2);
  return { touches, gaps };
}

function repaint(plan, base, group) {
  const saved = structuredClone(plan);
  const after = '#e5ab17';
  const edit = sdk.repaintModel(plan, 'Repaint id ' + group.id + ' ' + after + '.');
  assert.deepEqual(plan, saved, 'parent plan mutated');
  assert.equal(edit.id, group.id);
  assert.equal(edit.before, group.color);
  assert.equal(edit.after, after);
  saved.parts.find(p => p.id === group.id).color = after;
  assert.deepEqual(edit.plan, saved, 'unexpected plan changes');
  const changed = evaluate(edit.plan);
  const literal = 'const color_' + group.id + ': String = control("' + group.color + '")';
  assert.ok(base.source.includes(literal), 'missing color control');
  assert.equal(changed.source, base.source.replace(literal, literal.replace(group.color, after)), 'control-only change');
  const selected = new Set(keys(group));
  const expected = base.mesh.map(p => selected.has(p.key) ? { ...p, color: after } : p);
  assert.deepEqual(changed.mesh, expected, 'repaint changed geometry, finish or other colors');
}

function shots(plan, base, key, bounds) {
  const glbs = mesh => {
    const data = meshBuffers(mesh);
    return [false, true].map(editable => encodeGlb(data, 'Model', undefined, { editable }));
  };
  const original = glbs(base.mesh);
  let first;
  const target = bounds.get(key).map(center);
  for (const start of [0, 67]) {
    const changed = evaluate({ ...plan, shots: [
      { id: 'wide', duration: 1, yaw: 0 },
      { id: 'detail', duration: 1, part: key, start, yaw: 0 },
    ] });
    assert.deepEqual(glbs(changed.mesh), original, 'GLB changed after shot edit');
    const film = changed.film();
    assert.deepEqual(film.shots.map(s => [s.name, core.show(s.start), core.show(s.end)]),
      [['wide', '0', '1'], ['detail', '1', '2']], 'cut points');
    const wide = film.sample(core.zero).view;
    if (first) assert.deepEqual(wide, first, 'first camera changed');
    first = wide;
    const view = film.sample(core.one).view;
    view.target.forEach((v, i) => near(v, target[i], 1e-9, 'detail target ' + key));
    const [x, , z] = view.eye.map((v, i) => v - view.target[i]);
    near(Math.atan2(x, z) * 180 / Math.PI, start, 1e-8, 'detail bearing');
  }
  return { standard: hash(original[0]), editable: hash(original[1]) };
}

function failure(error) {
  return { code: error.code ?? error.name, message: error.message.slice(0, 240) };
}

const stages = ['plan', 'geometry', 'contacts', 'repaint', 'shots'];
function score(row, arm, reference) {
  const result = { id: row.id, ...inputSize(row[arm]), passed: 0 };
  let bounds;
  try {
    const plan = generate(row, arm);
    const base = evaluate(plan);
    result.passed++;
    if (arm !== 'plan') assert.ok(reference, 'unavailable numeric reference');
    bounds = geometry(row.layout, base.mesh, reference);
    result.passed++;
    result.pairs = contacts(row.layout, base.mesh);
    result.passed++;
    const group = row.layout.parts.find(p => p.id === row.repaint);
    repaint(plan, base, group);
    result.passed++;
    result.glb = shots(plan, base, keys(group)[0], bounds);
    result.passed++;
  } catch (error) {
    result.failure = { stage: stages[result.passed], ...failure(error) };
  }
  return { result, bounds };
}

function refusal(row) {
  const value = structuredClone(valid.find(t => t.id === row.from).layout);
  for (const change of [row, row.also].filter(Boolean)) {
    const part = value.parts.find(p => p.id === change.part);
    Object.assign(part, change.set);
    if (change.omit) delete part[change.omit];
  }
  const saved = structuredClone(value);
  try {
    sdk.layoutModel(value);
    return { id: row.id, ok: false, accepted: true };
  } catch (error) {
    let unchanged = true;
    try { assert.deepEqual(value, saved); } catch { unchanged = false; }
    return { id: row.id, ok: unchanged && error instanceof sdk.Diagnostic, unchanged, ...failure(error) };
  }
}

function summary(rows) {
  const sum = key => rows.reduce((n, row) => n + row[key], 0);
  const passes = stages.map((name, i) => [name, rows.filter(r => r.passed > i).length]);
  return { scheduled: rows.length, cumulative: Object.fromEntries(passes), bytes: sum('bytes'),
    ...(rows[0].numbers === undefined ? {} : { numbers: sum('numbers') }), rows };
}

const plans = [], briefs = [], layouts = [];
for (const row of valid) {
  const { result, bounds } = score(row, 'plan');
  plans.push(result);
  briefs.push(score(row, 'brief', bounds).result);
  if (available) layouts.push(score(row, 'layout', bounds).result);
}
const refusals = available ? invalid.map(refusal) : null;
const inputs = valid.map(({ id, layout }) => ({ id, ...inputSize(layout) }));
const report = {
  sha256, node: process.version, mode: baseline ? 'baseline' : available ? 'comparison' : 'layoutModel unavailable',
  plan: summary(plans), brief: summary(briefs), layout: available ? summary(layouts) : null,
  layoutInputs: { bytes: inputs.reduce((n, r) => n + r.bytes, 0), numbers: inputs.reduce((n, r) => n + r.numbers, 0), rows: inputs },
  invalid: available ? { scheduled: invalid.length, passed: refusals.filter(r => r.ok).length, rows: refusals } : null,
};
console.log(JSON.stringify(report, null, 2));
if (plans.some(row => row.failure) || (!baseline &&
    (!available || layouts.some(row => row.failure) || refusals.some(row => !row.ok)))) process.exitCode = 1;
