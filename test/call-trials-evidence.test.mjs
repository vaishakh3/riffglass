import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { inspect, readArchive, tables } from '../docs/release/agent-proof/call-trials/journals.mjs';

test('both sealed call studies retain all 24 turns and reproduce the published tables', () => {
  const reports = inspect(readArchive());
  const readme = readFileSync(new URL('../docs/release/agent-proof/call-trials/README.md', import.meta.url), 'utf8');
  assert.ok(readme.includes(tables(reports)));
  for (const { rows, summary } of reports) {
    assert.ok(rows.every(row => row.answer.calls === 1 && row.answer.stop === 'eogToken'));
    assert.equal(summary.all.observedCalls, 12);
    assert.equal(summary.all.unknownCalls, 0);
    assert.equal(summary.all.lowerBound, false);
    for (const arm of ['generic', 'guided']) {
      const group = rows.filter(r => r.arm === arm);
      assert.equal(group.length, 6);
      assert.equal(summary[arm].passed, group.filter(r => r.score.status === 'pass').length);
      assert.equal(summary[arm].compiled, group.filter(r => r.score.compiled).length);
      assert.equal(summary[arm].observedInput, group.reduce((n, r) => n + r.answer.input, 0));
      assert.equal(summary[arm].observedOutput, group.reduce((n, r) => n + r.answer.output, 0));
    }
  }
});

test('missing, unexpected and modified journal records fail before extraction', () => {
  const files = readArchive();
  assert.throws(() => inspect({ ...files, '../extra': '' }), /50-file/);
  assert.throws(() => inspect({ ...files, 'q7/turn-01/stream.jsonl': '' }), /stream.jsonl/);
  assert.throws(() => inspect({ ...files, 'q7/results.json': files['q15/results.json'] }));
  delete files['q15/turn-12/answer.json'];
  assert.throws(() => inspect(files), /50-file/);
});
