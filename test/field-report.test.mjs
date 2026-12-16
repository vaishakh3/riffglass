import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { engineAt } from '../benchmarks/authoring/field-report.mjs';
import { run } from '../benchmarks/authoring/field-trials/run.mjs';
import { publication } from '../benchmarks/authoring/trial-report.mjs';

// Two synthetic journals. The sole exact edit exercises both GLB exports
// and all four preview views. No registered requests, model or binding.
test('field report replays both targets and three arms from journals or published answers', async t => {
  const root = mkdtempSync(join(tmpdir(), 'rg-field-report-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const engine = await engineAt(fileURLToPath(new URL('../', import.meta.url)));
  const cases = [];
  for (const [target, changes] of Object.entries({
    Freight: [['drum','radius',0.17], ['inbound','width',0.4], ['outbound','depth',0.25],
      ['signal','x',-0.1], ['drum','z',0.01], ['inbound','color','#5e39c2']],
    Wayfinder: [['foot','radius',0.39], ['quay','width',0.86], ['museum','height',0.2],
      ['garden','x',-0.22], ['alley','z',0.01], ['quay','color','#ac82ae']],
  })) {
    for (const row of [...changes, null, null]) {
      cases.push({ target, id: 'test-' + cases.length, request: 'Fixture ' + cases.length,
        ...(row ? { expected: { part: row[0], field: row[1], value: row[2] } } : { expected: null, reason: 'test' }) });
    }
  }
  const requests = join(root, 'cases.json'), bytes = Buffer.from(JSON.stringify(cases));
  writeFileSync(requests, bytes);
  const revision = 'a'.repeat(40), protocol = engine.freeze(revision), requestsSha256 = engine.hash(bytes);
  const book = await engine.prepare(bytes, requestsSha256), plan = engine.manifest(protocol, book);
  const pins = { schema: 'test', revision, protocolSha256: engine.sha(protocol), requestsSha256, planSha256: engine.sha(plan) };
  const api = publication('field-trials', pins);
  const ctx = await api.study(engine, requests);
  const drift = publication('field-trials', { ...pins, planSha256: '0'.repeat(64) });
  await assert.rejects(drift.study(engine, requests), /Plan differs/);
  const dirs = [];
  for (const [size, sha256] of [
    ['1.5B', 'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046'],
    ['7B', '509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c'],
  ]) {
    const model = { name: 'Qwen2.5-Coder-' + size + '-Instruct', sha256, quantization: 'Q4_K_M',
      engine: 'node-llama-cpp', binding: '3.22.4', threads: 2, gpuLayers: 0,
      freshContext: true, parallelRequests: 1, billedCost: null, cachedTokens: null };
    const dir = join(root, size);
    dirs.push(dir);
    const replies = size === '1.5B' ? ['["main.rg#drumRadius",0.16]', '["main.rg#signalHeight",0.07]',
      '["drum","diameter","34cm"]'] : [];
    await run(dir, book, { ...plan, model }, async () => ({
      info: { runtime: 'private-host' }, close: async () => {},
      async answer(message, record) {
        const text = replies.shift() ?? 'null', runtime = { usedInputTokens: 19, usedOutputTokens: 4 };
        record({ contextMs: 2, promptTokens: 20, wrapper: 'Qwen' });
        record({ text, runtime, inferenceMs: 2 });
        return { text, runtime, promptSha256: engine.hash(message.prompt), stop: 'eogToken', calls: 1, input: 20,
          output: 4, inferenceMs: 2, inferenceCpuMs: 1, contextMs: 2, wrapper: 'Qwen', maxRssKiB: 1, responseTokens: 3, promptTokens: 20 };
      },
    }));
  }
  const file = join(root, 'published.json'), output = await api.report(ctx, dirs);
  assert.doesNotMatch(output, /private-host|"platform"|"cpu"/);
  writeFileSync(file, output);
  assert.equal(await api.report(ctx, [], file), output);
  assert.equal(await api.report(ctx, dirs, file), output);
  const { profiles, assets } = JSON.parse(output);
  assert.deepEqual(assets, plan.assets);
  assert.deepEqual(profiles.map(p => p.rows.length), [48, 48]);
  const { rows, summary } = profiles[0];
  assert.deepEqual(rows.slice(0, 3).map(r => r.score.status), ['value', 'field', 'pass']);
  assert.deepEqual(summary.edits.partVsAnnotated.gain, ['test-0']);
  assert.deepEqual(summary.edits.partVsTyped.gain, ['test-0']);
  assert.equal(summary.refusals.byTarget.Wayfinder.part.passed, 2);
  const freight = profiles[0].byTarget.Freight.edits;
  assert.deepEqual(freight.partVsTyped.gain, ['test-0']);
  assert.equal(freight.observedWallMs.part, rows.filter(r => r.target === 'Freight' && r.kind === 'edit' && r.arm === 'part')
    .reduce((sum, r) => sum + r.answer.wallMs, 0));
  rows[2].score.checked.preview.pixels[0]++;
  const { publicSha256, ...body } = profiles[0];
  profiles[0].publicSha256 = ctx.sha(body);
  writeFileSync(file, api.format(profiles, assets));
  await assert.rejects(api.report(ctx, [], file), { code: 'ERR_ASSERTION' });
});
