// Import-only. The trusted study module calls runStudy(protocol, options).
// No CLI module paths, generated JS, plugins, shell commands or network setup.
// options = { suite: 'pilot'|'holdout'|'transfer', out, tools, weights, revision?, load?,
//   reference?: boolean, resume?: boolean, tasks?: string[], seeds?: number[],
//   maxAttempts?: number }. maxAttempts pauses after this many new turns.
// tools is a TRUSTED npm installation of the fixed local binding, as in pilot.
// protocol = { id, files: [repo-relative paths], metadata?, prompt(ctx),
//   modes: [{ id, system, grammar?: string|fn(ctx), lower(ctx) }, ...],
//   reference?(ctx) }. List every external protocol source in files.
// ctx = { task, brief, contract, track, variant?, mode, seed, attempt,
//   previous?, parent?, parentBrief?, text? }. Only lower gets text.
// previous and parent expose { text, plan, metadata, check: { errors, failure? } }.
// lower/reference return { plan, metadata? }. For an unavailable proposal
// use { plan: null, metadata: { reason, ... } }. Keep metadata JSON-safe.
// ctx omits the checker registry and privileged task constraints.
//
// Exercise without a model from the repository root (Node 22+):
//   node --test --test-concurrency=1 test/authoring-study*.test.mjs
// In your trusted module, using a static import and a locally defined protocol:
//   import { runStudy } from './run-study.mjs';
//   const options = { suite: 'pilot', out: '/tmp/study-a', seeds: [17],
//     tools: '/path/to/trusted/npm-project', weights: '/path/to/verified.gguf' };
//   await runStudy(protocol, { ...options, maxAttempts: 1 });
//   await runStudy(protocol, { ...options, resume: true });
//   await runStudy(protocol, { ...options, reference: true, out: '/tmp/study-r' });
// Choose new output directories for each model, suite and reference arm.
// From the same trusted checkout, inspect a local result without importing it:
//   node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1])).schedule)' /tmp/study-a/manifest.json
// To resume, retain the entire local folder and the original pinned revision.
// All protocol files, dependency versions, model digest, mode definitions,
// task selection and seeds must match manifest.json. Each completed turn
// keeps its own evidence in attempt.json. results.json is the current summary.
// Resume once per folder. A dead process on this host may leave .running,
// which we archive on resume. Never mix in another run or edit the files.
// Interrupted token streams are lower bounds. Never count unknown data as 0.
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync, closeSync, createReadStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync,
  realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, cpus, platform, release, arch, totalmem, hostname } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hash, json, version } from '../../src/project.mjs';
import { briefs } from './judge.mjs';

const limits = briefs.trials;
const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, '../..');
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: project, encoding: 'utf8' }).trim();
const elapsed = t => Math.round(performance.now() - t);
const supported = new Map([
  ['cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046', 'Qwen2.5-Coder-1.5B-Instruct'],
  ['509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c', 'Qwen2.5-Coder-7B-Instruct'],
]);
const binding = '3.22.4';
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const snapshot = value => JSON.parse(json(value));
const read = path => {
  assert.ok(lstatSync(path).isFile(), 'Expected a regular study file.');
  return JSON.parse(readFileSync(path, 'utf8'));
};

// A crash leaves either the complete old or the complete new JSON file.
// Only results.json is a mutable summary. Journals are never overwritten.
function save(path, value, replace = false) {
  assert.ok(replace || !existsSync(path), 'Refusing to replace existing evidence.');
  const temp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, json(value), { flag: 'wx', mode: 0o600, flush: true });
  renameSync(temp, path);
}

function acquire(out, resume) {
  if (!resume) mkdirSync(out, { mode: 0o700 });
  assert.ok(lstatSync(out).isDirectory(), 'Use a local study directory, without symlinks.');
  const lock = join(out, '.running');
  if (resume && existsSync(lock)) {
    const { host, pid } = read(lock);
    assert.ok(host === hostname() && Number.isInteger(pid) && pid > 0, 'Unrecognized study owner.');
    try {
      process.kill(pid, 0); // Existence probe only.
      throw Error('Study is already running.');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      renameSync(lock, join(out, '.abandoned-' + randomUUID()));
    }
  }
  writeFileSync(lock, json({ host: hostname(), pid: process.pid }), { flag: 'wx', mode: 0o600, flush: true });
  return () => unlinkSync(lock);
}

