import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { evidence, scoreReview, verifyReview } from '../benchmarks/campaign-direct-review.mjs';

test('the two review packets reconstruct every request in recorded order and every frame pixel', t => {
  const data = evidence();
  const root = mkdtempSync(join(tmpdir(), 'riffglass-campaign-review-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pairs = join(root, 'pairs');
  // PNG deflate output can vary by runtime. RGBA checks always run.
  const strict = process.versions.zlib === data.audit.encoding.zlib;
  const result = verifyReview(data, { strict, pairs });
  assert.deepEqual([result.states, result.distinctPairs, result.ratings], [11, 17, 48]);
  if (strict) assert.equal(result.exactPngs, 48);
  for (const { label, key } of data.packets) {
    const path = join(pairs, label);
    const files = readdirSync(path).sort();
    assert.deepEqual(files, ['requests.json', 'README.md', ...key.map(row => row.id + '.png')].sort());
    assert.deepEqual(readFileSync(join(path, 'README.md')), data.instructions);
    const bytes = readFileSync(join(path, 'requests.json'));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), data.audit.sha256[label + '-requests.json']);
    const requests = JSON.parse(bytes);
    for (const [i, row] of key.entries()) {
      assert.deepEqual(requests[i], { id: row.id, file: row.id + '.png', request: data.report.header.cues[row.step - 1] });
    }
  }
  assert.throws(() => verifyReview(data, { pairs }), { code: 'EEXIST' });
});

test('visible scores retain missed requests, partial success and the unobservable sixth cue', () => {
  const { totals, decisions, disagreements } = scoreReview(evidence());
  assert.equal(decisions.length, 24);
  assert.deepEqual(disagreements, []);
  const expected = [
    ['lookup', 3, 0, 2, 1, 0],
    ['reference', 5, 0, 0, 1, 0],
    ['1.5B', 1, 0, 4, 1, 1],
    ['7B', 3, 1, 1, 1, 0],
  ];
  for (const label of ['lilac', 'saffron']) {
    assert.deepEqual(totals.map(({ arm, byReviewer }) => {
      const { fulfillment, collateral } = byReviewer.find(vote => vote.label === label);
      return [arm, fulfillment.yes, fulfillment.partial, fulfillment.no, fulfillment.unobservable, collateral.yes];
    }), expected);
  }
  const matching = filter => decisions.filter(filter).map(row => row.arm + '/' + row.step);
  assert.deepEqual(matching(row => row.outcome === 'unmapped'), ['lookup/4', 'lookup/5', 'lookup/6']);
  assert.deepEqual(matching(row => row.outcome === 'abstained'), ['reference/6', '1.5B/3', '1.5B/6', '7B/2', '7B/6']);
  assert.deepEqual(matching(row => row.outcome === 'unchanged'), ['1.5B/1', '1.5B/5']);
  assert.deepEqual(matching(row => row.ratings[0].collateral === 'yes'), ['1.5B/2']);
  assert.deepEqual(matching(row => row.success && row.ratings[0].fulfillment === 'partial'), ['7B/5']);
  assert.deepEqual(matching(row => row.ratings[0].fulfillment === 'unobservable'),
    ['lookup/6', 'reference/6', '1.5B/6', '7B/6']);
});

test('each published rating links to the state produced by that decision', () => {
  const guide = new URL('../docs/benchmarks/demos/solstice-campaign/director/review/README.md', import.meta.url);
  const lines = readFileSync(guide, 'utf8').split('\n').filter(line => /^\| [1-6] · /.test(line));
  const { decisions } = scoreReview(evidence());
  assert.equal(lines.length, 6);
  for (const [i, line] of lines.entries()) {
    const links = Array.from(line.matchAll(/\[([A-Za-z]+)[^\]]*\]\(state-(\d+)\.png\)/g));
    const row = decisions.filter(decision => decision.step === i + 1);
    assert.deepEqual(links.map(([, label, index]) => [label.toLowerCase(), Number(index)]),
      row.map(decision => [decision.ratings[0].fulfillment, decision.after]));
  }
});

test('joining by review ID keeps disagreement on either dimension visible', () => {
  const data = evidence();
  const initial = scoreReview(data);
  const votes = data.packets[1].votes.reverse();
  assert.deepEqual(scoreReview(data), initial);
  const voteFor = row => votes.find(vote => vote.id === row.ratings[1].id);
  voteFor(initial.decisions[0]).fulfillment = 'partial';
  voteFor(initial.decisions[1]).collateral = 'uncertain';
  const { totals, disagreements } = scoreReview(data);
  assert.deepEqual(disagreements.map(row => row.step), [1, 2]);
  assert.deepEqual(totals[0].byReviewer.map(vote => vote.fulfillment.yes), [3, 2]);
  assert.deepEqual(totals[0].byReviewer.map(vote => vote.collateral.uncertain), [0, 1]);
});

test('duplicate IDs, missing decisions, cross-arm mappings and damaged state evidence fail closed', () => {
  const original = evidence();
  for (const change of [
    ({ key }) => { key[0].id = key[1].id; },
    ({ votes }) => { votes[0].id = votes[1].id; },
    ({ votes }) => { votes.pop(); },
    ({ votes }) => { votes[0].fulfillment = 'probably'; },
    ({ votes }) => { votes[0].note = ' '; },
    ({ key }) => { key[0].arm = 'reference'; },
    ({ key }) => { key[0].before = 10; },
    ({ key }) => { key[0].after = 10; },
  ]) {
    const data = structuredClone(original);
    change(data.packets[0]);
    assert.throws(() => scoreReview(data), assert.AssertionError);
  }
  for (const field of ['source', 'fingerprint', 'png']) {
    const data = structuredClone(original);
    data.replay.results[0][field] = '0'.repeat(64);
    assert.throws(() => verifyReview(data), assert.AssertionError);
  }
});
