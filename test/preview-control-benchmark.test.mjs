import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL('../docs/benchmarks/preview-control/' + path, import.meta.url), 'utf8');
const reference = JSON.parse(read('reference.json')), run = JSON.parse(read('results.json'));
const guide = read('README.md');

test('preview measurements retain the copy reference and distinguish unchanged views and labels', () => {
  assert.equal(reference.mode, 'manual');
  assert.equal(run.mode, 'compare');
  assert.deepEqual(run.results.map(row => ({ ...row, times: [] })), reference.results);
  const byName = Object.fromEntries(run.results.map(row => [row.name, row]));
  assert.deepEqual(Object.keys(byName), ['motion', 'posts', 'automatic', 'hidden', 'glaze']);
  assert.deepEqual(byName.automatic.independentlySaved, [0, 6, 12, 23]);
  assert.deepEqual(byName.automatic.order, [0, 12, 20, 23]);
  assert.equal(byName.automatic.outside, 140);
  assert.equal(byName.hidden.pixels[byName.hidden.order.indexOf('front')], 0);
  const pixels = run.results.flatMap(row => row.pixels);
  assert.equal(pixels.length, 17);
  assert.equal(pixels.filter(Boolean).length, 13);
  for (const { order, pixels, saved, draft } of run.results) {
    assert.ok(guide.includes('| ' + order.join(', ') + ' | ' + pixels.join(', ') + ' |'));
    assert.notEqual(saved, draft);
  }
  const readOnly = JSON.parse(read('readonly.json'));
  assert.equal(readOnly.writesAllowed, false);
  assert.deepEqual(readOnly.checks, ['motion', 'posts', 'glaze']);
});

test('published medians and pair counts use all 30 alternating preview comparisons', () => {
  assert.deepEqual(run.units, ['elapsedMs', 'cpuMs']);
  let faster = 0;
  for (const { times, proposal } of run.results) {
    assert.equal(times.length, 6);
    for (const [i, pair] of times.entries()) {
      assert.deepEqual(Object.keys(pair), i % 2 ? ['native', 'copy'] : ['copy', 'native']);
      assert.ok([...pair.copy, ...pair.native].every(t => Number.isFinite(t) && t > 0));
    }
    function median(key, i) {
      const values = times.map(pair => pair[key][i]).sort((a, b) => a - b);
      return ((values[2] + values[3]) / 2).toFixed(2);
    }
    const wins = times.filter(pair => pair.native[0] < pair.copy[0]).length;
    faster += wins;
    const row = [proposal.target, median('copy', 0), median('native', 0), median('copy', 1), median('native', 1), wins];
    assert.ok(guide.includes('| ' + row.join(' | ') + ' |'));
  }
  assert.equal(faster, 10);
  assert.ok(guide.includes(faster + ' of 30 pairs'));
});