// Keep every path choice on this allowlist, including direct attempt calls.
function suiteDirectory(suite) {
  assert.ok(['pilot', 'holdout', 'transfer'].includes(suite), 'Unknown suite.');
  return suite === 'pilot' ? '' : suite;
}

// The declared order is canonical. A filter cannot reorder tasks, drop a
// required parent, invent seeds or bypass counterbalancing across restarts.
export function studySchedule(protocol, config) {
  const dir = suiteDirectory(config.suite);
  const catalog = dir ? read(join(here, dir, 'briefs.json')) : briefs;
  const all = new Map();
  for (const track of ['simple', 'revisions', 'open']) {
    for (const { id, brief, variant, parent } of catalog[track] ?? []) {
      if (config.suite === 'pilot' && !limits.pilot.includes(id)) continue;
      assert.ok(identifier.test(id) && !all.has(id), 'Invalid study task ID.');
      all.set(id, { task: id, brief, variant, track, parent });
    }
  }
  const subset = (requested, available) => {
    if (requested === undefined) return available;
    assert.ok(Array.isArray(requested) && requested.length &&
      new Set(requested).size === requested.length && requested.every(x => available.includes(x)), 'Invalid study filter.');
    return available.filter(x => requested.includes(x));
  };
  const tasks = subset(config.tasks, [...all.keys()]);
  const seeds = subset(config.seeds, limits.seeds);
  const ids = config.reference ? ['reference'] : protocol.modes.map(m => m.id);
  if (!config.reference) assert.ok(ids.length === 2 && new Set(ids).size === 2 &&
    ids.every(id => typeof id === 'string' && identifier.test(id) && id !== 'reference'), 'Register two distinct modes.');
  const cases = [];
  let block = 0;
  for (const task of tasks) {
    const row = all.get(task);
    assert.ok(!row.parent || tasks.includes(row.parent), 'Select each revision and its parent.');
    for (const seed of seeds) {
      for (const mode of (block++ % 2 ? ids.toReversed() : ids)) {
        cases.push({ ...row, mode, seed, parentBrief: all.get(row.parent)?.brief });
      }
    }
  }
  return cases;
}

// For other trusted local studies. Keep the native binding and both model
// checks in one place. Never take the tools directory from model output.
export async function bindingFor({ weights, tools }) {
  assert.ok(weights && tools, 'Pass a trusted local npm directory and GGUF path.');
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(weights)) digest.update(bytes);
  const sha256 = digest.digest('hex'), name = supported.get(sha256);
  assert.ok(name, 'Unexpected model bytes.');
  const local = createRequire(resolve(tools, 'package.json'));
  const enginePath = local.resolve('node-llama-cpp');
  const pkg = read(resolve(dirname(enginePath), '../package.json'));
  assert.equal(pkg.name, 'node-llama-cpp');
  assert.equal(pkg.version, binding);
  return {
    enginePath,
    model: { name, quantization: 'Q4_K_M', sha256, engine: pkg.name, binding,
      threads: 2, gpuLayers: 0, freshContext: true, parallelRequests: 1, billedCost: null, cachedTokens: null },
  };
}

// Offline provenance inspection requires neither a model nor a media tool.
export function studySources(suite) {
  const dir = suiteDirectory(suite);
  const sources = ['briefs.json', 'judge.mjs', 'measure-process.mjs', 'pilot.mjs', 'run-study.mjs'];
  if (dir) sources.push(`${dir}/briefs.json`, `${dir}/judge.mjs`, `${dir}/geometry.mjs`, `${dir}/evidence.mjs`);
  // Transfer imports the frozen signature and readback code from v1.
  if (dir === 'transfer') sources.push('holdout/evidence.mjs', 'holdout/geometry.mjs');
  return sources.map(f => 'benchmarks/authoring/' + f);
}

