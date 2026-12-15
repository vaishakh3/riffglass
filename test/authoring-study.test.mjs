import assert from 'node:assert/strict';
import test from 'node:test';
import {
  existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { hash } from '../src/project.mjs';
import { briefs } from '../benchmarks/authoring/judge.mjs';
import { generate, runStudy, runStudyAttempt, studySchedule } from '../benchmarks/authoring/run-study.mjs';

const limits = briefs.trials;
const version = { revision: '1'.repeat(40) };
const files = ['test/authoring-study.test.mjs'];
const protocol = {
  id: 'tests',
  files,
  metadata: { expected: 'no inference' },
  reference(ctx) {
    return { plan: null, metadata: { reason: 'no proposal', part: ctx.brief.slice(0, 10) } };
  },
  prompt() { throw Error('A reference run must never prompt.'); },
  modes: [{ id: 'first' }, { id: 'second' }],
};
const options = { ...version, suite: 'pilot', reference: true, seeds: [limits.seeds[0]] };
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const ref = (out, config = {}, study = protocol) => runStudy(study, { ...options, out, ...config });
function root(t) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-study-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'run');
}

test('counterbalancing is deterministic across selected cases, seeds and adjacent task boundaries', () => {
  const schedule = studySchedule(protocol, { suite: 'pilot' });
  assert.equal(schedule.length, limits.pilot.length * limits.seeds.length * 2);
  assert.deepEqual(schedule.slice(0, 8).map(row => row.mode),
    ['first', 'second', 'second', 'first', 'first', 'second', 'second', 'first']);
  for (const row of schedule) assert.equal(row.brief, briefs.simple.find(t => row.task === t.id).brief);
  const config = { suite: 'pilot', seeds: limits.seeds.toReversed(), tasks: limits.pilot.toReversed() };
  assert.deepEqual(studySchedule(protocol, config), schedule);
  for (const filter of [{ seeds: [] }, { seeds: [0] }, { tasks: ['missing'] }, { tasks: [...limits.pilot, limits.pilot[0]] }]) {
    assert.throws(() => studySchedule(protocol, { ...config, ...filter }), /filter/);
  }
  for (const id of ['../write', 'bad path', 'second', 'reference', '']) {
    assert.throws(() => studySchedule({ modes: [{ id }, { id: 'second' }] }, config), /modes/);
  }
  assert.throws(() => studySchedule(protocol, { suite: '../pilot' }), /suite/);
});

test('the holdout schedule preserves parent identity and open track separation', () => {
  const rows = studySchedule(protocol, { suite: 'holdout', reference: true, seeds: options.seeds });
  assert.equal(rows.filter(c => c.track === 'simple').length, 8);
  assert.equal(rows.filter(c => c.track === 'open').length, 2);
  const revisions = rows.filter(c => c.track === 'revisions');
  assert.equal(revisions.length, 2);
  for (const r of revisions) {
    const parent = rows.find(c => c.task === r.parent);
    assert.ok(rows.indexOf(parent) < rows.indexOf(r));
    assert.equal(parent.brief, r.parentBrief);
    assert.throws(() => studySchedule(protocol, { suite: 'holdout', tasks: [r.task] }), /parent/);
  }
});

test('a wrong GGUF digest aborts before binding resolution, output or model loading', async t => {
  const out = root(t);
  await assert.rejects(runStudy(protocol, {
    ...options, out, reference: false, weights: new URL(import.meta.url), tools: 'missing',
  }), /Unexpected model bytes/);
  assert.equal(existsSync(out), false);
});

function simulated(promptTokens, failure) {
  const state = { usedInputTokens: 0, usedOutputTokens: 0 };
  const calls = [];
  const model = {
    createContext(settings) {
      calls.push({ context: settings });
      return { getSequence: () => ({ tokenMeter: { getState: () => ({ ...state }) } }),
        dispose() { calls.push('closed context'); } };
    },
    tokenize: text => [...text],
  };
  class Chat {
    chatWrapper = {
      wrapperName: 'simulated',
      generateContextState: ({ chatHistory }) => {
        calls.push({ chatHistory });
        return { contextText: { tokenize: () => ({ length: promptTokens }) } };
      },
    };
    getChatHistory() { return []; }
    async promptWithMeta(prompt, settings) {
      calls.push({ prompt, settings });
      state.usedInputTokens = promptTokens - 1;
      for (const text of ['a', 'b']) {
        state.usedOutputTokens++;
        settings.onTextChunk(text);
      }
      if (failure) throw failure;
      return { responseText: 'ab', stopReason: 'eogToken' };
    }
    dispose() { calls.push('closed chat'); }
  }
  return { model, Chat, calls };
}

