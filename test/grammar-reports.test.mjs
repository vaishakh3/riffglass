import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as fieldChoice from '../benchmarks/authoring/field-choice-report.mjs';
import * as typedLayout from '../benchmarks/authoring/typed-layout-report.mjs';

// Exercise both judges' refusal paths with in-memory receipts. Neither
// study needs a registered request file, a model, or a journal for this test.
const model = { name: 'Qwen2.5-Coder-1.5B-Instruct', quantization: 'Q4_K_M',
  sha256: 'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046',
  engine: 'node-llama-cpp', binding: '3.22.4', threads: 2, gpuLayers: 0,
  freshContext: true, parallelRequests: 1, billedCost: null, cachedTokens: null };

for (const [api, schema] of [[fieldChoice, 'riffglass.fieldChoiceReport/1'], [typedLayout, 'riffglass.typedLayoutReport/1']]) {
  test(schema + ' replays indexed rows and rejects plan fields or altered scores', async () => {
    const engine = await api.engineAt(fileURLToPath(new URL('../', import.meta.url)));
    const { sha, hash } = engine;
    const field = api === fieldChoice, id = 'fixture', kind = 'refusal', target = 'Freight';
    const pointer = field ? { target, fieldIndex: 0 } : { layoutIndex: 0 };
    const schedule = ['json', field ? 'shape' : 'fields'].map(arm => ({ id, kind, arm, ...pointer }));
    const inputs = schedule.map(({ arm }) => ({ prompt: 'Synthetic refusal', grammar: arm, seed: 17 }));
    const book = { schedule, inputs };
    if (field) {
      const project = { sheets: { part: { sheetRevision: hash('fixture') } },
        sdk: { proposeControl: () => ({ status: 'declined' }) } };
      book.field = { schedule: [{ target, arm: 'part' }], cases: [{ expected: null }], projects: { [target]: project } };
    } else book.layout = { schedule: [{ id, kind, arm: 'layout' }] };
    const ctx = { ...engine, book, plan: { schedule, references: {} } };
    const rows = [];
    for (const [index, { arm }] of schedule.entries()) {
      const input = inputs[index], text = field ? 'null' : '{"decline":true}';
      const answer = { seed: input.seed, text, stop: 'eogToken', calls: 1, input: 10, output: 2,
        promptTokens: 10, promptSha256: hash(input.prompt), contextMs: 1, inferenceMs: 2 };
      const evidence = { input: sha(input), generation: sha(answer), started: hash('started'), stream: hash(text) };
      const score = await engine.score(book, index, answer);
      assert.equal(score.status, 'pass');
      rows.push({ index, id, kind, arm, answer, evidence, score });
    }
    const encode = () => {
      const body = { model, reportSha256: hash('fixture'), sessions: [], summary: engine.summarize(schedule, rows), rows };
      return JSON.parse(api.format([{ ...body, publicSha256: sha(body) }]));
    };
    const published = encode();
    assert.equal(published.schema, schema);
    const [profile] = published.profiles;
    assert.equal(profile.summary.all.passed, 2);
    if (field) assert.equal(profile.summary.refusals.byTarget.Freight.shape.passed, 1);
    await api.checkProfile(ctx, profile);
    const first = rows[0], { answer, evidence, score } = first;
    rows[0] = { ...schedule[0], answer, evidence, score };
    await assert.rejects(api.checkProfile(ctx, encode().profiles[0]), { code: 'ERR_ASSERTION' });
    rows[0] = { ...first, score: { ...score, status: 'invalid' } };
    await assert.rejects(api.checkProfile(ctx, encode().profiles[0]), { code: 'ERR_ASSERTION' });
  });
}