function manifest(protocol, config, schedule, model) {
  const revision = config.revision ?? run('git', 'rev-parse', 'HEAD');
  assert.match(revision, /^[a-f0-9]{40}$/);
  assert.ok(typeof protocol.id === 'string' && protocol.id.length && Array.isArray(protocol.files) && protocol.files.length,
    'Declare the protocol identifier and source files.');
  const files = [...studySources(config.suite), ...protocol.files];
  const provenance = Object.fromEntries(files.map(f => {
    const path = realpathSync(resolve(project, f));
    assert.ok(path.startsWith(realpathSync(project) + sep), 'Protocol files must be within the checkout.');
    return [f, hash(readFileSync(path))];
  }));
  const lock = read(join(project, 'package-lock.json'));
  const dep = name => lock.packages['node_modules/' + name].version;
  const modes = config.reference ? [] : protocol.modes;
  const fingerprint = fn => hash(Function.prototype.toString.call(fn));
  const arms = modes.map(({ id, system, grammar, lower }) => {
    assert.equal(typeof system, 'string');
    return { id, system, grammar: typeof grammar === 'function' ? { functionSha256: fingerprint(grammar) } : grammar,
      lowerSha256: fingerprint(lower) };
  });
  return snapshot({
    schema: 'riffglass.study/1', revision, suite: config.suite, reference: Boolean(config.reference),
    protocol: { id: protocol.id, metadata: protocol.metadata, arms,
      functionSha256: fingerprint(config.reference ? protocol.reference : protocol.prompt) },
    files: provenance, model, versions: { node: process.version, riffglass: version,
      ffmpeg: run('ffmpeg', '-version').split('\n')[0], ffprobe: run('ffprobe', '-version').split('\n')[0],
      three: dep('three'), validator: dep('gltf-validator'), lockSha256: hash(readFileSync(join(project, 'package-lock.json'))) },
    limits, renderer: { name: 'software', spatial: 1, temporal: 1, workers: 1, size: limits.size },
    schedule: schedule.map(({ task, track, mode, seed }) => ({ task, track, mode, seed })),
    humanRepairs: 0, liveVision: false,
  });
}

function check(request, folder, suite) {
  const log = join(folder, 'timing.jsonl');
  const env = Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMPDIR', 'TMP'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  const args = ['--max-old-space-size=' + limits.checkerHeapMiB, '--import',
    pathToFileURL(join(here, 'measure-process.mjs')).href, join(here, suiteDirectory(suite), 'judge.mjs'), 'project'];
  const start = performance.now(), requestedAt = Date.now();
  const result = spawnSync(process.execPath, args, {
    cwd: folder, shell: false, env: { ...env, RIFFGLASS_RENDER_WORKERS: '1', RIFFGLASS_BENCH_LOG: log },
    timeout: limits.checkSeconds * 1000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
    input: JSON.stringify({ ...request, requestedAt }), encoding: 'utf8',
  });
  const checkMs = elapsed(start);
  if (result.status !== 0) {
    const reason = result.error?.code === 'ETIMEDOUT' ? 'time limit' : (result.signal ?? 'process failure');
    return { passed: false, checkMs, errors: ['Isolated checker stopped at its ' + reason + '.'], failure: { stage: 'process', reason } };
  }
  if (!result.stdout) throw Error('Checker returned no result.');
  const checked = JSON.parse(result.stdout);
  const meters = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const encoder = meters.find(r => r.name === 'ffmpeg');
  if (encoder) checked.ms.ffmpeg = Math.round(encoder.elapsedMs);
  const worker = meters.find(r => r.cpuMs !== undefined);
  checked.checkMs = checkMs;
  if (worker) checked.nodeCpuMs = Math.round(worker.cpuMs);
  return checked;
}

