// Replay the two saved review packets. The source-level scoring protocol is unchanged.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { deflateSync } from 'node:zlib';
import { createGlb } from '../src/glb.mjs';
import { pngPixels } from '../src/png-input.mjs';

const base = new URL('../docs/benchmarks/demos/solstice-campaign/director/review/', import.meta.url);
const read = file => readFileSync(new URL(file, base));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const labels = ['lilac', 'saffron'];
const fulfillment = ['yes', 'partial', 'no', 'unobservable'];
const collateral = ['yes', 'no', 'uncertain'];
const { png } = createGlb({ Buffer, deflate: deflateSync });

export function evidence() {
  const bytes = read('audit.json');
  assert.equal(hash(bytes), '8d13824bb340f6bfceadcfcbc9a51a7998d97765aaf52edc6c74bdd6e3e6a4ac', 'audit manifest');
  const audit = JSON.parse(bytes);
  function checked(file) {
    const bytes = read(file);
    assert.equal(hash(bytes), audit.sha256[file], file);
    return bytes;
  }
  const load = file => JSON.parse(checked(file));
  const report = load('../comparison.json');
  assert.deepEqual(report.header.cues, load('../requests.json'));
  return {
    report, audit, baseline: load('../../steps.json'), replay: load('replay.json'), instructions: checked('instructions.md'),
    packets: labels.map(label => ({ label, key: load(label + '-key.json'), votes: load(label + '-votes.json') })),
  };
}

// Always join by ID. Include every request, even when the arm did nothing.
export function scoreReview({ report: { header, runs }, packets }) {
  const ids = new Set();
  const rows = new Map();
  for (const run of runs) {
    let before = 0;
    for (const [i, { after, outcome, success }] of run.decisions.entries()) {
      const step = i + 1;
      rows.set(run.id + '/' + step, { arm: run.id, step, before, after, outcome, success, ratings: [] });
      before = after;
    }
  }
  assert.equal(rows.size, 24);
  assert.deepEqual(packets.map(p => p.label), labels);
  for (const [index, { key, votes }] of packets.entries()) {
    const rated = new Map(votes.map(v => [v.id, v]));
    assert.equal(key.length, rows.size);
    assert.equal(votes.length, rows.size);
    for (const { arm, step, id, before, after } of key) {
      assert.match(id, /^[a-f0-9]{12}$/);
      assert.ok(!ids.has(id), 'reused ID');
      ids.add(id);
      const row = rows.get(arm + '/' + step);
      assert.ok(row && row.ratings.length === index, 'unknown or repeated decision');
      assert.deepEqual([step, before, after], [row.step, row.before, row.after], 'incorrect before/after states');
      const vote = rated.get(id);
      assert.ok(vote && fulfillment.includes(vote.fulfillment) && collateral.includes(vote.collateral), 'missing or invalid vote');
      assert.ok(typeof vote.note === 'string' && vote.note.trim());
      row.ratings.push({ id, fulfillment: vote.fulfillment, collateral: vote.collateral });
    }
  }
  const decisions = Array.from(rows.values());
  const disagreements = decisions.filter(({ ratings: [a, b] }) =>
    a.fulfillment !== b.fulfillment || a.collateral !== b.collateral);
  const counts = (ratings, field, values) => Object.fromEntries(values.map(value =>
    [value, ratings.filter(vote => vote[field] === value).length]));
  const totals = runs.map(({ id: arm }) => {
    const branch = decisions.filter(row => row.arm === arm);
    assert.equal(branch.length, header.cues.length);
    return { arm, byReviewer: labels.map((label, i) => {
      const votes = branch.map(row => row.ratings[i]);
      return { label, fulfillment: counts(votes, 'fulfillment', fulfillment), collateral: counts(votes, 'collateral', collateral) };
    }) };
  });
  return { totals, disagreements, decisions };
}

export function verifyReview(data, { strict = false, pairs } = {}) {
  const summary = scoreReview(data);
  if (pairs !== undefined) {
    assert.ok(typeof pairs === 'string' && pairs.length, 'Choose a new directory for --pairs.');
    mkdirSync(pairs);
  }
  const { audit, report: { header, states }, baseline, replay, packets, instructions } = data;
  const { frame, width, height, renderer, results } = replay;
  assert.deepEqual([frame, width, height], [92, 640, 360]);
  assert.deepEqual([frame, width, height, renderer], [baseline.frame, baseline.width, baseline.height, baseline.renderer]);
  assert.equal(replay.referenceRevision, header.revision);
  assert.equal(results.length, states.length);
  const images = results.map((record, i) => {
    const { source, fingerprint } = states[i];
    const label = 'state-' + String(i).padStart(2, '0');
    assert.deepEqual([record.label, record.source, record.fingerprint, record.sameEngine], [label, source, fingerprint, true]);
    const bytes = read(label + '.png');
    assert.equal(hash(bytes), record.png, label);
    const pixels = pngPixels(bytes, width, height);
    assert.equal(pixels?.length, width * height * 4, label);
    return pixels;
  });
  assert.equal(new Set(images.map(hash)).size, 11);
  for (const { brief, png } of baseline.samples) {
    const record = results.find(row => row.source === brief);
    assert.ok(record?.matchesOriginal && record.png === png, 'original sample');
  }
  const encoded = new Map();
  let exact = 0;
  for (const { label, key } of packets) {
    const requests = json(key.map(({ id, step }) => ({ id, file: id + '.png', request: header.cues[step - 1] })));
    assert.equal(hash(requests), audit.sha256[label + '-requests.json'], label + ' request order');
    const output = pairs && join(pairs, label);
    if (output) {
      mkdirSync(output);
      writeFileSync(join(output, 'requests.json'), requests, { flag: 'wx' });
      writeFileSync(join(output, 'README.md'), instructions, { flag: 'wx' });
    }
    for (const { id, before, after, sha256 } of key) {
      const pair = before + '-' + after;
      if (!encoded.has(pair)) {
        const row = width * 4;
        const pixels = Buffer.alloc(2 * row * height);
        for (let y = 0; y < height; y++) {
          images[before].copy(pixels, 2 * y * row, y * row, (y + 1) * row);
          images[after].copy(pixels, (2 * y + 1) * row, y * row, (y + 1) * row);
        }
        const bytes = png({ width: 2 * width, height, pixels });
        assert.equal(hash(pixels), audit.rgba[pair], pair + ' pixels');
        assert.equal(hash(pngPixels(bytes, 2 * width, height)), audit.rgba[pair], pair + ' encoding');
        encoded.set(pair, { bytes, sha256 });
      }
      const saved = encoded.get(pair);
      assert.equal(sha256, saved.sha256, 'inconsistent pair checksum');
      const actual = hash(saved.bytes);
      if (strict) assert.equal(actual, sha256, label + '/' + id);
      if (actual === sha256) exact++;
      if (output) writeFileSync(join(output, id + '.png'), saved.bytes, { flag: 'wx' });
    }
  }
  assert.equal(encoded.size, Object.keys(audit.rgba).length);
  return { frame, states: images.length, distinctPairs: encoded.size, ratings: summary.decisions.length * packets.length,
    exactPngs: exact, ...summary };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { pairs: { type: 'string' }, strict: { type: 'boolean' } } });
  process.stdout.write(json(verifyReview(evidence(), values)));
}
