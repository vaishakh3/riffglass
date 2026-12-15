import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkSources, ratios, schedule } from '../benchmarks/preview-phases.mjs';

const folder = new URL('../docs/benchmarks/preview-control/', import.meta.url);
const read = name => readFileSync(new URL(name, folder));
const hash = data => createHash('sha256').update(data).digest('hex');

test('the 32 preview processes preserve the registered order, input hashes and failed CPU gate', () => {
  const raw = read('phases.json');
  assert.equal(hash(raw), 'cc4a341991fd6c631a00d10f8e5c8bc624d9fff493fd1de1f563affe1e472318');
  const data = JSON.parse(raw);
  checkSources(data.sources);
  assert.equal(data.reference, hash(read('results.json')));
  assert.equal(data.runner, hash(readFileSync(new URL('../benchmarks/preview-phases.mjs', import.meta.url))));
  assert.deepEqual(data.blocks.map(({ order, targets }) => ({ order, targets })), schedule);
  for (const block of data.blocks) {
    assert.deepEqual(Object.keys(block.samples), block.order);
    for (const { rows, timedPeakKiB, maxRssKiB } of Object.values(block.samples)) {
      assert.deepEqual(Object.keys(rows), block.targets);
      assert.ok(maxRssKiB >= timedPeakKiB && timedPeakKiB > 0);
      for (const row of Object.values(rows)) assert.ok(row.elapsedMs > 0 && row.cpuMs > 0);
    }
  }
  assert.deepEqual(ratios(data.blocks), data.ratios);
  for (const arm of ['bvh', 'normals', 'both']) {
    const medians = Object.values(data.ratios).map(target => target.cpuMs[arm + '/base'].median);
    assert.equal(Math.min(...medians) <= 0.95 && Math.max(...medians) <= 1.05, false);
  }
});