// Exported to test metering and time limits against a simulated token stream.
// Production inference always comes from the pinned, verified binding above.
export async function generate(model, LlamaChatSession, prompt, systemPrompt, seed, grammar, record = () => {}) {
  const start = performance.now();
  const context = await model.createContext({ contextSize: limits.context, threads: 2 });
  const sequence = context.getSequence();
  const chat = new LlamaChatSession({ contextSequence: sequence, systemPrompt });
  const attempt = { calls: 0, text: '', seed, promptSha256: hash(prompt), wrapper: chat.chatWrapper.wrapperName,
    contextMs: elapsed(start), input: 0, output: 0 };
  const before = performance.now(), cpu = process.cpuUsage();
  try {
    const { contextText } = chat.chatWrapper.generateContextState({
      chatHistory: [...chat.getChatHistory(), { type: 'user', text: prompt }, { type: 'model', response: [] }],
    });
    attempt.promptTokens = contextText.tokenize(model.tokenizer).length;
    record({ contextMs: attempt.contextMs, promptTokens: attempt.promptTokens, wrapper: attempt.wrapper });
    if (attempt.promptTokens > limits.inputTokensPerAttempt || attempt.promptTokens + limits.outputTokensPerAttempt > limits.context) {
      attempt.stop = 'input_limit';
      return attempt;
    }
    const timeout = Math.max(1, limits.secondsPerAttempt * 1000 - elapsed(start));
    attempt.calls = 1;
    const answer = await chat.promptWithMeta(prompt, {
      seed, grammar, maxTokens: limits.outputTokensPerAttempt, topK: limits.topK, topP: limits.topP,
      temperature: limits.temperature, signal: AbortSignal.timeout(timeout), stopOnAbortSignal: true,
      onTextChunk: text => {
        attempt.firstTextMs ??= elapsed(before);
        attempt.text += text;
        record({ text, inferenceMs: elapsed(before), runtime: sequence.tokenMeter.getState() });
      },
    });
    attempt.text = answer.responseText;
    attempt.stop = answer.stopReason;
    return attempt;
  } catch (error) {
    attempt.stop = ['TimeoutError', 'AbortError'].includes(error.name) ? 'abort' : 'error';
    if (attempt.stop === 'error') attempt.error = String(error.message).slice(0, 500);
    return attempt;
  } finally {
    attempt.inferenceMs = elapsed(before);
    const { user, system } = process.cpuUsage(cpu);
    attempt.inferenceCpuMs = Math.round((user + system) / 1000);
    const { usedInputTokens, usedOutputTokens } = sequence.tokenMeter.getState();
    // The runtime counts the last prompt token under generation because
    // its logits produce the first answer token. Keep both accounting views.
    attempt.runtime = { usedInputTokens, usedOutputTokens };
    attempt.input = usedInputTokens + (usedOutputTokens > 0 ? 1 : 0);
    attempt.output = usedOutputTokens;
    attempt.responseTokens = model.tokenize(attempt.text).length;
    attempt.maxRssKiB = process.resourceUsage().maxRSS;
    chat.dispose();
    await context.dispose();
  }
}

/** Open a verified local binding, run one context per prompt, then close in finally. */
export async function inference(bindingInfo, weights) {
  const start = performance.now();
  const { getLlama, LlamaChatSession } = await import(pathToFileURL(bindingInfo.enginePath));
  const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 2 });
  try {
    const model = await llama.loadModel({ modelPath: resolve(weights), gpuLayers: 0 });
    const grammars = new Map();
    return {
      info: { buildType: llama.buildType, runtime: llama.llamaCppRelease, loadMs: elapsed(start) },
      async answer({ system, grammar, prompt, seed }, record) {
        if (grammar && !grammars.has(grammar)) grammars.set(grammar, await llama.createGrammar({ grammar }));
        return generate(model, LlamaChatSession, prompt, system, seed, grammars.get(grammar), record);
      },
      async close() {
        try { await model.dispose(); } finally { await llama.dispose(); }
      },
    };
  } catch (error) {
    await llama.dispose();
    throw error;
  }
}

const failure = (stage, reason) => ({
  passed: false, errors: [reason], failure: { stage, reason },
});
const message = error => String(error?.message ?? error).slice(0, 500);
const feedback = answer => answer && snapshot({
  text: answer.text, plan: answer.plan, metadata: answer.metadata,
  check: { errors: answer.check.errors, failure: answer.check.failure },
});

// A missing completed generation after a durable reservation consumes the
// turn. Keep all streamed text and last observed token counters. A trailing
// partial JSON line from abrupt termination stays on disk as raw evidence.
function interrupted(log) {
  const partial = { text: '', input: null, output: null, calls: null, stop: 'interrupted', incompleteMeter: true };
  if (existsSync(log)) {
    assert.ok(lstatSync(log).isFile());
    for (const line of readFileSync(log, 'utf8').split('\n').slice(0, -1)) {
      const { text = '', ...stats } = JSON.parse(line);
      Object.assign(partial, stats);
      partial.text += text;
    }
    if (partial.runtime) {
      partial.calls = 1;
      partial.input = partial.runtime.usedInputTokens + (partial.runtime.usedOutputTokens > 0 ? 1 : 0);
      partial.output = partial.runtime.usedOutputTokens;
    }
  }
  return partial;
}

