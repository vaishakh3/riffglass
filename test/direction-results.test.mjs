import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareArms, fixtureFiles, readDirections } from '../benchmarks/authoring/directions.mjs';
import { readTransfer, verifyTransfer } from '../benchmarks/authoring/transfer.mjs';
import { hash } from '../src/project.mjs';

const folder = new URL('../docs/benchmarks/authoring/directions/', import.meta.url);
const read = file => readFileSync(new URL(file, folder));

test('all first-run direction proposals replay on the public fixture, independent of the current resolver', () => {
  const cases = readDirections(read('requests.json'));
  const report = read('results.json');
  assert.equal(hash(report), '36e5f791d053ed2d517c43b201ef5157b6d6b011b2e1e23018606e4af2b14080');
  const { revision, arms, requestsSha256 } = JSON.parse(report);
  assert.equal(revision, '14d90d316674d7b97ac761bb46b0b1506e829623');
  assert.equal(hash(read('requests.json')), requestsSha256);
  const { files, entry } = fixtureFiles();
  assert.deepEqual(compareArms(cases, files, entry, null, arms), arms);
  for (const [i, { summary, rows }] of arms.entries()) {
    const correct = i === 0 ? 15 : 6;
    assert.equal(summary.calls, 60);
    assert.equal(summary.strictChanges, correct);
    assert.equal(summary.literalChanges, correct);
    assert.equal(summary.correctRefusals, 20);
    assert.equal(summary.strict, correct + 20);
    assert.equal(summary.wrongOrUnsafe + summary.collateral + summary.errors, 0);
    assert.deepEqual(rows.filter(row => row.response.status === 'proposed').map(row => row.id),
      i ? ['D03', 'D07', 'D22', 'D31', 'D49', 'D52'] :
        ['D01', 'D03', 'D07', 'D10', 'D22', 'D26', 'D31', 'D35', 'D44', 'D45', 'D47', 'D49', 'D52', 'D54', 'D59']);
  }
});

test('both campaign and workshop transfer arms retain the misses and every verified overlay', () => {
  const cases = readTransfer(read('transfer/requests.json'));
  const report = read('transfer/results.json');
  assert.equal(hash(report), 'bfa7dcb8ae672be6c1e863f238b8ff3a9fe1c157a8c834db3353ceefcf4fef46');
  const saved = JSON.parse(report);
  assert.equal(saved.revision, '897aa4bda738577ba3829f425430015a826ed131');
  const { arms, paired, goal } = verifyTransfer(cases, saved);
  assert.deepEqual(arms.map(({ summary: { Campaign: a, Workshop: b, combined: all } }) => [
    a.strictChanges, b.strictChanges, all.correctRefusals, all.errors, all.collateral, all.wrongOrUnsafe,
  ]), [[7, 4, 16, 0, 0, 0], [10, 6, 16, 0, 0, 0]]);
  assert.deepEqual(paired.combined.changes.gains, ['D01', 'D25', 'D34', 'D61', 'D62']);
  assert.deepEqual(paired.combined.changes.losses, []);
  assert.equal(goal.gainedTwelveEdits, false);
});

test('a separate development replay retains the original Breeze decisions', () => {
  const cases = readDirections(read('requests.json'));
  const report = read('regression.json');
  assert.equal(hash(report), '1ee011be36f1fe9963dc6367951b34988e90f45337f0eea665741141faeb1ddd');
  const saved = JSON.parse(report);
  assert.equal(saved.revision, '897aa4bda738577ba3829f425430015a826ed131');
  const { files, entry } = fixtureFiles();
  const arms = compareArms(cases, files, entry, null, saved.arms);
  assert.deepEqual(arms.map(({ summary: s }) => [s.strictChanges, s.correctRefusals, s.wrongOrUnsafe, s.errors]),
    [[32, 20, 0, 0], [9, 20, 0, 0]]);
});

const starterRevision = 'c4c329a2b553da3393a2e0b83eaa14cda16f33ad';

test('the first 128 starter decisions match the sealed requests, journals and source edits', () => {
  const options = { starters: true };
  const cases = readTransfer(read('templates/requests.json'), options);
  const report = read('templates/results.json');
  assert.equal(hash(report), '874ec555d5d9b8de2b943915428c0bb3ab4a30b68116c83445d0e5090337f7e5');
  const saved = JSON.parse(report);
  assert.equal(saved.revision, starterRevision);
  assert.equal(saved.baseline.revision, '897aa4bda738577ba3829f425430015a826ed131');
  assert.equal(hash(read('templates/results.json.attempts.jsonl')), saved.journalSha256);
  const { arms, paired, goal } = verifyTransfer(cases, saved, undefined, options);
  assert.deepEqual(arms.map(({ summary }) => {
    const s = summary.combined;
    return [summary.CreekCrossing.strictChanges, summary.OrbitStudy.strictChanges,
      summary.SignalScope.strictChanges, s.correctRefusals, s.errors, s.wrongOrUnsafe, s.collateral];
  }), [[1, 3, 4, 16, 0, 0, 0], [1, 4, 4, 16, 0, 0, 0]]);
  assert.deepEqual(paired.combined.changes.gains, ['D02']);
  assert.deepEqual(paired.combined.changes.losses, []);
  assert.equal(paired.byType.color.gains, 1);
  assert.deepEqual(goal, { gainedTwelveEdits: false, noUnsafeProposals: true, noUnsolicited: true, noCollateral: true });
});

test('the starter candidate retains separate development results for the two earlier studies', () => {
  const breeze = read('templates/breeze.json'), campaign = read('templates/transfer.json');
  assert.equal(hash(breeze), '547fc75839e2f6c1f154a6d77f3249163a7ae8828c241bb3111e9bb93fcd1b15');
  assert.equal(hash(campaign), 'a21cfc2046bf7a267dcf771602838267a71f944a590c7fffd56bac2d145bc4d6');
  const first = JSON.parse(breeze), second = JSON.parse(campaign);
  assert.equal(first.revision, starterRevision);
  assert.equal(second.revision, starterRevision);
  const { files, entry } = fixtureFiles();
  const replayed = compareArms(readDirections(read('requests.json')), files, entry, null, first.arms);
  assert.deepEqual(replayed, first.arms);
  assert.deepEqual(replayed.map(({ summary: s }) => [s.strictChanges, s.correctRefusals, s.wrongOrUnsafe, s.errors]),
    [[36, 20, 0, 0], [10, 20, 0, 0]]);
  assert.equal(hash(read('templates/transfer.json.attempts.jsonl')), second.journalSha256);
  const { arms } = verifyTransfer(readTransfer(read('transfer/requests.json')), second);
  const { Campaign: a, Workshop: b, combined: all } = arms[1].summary;
  assert.deepEqual([a.strictChanges, b.strictChanges, all.correctRefusals, all.wrongOrUnsafe, all.errors], [19, 13, 16, 0, 0]);
});
