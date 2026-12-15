import assert from 'node:assert/strict';
import test from 'node:test';
import { hash, revised, slots, tools } from '../benchmarks/authoring/literal/asset.mjs';
import { kinds, questions } from '../benchmarks/authoring/literal/protocol.mjs';
import { compact, revision, score } from '../benchmarks/authoring/literal/receipts.mjs';
import { manifest } from '../benchmarks/authoring/literal/records.mjs';
import { collect, summarize } from '../benchmarks/authoring/literal/summary.mjs';
import { pairs, report } from '../benchmarks/authoring/literal/tables.mjs';

// No request file, inference, workers, media or private measurements.
const book = { sha256: hash('synthetic'), requests: questions(Object.entries(kinds).map(([kind, field], i) => {
  const slot = slots.find(s => s.id === 'beglki'[i]);
  const answer = field ? { part: slot.part, field, value: slot.range?.[0] ?? '#fedcba' } : null;
  return { id: 'q' + (i + 1), kind, brief: 'Synthetic ' + i, answer };
})) };
const digest = hash('receipt'), privateText = '/private/not-for-publication';
const hosts = [
  ['1.5B', 'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046'],
  ['7B', '509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c'],
];

function run([size, sha256]) {
  const model = { name: 'Qwen2.5-Coder-' + size + '-Instruct', sha256, quantization: 'Q4_K_M',
    engine: 'node-llama-cpp', binding: '3.22.4', threads: 2, gpuLayers: 0, freshContext: true,
    parallelRequests: 1, billedCost: null, cachedTokens: null };
  const identity = manifest(model, digest, { revision, node: process.version }, book);
  const turns = identity.schedule.map(({ arm, task }, index) => {
    let { expected: value } = book.requests.find(q => q.id === task);
    if (arm === 'three' && task === 'q1') value = book.requests[1].expected;
    if (arm === 'riffglass' && task === 'q7') value = book.requests[0].expected;
    if (arm === 'unread') value = ['?', null];
    const decision = arm === 'three' && task === 'q8' ? { status: 'invalid', reason: 'Control unchanged.' }
      : { status: value[0] === '?' ? 'abstained' : 'patch', value };
    const answer = { calls: 1, promptTokens: 44, input: 41, output: 7, responseTokens: 6,
      firstTextMs: 8, inferenceMs: 20, wallMs: 25, maxRssKiB: 999, stop: 'eogToken', text: privateText,
      error: privateText, runtime: { usedInputTokens: 40, usedOutputTokens: 7 } };
    return { index, decision, answer, evidence: { input: digest, started: digest, stream: digest, generation: digest } };
  });
  const sessions = [{ from: 0, to: 32, preflightMs: 20, startupMs: 80, firstTurnMs: 125, wallMs: 1000,
    machine: { cpu: 'synthetic', platform: 'test', arch: 'test', host: privateText }, runtime: { loadMs: 75 } }];
  return { identity, turns, complete: true, sessions };
}

function trial(job) {
  const { source } = revised(job.tool, job.edit);
  const passed = !(job.tool === 'blender' && job.edit?.[0] === 'g');
  const glb = { bytes: 1, sha256: digest, triangles: 324, errors: 0, warnings: 0 };
  return { ...job, passed, exported: true, verified: true, ms: { build: 20, total: 100 },
    source: { bytes: Buffer.byteLength(source), sha256: hash(source) },
    rest: glb, turn: { ...glb, motion: { samples: 48 } },
    mp4: { bytes: 2, sha256: digest, frames: 48, width: 320, height: 180, rate: 24, seconds: 2,
      samples: 96000, minSSIM: 0.96, meanSSIM: 0.98 },
    readback: { model: { passed: true }, turn: { passed, error: privateText } },
    failure: passed ? undefined : { stage: 'readback', reason: privateText } };
}

function fixture() {
  const runs = hosts.map(run);
  const { model, ...identity } = runs[0].identity;
  const parent = { versions: {}, viewer: {}, trials: tools.map(tool => trial({ tool, name: tool, edit: null })) };
  const edits = { trials: collect(book.requests, runs).map(trial) };
  const data = compact(identity, [parent, ...runs, edits].map(report => ({ report, digest })));
  return { data: JSON.parse(JSON.stringify(data)), expected: runs.map(r => summarize(r, book.requests, edits.trials)) };
}

test('compact receipts reproduce every score and distinguish legal mistakes from readback failures', () => {
  const { data, expected } = fixture();
  assert.ok(!JSON.stringify(data).includes(privateText));
  const summaries = score(data, book);
  assert.deepEqual(summaries, expected);
  const { scores, records, cold } = summaries[0];
  assert.deepEqual(scores.map(s => s.edits.delivered), [6, 5, 5, null]);
  assert.deepEqual(scores.map(s => s.tokensPerDeliveredEdit), [48, 57.6, 57.6, null]);
  assert.equal(scores[0].abstentions.falseAccepts, 1);
  assert.equal(scores[1].abstentions.malformedOrMissing, 1);
  assert.deepEqual(pairs(records)[0], ['Riffglass / Three.js', 'q1 / –', 'q1 / –', 'q8 / q7']);
  assert.deepEqual(pairs(records)[3], ['Three.js / Blender', '– / q1', 'q3 / q1', '– / q8']);
  assert.equal(cold.combinedTokensPerSecond, 32 * 48);
  const text = report(data, summaries, digest);
  assert.match(text, /18 unique revisions/);
  assert.match(text, /32 \| 1408 \| 1280 \/ 224 \| 1312 \/ 224 \| 192/);
  assert.match(text, /Failed jobs were blender-[a-f0-9]+ \(readback\)/);
  assert.ok(!text.includes(privateText));
});

test('resumed, interrupted and incomplete schedules preserve lower bounds and omit unsupported rates', () => {
  const { data } = fixture();
  const [a, b] = data.models;
  a.sessions[0].to = 10;
  a.sessions.push({ ...a.sessions[0], from: 10, to: 32 });
  Object.assign(b, { complete: false, turns: b.turns.slice(0, 4) });
  b.sessions[0].to = 4;
  b.turns[0].decision = { status: 'interrupted' };
  Object.assign(b.turns[0].answer, { stop: 'interrupted', incomplete: true, wallMs: null });
  const summaries = score(data, book);
  assert.ok(summaries.every(s => s.cold.combinedTokensPerSecond === null));
  assert.equal(summaries[0].cold.wallMs, 2000);
  assert.equal(summaries[1].cold.meters.output.observed, 28);
  assert.equal(summaries[1].scores[0].interrupted, 1);
  assert.ok(summaries[1].scores.every(s => s.unattempted === 7 && s.tokensPerDeliveredEdit === null));
  assert.match(report(data, summaries, digest), /lower bounds/);
});

test('public accounting rejects changed meters, model duplication, missing jobs and false pass flags', () => {
  for (const change of [
    d => d.models[0].turns[0].answer.input++,
    d => d.models[0].turns[0].decision.value = ['?', null],
    d => d.models[1].model = d.models[0].model,
    d => d.models[1].model.threads++,
    d => d.identity.schedule.reverse(),
    d => d.edits.trials.pop(),
    d => d.edits.trials.find(t => !t.passed).passed = true,
    d => d.parents.trials[0].source.bytes++,
  ]) {
    const { data } = fixture();
    change(data);
    assert.throws(() => score(data, book));
  }
});