function lower(protocol, mode, ctx, answer) {
  const time = performance.now();
  try {
    const proposal = ctx.mode === 'reference' ? protocol.reference(ctx) : mode.lower({ ...ctx, text: answer.text });
    answer.metadata = snapshot(proposal?.metadata ?? {});
    if (!proposal?.plan) {
      answer.plan = null;
      answer.check = failure('lower', String(answer.metadata.reason || 'No public plan was produced.').slice(0, 500));
    } else {
      answer.plan = snapshot(proposal.plan);
      if (ctx.mode === 'reference') answer.text = JSON.stringify(answer.plan);
    }
  } catch (error) {
    answer.check = failure('lower', message(error));
  } finally {
    answer.lowerMs = elapsed(time);
  }
}

function modelInput(protocol, mode, ctx) {
  const prompt = protocol.prompt(snapshot(ctx));
  const grammar = typeof mode.grammar === 'function' ? mode.grammar(snapshot(ctx)) : mode.grammar;
  assert.equal(typeof prompt, 'string');
  assert.ok(grammar == null || (typeof grammar === 'string' && grammar.length), 'Expected a GBNF string or no grammar.');
  return { system: mode.system, prompt, grammar };
}

// A turn progresses through immutable records in a private attempt folder.
// generation.json is the commit point for a completed call. Never sample
// again after reserving the call, even after a crash or a partial output.
// This low-level operation accepts only a trusted driver. runStudy is the
// entry point that validates the SDK, weights, schedule and study identity.
export async function runStudyAttempt({ folder, ctx, protocol, parent, session, suite, previousMs = 0, recover = false }) {
  const start = performance.now();
  const path = name => join(folder, name);
  const mode = protocol.modes?.find(m => m.id === ctx.mode);
  const reference = ctx.mode === 'reference';
  const stream = path('stream.jsonl');
  const generation = path('generation.json');
  const initial = { seed: ctx.seed, calls: 0, text: '', input: 0, output: 0 };
  let answer;
  if (recover && existsSync(generation)) {
    answer = read(generation);
  } else {
    if (reference) {
      answer = { ...initial, stop: 'reference', inferenceMs: 0 };
    } else if (existsSync(path('reserved.json'))) {
      answer = { ...initial, ...interrupted(stream),
        check: failure('interrupted', 'Earlier process stopped with an unfinished generation.') };
    } else {
      let input;
      try {
        input = modelInput(protocol, mode, ctx);
      } catch (error) {
        answer = { ...initial, stop: 'setup', check: failure('setup', message(error)) };
      }
      if (input) {
        if (recover && existsSync(path('input.json'))) {
          assert.deepEqual(read(path('input.json')), snapshot(input), 'Reconstructed prompt differs from journal.');
        } else save(path('input.json'), input);
        save(path('reserved.json'), { started: Date.now(), seed: ctx.seed });
        const fd = openSync(stream, 'wx', 0o600);
        const record = event => appendFileSync(fd, JSON.stringify(event) + '\n');
        try {
          answer = await session.answer({ ...input, seed: ctx.seed }, record);
          answer.grammarSha256 = input.grammar ? hash(input.grammar) : null;
        } catch (error) {
          answer = { ...initial, ...interrupted(stream), stop: 'error', error: message(error) };
        } finally {
          closeSync(fd);
        }
        if (answer.stop === 'error') answer.check = failure('generation', answer.error);
        else if (['abort', 'input_limit'].includes(answer.stop) ||
                 answer.input > limits.inputTokensPerAttempt || answer.output > limits.outputTokensPerAttempt) {
          answer.check = failure('budget', 'Model generation limit.');
        }
      }
    }
    answer.generationMs = elapsed(start);
    save(generation, answer);
  }

  const afterGeneration = performance.now();
  const proposal = path('proposal.json');
  if (existsSync(proposal)) {
    answer = read(proposal);
  } else {
    if (!answer.check) lower(protocol, mode, snapshot(ctx), answer);
    answer.preflightMs = previousMs + answer.generationMs + elapsed(afterGeneration);
    save(proposal, answer);
  }
  const response = path('response.txt');
  if (!existsSync(response)) {
    const temp = response + '.' + randomUUID() + '.tmp';
    writeFileSync(temp, answer.text, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, response);
  } else assert.ok(lstatSync(response).isFile() && readFileSync(response, 'utf8') === answer.text,
    'Response differs from preserved generation.');
  if (!recover) answer.preflightMs = previousMs + elapsed(start);
  const beforeCheck = performance.now();
  const delivery = path('check.json');
  if (!answer.check) {
    if (existsSync(delivery)) {
      answer.check = read(delivery);
    } else if (existsSync(path('checking.json'))) {
      answer.check = failure('interrupted', 'Earlier checker stopped before returning a complete result.');
    } else {
      assert.ok(!existsSync(path('project')) && !existsSync(path('timing.jsonl')), 'Unexpected earlier checker files.');
      const request = { task: ctx.task, mode: 'plan', text: JSON.stringify(answer.plan), parent: parent?.check };
      save(path('checking.json'), { started: Date.now(), sha256: hash(json(request)) });
      try {
        answer.check = check(request, folder, suite);
      } catch (error) {
        answer.check = failure('process', message(error));
      }
      save(delivery, answer.check);
    }
  }
  answer.elapsedMs = recover ? answer.preflightMs + Math.max(elapsed(beforeCheck), answer.check.checkMs ?? 0) :
    previousMs + elapsed(start);
  if (recover) answer.recovered = true;
  answer.evidence = journalHashes(folder, answer);
  save(path('attempt.json'), answer);
  return answer;
}

