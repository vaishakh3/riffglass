import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { graphics } from '../src/artifacts.mjs';
import { hash, loadProject } from '../src/project.mjs';
import { partContacts } from '../src/part-contact.mjs';
import { initializeProject } from '../src/templates.mjs';
import { inspectionInput } from '../src/workspace-input.mjs';
import { inspectionWorker } from '../src/mcp/inspection-worker.mjs';

const box = (center = [0, 0, 0], size = [1, 1, 1], key) => ({ kind: 'box', color: '#726ccf', center, size, key });
const faces = (...polygons) => ({ ...box(), kind: 'solid', polygons });
const together = (...parts) => partContacts(parts, true);
const measure = (...parts) => together(...parts).shown[0];

test('face, edge and corner contacts differ from gaps, duplicate skins and crossings', () => {
  const a = box();
  for (let n = 1; n <= 3; n++) {
    const row = measure(a, box([0, 1, 2].map(i => i < n ? 1 : 0)));
    assert.equal(row.kind, 'touch');
    assert.deepEqual(row.touchAxes, ['x', 'y', 'z'].slice(0, n));
    assert.equal(row.distance, 0);
  }
  const gap = measure(a, box([1.3, 1.4, 0]));
  assert.equal(gap.kind, 'gap');
  assert.equal(gap.distance, 0.5);
  assert.deepEqual(gap.delta, [0.3, 0.4, 0]);
  assert.equal(measure(a, box()).kind, 'coincident');
  assert.equal(measure(a, box([0.4, 0, 0])).kind, 'coincident');
  const overlap = measure(a, box([0.4, 0.4, 0.4]));
  assert.equal(overlap.kind, 'crossing');
  assert.equal(overlap.distance, 0);
  assert.ok(overlap.point.includes(-0.1) && overlap.point.includes(0.5));
});

test('finite triangles with crossing, grazing, coplanar, open and degenerate surfaces', () => {
  const base = faces([[0, 0, 0], [1, 0, 0], [0, 1, 0]]);
  const cross = faces([[0.1, 0.2, -2], [0.6, 0.2, -1], [0.1, 0.2, 1]]);
  const graze = faces([[0.2, 0.2, 0], [0.4, 0.2, 0], [0.4, 0.1, 1]]);
  assert.equal(measure(base, cross).kind, 'crossing');
  assert.equal(measure(base, graze).kind, 'touch');
  assert.equal(measure(base, faces([[0, 1, 0], [1, 0, 0], [1, 1, 0]])).kind, 'touch');
  assert.equal(measure(base, faces([[0, 0, 0], [0, 1, 0], [1, 0, 0]])).kind, 'touch');
  const point = [0.25, 0.25, 1];
  assert.equal(measure(base, faces([point, point, point])).distance, 1);
  const line = faces([point, point, [0.25, 0.25, -1]]);
  assert.equal(measure(base, line).kind, 'touch');
  assert.equal(measure(line, base).distance, 0);
  const shell = faces(...graphics.faces(box()).slice(1).map(f => f.points));
  assert.equal(measure(shell, box([0, 0, 0.2], [0.1, 0.1, 0.1])).kind, 'clearance');
});

test('crossing along a triangulation seam requires a true continuation through the other face', () => {
  const a = [0, 0, -1], b = [0, 0, 1], c = [-1, 0, 0], d = [1, 0, 0];
  const surface = faces([a, b, c], [b, a, d]);
  const low = [0, -1, 0], high = [0, 1, 0];
  const crossing = faces([low, high, [0.1, 0, -0.5]], [high, low, [-0.1, 0, 0.5]]);
  assert.equal(measure(surface, crossing).kind, 'crossing');
  const seam = faces([a, b, low], [b, a, high]);
  assert.equal(measure(surface, seam).kind, 'crossing');
  assert.equal(measure(surface, faces([a, b, low])).kind, 'touch');
  const tangent = faces([a, b, low], [b, a, [0.2, -0.5, 0]]);
  assert.equal(measure(surface, tangent).kind, 'touch');
  const multiple = faces([a, b, low], [b, a, high], [a, b, low]);
  assert.equal(measure(surface, multiple).kind, 'touch');
});

test('inside is about a witness on the closest surface, including grouped pieces and a hollow shell', () => {
  const small = box([0.1, 0, 0], [0.2, 0.2, 0.2], 'inside');
  const outer = box(undefined, undefined, 'case');
  const far = box([2, 2, 2], undefined, 'case');
  const inside = measure(outer, small, far);
  assert.equal(inside.kind, 'inside');
  assert.equal(inside.distance, 0.3);
  assert.equal(inside.witness, 1);
  assert.equal(measure(small, far, outer).witness, 0);
  assert.deepEqual(together(outer, far, small).surfaceGroups, [[0], [1]]);
  const hole = graphics.faces(box(undefined, [0.6, 0.6, 0.6])).map(f => f.points.toReversed());
  const hollow = faces(...graphics.faces(outer).map(f => f.points), ...hole);
  const gap = measure(hollow, small);
  assert.equal(gap.distance, 0.1);
  assert.equal(gap.kind, 'gap');
});