test('runtime and logical token meters, first text, prompt hash and disposal match the pilot', async () => {
  const { model, Chat, calls } = simulated(limits.inputTokensPerAttempt);
  const journal = [];
  const result = await generate(model, Chat, 'hello', 'system', 17, 'mock', event => journal.push(event));
  assert.equal(result.input, limits.inputTokensPerAttempt);
  assert.equal(result.output, 2);
  assert.equal(result.responseTokens, 2);
  assert.equal(result.runtime.usedInputTokens, result.input - 1);
  assert.equal(result.promptSha256, hash('hello'));
  assert.ok(result.firstTextMs >= 0 && result.inferenceMs >= result.firstTextMs && result.inferenceCpuMs >= 0);
  assert.equal(journal.length, 3);
  assert.equal(journal[0].promptTokens, limits.inputTokensPerAttempt);
  assert.deepEqual(journal.at(-1).runtime, result.runtime);
  assert.deepEqual(calls[0], { context: { contextSize: limits.context, threads: 2 } });
  const { settings } = calls[2];
  for (const key of ['topK', 'topP', 'temperature']) assert.equal(settings[key], limits[key]);
  assert.equal(settings.seed, 17);
  assert.equal(settings.maxTokens, limits.outputTokensPerAttempt);
  assert.equal(settings.grammar, 'mock');
  assert.equal(settings.stopOnAbortSignal, true);
  assert.ok(settings.signal instanceof AbortSignal);
  assert.deepEqual(calls.slice(-2), ['closed chat', 'closed context']);
});

test('disallowed prompts, runtime errors and cancellation do not disappear from token accounting', async () => {
  const tooLong = simulated(limits.inputTokensPerAttempt + 1);
  const rejected = await generate(tooLong.model, tooLong.Chat, 'hello', 'system', 17);
  assert.equal(rejected.stop, 'input_limit');
  assert.equal(rejected.input, 0);
  assert.equal(rejected.promptTokens, limits.inputTokensPerAttempt + 1);
  assert.equal(tooLong.calls.filter(c => c.settings).length, 0);
  for (const name of ['AbortError', 'TimeoutError', 'Error']) {
    const trial = simulated(42, Object.assign(new Error('stopped'), { name }));
    const result = await generate(trial.model, trial.Chat, 'hello', 'system', 43);
    assert.equal(result.stop, name === 'Error' ? 'error' : 'abort');
    assert.equal(result.input, 42);
    assert.equal(result.output, 2);
    assert.equal(result.text, 'ab');
    assert.deepEqual(trial.calls.slice(-2), ['closed chat', 'closed context']);
  }
});

const tools = ['ffmpeg', 'ffprobe'].every(cmd => spawnSync(cmd, ['-version']).status === 0);
const local = { skip: !tools };
test('pausing a reference run preserves partial proposals and resumes without replay', local, async t => {
  const out = root(t), contexts = [];
  const study = { ...protocol, reference(ctx) { contexts.push(ctx); return protocol.reference(ctx); } };
  const first = await ref(out, { maxAttempts: 1 }, study);
  assert.equal(first.complete, false);
  assert.equal(first.model, null);
  assert.equal(first.cases.length, 1);
  const a = first.cases[0].attempts[0];
  assert.equal(a.calls, 0);
  assert.equal(a.input + a.output + a.inferenceMs, 0);
  assert.equal(a.check.failure.stage, 'lower');
  assert.equal(a.metadata.reason, 'no proposal');
  assert.ok(a.metadata.part);
  assert.deepEqual(Object.keys(contexts[0]).sort(), ['attempt', 'brief', 'contract', 'mode', 'seed', 'task', 'track']);
  assert.equal(contexts[0].contract, briefs.contract);
  const dir = join(out, [first.cases[0].task, 'reference', options.seeds[0], 1].join('-'));
  const original = readFileSync(join(dir, 'attempt.json'));
  const result = await ref(out, { resume: true }, study);
  assert.equal(result.complete, true);
  assert.equal(result.cases.length, limits.pilot.length);
  assert.equal(result.sessions.length, 2);
  assert.deepEqual(readFileSync(join(dir, 'attempt.json')), original);
  assert.equal(contexts.length, limits.pilot.length);
  const again = await ref(out, { resume: true }, study);
  assert.equal(contexts.length, limits.pilot.length);
  assert.deepEqual(read(join(out, 'results.json')).cases, again.cases);
  assert.deepEqual(again.cases, JSON.parse(JSON.stringify(result.cases)));
});

