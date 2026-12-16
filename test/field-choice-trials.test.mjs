import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash } from '../src/project.mjs';
import { partGrammar } from '../benchmarks/authoring/field-choice.mjs';
import { exposedSha256, pair, prepare, score } from '../benchmarks/authoring/field-choice-trials/judge.mjs';
import { checkPlan, freeze, manifest, run, verify } from '../benchmarks/authoring/field-choice-trials/run.mjs';
import { summarize } from '../benchmarks/authoring/field-choice-trials/summary.mjs';
import { grammar, input, prepare as preflight } from '../benchmarks/authoring/field-trials/protocol.mjs';
import { json, read, save } from '../benchmarks/authoring/literal/records.mjs';
import { filesAt } from '../benchmarks/authoring/literal/run.mjs';

// Synthetic cases only. No live requests or models.
const data = [];
for (const [target, edits] of Object.entries({
  Freight: [['signal','height',0.11], ['outbound','depth',0.38], ['drum','radius',0.18],
    ['inbound','x',-0.55], ['signal','y',0.84], ['outbound','color','#f9b61e']],
  Wayfinder: [['foot','radius',0.29], ['alley','depth',0.42], ['garden','width',0.7],
    ['quay','x',-0.3], ['museum','y',1.11], ['garden','color','#c78429']],
})) {
  for (const row of [...edits, null, null]) {
    const key = row ? { expected: { part: row[0], field: row[1], value: row[2] } } : { expected: null, reason: 'hidden reason' };
    data.push({ id: 'example-' + data.length, target, request: 'Synthetic ' + data.length, ...key });
  }
}
const raw = Buffer.from(json(data));
const field = await preflight(raw, hash(raw));
const book = await pair(field);
const protocol = freeze('a'.repeat(40)), identity = manifest(protocol, book);

test('exposed suite pin, common prompt, one part judge and balanced order per target and class', async () => {
  assert.equal(protocol.exposed, true);
  assert.equal(protocol.requestsSha256, exposedSha256);
  assert.equal(protocol.jsonGrammar, grammar);
  assert.equal(identity.protocolSha256, hash(json(protocol)));
  assert.equal(identity.schedule.length, 32);
  await assert.rejects(prepare(raw, hash(raw)), /exposed/);
  await assert.rejects(prepare(raw, exposedSha256), /digest/);
  const counts = new Map();
  for (let i = 0; i < 32; i += 2) {
    const [a, b] = identity.schedule.slice(i, i + 2);
    const key = a.target + '/' + a.kind, n = counts.get(key) ?? 0;
    counts.set(key, n + 1);
    assert.deepEqual([a.arm, b.arm], n % 2 ? ['shape','json'] : ['json','shape']);
    assert.equal(a.fieldIndex, b.fieldIndex);
    assert.equal(a.control, b.control);
    assert.match(a.control, /^[0-9a-f]{64}$/);
    assert.equal(field.schedule[a.fieldIndex].arm, 'part');
    const item = data[i / 2], project = field.projects[a.target];
    assert.equal(field.schedule[a.fieldIndex].id, item.id);
    const base = input(project, 'part', item.request);
    const shape = partGrammar(project.sheets.part);
    assert.equal(identity.references[a.target].shapeGrammar, shape);
    assert.doesNotMatch(base.prompt, /hidden reason|example-|sheetRevision|#c78429/);
    for (const [j, slot] of [a,b].entries()) {
      const text = slot.arm === 'json' ? grammar : shape;
      assert.deepEqual(book.inputs[i + j], { ...base, grammar: text });
      assert.equal(slot.seed, 17);
      assert.deepEqual(slot.prompt, { bytes: Buffer.byteLength(base.prompt), sha256: hash(base.prompt) });
      assert.deepEqual(slot.grammar, { bytes: Buffer.byteLength(text), sha256: hash(text) });
    }
  }
  assert.deepEqual([...counts.values()], [6, 2, 6, 2]);
  assert.deepEqual(manifest(protocol, await pair(field)), identity);
});

test('a changed plan or failed control blocks the study before model loading', async () => {
  const synthetic = { ...protocol, requestsSha256: book.requestsSha256 };
  const digest = hash(json(manifest(synthetic, book)));
  checkPlan(synthetic, book, digest);
  assert.throws(() => checkPlan(protocol, book, digest), /request set/);
  assert.throws(() => checkPlan(synthetic, book), /PLAN_SHA256/);
  const schedule = structuredClone(book.schedule);
  schedule[0].control = '0'.repeat(64);
  assert.throws(() => checkPlan(synthetic, { ...book, schedule }, digest), /PLAN_SHA256/);
  const cases = structuredClone(field.cases);
  cases[0].expected.value = 5;
  await assert.rejects(pair({ ...field, cases }), /Reference failed the field scorer/);
});

test('both grammars use the same SDK checks for edits, refusals and invalid answers', async () => {
  for (const [pairIndex, choice, status] of [
    [0, ['signal', 'height', 'by', '+30mm'], 'pass'], [2, ['drum', 'diameter', '36cm'], 'pass'],
    [0, [0, 'height', '11cm'], 'invalid'], [0, ['signal', 'height', 'by', '3cm'], 'unit'],
    [0, ['signal', 'x', '0.2m'], 'field'], [0, ['signal', 'height', '10cm'], 'value'],
    [0, ['signal', 'height', '1m'], 'blocked'], [6, ['signal', 'height', '11cm'], 'attempted'],
    [6, null, 'pass'], [0, null, 'declined'],
  ]) {
    const answer = { text: JSON.stringify(choice), calls: 1, stop: 'eogToken', input: 10, output: 5 };
    const left = await score(book, pairIndex * 2, answer);
    assert.equal(left.status, status);
    assert.deepEqual(await score(book, pairIndex * 2 + 1, answer), left);
  }
});

test('a strict gain cannot hide lost successes, newly accepted wrong edits or missed refusals', () => {
  const rows = book.schedule.map(slot => ({ ...slot, answer: { calls: 1, wallMs: 1 },
    score: { completed: true, valid: true, status: 'pass' } }));
  const summary = () => summarize(book.schedule, rows);
  assert.equal(summary().improvement, false);
  rows[0].score.status = 'invalid';
  assert.equal(summary().improvement, true);
  rows[3].score.status = 'field';
  rows[5].score.status = 'blocked';
  assert.equal(summary().edits.netShape, 1);
  assert.deepEqual(summary().edits.pairs.jsonOnly, ['example-2']);
  assert.equal(summary().improvement, false);
  rows[5].score.status = 'pass';
  rows[2].score.status = 'value';
  rows[2].score.proposal = { status: 'proposed' };
  assert.deepEqual(summary().newAcceptedWrong, ['example-1']);
  assert.equal(summary().edits.shape.acceptedWrong, 1);
  assert.equal(summary().improvement, false);
  rows[2].score = { completed: true, status: 'pass' };
  rows[13].score.status = 'attempted';
  assert.equal(summary().improvement, false);
  rows[13].score.status = 'pass';
  rows[0].score.completed = false;
  assert.equal(summary().improvement, false);
  assert.equal(summarize(book.schedule, rows.slice(0, 1)).edits.netShape, null);
});

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rg-choice-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'study');
}

