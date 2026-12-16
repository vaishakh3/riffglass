import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash } from '../src/project.mjs';
import { grammar as jsonGrammar } from '../benchmarks/authoring/layout-trials/cards.mjs';
import { filesAt } from '../benchmarks/authoring/literal/run.mjs';
import { json, save } from '../benchmarks/authoring/literal/records.mjs';
import { card, layoutGrammar } from '../benchmarks/authoring/typed-layout.mjs';
import { prepare } from '../benchmarks/authoring/typed-layout-trials/judge.mjs';
import { freeze, manifest, run, verify } from '../benchmarks/authoring/typed-layout-trials/run.mjs';
import { summarize } from '../benchmarks/authoring/typed-layout-trials/summary.mjs';

// The same public fixtures and two synthetic negatives as layout-trials.
const path = new URL('../benchmarks/authoring/layout/cases.json', import.meta.url);
const controls = JSON.parse(readFileSync(path)).valid.slice(0, 6);
const requests = controls.map(({ id, brief, layout, repaint }) => ({
  id, brief: brief + (layout.height ? '' : ' Overall height 1 m.'),
  expected: { height: layout.height ?? 1, repaint, groups: layout.parts.map(p =>
    [p.id, p.shape, p.color, p.proportion, ...(p.on ? [p.on, p.side] : []), ...(p.count > 1 ? [p.count, p.axis] : [])]) },
}));
for (const id of ['cycle', 'overflow']) requests.push({ id, brief: 'Invalid assembly ' + id, expected: null, reason: 'Hidden ' + id });
const bytes = Buffer.from(JSON.stringify(requests));
const book = await prepare(bytes, hash(bytes));
const protocol = freeze('a'.repeat(40)), identity = manifest(protocol, book);

test('the plan pins each grammar and uses one layout control per pair', async () => {
  assert.equal(protocol.card, card);
  assert.deepEqual(protocol.grammars, { json: jsonGrammar, fields: layoutGrammar });
  assert.equal(identity.protocolSha256, hash(json(protocol)));
  assert.equal(identity.schedule.length, 16);
  for (const [i, slot] of identity.schedule.entries()) {
    const { grammar, ...prompt } = book.inputs[i];
    assert.equal(grammar, protocol.grammars[slot.arm]);
    assert.equal(slot.grammar.sha256, hash(grammar));
    assert.equal(slot.prompt.sha256, hash(prompt.prompt));
    const peer = i ^ 1;
    assert.deepEqual({ ...prompt, grammar: book.inputs[peer].grammar }, book.inputs[peer]);
    assert.equal(slot.layoutIndex, book.schedule[peer].layoutIndex);
    assert.equal(book.layout.schedule[slot.layoutIndex].arm, 'layout');
  }
  await assert.rejects(prepare(bytes, '0'.repeat(64)), /digest/);
});

test('a gain needs every completion, both refusals and no regression', () => {
  const rows = book.schedule.map((s, i) => ({ ...s, answer: { calls: 1, wallMs: 1 },
    score: { completed: true, status: i === 0 ? 'schema' : 'pass' } }));
  assert.equal(summarize(book.schedule, rows).improvement, true);
  assert.equal(summarize(book.schedule, rows.slice(0, 1)).supported.netFields, null);
  rows[2].score.status = 'api';
  rows[4].score.status = 'schema';
  assert.equal(summarize(book.schedule, rows).supported.netFields, 1);
  assert.equal(summarize(book.schedule, rows).improvement, false);
  rows[2].score.status = 'pass';
  rows[13].score.status = 'attempted';
  assert.equal(summarize(book.schedule, rows).improvement, false);
});

test('replay charges partial, failed and capped turns once and detects a changed grammar or meter', async t => {
  const out = mkdtempSync(join(process.env.RIFFGLASS_TEST_TEMP ?? tmpdir(), 'rg-typed-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  save(join(out, 'manifest.json'), identity);
  const first = filesAt(out, 0);
  mkdirSync(first.folder);
  save(first.input, book.inputs[0]);
  save(first.started, { seed: 17, time: 1 });
  const event = { text: '{', inferenceMs: 2, runtime: { usedInputTokens: 13, usedOutputTokens: 1 } };
  writeFileSync(first.stream, JSON.stringify(event) + '\n{"partial":');
  let calls = 0;
  const load = async () => ({ info: { simulated: true }, close: async () => {},
    async answer(message, record) {
      const i = ++calls;
      assert.deepEqual(message, book.inputs[i]);
      if (i === 4) throw Error('simulated failure');
      const text = i === 2 || i === 3 ? JSON.stringify(controls[1].layout) : '{"decline":true}';
      const runtime = { usedInputTokens: 19, usedOutputTokens: 4 };
      record({ contextMs: 1, promptTokens: 20, wrapper: 'Qwen' });
      record({ text, inferenceMs: 6, runtime });
      return { text, runtime, promptSha256: hash(message.prompt), stop: i === 5 ? 'maxTokens' : 'eogToken',
        calls: 1, input: 20, output: 4, inferenceMs: 6, inferenceCpuMs: 2, contextMs: 1, wrapper: 'Qwen',
        maxRssKiB: 5, responseTokens: 3, promptTokens: 20 };
    } });
  const resume = () => run(out, book, identity, load, { resume: true });
  const report = await resume();
  assert.deepEqual(await resume(), report);
  assert.equal(calls, 15);
  assert.deepEqual(report.summary.supported.pairs.both, [controls[1].id]);
  const { all } = report.summary;
  assert.deepEqual(all.statuses, { interrupted: 1, error: 1, budget: 1, declined: 7, pass: 6 });
  assert.ok(all.lowerBound && !report.summary.improvement);
  assert.deepEqual([all.observedCalls, all.unknownCalls, all.observedInput, all.observedOutput], [15, 1, 294, 57]);
  assert.deepEqual([all.rawInputTokens, all.rawOutputTokens, all.observedInferenceMs, all.unmeteredWallTurns], [279, 57, 86, 2]);
  const file = join(out, 'results.json');
  const { reportSha256, ...body } = structuredClone(report);
  body.summary.all.observedInput++;
  save(file, { ...body, reportSha256: hash(json(body)) }, true);
  await assert.rejects(verify(out, book, identity));
  save(file, report, true);
  save(first.input, { ...book.inputs[0], grammar: layoutGrammar }, true);
  await assert.rejects(verify(out, book, identity));
});
