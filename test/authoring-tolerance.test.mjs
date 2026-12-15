import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { auditFiles, auditPilot, geometryMargins } from '../benchmarks/authoring/tolerance.mjs';

const archive = new URL('../docs/release/agent-proof/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, archive)));
const reference = () => read('fixed/pilot.json');

function edit(task, change) {
  const geometry = reference().cases.find(c => c.task === task).attempts[0].check.geometry;
  change(...geometry.parts);
  geometry.bounds = [0, 1, 2].map(i => [
    Math.min(...geometry.parts.map(p => p.at[i] - p.size[i] / 2)),
    Math.max(...geometry.parts.map(p => p.at[i] + p.size[i] / 2)),
  ]);
  return geometryMargins(task, geometry);
}

test('the independent audit reproduces each report, its unavailable rows, and the affected signal', () => {
  const saved = read('tolerance/margins.json');
  assert.deepEqual(auditFiles(), saved);
  assert.deepEqual(saved.reports.map(r => r.file),
    ['pilot-1.json', 'placement.json', 'layout-15.json', 'layout-7/results.json', 'fixed/pilot.json']);
  for (const { modes } of saved.reports) for (const mode of modes) {
    for (const count of [mode.attempts, mode.first, mode.final]) {
      assert.equal(count.errors, 0);
      assert.equal(count.replayAsset, count.recordedAsset);
      assert.equal(count.measured + Object.values(count.unavailable).reduce((a, b) => a + b, 0), count.n);
    }
  }
  const [pilot, placement, , seven, fixed] = saved.reports;
  assert.deepEqual(pilot.modes[0].attempts.unavailable, { source: 12, compile: 6 });
  assert.equal(placement.modes[0].final.unavailable.budget, 1);
  const { first, final, findings } = seven.modes.find(m => m.mode === 'proportions');
  assert.deepEqual([first.recordedDelivery, final.recordedDelivery, final.deliveriesMeetingMargins], [1, 1, 0]);
  const sign = findings.find(r => r.passed);
  assert.deepEqual([sign.task, sign.seed, sign.attempt], ['signal', 83, 1]);
  assert.deepEqual(sign.sensitive, [{
    claim: 'board above post', higher: 0.9000000000000001, lower: 0.9, deltaM: 1.1102230246251565e-16,
  }]);
  assert.equal(fixed.modes[0].final.deliveriesMeetingMargins, 3);
});

test('one millimetre directional threshold with numeric slack, dimensions compared independently', () => {
  const board = gap => edit('signal', (_, post, plate) => { plate.at[0] = post.at[0] + gap; });
  assert.equal(board(0).strict, false);
  assert.equal(board(-0.001).strict, false);
  assert.equal(board(0.0005).strict, true);
  assert.equal(board(0.0005).meetsMargins, false);
  assert.equal(board(0.001 - 5e-8).meetsMargins, true);
  assert.equal(board(0.001).meetsMargins, true);
  const width = gap => edit('signal', (_, post, plate) => { plate.size[0] = post.size[0] + gap; });
  assert.equal(width(1e-8).sensitive[0].claim, 'board wider than post');
  assert.equal(width(2e-7).meetsMargins, true);
});

test('support gaps use facing edges, tab offsets accept either X or Z and missing roles cannot pass', () => {
  function space(gap) {
    return edit('stool', (_, left, right) => {
      left.at[0] = -(left.size[0] + gap) / 2;
      right.at[0] = (right.size[0] + gap) / 2;
    });
  }
  assert.equal(space(0.001).meetsMargins, true);
  assert.equal(space(0.0005).sensitive[0].claim, 'support clearance');
  assert.equal(space(0).strict, false);
  assert.equal(edit('stool', (_, left) => { left.color = '#112233'; }).strict, false);
  const tab = z => edit('buoy', (base, _, __, part) => { part.at[0] = base.at[0]; part.at[2] = base.at[2] - z; });
  assert.equal(tab(1e-8).strict, false);
  assert.equal(tab(1e-5).sensitive[0].claim, 'tab offset in X or Z');
  assert.equal(tab(0.001).meetsMargins, true);
});

test('height interval and matching constraints remain independent of directional margins', () => {
  const taller = gap => edit('signal', (_, post, plate) => {
    plate.at[1] += gap;
    post.at[0] -= 0.5;
  });
  // The reference signal is 2.25 m high. The pilot allows up to 3 m.
  assert.equal(taller(0.75 + 1e-8).meetsMargins, true);
  assert.equal(taller(0.75 + 1e-6).strict, false);
  const sameSide = edit('stool', (_, left) => { left.at[0] = -0.0001; });
  assert.equal(sameSide.sensitive[0].claim, 'left of origin');
  const corrupted = reference();
  const check = corrupted.cases[0].attempts[0].check;
  delete check.geometry;
  check.asset = check.passed = false;
  assert.match(auditPilot(corrupted)[0].findings[0].error, /Expected geometry/);
});

test('invalid measurements and strict replay mismatches stay distinct from unavailable evidence', () => {
  const report = reference();
  const [a, b, c] = report.cases.map(item => item.attempts[0].check);
  a.geometry.bounds[0][1] += 0.01;
  b.geometry.parts[0].size[0] = Number.NaN;
  c.asset = false;
  const [mode] = auditPilot(report);
  assert.deepEqual(mode.attempts.unavailable, {});
  assert.equal(mode.attempts.errors, 3);
  assert.equal(mode.attempts.measured, 0);
  assert.equal(mode.attempts.recordedDelivery, 3);
  assert.match(mode.findings[0].error, /bounds/);
  assert.match(mode.findings[1].error, /size/);
  assert.match(mode.findings[2].error, /strict replay/);
});

test('study reports are limited to complete pilot schedules and a known contract', () => {
  for (const modify of [
    r => { r.suite = 'different'; }, r => { r.complete = false; }, r => { r.cases.pop(); },
    r => { r.cases[0] = r.cases[1]; }, r => { r.limits.maxParts++; }, r => { r.files = {}; },
  ]) {
    const source = reference();
    modify(source);
    assert.throws(() => auditPilot(source));
  }
  const path = fileURLToPath(new URL('fixed/pilot.json', archive));
  const [valid, invalid] = auditFiles([path, path + '.missing']).reports;
  assert.equal(valid.modes[0].attempts.measured, 3);
  assert.match(invalid.error, /ENOENT/);
  assert.equal(invalid.modes, undefined);
});
