import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { allocationSummary, allocationTotals, summarize } from '../benchmarks/rigid-poses.mjs';

const read = name => readFileSync(new URL('../docs/benchmarks/' + name, import.meta.url), 'utf8');
const report = JSON.parse(read('rigid-poses/report.json')), guide = read('rigid-poses/README.md');

test('rigid comparison keeps the original paired samples and exact palette and bounds', () => {
  assert.deepEqual(report.order, ['current', 'reference', 'reference', 'current']);
  assert.deepEqual(report.runs['control-even'].order, Array(4).fill('reference'));
  assert.deepEqual([report.actors, report.verificationFrames, report.warmupFrames, report.frames], [72, 144, 432, 432]);
  const { current, reference } = report.sources;
  for (const digest of [...Object.values(current), ...Object.values(reference)]) assert.match(digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(current).filter(key => current[key] !== reference[key]), ['graphics', 'morph-stream']);
  for (const key of ['graphics', 'morph-stream']) assert.ok(guide.includes(current[key].slice(0, 12)));
  const column = r => r.current.toFixed(4) + ' / ' + r.reference.toFixed(4) + ' | ' + r.ratio.toFixed(3) +
    ' (' + r.interval.map(n => n.toFixed(3)).join('–') + ')';
  for (const name of ['moth-even', 'moth-stagger', 'manta-even', 'manta-stagger', 'split-even', 'split-stagger', 'control-even']) {
    const [mode, phase] = name.split('-'), rig = mode === 'manta';
    const { blocks, summary, paletteSHA256, boundsSHA256 } = report.runs[name];
    const original = JSON.parse(read('pose-pack-' + (rig ? 'rig' : 'moth') + '-' + phase + '.json'));
    assert.equal(paletteSHA256, original.paletteSHA256);
    assert.equal(boundsSHA256, original.boundsSHA256);
    assert.equal(report.fixtures[rig ? 'manta' : 'moth'].sourceSHA256, original.sourceSHA256);
    assert.equal(blocks.length, 10);
    const scores = summarize(blocks);
    for (const [key, actual] of Object.entries(scores)) {
      const list = r => [r.current, r.reference, r.ratio, ...r.interval, ...r.ratios];
      const saved = list(summary[key]);
      assert.equal(saved.length, list(actual).length);
      list(actual).forEach((value, i) => assert.ok(Math.abs(value - saved[i]) < 1e-9, name + ' ' + key));
    }
    const split = mode === 'split' || mode === 'control';
    const median = column(split ? scores.stage : scores.median), p95 = column(split ? scores.stageP95 : scores.p95);
    assert.ok(guide.includes('| ' + median + ' | ' + p95 + ' |'), name);
  }
});

test('allocation totals exclude setup and account for all 24 source processes', () => {
  const trace = 'allocated=90\nBEGIN\ngc=s allocated=11\ngc=mc allocated=23\nEND\nallocated=50';
  assert.deepEqual(allocationTotals(trace), { events: 2, bytes: 34 });
  assert.throws(() => allocationTotals('BEGIN\nEND\n'));
  assert.throws(() => allocationTotals(trace + '\nBEGIN\nEND'));
  assert.deepEqual(report.allocation, { warmup: 864, frames: 1440 });
  for (const name of ['allocation-even', 'allocation-stagger']) {
    const { blocks, summary } = report.runs[name];
    assert.deepEqual(blocks.map(block => block.length), [4, 4, 4]);
    assert.ok(blocks.flat().every(r => r.events > 0 && r.bytes > 0));
    assert.deepEqual(allocationSummary(blocks), summary);
    const bytes = n => Math.round(n.mean).toLocaleString('en-US');
    assert.ok(guide.includes(bytes(summary.current) + ' / ' + bytes(summary.reference) + ' | ' + summary.ratio.toFixed(3)));
  }
});
