import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePublic, observe, regressed } from '../benchmarks/authoring/replay-public-directions.mjs';
import { hash } from '../src/project.mjs';

test('the resolver gets just the target and request once, and missing or malformed decisions fail', () => {
  const decline = { status: 'declined', target: 'Breeze', reason: 'unclear', candidates: [] };
  const calls = [];
  const replies = [decline, undefined, { ...decline, target: 'Still' }, { ...decline, candidates: null }, 'throw'];
  const project = { proposeControl(...args) {
    const reply = replies[calls.push(args) - 1];
    if (reply === 'throw') throw Error('test failure');
    return reply;
  } };
  const answers = replies.map((_, i) => observe(project, 'Breeze', 'request-' + i));
  assert.deepEqual(calls, replies.map((_, i) => ['Breeze', 'request-' + i]));
  decline.candidates.push('later');
  assert.deepEqual(answers[0].candidates, []);
  assert.deepEqual(answers.map(r => r.status), ['declined', 'error', 'error', 'error', 'error']);
  assert.equal(answers[4].message, 'test failure');
});

const cases = ['D01', 'D02', 'D03', 'D04', 'D05'].map((id, i) => ({
  id, request: 'request-' + id, expect: i < 4 ? { name: 'speed', value: 10 + i } : null,
}));
const prior = { attempts: 5, missedEdits: ['D01', 'D03', 'D04'], failedRefusals: [],
  byTarget: { Breeze: { edits: 4, earlier: 0, strict: 1, blocked: 1, refused: 1 } } };
const rows = cases.map(({ id, request, expect }) => ({
  id, expect, requestSha256: hash(request), response: { status: id === 'D02' ? 'proposed' : 'declined' },
  strict: id === 'D02' || id === 'D05', literal: id === 'D02' || id === 'D05',
}));

test('movement uses published successes by ID, including losses hidden by an equal edit total', () => {
  const unchanged = comparePublic(cases, rows, prior);
  assert.equal(regressed(unchanged), false);
  assert.deepEqual(unchanged.gains, []);
  const next = structuredClone(rows);
  next[0] = { ...next[0], strict: true, literal: true, response: { status: 'proposed' } };
  assert.equal(regressed(comparePublic(cases, next, prior)), false);
  next[1].strict = false;
  next[1].checks = { errors: ['span'] };
  const result = comparePublic(cases, next.reverse(), prior);
  assert.equal(result.earlier, 1);
  assert.equal(result.literal, 2);
  assert.equal(result.strict, 1);
  assert.deepEqual(result.gains, ['D01']);
  assert.deepEqual(result.losses, ['D02']);
  assert.deepEqual(result.failedChecks, ['D02']);
  assert.deepEqual(result.wrongProposals, []);
  assert.deepEqual(result.wrongOrUnsafe, ['D02']);
  assert.equal(regressed(result), true);
});

test('a previous miss cannot mask an incorrect proposal or a missing response', () => {
  const next = structuredClone(rows);
  next[2].response.status = 'proposed';
  assert.equal(regressed(comparePublic(cases, next, prior)), true);
  next[2].response.status = 'error';
  const failure = comparePublic(cases, next, prior);
  assert.deepEqual(failure.losses, []);
  assert.deepEqual(failure.errors, ['D03']);
  assert.equal(regressed(failure), true);
  next[4] = { ...next[4], strict: false, literal: false, response: { status: 'proposed' } };
  const unsolicited = comparePublic(cases, next, prior);
  assert.equal(unsolicited.refused, 0);
  assert.deepEqual(unsolicited.failedRefusals, ['D05']);
  assert.deepEqual(unsolicited.wrongProposals, ['D05']);
});

test('reject duplicate, missing and mismatched observations', () => {
  assert.throws(() => comparePublic(cases, rows.slice(1), prior));
  assert.throws(() => comparePublic(cases, [rows[1], ...rows.slice(1)], prior), /repeated/);
  assert.throws(() => comparePublic(cases, [{ ...rows[0], requestSha256: rows[1].requestSha256 }, ...rows.slice(1)], prior));
  assert.throws(() => comparePublic(cases, [{ ...rows[0], expect: null }, ...rows.slice(1)], prior));
});
