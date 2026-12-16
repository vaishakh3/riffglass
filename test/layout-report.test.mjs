import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { hash } from '../src/project.mjs';
import { run } from '../benchmarks/authoring/layout-trials/run.mjs';
import { engineAt, format, report } from '../benchmarks/authoring/layout-report.mjs';

// Synthetic inputs, profiles and sessions exercise both replay paths offline.
test('layout evidence preserves failures, checks every turn and excludes host data', async t => {
  const root = mkdtempSync(join(process.env.RIFFGLASS_TEST_TEMP ?? tmpdir(), 'rg-layout-report-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const engine = await engineAt(fileURLToPath(new URL('../', import.meta.url)));
  const groups = [['base', 'box', '#123456', 'short'], ['top', 'box', '#abcdef', 'tiny', 'base', 'above']];
  const suite = Array.from({ length: 8 }, (_, i) => ({
    id: 'test-' + i, brief: 'Synthetic prompt ' + i, ...(i < 6
      ? { expected: { height: 1, groups, repaint: 'base' } }
      : { expected: null, reason: 'Synthetic negative' }),
  }));
  const bytes = Buffer.from(JSON.stringify(suite));
  const book = await engine.prepare(bytes, hash(bytes));
  const plan = engine.manifest(engine.freeze('a'.repeat(40)), book);
  const ctx = { ...engine, book, plan };
  const profiles = [
    ['1.5B', 'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046'],
    ['7B', '509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c'],
  ];
  const dirs = [];
  for (const [size, sha256] of profiles) {
    const model = { name: 'Qwen2.5-Coder-' + size + '-Instruct', sha256, quantization: 'Q4_K_M',
      engine: 'node-llama-cpp', binding: '3.22.4', threads: 2, gpuLayers: 0,
      freshContext: true, parallelRequests: 1, billedCost: null, cachedTokens: null };
    const dir = join(root, size);
    dirs.push(dir);
    let index = 0;
    await run(dir, book, { ...plan, model }, async () => ({
      info: { runtime: 'private-host' }, close: async () => {},
      async answer(request, record) {
        const i = index++;
        if (i === 1) throw Error('private-diagnostic');
        const text = i === 0 ? JSON.stringify(book.references.get('test-0').plan)
          : i === 2 ? '{ "raw": "untouched" }' : '{"decline":true}';
        const runtime = { usedInputTokens: 19, usedOutputTokens: 12 };
        record({ contextMs: 1, promptTokens: 20, wrapper: 'Qwen' });
        record({ text, inferenceMs: 7, runtime });
        return { text, runtime, stop: 'eogToken', calls: 1, input: 20, output: 12, promptTokens: 20,
          promptSha256: hash(request.prompt), contextMs: 1, wrapper: 'Qwen', inferenceMs: 7, inferenceCpuMs: 3,
          maxRssKiB: 4, responseTokens: 11 };
      },
    }));
  }
  const output = await report(ctx, dirs);
  assert.doesNotMatch(output, /private-|"machine"|"platform"/);
  const file = join(root, 'public.json');
  writeFileSync(file, output);
  assert.equal(await report(ctx, [], file), output);
  assert.equal(await report(ctx, dirs, file), output);
  const published = JSON.parse(output).profiles;
  assert.equal(published[0].rows[2].answer.text, '{ "raw": "untouched" }');
  assert.deepEqual(published[0].summary.all.statuses, { pass: 5, error: 1, schema: 1, declined: 9 });
  assert.equal(published[0].summary.all.unknownCalls, 1);
  await assert.rejects(report(ctx, dirs.slice(0, 1)), /both journals/);
  for (const change of [
    p => p.rows.pop(), p => p.rows.reverse(), p => p.rows[0].answer.text += ' ',
    p => p.rows[1].score.status = 'pass', p => p.summary.all.passed++, p => p.rows[0].answer.input++,
  ]) {
    const copy = structuredClone(published);
    change(copy[0]);
    const { publicSha256, ...body } = copy[0];
    copy[0].publicSha256 = ctx.sha(body);
    writeFileSync(file, format(copy));
    await assert.rejects(report(ctx, [], file));
  }
  published[0].sessions[0].wallMs++;
  writeFileSync(file, format(published));
  await assert.rejects(report(ctx, [], file), /Public profile digest differs/);
  await assert.rejects(report(ctx, dirs, file), /Report bytes differ/);
  appendFileSync(join(dirs[0], 'turn-01/stream.jsonl'), '\n');
  await assert.rejects(report(ctx, dirs));
});