function journalHashes(folder, answer) {
  const paths = ['generation.json', 'proposal.json', 'response.txt'];
  for (const name of ['input.json', 'reserved.json', 'stream.jsonl', 'checking.json', 'check.json', 'timing.jsonl']) {
    if (existsSync(join(folder, name))) paths.push(name);
  }
  if (answer.check.passed) paths.push('project/main.rg', 'project/build/model.glb', 'project/build/film.mp4');
  return Object.fromEntries(paths.map(name => {
    const path = join(folder, name);
    assert.ok(lstatSync(path).isFile() && realpathSync(path).startsWith(realpathSync(folder) + sep), 'Invalid evidence file.');
    return [name, hash(readFileSync(path))];
  }));
}

// Check all previously published attempts before making another call. Even
// if results.json lags the journal, a completed turn is never generated twice.
function verifyPast(out, past, expected) {
  if (!past) return;
  for (const key of ['schema', 'reference', 'suite', 'protocol', 'revision', 'schedule', 'versions', 'files', 'limits']) {
    assert.deepEqual(past[key], expected[key], 'Results differ from the frozen manifest.');
  }
  if (past.complete) assert.equal(past.cases.length, expected.schedule.length, 'Incomplete case list.');
  for (const [index, item] of past.cases.entries()) {
    const { task, seed, mode, track } = expected.schedule[index];
    assert.deepEqual([item.task, item.seed, item.mode, item.track], [task, seed, mode, track]);
    if (past.complete && item.status !== 'blocked') {
      assert.ok(item.attempts.length && (expected.reference || item.attempts.length === limits.attempts ||
        finished(item.attempts.at(-1))), 'Missing completed attempts.');
    }
    for (const [i, answer] of item.attempts.entries()) {
      const dir = join(out, [task, mode, seed, i + 1].join('-'));
      assert.ok(lstatSync(dir).isDirectory(), 'Missing attempt directory.');
      assert.deepEqual(read(join(dir, 'attempt.json')), answer, 'Saved attempt differs from report.');
      assert.deepEqual(journalHashes(dir, answer), answer.evidence, 'Study evidence changed.');
    }
  }
}

const finished = answer => answer.check.passed ||
  ['budget', 'interrupted', 'generation', 'setup'].includes(answer.check.failure?.stage);