test('overlapping world bounds on two rotated rails enclose an actual gap', () => {
  function rail(offset) {
    const rot = ([x, y, z]) => [(x - y - offset) * Math.SQRT1_2, (x + y + offset) * Math.SQRT1_2, z];
    return faces(...graphics.faces(box(undefined, [20, 0.05, 0.2])).map(f => f.points.map(rot)));
  }
  const a = rail(0), b = rail(0.09);
  assert.ok(graphics.bounds([a]).every(([, hi], i) => hi > graphics.bounds([b])[i][0]));
  assert.equal(measure(a, b).kind, 'gap');
  assert.equal(measure(a, b).distance, 0.04);
  assert.equal(measure(a, rail(0.05)).kind, 'touch');
  assert.equal(measure(a, rail(0.01)).kind, 'coincident');
});

test('tolerance scales with the pair and accounts for floating point coordinate resolution', () => {
  for (const scale of [0.0001, 1, 1000]) {
    const size = [scale, scale, scale];
    const a = box(undefined, size);
    for (const d of [1e-8, 1e-5]) {
      const row = measure(a, box([scale * (1 + d), 0, 0], size));
      assert.equal(row.kind, d === 1e-8 ? 'touch' : 'gap');
      assert.ok(Math.abs(row.distance / scale - d) < 1e-14);
    }
  }
  const distant = 10 ** 8;
  const a = box([distant, 0, 0]), b = box([distant + 1.000001, 0, 0]);
  assert.equal(measure(a, b).kind, 'touch');
  const c = box([distant + 1.0002, 0, 0]);
  assert.equal(measure(a, c).kind, 'gap');
  const d = box([0, 0, 0], [1e6, 1e6, 1e6]);
  assert.equal(measure(d, box([500000.50001, 0, 0])).kind, 'gap');
});

test('connected sets reflect contacts via a third part, independent of row ordering', () => {
  const a = box([0, 0, 0], undefined, 'cartridge');
  const b = box([0, 2, 0], undefined, 'cap');
  const c = box([0, 1, 0], undefined, 'collar');
  const d = box([0, 4, 0], undefined, 'pin');
  const r = together(a, b, c, d);
  assert.deepEqual(r.counts, { gap: 4, touch: 2 });
  assert.deepEqual(r.surfaceGroups, [[0, 1, 2], [3]]);
  assert.equal(r.total, r.checked);
  assert.deepEqual(together(a).surfaceGroups, [[0]]);
  assert.deepEqual(together(a, b, c, d), r);
});

test('summary bounds payload and work, focused query includes later names and never reports a partial minimum', () => {
  const many = Array.from({ length: 160 }, (_, i) => box([i * 2, Math.PI, -Math.E], undefined,
    'x'.repeat(64) + '/' + 'y'.repeat(59) + i));
  const report = partContacts(many, true);
  assert.deepEqual(report.limited, ['parts', 'pairs']);
  assert.equal(report.checked, 128);
  assert.equal(report.total, 12720);
  assert.equal(report.separatedByBounds, 8000);
  assert.equal(report.unchecked, 4592);
  assert.ok(report.shown.length < 12 && report.shown.length > 0);
  assert.ok(JSON.stringify(report).length < 5000);
  assert.equal(report.surfaceGroups, undefined);
  const bounded = partContacts(many.slice(0, 128), true);
  assert.equal(bounded.total, 8128);
  assert.equal(bounded.checked, 128);
  assert.equal(bounded.separatedByBounds, 8000);
  assert.equal(bounded.unchecked, 0);
  assert.equal(bounded.surfaceGroups.length, 128);
  assert.ok(JSON.stringify(bounded).length <= 4800);
  const request = [many.at(-1).key, many[0].key];
  const focused = partContacts(many, request);
  assert.equal(focused.total, 1);
  assert.equal(focused.shown[0].distance, 317);
  assert.deepEqual(focused.shown[0].parts, request);
  assert.equal(focused.surfaceGroups, undefined);
  const triangle = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  const heavy = faces(...Array(150).fill(triangle));
  const hidden = together(heavy, heavy);
  assert.equal(hidden.checked, 0);
  assert.equal(hidden.unchecked, 1);
  assert.equal(hidden.separatedByBounds, 0);
  assert.equal(hidden.surfaceGroups, undefined);
  assert.equal(hidden.tests, 12000);
  assert.deepEqual(hidden.limited, ['work']);
  assert.deepEqual(hidden.shown, []);
  const retry = partContacts([heavy, heavy], ['#1', '#2']);
  assert.equal(retry.shown[0].kind, 'coincident');
  const huge = { ...heavy, polygons: Array(65536).fill(triangle) };
  const blocked = together(huge, box());
  assert.deepEqual(blocked.limited, ['triangles']);
  assert.equal(blocked.tests, 0);
  assert.equal(blocked.checked, 0);
  const separated = partContacts([huge, box([8, 0, 0])], ['#1', '#2']);
  assert.equal(separated.checked, 0);
  assert.equal(separated.unchecked, 0);
  assert.equal(separated.separatedByBounds, 1);
  assert.deepEqual(separated.shown, []);
});

