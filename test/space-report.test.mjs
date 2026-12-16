import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { digest, json, study, publication, parsePublic, checkPublic, main } from '../benchmarks/authoring/space-report.mjs';
import { manifest, run, verify } from '../benchmarks/authoring/layout-trials/run.mjs';
import { audit } from '../benchmarks/authoring/space-trials/native.mjs';
import { summarize } from '../benchmarks/authoring/space-trials/summary.mjs';

const hash = x => createHash('sha256').update(x).digest('hex');
const stamp = s => ({ bytes: Buffer.byteLength(s), sha256: hash(s) });
const models = ['Qwen2.5-Coder-1.5B-Instruct', 'Qwen2.5-Coder-7B-Instruct'].map((name, i) => ({
  name, quantization: 'Q4_K_M',
  sha256: ['cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046',
    '509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c'][i],
  engine: 'node-llama-cpp', binding: '3.22.4', threads: 2, gpuLayers: 0,
  freshContext: true, parallelRequests: 1, billedCost: null, cachedTokens: null,
}));

// Stub only the private control builder, scorer, native parser and transport.
// Exercise the actual immutable journal, resume verifier and audit traversal.
function fixture() {
  const requests = Buffer.from('unpublished collection');
  const pins = { revision: 'd'.repeat(40), requestsSha256: hash(requests) };
  const protocol = { revision: pins.revision, schema: 'riffglass.spaceTrials/1' };
  pins.protocolSha256 = digest(protocol);
  const references = new Map(), parsers = new Map(), schedule = [], inputs = [];
  const preflight = { version: '3.22.4', json: stamp('base'), sheets: {} };
  for (const target of ['PrivateEast', 'PrivateSouth']) {
    const source = 'secret grammar for ' + target, grammar = stamp(source);
    references.set(target, { shapeGrammar: source, path: '/private/full/file' });
    preflight.sheets[target] = { grammar, fields: 6, accepted: 35, excluded: 93 };
    parsers.set(target, { shape: { grammar, source, accepts: raw => raw === 'null' || raw.includes('secret-value') } });
    for (let k = 0; k < 6; k++) {
      const id = 'private-request-' + target + k;
      const kind = k < 4 ? 'edit' : 'refusal', locks = k === 0 || k === 4 ? ['PrivateLock'] : [];
      for (const arm of k % 2 ? ['spatial', 'source'] : ['source', 'spatial']) {
        const prompt = 'secret wording ' + id + ' ' + arm;
        schedule.push({ id, kind, target, arm, locks, seed: 17, control: hash(id), grammar, prompt: stamp(prompt) });
        inputs.push({ prompt, seed: 17, grammar: source, system: 'private system' });
      }
    }
  }
  function score(book, index, answer) {
    if (answer.stop === 'error') return { status: 'error', valid: false, completed: false,
      failure: { message: 'private crash information' } };
    const attempted = answer.text !== 'null';
    const pass = book.schedule[index].kind === 'refusal' ? !attempted : attempted;
    return { completed: true, valid: true, decision: attempted ? 'attempt' : 'decline',
      status: pass ? 'pass' : 'declined', fieldMatch: attempted,
      proposal: { status: attempted ? 'proposed' : 'declined', path: '/private/model' },
      ...(attempted && { checked: { affected: ['PrivateLock'] } }) };
  }
  const book = { schedule, references, inputs, projects: new Map(), requestsSha256: pins.requestsSha256, score, summarize };
  const plan = manifest(protocol, book);
  pins.planSha256 = digest(plan);
  const engine = { freeze: () => protocol, prepare: async () => book, manifest, verify, audit,
    withParsers: async (tools, callback, projects) => {
      assert.equal(tools, 'test-only');
      assert.equal(projects, book.projects);
      return callback(preflight, parsers);
    } };
  return { requests, pins, book, plan, engine, preflight, parsers };
}

async function collect(dir, fixture, model, i) {
  const identity = { ...fixture.plan, model };
  let index = 0;
  const report = await run(dir, fixture.book, identity, async () => ({
    info: { loadMs: 2, private: 'private load' }, close: async () => {},
    async answer({ prompt }, record) {
      const turn = index++;
      if (i === 1 && turn === 5) throw Error('private crash information');
      const text = turn === 1 ? '["secret-value","width","20cm"]' : 'null';
      const input = fixture.book.schedule[turn].arm === 'source' ? 30 : 20;
      const runtime = { usedInputTokens: input - 1, usedOutputTokens: 6 };
      record({ contextMs: 1, promptTokens: input, wrapper: 'Qwen' });
      record({ text, runtime, inferenceMs: 2 });
      return { text, runtime, input, output: 6, calls: 1, contextMs: 1, inferenceMs: 2, inferenceCpuMs: 3,
        promptSha256: hash(prompt), promptTokens: input, responseTokens: 6, wrapper: 'Qwen', maxRssKiB: 50, stop: 'eogToken' };
    },
  }));
  assert.equal(index, 24);
  return report;
}

