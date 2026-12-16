import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { manifest, run } from '../benchmarks/authoring/layout-trials/run.mjs';
import { validate } from '../benchmarks/authoring/repair-trials/cases.mjs';
import { sequence, sha } from '../benchmarks/authoring/repair-trials/feedback.mjs';
import { gradeAll } from '../benchmarks/authoring/repair-trials/grade.mjs';
import { audit } from '../benchmarks/authoring/repair-trials/review.mjs';
import { sealed } from '../benchmarks/authoring/repair-trials/run.mjs';
import { layoutGrammar } from '../benchmarks/authoring/typed-layout.mjs';
import { checkPublic, digest, json, main, parsePublic, publication, tables } from '../benchmarks/authoring/repair-report.mjs';

const models = ['Qwen2.5-Coder-1.5B-Instruct', 'Qwen2.5-Coder-7B-Instruct'].map((name, i) => ({
  name, quantization: 'Q4_K_M',
  sha256: ['cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046',
    '509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c'][i],
  engine: 'node-llama-cpp', binding: '3.22.4', threads: 2, gpuLayers: 0,
  freshContext: true, parallelRequests: 1, billedCost: null, cachedTokens: null,
}));

// One tiny reference is enough to exercise native audit traversal, the
// real journal and GLB scorer. No weights, study inputs or native binding.
async function fixture(dir) {
  const requests = Buffer.from('synthetic private collection');
  const groups = [['body', 'box', '#102030', 'large'], ['private_cap', 'box', '#234567', 'small', 'body', 'above'],
    ['tip', 'box', '#654321', 'tiny', 'private_cap', 'above'], ['wing', 'box', '#223344', 'tiny', 'body', 'right']];
  const expected = { height: 1, groups, repaint: 'tip' };
  const proof = await validate({ id: 'synthetic', brief: groups.flat().join(' '), expected });
  const proofs = Array(12).fill(proof);
  const items = proofs.map((_, i) => ({ id: 'hidden-name-' + i, expected: i < 8 ? expected : null }));
  const briefs = proofs.map((_, i) => 'synthetic private prompt ' + i);
  const protocol = { schema: 'riffglass.repairTrials/1', grammar: layoutGrammar };
  const plan = { deckSha256: digest(briefs) };
  const pins = { revision: 'a'.repeat(40), protocolSha256: digest(protocol), requestsSha256: sha(requests),
    deckSha256: plan.deckSha256, planSha256: digest(plan), reports: [] };
  const wrong = structuredClone(proof.layout);
  wrong.parts[1].on = 'unlisted';
  const journals = [], log = [];
  const engine = {
    frozen: () => protocol, prepare: () => ({ proofs, items, briefs, plan }), sequence, audit,
    async sealed(...args) { const journal = await sealed(...args); log.push('seal'); return journal; },
    async gradeAll(...args) { log.push('grade'); return gradeAll(...args); },
    withParser(tools, grammar, visit) {
      assert.equal(grammar, layoutGrammar);
      log.push('audit');
      return visit(text => {
        const a = JSON.parse(text);
        return a.decline === true || (Array.isArray(a.parts) && !(tools === 'reject' && text.startsWith('{ "')));
      });
    },
  };
  for (const [profile, model] of models.entries()) {
    const folder = join(dir, 'profile-' + profile);
    mkdirSync(folder);
    journals.push(folder);
    async function collect(phase, parent) {
      const book = sequence(briefs, pins.deckSha256, parent);
      let cursor = 0;
      return run(join(folder, phase), book, { ...manifest(protocol, book), model }, async () => ({
        info: { loadMs: 3, name: 'hidden session' }, async close() {},
        async answer(input, record) {
          const { id, arm } = book.schedule[cursor++];
          if (profile && arm === 'draft' && id === 'item-03') throw Error('private failure');
          const header = { contextMs: 3, promptTokens: 50, wrapper: 'private wrapper' };
          record(header);
          if (profile && arm === 'draft' && id === 'item-04') {
            record({ text: 'secret fragment', inferenceMs: 5, runtime: { usedInputTokens: 41, usedOutputTokens: 4 } });
            throw Error('private diagnostic');
          }
          const text = JSON.stringify(Number(id.slice(-2)) > 8 ? { decline: true } :
            id === 'item-01' && arm === 'feedback' ? proof.layout : wrong).replace('{"height"', '{ "height"');
          const runtime = { usedInputTokens: 49, usedOutputTokens: 10 };
          record({ text, runtime, inferenceMs: 2 });
          return { ...header, text, calls: 1, input: 50, output: 10, promptSha256: sha(input.prompt), responseTokens: 10,
            inferenceMs: 2, inferenceCpuMs: 3, runtime, stop: 'eogToken', maxRssKiB: 1 };
        },
      }));
    }
    const draft = await collect('draft');
    const repair = await collect('repair', draft);
    pins.reports.push({ draftSha256: draft.reportSha256, repairSha256: repair.reportSha256 });
  }
  return { engine, pins, requests, journals, log };
}