test('Workshop drawer clearance, pull, cup floor, lip and inset labels', () => {
  const p = loadProject(resolve(import.meta.dirname, '../docs/examples/workshop'));
  const mesh = name => p.plan(p.target(name)).value;
  const cabinet = mesh('Cabinet'), cup = mesh('Cup');
  const pair = (m, a, b) => partContacts(m, [a, b]).shown[0];
  assert.equal(pair(cabinet, 'case', 'drawer3/tray').distance, 0.0015);
  assert.equal(pair(cabinet, 'drawer1/front', 'drawer1/pull').kind, 'touch');
  assert.equal(pair(cabinet, 'drawer1/rim', 'drawer1/card').kind, 'crossing');
  const floor = pair(cup, 'cup', 'pencil1/tail');
  assert.equal(floor.kind, 'touch');
  assert.ok(Math.abs(floor.point[1] - 0.007) < 1e-10);
  const lip = pair(cup, 'cup', 'pencil1/body');
  assert.equal(lip.kind, 'touch');
  assert.ok(Math.abs(lip.point[1] - 0.092) < 1e-9);
  assert.equal(pair(cup, 'cup', 'pencil1/band').kind, 'gap');
});

const source = `
const top = box(0.4m, 0.05m, 0.6m).namedPart("shelf/top")
const base = box(0.07m, 0.3m, 0.2m).place(top, "below", 0.02m).namedPart("shelf/base")
const Prop = merge([top, base, box(0.1m, 0.1m, 0.1m).at(0m, 0m, 1m)])
export Prop to "prop.glb"
video Spin { sequence [Prop.turntable(1s)] }
export Spin to "spin.mp4" at 24fps
`;
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-contacts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), source);
  return root;
}
const opts = { size: '96x96', views: ['quarter'] };
const parts = ['shelf/top', 'shelf/base'];

test('opt-in SDK inspection and MCP worker inspect the same unsaved draft with unchanged PNG defaults', async t => {
  const root = setup(t), project = openProject(root);
  const base = project.inspect('Prop', opts), enabled = project.inspect('Prop', { ...opts, contacts: parts });
  assert.equal(base.report.contacts, undefined);
  assert.deepEqual(base.png, enabled.png);
  assert.deepEqual(enabled.report.contacts.shown[0].delta, [0, -0.02, 0]);
  assert.equal(enabled.report.flagged, 0);
  const fallback = project.inspect('Prop', { ...opts, contacts: ['#3', 'shelf/top'] });
  assert.equal(fallback.report.contacts.shown[0].distance, 0.65);
  const worker = inspectionWorker(root);
  t.after(() => worker.close());
  const request = inspectionInput.parse({ target: 'Prop', ...opts, contacts: parts });
  const past = await worker.inspect(request);
  assert.deepEqual(past.report.contacts, enabled.report.contacts);
  const draft = { path: 'main.rg', mode: 'replace', declaration: 'base', expectedSha256: hash(source),
    find: '0.02m', text: '0m' };
  const next = await worker.inspect(inspectionInput.parse({ ...request, draft }));
  assert.equal(next.report.contacts.shown[0].kind, 'touch');
  assert.notEqual(next.report.sha256, base.report.sha256);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), source);
  assert.equal(existsSync(join(root, 'build')), false);
  const invalid = [{}, [], ['one'], [false, 'one'], ['x'.repeat(129), 'one'], 5, false, null];
  for (const contacts of invalid) assert.equal(inspectionInput.safeParse({ ...request, contacts }).success, false);
  for (const contacts of [...invalid, [parts[0], parts[0]], [parts[0], 'missing'], new Array(2)]) {
    assert.throws(() => project.inspect('Prop', { ...opts, contacts }), { code: 'RG405' });
  }
  assert.throws(() => project.inspect('Spin', { contacts: true }), { code: 'RG405' });
});

test('CLI reports one requested pair by exact slash key, forbids invalid or unrelated flags', t => {
  const root = setup(t);
  const cli = resolve(import.meta.dirname, '../bin/riffglass.mjs');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args, '--project', root], { encoding: 'utf8' });
  const command = ['inspect', 'Prop', '--size', opts.size, '--views', opts.views[0]];
  for (const args of [['check', '--contacts'], [...command, '--pair', 'missing'], [...command, '--pair', parts.join(','), '--contacts']]) {
    assert.notEqual(run(...args).status, 0);
  }
  assert.equal(existsSync(join(root, 'build')), false);
  const json = run(...command, '--pair', parts.join(','), '--json');
  assert.equal(json.status, 0, json.stderr);
  const result = JSON.parse(json.stdout);
  assert.deepEqual(result.contacts, openProject(root).inspect('Prop', { ...opts, contacts: parts }).report.contacts);
  assert.equal(hash(readFileSync(join(root, result.output))), result.sha256);
  const summary = run(...command, '--contacts');
  assert.equal(summary.status, 0, summary.stderr);
  assert.match(summary.stdout, /3\/3 pairs/);
  assert.match(summary.stdout, /shelf\/top ↔ shelf\/base · gap · 0\.02 m/);
});
