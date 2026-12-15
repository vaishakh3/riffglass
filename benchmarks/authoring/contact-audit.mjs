// Node >=22, npm ci. Replays evaluated final JSON plans only. No live model.
// node benchmarks/authoring/contact-audit.mjs > contact-audit.json
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { BufferAttribute, BufferGeometry, Euler, Matrix4, Quaternion, REVISION, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { composeModel, openProject } from 'riffglass';
import { graphics } from '../../src/artifacts.mjs';
import { partContacts } from '../../src/part-contact.mjs';
import { hash, loadProject } from '../../src/project.mjs';
import { initializeProject } from '../../src/templates.mjs';
import { stripFence } from './judge.mjs';

const bytes = object => Buffer.byteLength(JSON.stringify(object));
const ms = n => Number(n.toFixed(3));
const roundTrip = value => JSON.parse(JSON.stringify(value));
const proof = name => readFileSync(new URL('../../docs/release/agent-proof/' + name + '.json', import.meta.url));
const rows = [], inputs = {}, excluded = [];
const folder = mkdtempSync(join(tmpdir(), 'riffglass-contacts-'));

function time(fn) {
  const cpu = process.cpuUsage(), start = performance.now();
  const value = fn();
  const elapsed = performance.now() - start, { user, system } = process.cpuUsage(cpu);
  return { value, timing: { wallMs: ms(elapsed), cpuMs: (user + system) / 1000 } };
}

function compare(code, metadata, existing) {
  writeFileSync(join(folder, 'main.rg'), code);
  const p = openProject(folder);
  const plain = () => p.inspect('Model');
  const measured = () => p.inspect('Model', { contacts: true });
  // Warm the target plan, rendering and face caches. Alternate invocation
  // order to avoid systematically assigning second-call savings to one arm.
  const warm = plain();
  assert.equal(hash(warm.png), existing.modelSheet);
  const [first, second] = rows.length % 2 ? [time(measured), time(plain)] : [time(plain), time(measured)];
  const [baseline, enhanced] = rows.length % 2 ? [second, first] : [first, second];
  const { contacts, ...report } = enhanced.value.report;
  assert.deepEqual(report, baseline.value.report);
  assert.deepEqual(enhanced.value.png, baseline.value.png);
  assert.equal(report.sha256, existing.modelSheet);
  const project = loadProject(folder), mesh = project.plan(project.target('Model')).value;
  const direct = time(() => partContacts(mesh, true));
  assert.deepEqual(direct.value, contacts);
  assert.ok(bytes(contacts) <= 4800);
  assert.equal(contacts.total, contacts.checked + contacts.separatedByBounds + contacts.unchecked);
  return {
    ...metadata, source: hash(code), sheet: report.sha256, parts: report.parts, unsampled: report.unsampledParts,
    triangles: report.triangles, bytes: { png: warm.png.length, report: bytes(report),
      added: bytes(enhanced.value.report) - bytes(report) },
    baseline: baseline.timing, enhanced: enhanced.timing, geometryOnly: direct.timing, contacts,
  };
}

try {
  initializeProject(folder, 'asset');
  for (const id of ['pilot-1', 'placement']) {
    const data = proof(id), run = JSON.parse(data), checked = JSON.parse(proof(id + '-visibility'));
    inputs[id] = hash(data);
    assert.equal(checked.input, inputs[id]);
    assert.equal(run.complete, true);
    for (const { task, seed, mode, attempts } of run.cases) {
      if (!['plan', 'absolute', 'relative'].includes(mode)) continue;
      const answer = attempts.at(-1), metadata = { sourceFile: id, task, seed, mode };
      const existing = checked.rows.find(r => r.final && r.task === task && r.seed === seed && r.mode === mode);
      if (!answer.check?.evaluated || !answer.check?.samples?.length) {
        assert.equal(existing.modelSheet, undefined);
        excluded.push(metadata);
        continue;
      }
      const code = composeModel(JSON.parse(stripFence(answer.text)));
      assert.equal(hash(code), answer.check.source.sha256);
      rows.push(compare(code, metadata, existing));
    }
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
assert.equal(rows.length, 24);
assert.equal(excluded.length, 3);

function distribution(get) {
  const sorted = rows.map(get).sort((a, b) => a - b);
  return { median: ms((sorted[11] + sorted[12]) / 2), p95: sorted[22], max: sorted[23] };
}
const sum = fn => rows.reduce((n, row) => n + fn(row), 0);
const summary = {
  plans: rows.length, fullyChecked: rows.filter(r => r.contacts.total === r.contacts.checked).length,
  allRelations: rows.filter(r => !r.contacts.unchecked).length,
  pairs: sum(r => r.contacts.total), measured: sum(r => r.contacts.checked),
  separatedByBounds: sum(r => r.contacts.separatedByBounds), unchecked: sum(r => r.contacts.unchecked),
  sixViewMisses: sum(r => r.unsampled.length), pngBytes: distribution(r => r.bytes.png),
  extraReportBytes: distribution(r => r.bytes.added),
};
for (const key of ['baseline', 'enhanced', 'geometryOnly']) {
  summary[key] = { wallMs: distribution(r => r[key].wallMs), cpuMs: distribution(r => r[key].cpuMs) };
}

// Compare independent implementations on the very same coordinates.
// Three.js is only a test dependency. Supply 64-bit vertex buffers here
// to separate geometric differences from 32-bit GLB coordinate rounding.
const seed = 3705;
let state = seed;
function random() {
  state = (1664525 * state + 1013904223) >>> 0;
  return state / 2 ** 32;
}
const vec = fn => Array.from({ length: 3 }, fn);
const blank = { kind: 'solid', color: '#123456', center: [0, 0, 0], size: [1, 1, 1] };
function rotatedBox() {
  const center = vec(() => random() * 1.8 - 0.9), size = vec(() => 0.01 + random() * 2);
  const q = new Quaternion().setFromEuler(new Euler(...vec(() => random() * Math.PI)));
  const faces = graphics.faces({ ...blank, kind: 'box', size });
  const polygons = faces.map(f => f.points.map(p => new Vector3(...p).applyQuaternion(q).toArray()));
  return { ...blank, center, size, polygons };
}
function triangle() {
  return { ...blank, polygons: [vec(() => vec(random))] };
}
function geometry(part) {
  const data = [];
  for (const { points } of graphics.faces(part)) {
    for (let i = 1; i < points.length - 1; i++) data.push(...points[0], ...points[i], ...points[i + 1]);
  }
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float64Array(data), 3));
  geometry.boundsTree = new MeshBVH(geometry);
  return geometry;
}
function independent(make, pairs) {
  let maxDistanceError = 0, maxWitnessError = 0, crossings = 0;
  for (let i = 0; i < pairs; i++) {
    const a = make(), b = make(), ga = geometry(a), gb = geometry(b);
    const row = roundTrip(partContacts([a, b], true).shown[0]);
    const ref = ga.boundsTree.closestPointToGeometry(gb, new Matrix4());
    maxDistanceError = Math.max(maxDistanceError, Math.abs(row.distance - ref.distance));
    if (row.kind === 'crossing') crossings++;
    const p = new Vector3(...row.point), q = p.clone().add(new Vector3(...(row.delta ?? [0, 0, 0])));
    maxWitnessError = Math.max(maxWitnessError, ga.boundsTree.closestPointToPoint(p).distance,
      gb.boundsTree.closestPointToPoint(q).distance, Math.abs(p.distanceTo(q) - row.distance));
  }
  assert.ok(maxDistanceError < 1e-8 && maxWitnessError < 1e-8);
  return { pairs, crossings, maxDistanceError, maxWitnessError };
}

const reference = { three: REVISION, seed, triangle: independent(triangle, 5000), rotatedBox: independent(rotatedBox, 5000) };
const machine = { node: process.version, platform: process.platform, arch: process.arch, model: cpus()[0].model };
const result = { review: 'Saved final plans only, paired warm calls in alternating order. No new pilot scores.',
  machine, inputs, excluded, reference, summary, rows };
console.log(JSON.stringify(result, null, 2));
