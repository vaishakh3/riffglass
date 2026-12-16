import assert from 'node:assert/strict';
import test from 'node:test';
import { createScorer } from '../benchmarks/rig-motion/scores.mjs';

const face = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const clip = { name: 'pulse', period: 40, triangles: 1 };
const times = [0, 20, 39, 40];
const setup = extra => createScorer({ bind: face, referenceBind: face, times, clip, ...extra });
const reorder = (pose, indices) => new Float64Array(indices.flatMap(i => [...pose.subarray(3 * i, 3 * i + 3)]));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' differs from ' + b);

test('oriented bind matching survives split vertices, face permutation, cell boundaries and streaming buffer reuse', () => {
  const referenceBind = new Float64Array([...face, 0, 1, 0, 1, 0, 0, 1, 1, 0]);
  const order = [4, 5, 3, 2, 0, 1];
  const bind = reorder(referenceBind, order);
  bind[3 * 4] = -0.000009;
  const ticks = [0, 20, 40, 60, 79, 80];
  const scorer = setup({ bind, referenceBind, times: ticks, clip: { ...clip, period: 80, triangles: 2 } });
  // Thirty-six known distances, from 0.01 to 0.36 mm in reference order.
  for (const [i, time] of ticks.entries()) {
    const reference = referenceBind.slice();
    if (time === 40) reference[0] = 0.02;
    const reader = reorder(reference, order);
    order.forEach((k, j) => reader[j * 3 + 2] = (6 * i + k + 1) / 100000);
    scorer.sample(time, reference, reader);
    reader.fill(7);
    reference.fill(9);
  }
  const result = scorer.finish();
  assert.deepEqual(result.errors, []);
  assert.ok(result.pass);
  assert.equal(result.corners, 36);
  near(result.bindMaxMm, 0.009);
  near(result.endToStartMm, 0.3);
  near(result.referenceMovementMm, 20);
  near(result.maxMovementMm, Math.hypot(20, 0.12));
  for (const [group, n, median, p95, max] of [
    ['all', 6, 0.185, 0.35, 0.36], ['frameStarts', 2, 0.095, 0.18, 0.18],
    ['intermediate', 3, 0.215, 0.3, 0.3], ['endpoint', 1, 0.335, 0.36, 0.36],
  ]) {
    const stats = result[group];
    assert.equal(stats.times, n);
    assert.equal(stats.corners, n * 6);
    near(stats.medianMm, median);
    near(stats.p95Mm, p95);
    near(stats.maxMm, max);
  }
  assert.deepEqual(result.all.worst, { timeMs: 80, triangle: 1, corner: 2, readerTriangle: 0, readerCorner: 1,
    reference: [1, 1, 0], reader: [1, 1, 0.00036] });
  assert.deepEqual(JSON.parse(JSON.stringify(scorer.finish())), result);
});

test('ambiguous, unmatched, reversed and nonfinite bind triangles fail before sampling', () => {
  assert.throws(() => setup({ bind: reorder(face, [1, 0, 2]) }), /reversed/);
  const shifted = face.slice();
  shifted[0] = 0.000008;
  shifted[1] = 0.000008;
  assert.throws(() => setup({ bind: shifted }), /unmatched/);
  const duplicate = new Float64Array([...face, ...face]);
  assert.throws(() => setup({ bind: duplicate, referenceBind: duplicate, clip: { ...clip, triangles: 2 } }), /ambiguous/);
  assert.throws(() => setup({ referenceBind: face.map(() => NaN) }), /nonfinite/);
  assert.throws(() => setup({ bind: face.slice(1) }), /corner count/);
});

test('sampling requires the exact clock, endpoint, corner counts and finite poses', () => {
  for (const ticks of [[0, 20, 40], [0, 20, 20, 40], [0, 39, 20, 40]]) {
    assert.throws(() => setup({ times: ticks }), /time/);
  }
  const scorer = setup();
  assert.throws(() => scorer.sample(0, face, face.map(() => Infinity)), /nonfinite/);
  assert.throws(() => scorer.sample(0, face.slice(0, 6), face), /corner count/);
  scorer.sample(0, face, face);
  assert.throws(() => scorer.sample(0, face, face), /time/);
  assert.throws(() => scorer.sample(39, face, face), /time/);
  assert.throws(() => scorer.finish(), /missing/);
});

function run(change) {
  const scorer = setup();
  for (const time of times) {
    const reference = face.slice();
    if (time === 20) reference[2] = 0.02;
    const reader = reference.slice();
    change(time, reference, reader);
    scorer.sample(time, reference, reader);
  }
  return scorer.finish();
}

test('thresholds keep failed measurements, including frozen motion, reversed motion and an omitted morph', () => {
  const boundary = run((t, ref, pose) => { if (t === 40) pose[5] = 0.001; });
  assert.ok(boundary.pass);
  assert.equal(boundary.endpoint.medianMm, 0);
  near(boundary.endpoint.maxMm, 1);
  const drift = run((t, ref, pose) => { if (t === 40) ref[5] = pose[5] = 0.0011; });
  assert.equal(drift.pass, false);
  near(drift.endToStartMm, 1.1);
  near(drift.all.maxMm, 0);
  const frozen = run((t, ref, pose) => pose.set(face));
  assert.equal(frozen.errors.length, 2);
  assert.equal(frozen.maxMovementMm, 0);
  const swapped = run((t, ref, pose) => { pose[2] *= -1; });
  near(swapped.all.maxMm, 40);
  assert.equal(swapped.errors.length, 1);
  const noMorph = run((t, ref) => { if (t === 39) ref[5] = 0.0011; });
  assert.equal(noMorph.pass, false);
  near(noMorph.intermediate.maxMm, 1.1);
  assert.equal(noMorph.all.worst.timeMs, 39);
  const still = run((t, ref, pose) => { if (t === 20) ref[2] = pose[2] = 0.01; });
  assert.equal(still.pass, false);
  near(still.maxMovementMm, 10);
});