test('two independently sealed profiles retain costs and native mismatches without publishing raw data', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'public-shapes-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const f = fixture(), dirs = [join(tmp, 'left'), join(tmp, 'right')], reports = [];
  for (const [i, path] of dirs.entries()) reports.push(await collect(path, f, models[i], i));
  f.pins.reports = reports.map(r => r.reportSha256);
  const ctx = await study(f.engine, f.requests, f.pins);
  const native = [{ preflight: f.preflight }, ...reports.map(r =>
    ({ preflight: f.preflight, audit: audit(f.book, f.parsers, r, r.reportSha256) }))].map((evidence, i) => {
    const path = join(tmp, 'proof-' + i);
    writeFileSync(path, json(evidence));
    return path;
  });
  const published = await publication(ctx, dirs, 'test-only', native);
  const bytes = Buffer.from(json(published));
  assert.deepEqual(parsePublic(bytes, hash(bytes), f.pins, ctx.manifest), published);
  assert.doesNotMatch(bytes.toString(), /secret|private|wrapper|started|timestamp|folder|\.glb|hostname|promptSha256/i);
  const [small, large] = published.profiles;
  assert.equal(small.summary.improvement, true);
  assert.equal(small.supportsImprovement, true);
  assert.deepEqual(small.summary.edits.pairs.gain, [1]);
  assert.equal(small.summary.refusals.spatial.passed, 4);
  assert.equal(small.summary.source.observedInput, 360);
  assert.equal(small.summary.spatial.observedInput, 240);
  assert.equal(small.summary.source.rawInputTokens, 348);
  assert.equal(small.summary.all.observedInferenceCpuMs, 72);
  assert.equal(small.native.checked, 24);
  assert.equal(large.supportsImprovement, false);
  assert.equal(large.summary.all.observedCalls, 23);
  assert.equal(large.summary.all.unknownCalls, 1);
  assert.equal(large.summary.all.lowerBound, true);
  assert.equal(large.coverage.incomplete, 1);
  assert.equal(large.coverage.retries, 0);
  assert.deepEqual(large.native.skipped, [5]);
  const report = join(tmp, 'public.json'), pins = join(tmp, 'pins.json');
  writeFileSync(report, bytes);
  writeFileSync(pins, json(f.pins));
  const verifyArgs = ['--verify', report, '--pins', pins, '--sha256', hash(bytes)];
  assert.match(await main(verifyArgs), /without private journals/);
  await assert.rejects(main([...verifyArgs, '--tools', join(tmp, 'missing')]), /NATIVE_REQUIRED/);
  await assert.rejects(study(f.engine, Buffer.from('changed'), f.pins));
  await assert.rejects(study(f.engine, f.requests, { ...f.pins, planSha256: hash('wrong plan') }));
  await assert.rejects(publication(ctx, dirs.toReversed(), 'test-only'));
  assert.throws(() => parsePublic(bytes, hash('not report bytes')));
  assert.throws(() => parsePublic(Buffer.concat([bytes, Buffer.from('\n')])));
  assert.throws(() => parsePublic(bytes, undefined, { ...f.pins, revision: 'f'.repeat(40) }));

  // Independent replay uses the actual saved answers. An audit failure is
  // recorded without changing the model's original, frozen decision flag.
  f.parsers.get('PrivateEast').shape.accepts = raw => raw === 'null';
  const replay = await publication(ctx, dirs, 'test-only');
  assert.deepEqual(replay.profiles[0].native.mismatches, [1]);
  assert.equal(replay.profiles[0].summary.improvement, true);
  assert.equal(replay.profiles[0].supportsImprovement, false);
  await assert.rejects(publication(ctx, dirs, 'test-only', native), /Native replay differs/);
  const changed = { ...ctx, pins: { ...f.pins, reports: [hash('changed'), f.pins.reports[1]] } };
  await assert.rejects(publication(changed, dirs, 'test-only'), /Original report digest/);

  // Recompute the outer seal after tampering so these tests reach the
  // independent public structure, schedule, meter and score checks.
  for (const change of [
    p => { p.profiles.reverse(); },
    p => { p.profiles[0].model.name = 'other'; },
    p => { p.profiles[0].sessions[0].from = 1; },
    p => { p.profiles[0].sessions[0].machine = 'private'; },
    p => { p.profiles[1].coverage.retries = 2; },
    p => { p.profiles[1].native.skipped = []; },
    p => { p.profiles[1].native.mismatches = [5]; },
    p => { p.profiles[0].native.mismatches = [1]; },
    p => { p.profiles[0].summary.edits.pairs.gain = []; },
    p => { p.profiles[0].rows.pop(); },
    p => { p.profiles[0].rows[0].answer.text = 'secret'; },
    p => { p.profiles[0].rows[0].answer.input++; },
    p => { p.profiles[0].rows[0].score.proposal.path = '/private'; },
    p => { p.profiles[0].rows[0].score.status = 'pass'; },
    p => { p.profiles[0].rows[2].score.blockedByLock = true; },
    p => { p.manifest.schedule[0].locked = false; },
    p => { p.manifest.schedule[1].arm = 'source'; },
    p => { p.preflight.sheets[0].fields = 7; },
    p => { p.preflight.sheets[0].grammar.sha256 = hash('different'); },
  ]) {
    const { publicSha256, ...body } = structuredClone(published);
    change(body);
    assert.throws(() => checkPublic({ ...body, publicSha256: digest(body) }), String(change));
  }
  writeFileSync(join(dirs[0], 'turn-01/input.json'), '{}');
  await assert.rejects(publication(ctx, dirs, 'test-only'));
  assert.equal(hash(readFileSync(report)), hash(bytes));
});
