import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { edits, evidence, reconcile, schedule, signature, summarize, verifySeries } from '../benchmarks/preview-sessions/run.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const map = (names, fn) => Object.fromEntries(names.map(k => [k, fn(k)]));
const references = JSON.parse(readFileSync(new URL('../docs/benchmarks/preview-control/results.json', import.meta.url))).results;

test('the eight paired blocks cover every process, project and session order', () => {
  const combinations = new Set();
  for (const { order, targets, sessions } of schedule) {
    assert.deepEqual(order.toSorted(), ['base', 'memo']);
    assert.deepEqual(targets.toSorted(), ['glaze', 'posts']);
    assert.deepEqual(sessions.toSorted(), ['disposable', 'retained']);
    combinations.add([order[0], targets[0], sessions[0]].join('/'));
  }
  assert.equal(schedule.length, 8);
  assert.equal(combinations.size, 8);
  for (const row of references.filter(r => ['glaze', 'posts'].includes(r.name))) {
    const { first, second, third, reverse, restore } = edits(row.name, row);
    assert.equal(new Set([first.value, second.value, third.value]).size, 3);
    assert.equal(first.value, row.proposal.value);
    assert.deepEqual(first.views, row.order);
    assert.deepEqual(second.views, first.views);
    assert.deepEqual(third.views, first.views);
    assert.deepEqual(reverse, { ...third, views: row.order.toReversed() });
    assert.deepEqual(restore, first);
  }
});

test('report signatures preserve undefined, signed zero and nested fields, ignoring property order', () => {
  assert.equal(signature({ a: 1, b: undefined }), signature({ b: undefined, a: 1 }));
  const distinct = [undefined, null, {}, [], { v: undefined }, { v: null }, { v: 0 }, { v: -0 }, ['undefined']];
  assert.equal(new Set(distinct.map(signature)).size, distinct.length);
  assert.throws(() => signature({ value: Infinity }), assert.AssertionError);
});

function chunk(type, data) {
  const tag = Buffer.from(type), result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length);
  tag.copy(result, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), data.length + 8);
  return result;
}

function sheet(value) {
  const stride = 80 * 4 + 1, bytes = Buffer.alloc(stride * 96);
  bytes[4] = value; // Alpha changes count once.
  bytes[80 * stride + 1] = value; // The band below the tile is excluded.
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from([0, 0, 0, 80, 0, 0, 0, 96, 8, 6, 0, 0, 0])),
    chunk('IDAT', deflateSync(bytes)), chunk('IEND', Buffer.alloc(0))]);
  return { png, report: { target: 'Test', type: 'Mesh', sha256: digest(png), fingerprint: digest(String(value)),
    width: 80, height: 96, tile: { width: 80, height: 80 }, tiles: [{ view: 'front', x: 0, y: 0 }] } };
}

test('full reports, tile order, proposals, both PNGs and image-only pixel counts are checked', () => {
  const inspection = sheet(1), saved = sheet(0);
  const proposal = { target: 'Test', revision: digest('ok'), value: 2, after: '2' };
  const reference = { proposal, order: ['front'], draft: inspection.report.sha256, saved: saved.report.sha256, pixels: [1] };
  const output = { ...proposal, inspection, comparison: { saved, changedPixels: [1] } };
  const check = () => evidence(output, { value: 2, views: ['front'] }, reference);
  const proof = check();
  assert.deepEqual(proof.pixels, [1]);
  saved.report.flags = [];
  assert.notEqual(check().savedReport, proof.savedReport);
  output.comparison.changedPixels[0] = 2;
  assert.throws(check, assert.AssertionError);
  output.comparison.changedPixels[0] = 1;
  saved.report.tiles[0].view = 'back';
  assert.throws(check, assert.AssertionError);
  saved.report.tiles[0].view = 'front';
  output.revision = digest('late');
  assert.throws(check, assert.AssertionError);
  output.revision = proposal.revision;
  for (const item of [saved, inspection]) {
    item.png[8] ^= 1;
    assert.throws(check, assert.AssertionError);
    item.png[8] ^= 1;
  }
});

function synthetic() {
  const proof = map(['glaze', 'posts'], name => {
    const r = references.find(row => row.name === name);
    const first = { saved: r.saved, draft: r.draft, revision: r.proposal.revision, pixels: r.pixels,
      proposal: signature(r.proposal), draftReport: 'draft', savedReport: 'saved' };
    const second = { ...first, draft: 'two', revision: 'two', draftReport: 'two' };
    const third = { ...first, draft: 'three', revision: 'three', draftReport: 'three' };
    const reverse = { ...third, saved: 'new', savedReport: 'new', pixels: r.pixels.toReversed() };
    return { first, second, third, reverse, restore: { ...first } };
  });
  const memory = { heapUsed: 4, arrayBuffers: 3, rss: 7 };
  const times = cpuMs => ({ cpuMs, elapsedMs: 100 });
  const blocks = schedule.map(({ order, targets, sessions }, i) => map(order, arm => ({
    peakKiB: arm === 'base' ? 1024 : 1024 + i, digest: signature(proof),
    samples: map(targets, name => map(sessions, mode => ({
      before: memory, live: memory, released: memory,
      rows: map(Object.keys(proof[name]), phase => ({
        setup: phase === 'first' || mode === 'disposable' ? times(20) : undefined,
        preview: times(arm === 'memo' && mode === 'retained' && ['second', 'third'].includes(phase) ? 70 + i : 100),
      })),
    }))),
  })));
  return { proof, blocks };
}

test('each process agrees with the saved proof, including exact restoration after reversed views', () => {
  const result = synthetic();
  assert.equal(reconcile(result).passed, true);
  result.blocks[7].memo.digest = digest('different');
  assert.throws(() => reconcile(result), assert.AssertionError);
  const checks = result.proof.glaze;
  checks.restore.savedReport = 'wrong';
  assert.throws(() => verifySeries(checks), assert.AssertionError);
});

test('session totals include setup, contrasts pair before aggregation, gates reject slow or incomplete trials', () => {
  const { blocks } = synthetic();
  const { timings, peakKiB } = summarize(blocks);
  const { retained, disposable } = timings.glaze;
  assert.equal(retained.cpuMs.session.base, 520);
  assert.equal(disposable.cpuMs.session.base, 600);
  assert.equal(retained.cpuMs.same.base, 200);
  assert.equal(retained.cpuMs.same.memo, 147);
  assert.equal(retained.cpuMs.same.median, 0.735);
  assert.deepEqual(retained.cpuMs.same.omitOneRange, [0.73, 0.74]);
  assert.equal(retained.elapsedMs.same.ties, 8);
  assert.equal(peakKiB.pairedIncrease.median, 3.5);
  assert.throws(() => summarize(blocks.slice(1)), assert.AssertionError);
  for (const b of blocks) {
    b.memo.peakKiB += 16 * 1024;
    b.memo.samples.glaze.disposable.rows.first.setup.cpuMs += 100;
    b.memo.samples.glaze.retained.rows.second.preview.cpuMs += 100;
  }
  assert.deepEqual(summarize(blocks).gates, { gain: true, same: false, session: false, peak: false });
  for (const b of blocks.slice(0, 3)) b.memo.samples.posts.retained.rows.second.preview.cpuMs += 100;
  assert.equal(summarize(blocks).gates.gain, false);
  blocks[0].memo.samples.posts.retained.rows.third.preview.cpuMs = -1;
  assert.throws(() => summarize(blocks), assert.AssertionError);
});
