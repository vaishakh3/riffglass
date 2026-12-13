import assert from 'node:assert/strict';
import test from 'node:test';
import { order, paired, percentile } from '../benchmarks/paired-samples.mjs';

test('paired ratios use ABBA blocks, geometric means and a repeatable whole-block bootstrap', () => {
  assert.deepEqual(order, ['riffglass', 'three', 'three', 'riffglass']);
  const blocks = [1, 6, 8, 2, 13].map(scale => [scale, 2 * scale, 8 * scale, 4 * scale]);
  const result = paired(blocks, v => v);
  for (const number of [result.ratio, ...result.ratios, ...result.interval]) assert.ok(Math.abs(number - 0.5) < 1e-12);
  blocks[0][0] *= 30;
  const noisy = paired(blocks, v => v);
  assert.ok(noisy.interval[0] < noisy.ratio && noisy.interval[1] > noisy.ratio);
  assert.deepEqual(paired(blocks, v => v), noisy);
  assert.equal(paired(blocks.slice(0, 1), v => v).interval, null);
  assert.throws(() => paired([[0, 1, 1, 1]], v => v), /positive/);
  assert.equal(percentile([1, 4, 2, 3], 0.5), 2);
});
