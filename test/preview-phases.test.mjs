import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { checkSources, frozen, ratios, schedule, verify } from '../benchmarks/preview-phases.mjs';

test('each target leads once in each process position, with all within-block transitions balanced', () => {
  assert.equal(schedule.length, 8);
  const arms = ['base', 'bvh', 'normals', 'both'];
  const positions = new Set(), edges = [];
  for (const { order, targets } of schedule) {
    assert.deepEqual(new Set(order), new Set(arms));
    assert.deepEqual([...targets].sort(), ['glaze', 'posts']);
    order.forEach((arm, i) => {
      positions.add([targets[0], i, arm].join('/'));
      if (i) edges.push(order[i - 1] + '/' + arm);
    });
  }
  assert.equal(positions.size, 32);
  assert.equal(new Set(edges).size, 12);
  for (const edge of edges) assert.equal(edges.filter(e => e === edge).length, 2);
});

test('only isolated edits and their exact union can be compared', () => {
  const base = frozen, bvh = { ...base, bvh: 'a'.repeat(64) }, normals = { ...base, normals: 'b'.repeat(64) };
  const both = { ...bvh, normals: normals.normals }, valid = { base, bvh, normals, both };
  checkSources(valid);
  for (const invalid of [{ base: both }, { bvh: base }, { normals: both }, { both: bvh },
    { both: { ...both, shared: 'other' } }, { both: { ...both, normals: 'different' } }]) {
    assert.throws(() => checkSources({ ...valid, ...invalid }), assert.AssertionError);
  }
});

test('only the top-level engine fingerprint can change across reports', () => {
  const hash = s => createHash('sha256').update(s).digest('hex');
  const sheet = png => ({ png, report: { fingerprint: hash('A'), tiles: [{ frame: 0, fingerprint: 'keep' }] } });
  const row = { proposal: { target: 'unit' }, order: [0], pixels: [7], draft: hash('new'), saved: hash('old') };
  const result = { ...row.proposal, inspection: sheet('new'), comparison: { saved: sheet('old'), changedPixels: [7] } };
  const a = verify(result, row);
  result.comparison.saved.report.fingerprint = hash('B');
  const b = verify(result, row);
  assert.notEqual(a.full, b.full);
  assert.equal(a.comparable, b.comparable);
  result.inspection.report.tiles[0].fingerprint = 'changed';
  assert.notEqual(verify(result, row).comparable, a.comparable);
  for (const mismatch of [{ order: [1] }, { pixels: [0] }, { draft: row.saved }, { saved: row.draft }, { proposal: {} }]) {
    assert.throws(() => verify(result, { ...row, ...mismatch }), assert.AssertionError);
  }
});

test('ratios pair within each block, keep outliers and separate wall from CPU', () => {
  const arm = cpuMs => ({ rows: { glaze: { cpuMs, elapsedMs: 1 }, posts: { cpuMs: 2, elapsedMs: cpuMs } } });
  const blocks = [4, 1, 0.5, 0.25, 2, 0.75, 1.5, 0.5].map((r, i) => ({
    samples: { base: arm(2 ** i), both: arm(r * 2 ** i), normals: arm(1), bvh: arm(2) },
  }));
  const { glaze, posts } = ratios(blocks);
  assert.deepEqual(glaze.cpuMs['both/base'], {
    pairs: 8, wins: 4, ties: 1, median: 0.875, range: [0.25, 4], leaveOneOutRange: [0.75, 1],
  });
  assert.deepEqual(posts.elapsedMs, glaze.cpuMs);
  assert.equal(posts.cpuMs['both/base'].ties, 8);
  assert.equal(glaze.cpuMs['both/bvh'].median, glaze.cpuMs['both/normals'].median / 2);
  assert.throws(() => ratios(blocks.slice(1)));
});
