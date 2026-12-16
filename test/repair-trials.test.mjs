import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { manifest, run, verify } from '../benchmarks/authoring/layout-trials/run.mjs';
import { json } from '../benchmarks/authoring/literal/records.mjs';
import { inspect, pair, sequence, sha } from '../benchmarks/authoring/repair-trials/feedback.mjs';
import { validate, readCases } from '../benchmarks/authoring/repair-trials/cases.mjs';
import { prepare, audit } from '../benchmarks/authoring/repair-trials/review.mjs';
import { gradeAll, differences, summarize } from '../benchmarks/authoring/repair-trials/grade.mjs';

const mock = value => {
  const text = JSON.stringify(value);
  return { text, stop: 'eogToken', input: 50, output: 10, calls: 1, promptTokens: 50, contextMs: 1, inferenceMs: 2,
    inferenceCpuMs: 1, responseTokens: 10, maxRssKiB: 1, wrapper: 'fixture', runtime: { usedInputTokens: 49, usedOutputTokens: 10 } };
};

const root = { id: 'root', shape: 'box', color: '#224466', proportion: 'large' };
const cap = { ...root, id: 'cap', proportion: 'small', on: 'root', side: 'above' };
const overlap = { height: 1, parts: [root, cap, { ...cap, id: 'extra' }] };
const decline = { decline: true };

test('journals seal one shared draft and two fresh turns per public brief without grading in the sampler', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'repair-fixture-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const briefs = Array.from({ length: 12 }, (_, i) => 'Synthetic public input ' + i);
  const calls = [];
  const digest = sha(json(briefs));
  async function collect(phase, book) {
    const dir = join(folder, phase), identity = manifest({ schema: 'synthetic' }, book);
    const load = async () => ({
      info: { mock: true },
      async answer(input, record) {
        assert.deepEqual(Object.keys(input).sort(), ['grammar', 'prompt', 'seed', 'system']);
        calls.push(input);
        const response = mock(phase === 'draft' ? overlap : decline);
        const { contextMs, promptTokens, wrapper, text, inferenceMs, runtime } = response;
        record({ contextMs, promptTokens, wrapper });
        record({ text, inferenceMs, runtime });
        return { ...response, promptSha256: sha(input.prompt) };
      },
      async close() {},
    });
    const report = await run(dir, book, identity, load);
    assert.deepEqual(await verify(dir, book, identity), report);
    assert.deepEqual(await run(dir, book, identity, load, { resume: true }), report);
    return report;
  }
  const first = sequence(briefs, digest);
  const draft = await collect('draft', first);
  const paired = sequence(briefs, digest, draft);
  const report = await collect('repair', paired);
  assert.equal(calls.length, 36);
  assert.equal(report.rows.length, 24);
  assert.deepEqual(report.rows.slice(0, 4).map(row => row.arm), ['generic', 'feedback', 'feedback', 'generic']);
  assert.ok(report.rows.every(row => row.score.status === 'recorded'));
  for (const input of calls.slice(12)) assert.ok(input.prompt.includes(JSON.stringify(overlap)));
  assert.throws(() => sequence(briefs, sha('changed'), draft));
  writeFileSync(join(folder, 'repair/turn-01/input.json'), '{}');
  await assert.rejects(verify(join(folder, 'repair'), paired, report.identity));
});

// Artificial syntax fixtures for exercising the checker. These are neither
// candidate tasks nor content for the generation deck.
function fixture(i) {
  const failure = [null, null, null, null, null, null, null, null, 'cycle', 'support', 'overlap', 'overlap'][i];
  const groups = [
    ['a', 'box', '#112233', 'large'],
    ['b', 'box', '#446677', 'small', 'a', 'above'],
    ['c', 'box', '#445566', 'tiny', 'b', 'above'],
    ['d', 'box', '#567890', 'small', 'a', 'right'],
  ];
  if (i < 4) {
    groups[3][5] = i === 0 ? 'front' : 'right';
    groups[3].push(3, ['x', 'y', 'z', 'y'][i]);
  }
  if (failure === 'support') groups[1].push(3, 'x');
  if (failure === 'cycle') groups[1][4] = 'c';
  if (failure === 'overlap') {
    groups[2][4] = 'a';
    groups[2][5] = 'below';
    groups[3][5] = 'above';
  }
  const item = { id: 'case-' + i, brief: 'Synthetic ' + i + ' ' + groups.flat().join(' ') };
  const key = { height: 1, groups };
  if (failure) return { ...item, expected: null, reason: 'synthetic only', failure, witness: key };
  return { ...item, expected: { ...key, repaint: 'd' } };
}
const pack = data => Buffer.from(json(data));