test('changed study inputs, stale protocol files and occupied output folders fail closed', local, async t => {
  const out = root(t);
  await ref(out);
  const saved = readFileSync(join(out, 'results.json'));
  await assert.rejects(ref(out), /EEXIST/);
  for (const config of [{ revision: '2'.repeat(40) }, { seeds: [limits.seeds[1]] }, { tasks: [limits.pilot[0]] }]) {
    await assert.rejects(ref(out, { resume: true, ...config }), /identical frozen study/);
  }
  await assert.rejects(ref(out, { resume: true }, { ...protocol, metadata: { changed: true } }), /identical frozen study/);
  assert.deepEqual(readFileSync(join(out, 'results.json')), saved);
  assert.equal(existsSync(join(out, '.running')), false);
  if (process.platform !== 'win32') {
    const redirected = out + '-alias';
    symlinkSync(out, redirected, 'dir');
    await assert.rejects(ref(redirected, { resume: true }), /without symlinks/);
  }
});

test('a revision whose parent failed is explicitly blocked, never generated or replaced by an example', local, async t => {
  const out = root(t), called = [];
  const study = { ...protocol, reference(ctx) {
    called.push(ctx.task);
    throw Error('No answer on this seed.');
  } };
  const result = await ref(out, { suite: 'holdout' }, study);
  assert.equal(result.cases.length, 12);
  assert.equal(called.length, 10);
  const blocked = result.cases.filter(c => c.status === 'blocked');
  assert.equal(blocked.length, 2);
  for (const item of blocked) {
    assert.equal(item.track, 'revisions');
    assert.equal(item.attempts.length, 0);
    assert.ok(!called.includes(item.task));
    assert.match(item.reason, /parent/);
  }
  for (const item of result.cases.filter(c => c.status !== 'blocked')) {
    assert.equal(item.status, 'failed');
    assert.match(item.attempts[0].check.errors[0], /No answer/);
  }
});

test('a malformed public plan remains data in the unchanged pilot checker', local, async t => {
  const out = root(t);
  const baseline = hash(readFileSync(new URL('../benchmarks/authoring/judge.mjs', import.meta.url)));
  const result = await ref(out, { tasks: [limits.pilot[0]] }, {
    ...protocol, reference() { return { plan: { parts: [], unknown: 'not code' } }; },
  });
  const a = result.cases[0].attempts[0];
  assert.equal(a.check.failure.stage, 'source');
  assert.equal(a.check.passed, false);
  assert.ok(a.check.checkMs > 0);
  assert.ok(a.check.nodeCpuMs >= 0);
  assert.equal(hash(readFileSync(new URL('../benchmarks/authoring/judge.mjs', import.meta.url))), baseline);
});

test('edited journals or missing folders prevent replay on resume', local, async t => {
  const out = root(t);
  await ref(out, { maxAttempts: 1 });
  const summary = readFileSync(join(out, 'results.json'));
  const folder = join(out, readdirSync(out).find(name => name.includes('-reference-')));
  const file = join(folder, 'response.txt');
  writeFileSync(file, 'modified');
  await assert.rejects(ref(out, { resume: true }), /evidence changed/);
  assert.deepEqual(readFileSync(join(out, 'results.json')), summary);
  renameSync(folder, folder + '-preserved');
  await assert.rejects(ref(out, { resume: true }), /ENOENT/);
  assert.deepEqual(readFileSync(join(out, 'results.json')), summary);
});

test('session ownership rejects an active process in the same directory', local, async t => {
  const out = root(t);
  await ref(out, { maxAttempts: 1 });
  const { hostname } = await import('node:os');
  const lock = join(out, '.running');
  writeFileSync(lock, JSON.stringify({ pid: process.pid, host: hostname() }));
  await assert.rejects(ref(out, { resume: true }), /already running/);
  assert.equal(read(lock).pid, process.pid);
});

