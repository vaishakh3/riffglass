import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareArms, fixtureFiles, readDirections } from '../benchmarks/authoring/directions.mjs';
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