export async function runStudy(protocol, options) {
  const config = { ...options };
  assert.ok(config.out, 'Choose a local study folder.');
  const out = resolve(config.out), resumable = config.resume === true;
  const reference = config.reference === true;
  assert.ok(config.reference === undefined || typeof config.reference === 'boolean');
  let remaining = config.maxAttempts ?? Infinity;
  assert.ok(remaining === Infinity || (Number.isSafeInteger(remaining) && remaining > 0), 'Invalid pause limit.');
  const schedule = studySchedule(protocol, config);
  const runtime = reference ? null : await bindingFor(config);
  const expected = manifest(protocol, config, schedule, runtime?.model ?? null);
  const releaseLock = acquire(out, resumable);
  const summary = join(out, 'results.json'), identity = join(out, 'manifest.json');
  let session;
  try {
    if (resumable) assert.deepEqual(read(identity), expected, 'Resume requires the identical frozen study and selection.');
    else save(identity, expected);
    const past = resumable && existsSync(summary) ? read(summary) : null;
    verifyPast(out, past, expected);
    if (past?.complete) return past;
    const machine = { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model,
      availableCPUs: availableParallelism(), ram: totalmem(), load: config.load ?? 'Unspecified' };
    const started = performance.now(), visit = { started: Date.now(), machine, resume: resumable };
    const sessions = [...(past?.sessions ?? []), visit];
    const report = { ...expected, machine, sessions, cases: [], complete: false };
    const publish = () => {
      if (!reference) report.model = { ...expected.model, ...sessions.find(s => s.model)?.model };
      visit.elapsedMs = elapsed(started);
      report.elapsedMs = sessions.reduce((total, run) => total + run.elapsedMs, 0);
      save(summary, report, true);
    };

    for (const row of schedule) {
      const { task, track, mode, seed, variant, brief, parentBrief } = row;
      const parent = row.parent && report.cases.find(item =>
        item.task === row.parent && item.mode === mode && item.seed === seed).attempts.find(a => a.check.passed);
      const item = snapshot({ task, track, mode, seed, variant, parent: row.parent, attempts: [] });
      if (row.parent && !parent) {
        item.status = 'blocked';
        item.reason = 'No accepted parent in this method and seed.';
        report.cases.push(item);
        continue;
      }
      for (let attempt = 1; attempt <= (reference ? 1 : limits.attempts); attempt++) {
        const id = [task, mode, seed, attempt].join('-');
        const folder = join(out, id), final = join(folder, 'attempt.json');
        const recover = existsSync(folder);
        if (recover) {
          assert.ok(resumable && lstatSync(folder).isDirectory(), 'Unexpected study attempt folder.');
        }
        if ((!recover || !existsSync(final)) && remaining <= 0) {
          if (item.attempts.length) item.status = 'paused';
          publish();
          return report;
        }
        if (attempt === 1) report.cases.push(item);
        const previous = item.attempts.at(-1);
        let answer;
        if (recover && existsSync(final)) {
          answer = read(final);
          assert.deepEqual(journalHashes(folder, answer), answer.evidence, 'Study evidence changed.');
        } else {
          if (!reference && !session && !existsSync(join(folder, 'reserved.json')) &&
              !existsSync(join(folder, 'generation.json'))) {
            session = await inference(runtime, config.weights);
            visit.model = session.info;
          }
          if (!recover) mkdirSync(folder, { mode: 0o700 });
          remaining--;
          const ctx = snapshot({ task, brief, contract: briefs.contract, track, variant, mode, seed,
            attempt, previous: feedback(previous), parent: feedback(parent), parentBrief });
          // Retain the last summary until a replacement actually exists.
          if (!recover) publish();
          answer = await runStudyAttempt({ folder, ctx, protocol, parent, session, suite: config.suite,
            previousMs: previous?.elapsedMs ?? 0, recover });
        }
        item.attempts.push(answer);
        if (answer.check.evaluated) item.firstSceneMs ??= answer.preflightMs + answer.check.ms.toSceneWithStartup;
        const done = reference || finished(answer) || attempt === limits.attempts;
        if (done) item.status = answer.check.passed ? 'passed' : 'failed';
        if (!recover) publish();
        if (done) break;
      }
    }
    report.complete = true;
    publish();
    return report;
  } finally {
    try { await session?.close(); } finally { releaseLock(); }
  }
}