test('treatment is a projection of the draft, with no checker or oracle data in the generic arm', () => {
  const ordinary = { height: 1, parts: [root, cap] };
  for (const [value, flag] of [[ordinary, 'clear'], [overlap, 'center'],
    [{ ...ordinary, parts: [root, { ...cap, on: 'absent' }] }, 'support'], [decline, null]]) {
    const { generic, feedback, finding } = pair('Public request', mock(value));
    assert.equal(finding.flag, flag);
    assert.equal(Buffer.byteLength(generic.prompt), Buffer.byteLength(feedback.prompt));
    assert.equal(generic.prompt, feedback.prompt.replace(/^1 /gm, '0 '));
    assert.equal(generic.grammar, feedback.grammar);
    assert.equal(generic.system, feedback.system);
    assert.equal(generic.seed, feedback.seed);
    if (!flag) assert.deepEqual(generic, feedback);
  }
  const draft = { ...mock(ordinary), incomplete: true, stop: 'interrupted' };
  assert.equal(inspect(draft).state, 'unavailable');
  const retry = pair('Public request', draft);
  assert.deepEqual(retry.generic, retry.feedback);
  assert.ok(!retry.generic.prompt.includes(JSON.stringify(ordinary)));
  const duplicate = { ...mock(ordinary), text: '{"height":1,"height":2,"parts":[]}' };
  assert.equal(inspect(duplicate).state, 'malformed');
});

test('key checks reject extra fields, off-face axes, missing witnesses and unsupported comparisons', async () => {
  for (const change of [
    cases => { cases[1].expected.given = false; },
    cases => { cases[0].expected.groups[3][7] = 'z'; },
    cases => { cases[4].brief = cases[5].brief; },
    cases => { cases[8].witness.groups[1][4] = 'a'; },
    cases => { cases[11].witness = null; },
    cases => { cases[0].expected.groups[3][0] = 'b'; },
    cases => { cases.push(cases[0]); },
  ]) {
    const items = Array.from({ length: 12 }, (_, i) => fixture(i));
    change(items);
    const data = pack(items);
    assert.throws(() => readCases(data, sha(data)));
  }
  const lie = fixture(10);
  lie.witness.groups[3][5] = 'right';
  await assert.rejects(validate(lie));
  const ambiguous = fixture(10);
  ambiguous.witness.groups[2][4] = 'b';
  ambiguous.witness.groups[2][5] = 'above';
  await assert.rejects(validate(ambiguous));
});

test('all controls, private GLB checks, strict wording, token matching and a genuine recovery', async () => {
  const data = pack(Array.from({ length: 12 }, (_, i) => fixture(i)));
  const { items, proofs, briefs, plan } = await prepare(data, sha(data), sha('fixture protocol'));
  assert.equal(plan.deckSha256, sha(json(briefs)));
  assert.ok(!json(briefs).includes('synthetic only'));
  assert.ok(!json(briefs).includes('repaint'));
  assert.equal(proofs[0].roundtrip.status, 'pass');
  assert.equal(proofs[8].report.status, 'invalid');
  assert.ok(proofs[10].overlapMetres.every(n => n > 0));
  const expected = proofs[4].layout;
  assert.deepEqual(differences(expected, { ...expected, parts: expected.parts.toReversed() }), []);
  const altered = structuredClone(expected);
  altered.parts[3].proportion = 'narrow';
  assert.deepEqual(differences(expected, altered), ['d.proportion']);

  const draft = { rows: [] }, repair = { rows: [] };
  for (const [i, proof] of proofs.entries()) {
    const initial = structuredClone(i < 8 ? proof.layout : decline);
    if (i < 8) initial.parts[1].on = 'not_listed';
    const row = (arm, object) => ({ id: String(i), arm, answer: { ...mock(object), wallMs: 5 },
      evidence: { input: sha(i < 8 ? arm : 'equal') } });
    draft.rows.push(row('draft', initial));
    repair.rows.push(row('generic', initial), row('feedback', i === 0 ? proof.layout : initial));
  }
  const simulated = input => {
    const value = JSON.parse(input);
    return value.decline === true || Array.isArray(value.parts);
  };
  const parser = audit(simulated, proofs, [...draft.rows, ...repair.rows]);
  const report = await gradeAll(items, proofs, draft, repair, parser);
  assert.equal(report.summary.improvement, true);
  assert.deepEqual(report.summary.supported.targetedGains, ['case-0']);
  assert.equal(report.summary.refusal.feedback.passed, 4);
  assert.equal(report.costs.all.metered, 36);
  assert.equal(report.costs.withDraft.generic.observedInput, 24 * 50);
  assert.equal(report.costs.withDraft.feedback.observedInput, 24 * 50);
  assert.deepEqual(report.cases[0].feedback.changes.fixed, ['b.on']);
  const replay = (rows = report.cases, audit = parser) => summarize(rows, report.costs, audit).improvement;
  assert.equal(replay(report.cases, null), false);
  assert.equal(replay(report.cases, { ...parser, mismatches: [0] }), false);
  for (const change of [
    rows => { rows[0].inputMatched = false; },
    rows => { rows[0].draft.feedback.flag = 'clear'; },
    rows => { rows[8].feedback.answerSha256 = sha('unstable'); },
    rows => { rows[2].generic.status = 'pass'; },
    rows => { rows[9].feedback.status = 'attempted'; },
    rows => { rows[2].feedback.acceptedWrong = true; },
    rows => { rows[4].draft.status = 'pass'; },
  ]) {
    const rows = structuredClone(report.cases);
    change(rows);
    assert.equal(replay(rows), false, String(change));
  }
});