test('seal every phase before grading, retain stream lower bounds and challenge the public decision', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'repair-public-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const { engine, pins, requests, journals, log } = await fixture(dir);
  const publish = (p = pins, tools = 'synthetic') => publication(engine, p, requests, journals, tools);
  const report = await publish();
  assert.deepEqual(log, ['seal', 'seal', 'seal', 'seal', 'audit', 'grade', 'grade']);
  const bytes = Buffer.from(json(report));
  assert.doesNotMatch(bytes.toString(), /private|secret|hidden|unlisted|102030|diagnostic|answerSha256|promptSha256|hostname/i);
  assert.deepEqual(parsePublic(bytes, sha(bytes), pins), report);
  const [small, large] = report.profiles;
  assert.equal(small.summary.improvement, true);
  assert.equal(large.summary.supported.targetedGains.length, 1);
  assert.deepEqual(small.summary.supported.targetedGains, [1]);
  assert.deepEqual(small.altered[0].feedback.fixed, ['1.on']);
  assert.equal(small.costs.draft.scheduled, 12);
  assert.equal(small.costs.repair.observedInput, 1200);
  assert.equal(small.costs.all.observedInput, 1800);
  assert.equal(small.costs.all.rawInput, 1764);
  assert.equal(small.costs.withDraft.feedback.observedCalls, 24);
  assert.equal(small.costs.withDraft.generic.observedInferenceCpuMs, 72);
  assert.equal(large.summary.improvement, false);
  assert.equal(large.costs.all.observedCalls, 35);
  assert.equal(large.costs.all.unknownCalls, 1);
  assert.equal(large.costs.all.observedInput, 34 * 50 + 42);
  assert.equal(large.costs.all.observedOutput, 344);
  assert.equal(large.costs.all.lowerBound, true);
  assert.equal(large.costs.all.unmeteredWallTurns, 2);
  assert.equal(large.costs.withDraft.feedback.lowerBound, true);
  assert.equal(large.costs.repair.lowerBound, false);
  assert.deepEqual(large.native.skipped, [2, 3]);
  const file = join(dir, 'public.json');
  writeFileSync(file, bytes);
  assert.equal(await main(['--verify', file, '--sha256', sha(bytes), '--tables']), tables(report));
  assert.throws(() => parsePublic(bytes, sha('changed bytes')));
  assert.throws(() => parsePublic(bytes, sha(bytes), { ...pins, deckSha256: sha('changed') }));
  await assert.rejects(main(['--verify', file]));
  await assert.rejects(publication(engine, pins, requests, journals.slice(1), 'synthetic'));
  await assert.rejects(publish({ ...pins, planSha256: sha('different plan') }));
  await assert.rejects(publish({ ...pins, deckSha256: sha('other deck') }));
  const bad = await publish(pins, 'reject');
  assert.equal(bad.profiles[0].summary.improvement, false);
  assert.ok(bad.profiles[0].native.mismatches.length);
  for (const change of [
    p => { p.sessions.draft[0].to--; }, p => { p.sessions.repair[0].error = 'secret'; },
    p => { p.cases.pop(); }, p => { p.cases[0].id++; }, p => { p.reports.draftSha256 = p.reports.repairSha256; },
    p => { p.native.skipped = [12]; }, p => { p.native.mismatches.push(0); },
    p => { p.cases[0].draft.answer.calls = null; }, p => { p.cases[1].generic.answer.runtime.usedInputTokens++; },
    p => { p.cases[1].generic.answer.text = 'secret'; }, p => { p.cases[1].draft.errors = ['raw.on']; },
    p => { p.cases[1].sameWrapper = false; }, p => { p.cases[0].feedback.status = 'declined'; },
    p => { p.costs.all.observedOutput--; }, p => { p.costs.repair.lowerBound = true; },
    p => { p.altered[0].feedback.fixed = []; }, p => { p.summary.improvement = false; },
  ]) {
    const { publicSha256, ...body } = structuredClone(report);
    change(body.profiles[0]);
    assert.throws(() => checkPublic({ ...body, publicSha256: digest(body) }, pins), String(change));
  }
  log.length = 0;
  const changed = structuredClone(pins);
  changed.reports[1].repairSha256 = sha('wrong final seal');
  await assert.rejects(publish(changed));
  assert.deepEqual(log, ['seal', 'seal', 'seal']);
  log.length = 0;
  const last = join(journals[1], 'repair', 'turn-24', 'stream.jsonl');
  writeFileSync(last, readFileSync(last).subarray(0, 11));
  await assert.rejects(publish());
  assert.deepEqual(log, ['seal', 'seal', 'seal']);
});