function simulated(start, choose) {
  const state = { next: start };
  state.load = async () => ({ info: { simulated: true }, close: async () => {},
    async answer(message, record) {
      const i = state.next++;
      assert.deepEqual(message, book.inputs[i]);
      const { text, stop = 'eogToken' } = choose(i);
      const runtime = { usedInputTokens: 19, usedOutputTokens: 4 };
      record({ contextMs: 1, promptTokens: 20, wrapper: 'Qwen' });
      record({ text, inferenceMs: 6, runtime });
      return { text, runtime, promptSha256: hash(message.prompt), stop, calls: 1, input: 20, output: 4,
        inferenceMs: 6, inferenceCpuMs: 2, contextMs: 1, wrapper: 'Qwen', maxRssKiB: 5, responseTokens: 3, promptTokens: 20 };
    } });
  return state;
}

test('32 independent reservations and a complete paired report with the designated denominators', async t => {
  const out = folder(t);
  const session = simulated(0, i => ({ text: i === 0 ? '[0,"height","11cm"]' :
    i === 1 ? '["signal","height","11cm"]' : 'null' }));
  const result = await run(out, book, identity, session.load);
  assert.ok(result.complete && result.summary.improvement);
  assert.equal(session.next, 32);
  assert.equal(result.summary.all.observedCalls, 32);
  assert.equal(result.summary.edits.shape.scheduled, 12);
  assert.equal(result.summary.edits.byTarget.Freight.shape.passed, 1);
  assert.equal(result.summary.refusals.byTarget.Wayfinder.json.passed, 2);
  assert.deepEqual(result.summary.edits.pairs.shapeOnly, [data[0].id]);
  assert.deepEqual(result.summary.refusals.pairs.both, [6,7,14,15].map(i => data[i].id));
});

test('partial stream, failed load and capped answer survive resume and tampered evidence fails replay', async t => {
  const out = folder(t);
  mkdirSync(out);
  save(join(out, 'manifest.json'), identity);
  const f = filesAt(out, 0);
  mkdirSync(f.folder);
  save(f.input, book.inputs[0]);
  save(f.started, { time: 1, seed: 17 });
  const event = { text: '[', inferenceMs: 2, runtime: { usedInputTokens: 19, usedOutputTokens: 1 } };
  writeFileSync(f.stream, JSON.stringify(event) + '\n{"incomplete":');
  const fail = async () => { throw Error('simulated load failure'); };
  await assert.rejects(run(out, book, identity, fail, { resume: true }), /simulated load/);
  const file = join(out, 'results.json');
  assert.equal(read(file).rows.length, 1);
  await assert.rejects(verify(out, book, identity), /incomplete/);
  const session = simulated(1, i => {
    if (i === 1) throw Error('simulated generation failure');
    return { text: 'null', stop: i === 2 ? 'maxTokens' : 'eogToken' };
  });
  const result = await run(out, book, identity, session.load, { resume: true });
  assert.equal(session.next, 32);
  assert.equal(result.sessions.length, 2);
  assert.deepEqual(await run(out, book, identity, fail, { resume: true }), result);
  const { all } = result.summary;
  assert.ok(result.complete && all.lowerBound && !result.summary.improvement);
  assert.deepEqual([all.statuses.interrupted, all.statuses.error, all.statuses.budget], [1,1,1]);
  assert.deepEqual([all.observedCalls, all.unknownCalls, all.observedInput, all.observedOutput], [31,1,620,121]);
  assert.deepEqual([all.rawInputTokens, all.rawOutputTokens, all.unmeteredWallTurns], [589,121,2]);
  const { reportSha256, ...body } = structuredClone(result);
  body.summary.all.observedInput++;
  save(file, { ...body, reportSha256: hash(json(body)) }, true);
  await assert.rejects(verify(out, book, identity));
  save(file, result, true);
  save(f.input, book.inputs[1], true);
  await assert.rejects(verify(out, book, identity));
  save(f.input, book.inputs[0], true);
  writeFileSync(f.stream, JSON.stringify(event) + '\n');
  await assert.rejects(verify(out, book, identity));
});
