import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = name => readFileSync(new URL('../docs/benchmarks/preview-control/' + name, import.meta.url), 'utf8');
const report = JSON.parse(read('plan.json'));
const reference = JSON.parse(read('results.json'));
const guide = read('README.md');

// Eight draws with replacement give only 6,435 distinct count vectors.
// Weight each by its number of orderings to avoid a random rounding change.
function bootstrap(ratios) {
  const logs = ratios.map(Math.log);
  const n = logs.length, samples = [];
  function enumerate(i, left, total, weight) {
    if (i === n - 1) {
      samples.push([Math.exp((total + left * logs[i]) / n), weight]);
      return;
    }
    let ways = 1;
    for (let k = 0; k <= left; k++) {
      enumerate(i + 1, left - k, total + k * logs[i], weight * ways);
      ways = ways * (left - k) / (k + 1);
    }
  }
  enumerate(0, n, 0, 1);
  samples.sort(([a], [b]) => a - b);
  let count = 0, low, high;
  for (const [value, weight] of samples) {
    count += weight;
    if (count >= 0.025 * n ** n) low ??= value;
    if (count >= 0.975 * n ** n) high ??= value;
  }
  assert.equal(count, n ** n);
  return [Math.exp(logs.reduce((a, b) => a + b) / n), low, high].map(value => value.toFixed(3));
}

test('saved-program comparison uses the same five cases in all eight alternating pairs', () => {
  assert.equal(report.reference, createHash('sha256').update(read('results.json')).digest('hex'));
  const keys = reference.results.map(row => row.name);
  assert.deepEqual(Object.keys(report.reports), keys);
  assert.equal(report.pairs.length, 8);
  assert.deepEqual(Object.keys(report.base).filter(k => report.base[k] !== report.candidate[k]), ['project', 'control-preview']);
  report.pairs.forEach((pair, i) => {
    assert.deepEqual(Object.keys(pair), i % 2 ? ['candidate', 'base'] : ['base', 'candidate']);
    for (const arm of Object.values(pair)) for (const times of [arm.elapsedMs, arm.cpuMs]) {
      assert.deepEqual(Object.keys(times), keys);
      assert.ok(Object.values(times).every(ms => Number.isFinite(ms) && ms > 0));
    }
  });
  function columns(metric, name) {
    const values = key => report.pairs.map(pair => {
      const times = pair[key][metric];
      return name ? times[name] : Object.values(times).reduce((a, b) => a + b);
    });
    const base = values('base'), reuse = values('candidate');
    const [ratio, low, high] = bootstrap(reuse.map((x, i) => x / base[i]));
    const median = list => {
      list.sort((a, b) => a - b);
      return ((list[3] + list[4]) / 2).toFixed(2);
    };
    return median(base) + ' / ' + median(reuse) + ' | ' + ratio + ' (' + low + '–' + high + ')';
  }
  for (const key of [...keys, undefined]) {
    const target = reference.results.find(row => row.name === key)?.proposal.target ?? 'All five';
    assert.ok(guide.includes('| ' + [target, columns('elapsedMs', key), columns('cpuMs', key)].join(' | ') + ' |'), target);
  }
});