// Fake only the token stream. The lowering, reservation, prompt, metrics and
// on-disk state machine are the same as the pinned binding uses.
function mockTurn(t) {
  const folder = mkdtempSync(join(tmpdir(), 'riffglass-attempt-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const ctx = { task: limits.pilot[0], brief: 'brief', track: 'simple', contract: 'contract',
    mode: 'a', seed: 17, attempt: 1 };
  const generated = [], lowered = [];
  const mode = {
    id: 'a', system: 'system',
    grammar: context => context.attempt === 1 ? 'fixed grammar' : undefined,
    lower(context) {
      lowered.push(context);
      return { plan: null, metadata: { reason: 'missing dimension', proposal: context.text } };
    },
  };
  const session = {
    async answer(input, record) {
      generated.push(input);
      const { model, Chat } = simulated(47);
      return generate(model, Chat, input.prompt, input.system, input.seed, input.grammar, record);
    },
  };
  const study = { modes: [mode], prompt: context => context.brief + ' ' + context.contract };
  return { turn: { folder, ctx, protocol: study, session, suite: 'pilot' }, generated, lowered };
}

test('generation and proposal checkpoints recover after a crash without spending a second call or lowering twice', async t => {
  const { turn, generated, lowered } = mockTurn(t);
  const final = join(turn.folder, 'attempt.json');
  const before = await runStudyAttempt(turn);
  assert.deepEqual(generated, [{ system: 'system', prompt: 'brief contract', grammar: 'fixed grammar', seed: 17 }]);
  assert.deepEqual(lowered[0], { ...turn.ctx, text: 'ab' });
  assert.equal(before.calls, 1);
  assert.equal(before.input, 47);
  assert.equal(before.output, 2);
  assert.equal(before.metadata.proposal, 'ab');
  assert.equal(before.check.failure.stage, 'lower');
  assert.equal(read(join(turn.folder, 'input.json')).grammar, 'fixed grammar');
  renameSync(final, final + '.snapshot');
  const restored = await runStudyAttempt({ ...turn, recover: true });
  assert.equal(restored.recovered, true);
  assert.equal(restored.input, before.input);
  assert.equal(restored.output, before.output);
  assert.equal(restored.check.failure.stage, 'lower');
  assert.equal(generated.length, 1);
  assert.equal(lowered.length, 1);
  renameSync(final, final + '.copy');
  renameSync(join(turn.folder, 'proposal.json'), join(turn.folder, 'proposal.snapshot'));
  const generatedOnly = await runStudyAttempt({ ...turn, recover: true });
  assert.equal(generatedOnly.recovered, true);
  assert.equal(generatedOnly.input, before.input);
  assert.equal(generated.length, 1);
  assert.equal(lowered.length, 2);
});

test('a stream interrupted during inference counts the original call, preserves raw bytes and never repeats it', async t => {
  const { turn, generated, lowered } = mockTurn(t);
  writeFileSync(join(turn.folder, 'reserved.json'), '{}');
  const stream = join(turn.folder, 'stream.jsonl');
  const partial = JSON.stringify({ text: 'prefix', runtime: { usedInputTokens: 42, usedOutputTokens: 3 } }) + '\n{"text":';
  writeFileSync(stream, partial);
  const answer = await runStudyAttempt({ ...turn, recover: true });
  assert.equal(answer.stop, 'interrupted');
  assert.equal(answer.calls, 1);
  assert.equal(answer.input, 43);
  assert.equal(answer.output, 3);
  assert.equal(answer.incompleteMeter, true);
  assert.equal(answer.text, 'prefix');
  assert.equal(answer.check.passed, false);
  assert.equal(readFileSync(stream, 'utf8'), partial);
  assert.equal(generated.length + lowered.length, 0);
});

test('a committed checker result is retained and an interrupted delivery cannot be silently retried', async t => {
  for (const done of [true, false]) {
    const { turn, generated, lowered } = mockTurn(t);
    const put = (filename, value) => writeFileSync(join(turn.folder, filename), JSON.stringify(value));
    const answer = { calls: 1, seed: 17, text: 'response', input: 42, output: 3, preflightMs: 100,
      metadata: { fixture: true }, plan: { parts: [] } };
    put('generation.json', answer);
    put('proposal.json', answer);
    put('checking.json', { started: 1 });
    if (done) put('check.json', { passed: false, failure: { stage: 'source' }, errors: ['bad source'], checkMs: 25 });
    const restored = await runStudyAttempt({ ...turn, recover: true });
    assert.equal(restored.check.failure.stage, done ? 'source' : 'interrupted');
    if (done) assert.ok(restored.elapsedMs >= 125);
    assert.equal(generated.length + lowered.length, 0);
  }
});

test('resuming a reference catch-up uses a completed journal even if the summary was stale', local, async t => {
  const out = root(t);
  const attempted = [];
  const study = { ...protocol, reference(ctx) {
    attempted.push(ctx.task);
    return protocol.reference(ctx);
  } };
  await ref(out, { maxAttempts: 1 }, study);
  const firstSummary = readFileSync(join(out, 'results.json'));
  await ref(out, { resume: true, maxAttempts: 1 }, study);
  writeFileSync(join(out, 'results.json'), firstSummary);
  const final = await ref(out, { resume: true }, study);
  assert.equal(final.complete, true);
  assert.equal(final.cases.length, limits.pilot.length);
  assert.deepEqual(attempted, limits.pilot);
});

test('an over-budget answer, an empty reservation and a failing prompt are distinct recorded failures', async t => {
  const first = mockTurn(t);
  first.turn.session.answer = async () => ({
    calls: 1, seed: 17, text: 'retained', stop: 'eogToken', input: 42, output: limits.outputTokensPerAttempt + 1,
  });
  const over = await runStudyAttempt(first.turn);
  assert.equal(over.check.failure.stage, 'budget');
  assert.equal(over.text, 'retained');
  assert.equal(first.lowered.length, 0);
  const second = mockTurn(t);
  writeFileSync(join(second.turn.folder, 'reserved.json'), '{}');
  const lost = await runStudyAttempt({ ...second.turn, recover: true });
  assert.equal(lost.check.failure.stage, 'interrupted');
  assert.equal(lost.calls, null);
  assert.equal(lost.input, null);
  assert.equal(lost.output, null);
  assert.equal(second.generated.length, 0);
  const third = mockTurn(t);
  third.turn.protocol.prompt = () => { throw Error('prompt unavailable'); };
  const setup = await runStudyAttempt(third.turn);
  assert.equal(setup.check.failure.stage, 'setup');
  assert.equal(setup.calls, 0);
  assert.equal(third.generated.length, 0);
});

test('each fresh turn can choose an unconstrained grammar and preserves cumulative elapsed time', async t => {
  const { turn, generated } = mockTurn(t);
  turn.ctx.attempt = 2;
  turn.previousMs = 1000;
  const result = await runStudyAttempt(turn);
  assert.equal(generated[0].grammar, undefined);
  assert.equal(result.grammarSha256, null);
  assert.ok(result.elapsedMs >= 1000);
  assert.ok(result.preflightMs >= 1000);
});

test('the two pinned model digests, binding, counters and isolation limits stay aligned with the archived host', () => {
  const src = name => readFileSync(new URL('../benchmarks/authoring/' + name, import.meta.url), 'utf8');
  const pilot = src('pilot.mjs'), study = src('run-study.mjs');
  const core = text => text.slice(text.indexOf('const supported ='), text.indexOf("const binding = '3.22.4';"));
  assert.match(study, /const binding = '3\.22\.4';/);
  assert.equal(core(study), core(pilot));
  for (const marker of [
    'contextSize: limits.context, threads: 2',
    'timeout: limits.checkSeconds * 1000, killSignal:',
    'attempt.input = usedInputTokens + (usedOutputTokens > 0 ? 1 : 0);',
    'attempt.output = usedOutputTokens;',
    'attempt.responseTokens = model.tokenize(attempt.text).length;',
    'temperature: limits.temperature, signal: AbortSignal.timeout(timeout)',
    'maxTokens: limits.outputTokensPerAttempt, topK: limits.topK, topP: limits.topP',
    "gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 2",
    "cwd: folder, shell: false, env: { ...env, RIFFGLASS_RENDER_WORKERS: '1'",
  ]) assert.ok(pilot.includes(marker) && study.includes(marker), marker);
});

test('a reconstructed turn never replaces pre-existing prompt evidence or reserves a duplicate answer', async t => {
  const { turn, generated } = mockTurn(t);
  const input = join(turn.folder, 'input.json');
  writeFileSync(input, '{"prompt":"earlier"}');
  await assert.rejects(runStudyAttempt({ ...turn, recover: true }), /Reconstructed prompt differs/);
  assert.equal(read(input).prompt, 'earlier');
  assert.equal(generated.length, 0);
  assert.equal(existsSync(join(turn.folder, 'reserved.json')), false);
});
