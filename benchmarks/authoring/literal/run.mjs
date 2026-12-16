// Trusted local CPU model only. The only dynamic import is the pinned
// inference binding from run-study.mjs. A user-supplied module is never loaded.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync,
  renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { arch, availableParallelism, cpus, hostname, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { bindingFor, inference } from '../run-study.mjs';
import { hash } from './asset.mjs';
import { decision } from './protocol.mjs';
import { bytes, catalog, clean, elapsed, inputFor, json, limits, manifest, parents, read, save, snapshot } from './records.mjs';

function acquire(root, resume) {
  if (!resume) mkdirSync(root, { mode: 0o700 });
  assert.ok(lstatSync(root).isDirectory());
  const file = join(root, '.running');
  if (resume && existsSync(file)) {
    const { host, pid } = read(file);
    assert.ok(host === hostname() && Number.isSafeInteger(pid) && pid > 0, 'Unknown study owner.');
    try {
      process.kill(pid, 0);
      throw Error('The study is already running.');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
    renameSync(file, join(root, '.abandoned-' + randomUUID()));
  }
  writeFileSync(file, json({ host: hostname(), pid: process.pid }), { flag: 'wx', mode: 0o600 });
  return () => unlinkSync(file);
}

// Restore only complete events. Never spend a second generation when an
// earlier process might already have consumed the call or reached a stop.
function partial(path) {
  const answer = { stop: 'interrupted', text: '', calls: null, input: null, output: null, incomplete: true };
  if (existsSync(path)) {
    for (const line of bytes(path).toString().split('\n').slice(0, -1)) {
      const { text = '', ...event } = JSON.parse(line);
      answer.text += text;
      Object.assign(answer, event);
    }
    if (answer.runtime) {
      const { usedInputTokens, usedOutputTokens } = answer.runtime;
      Object.assign(answer, { calls: 1, input: usedInputTokens + (usedOutputTokens > 0 ? 1 : 0), output: usedOutputTokens });
    }
  }
  return answer;
}

export function classify(answer) {
  if (answer.stop === 'interrupted') return { status: 'interrupted' };
  if (['abort', 'input_limit', 'maxTokens'].includes(answer.stop) ||
      answer.input > limits.inputTokensPerAttempt || answer.output > limits.outputTokensPerAttempt) return { status: 'budget' };
  if (!['eogToken', 'stopGenerationTrigger'].includes(answer.stop)) return { status: 'error' };
  if (answer.calls !== 1 || answer.incomplete || !answer.text) return { status: 'invalid', reason: 'No answer.' };
  return decision(answer.text);
}

export function filesAt(root, index) {
  const folder = join(root, 'turn-' + String(index + 1).padStart(2, '0'));
  const file = name => join(folder, name);
  return { folder, input: file('input.json'), started: file('reserved.json'), stream: file('stream.jsonl'),
    generation: file('generation.json'), turn: file('turn.json') };
}

// A crash can leave a durable generation but no turn receipt. Compare the
// two independent records before sealing either a fresh or a recovered
// answer. The registered Qwen wrapper emits raw JSON without trimming.
function checkStream(path, answer) {
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes(path));
  if (!raw && answer.stop === 'error' && !answer.calls && !answer.text) return;
  assert.ok(raw.endsWith('\n'), 'Incomplete stream');
  const [header, ...events] = raw.slice(0, -1).split('\n').map(s => JSON.parse(s));
  const { contextMs, promptTokens, wrapper } = answer;
  assert.deepEqual(header, { contextMs, promptTokens, wrapper }, 'Mismatch with stream header');
  const count = n => Number.isSafeInteger(n) && n >= 0;
  assert.ok(count(contextMs) && count(promptTokens) && typeof wrapper === 'string', 'Invalid stream header');
  let input = 0, output = 0, elapsed = 0;
  for (const { text, inferenceMs, runtime } of events) {
    const { usedInputTokens: nextIn, usedOutputTokens: nextOut } = runtime;
    assert.ok(typeof text === 'string' && count(inferenceMs) && elapsed <= inferenceMs &&
      inferenceMs <= answer.inferenceMs && count(nextIn) && count(nextOut) &&
      input <= nextIn && nextIn <= answer.runtime.usedInputTokens &&
      output <= nextOut && nextOut <= answer.runtime.usedOutputTokens, 'Invalid stream counters');
    input = nextIn;
    output = nextOut;
    elapsed = inferenceMs;
  }
  assert.equal(events.map(e => e.text).join(''), answer.text, 'Generation differs from stream text');
  if (answer.stop === 'input_limit') assert.ok(!events.length && !answer.calls, 'Unexpected stream after input limit');
  // A timeout may follow unstreamed work. For a normal non-empty response,
  // the last emitted token meter must match the recorded final counters.
  if (events.length && ['eogToken', 'stopGenerationTrigger'].includes(answer.stop)) {
    assert.deepEqual(events.at(-1).runtime, answer.runtime, 'Mismatched final stream counters');
  }
}

export function verifyTurn(root, index, input) {
  const f = filesAt(root, index);
  assert.deepEqual(read(f.input), input);
  const answer = read(f.generation);
  assert.equal(answer.seed, input.seed);
  if (answer.runtime) {
    const { usedInputTokens, usedOutputTokens } = answer.runtime;
    assert.equal(answer.input, usedInputTokens + (usedOutputTokens > 0 ? 1 : 0));
    assert.equal(answer.output, usedOutputTokens);
  }
  assert.equal(read(f.started).seed, input.seed);
  if (!answer.incomplete) {
    assert.ok(Number.isSafeInteger(answer.wallMs) && answer.wallMs >= 0);
    const generation = answer.stop !== 'input_limit';
    if (generation && answer.stop !== 'error') assert.equal(answer.calls, 1);
    for (const k of ['input', 'output', 'calls']) assert.ok(Number.isSafeInteger(answer[k]) && answer[k] >= 0);
    assert.ok(answer.calls <= 1 && (!generation || answer.runtime));
    checkStream(f.stream, answer);
  }
  const evidence = {};
  for (const name of ['input', 'started', 'stream', 'generation']) {
    if (name !== 'stream' || existsSync(f.stream)) evidence[name] = hash(bytes(f[name]));
  }
  return { index, answer, decision: classify(answer), evidence };
}

// The session dependency is injected only for local unit tests. The CLI
// provides the verified binding and spends at most one generation per slot.
export async function turn(root, index, input, session) {
  const f = filesAt(root, index);
  if (!existsSync(f.folder)) mkdirSync(f.folder, { mode: 0o700 });
  assert.ok(lstatSync(f.folder).isDirectory());
  if (!existsSync(f.input)) {
    assert.ok(!existsSync(f.started) && !existsSync(f.generation) && !existsSync(f.turn));
    save(f.input, input);
  }
  assert.deepEqual(read(f.input), input);
  if (!existsSync(f.generation)) {
    assert.ok(!existsSync(f.turn), 'Missing generation for a recorded turn.');
    let answer;
    const start = performance.now();
    if (existsSync(f.started)) {
      answer = partial(f.stream);
    } else {
      assert.ok(!existsSync(f.turn) && !existsSync(f.stream));
      save(f.started, { time: Date.now(), seed: input.seed });
      const fd = openSync(f.stream, 'wx', 0o600);
      try {
        answer = await session.answer(input, event => appendFileSync(fd, JSON.stringify(event) + '\n'));
      } catch (error) {
        answer = { ...partial(f.stream), stop: 'error', error: clean(error) };
      } finally {
        closeSync(fd);
      }
    }
    if (answer.error) answer.error = clean(answer.error);
    save(f.generation, { ...answer, seed: input.seed, wallMs: answer.incomplete ? null : elapsed(start) });
  }
  const result = verifyTurn(root, index, input);
  if (!existsSync(f.turn)) save(f.turn, result);
  assert.deepEqual(read(f.turn), result);
  return result;
}

export function checkedResults(root, expected, book) {
  const report = read(join(root, 'results.json'));
  assert.deepEqual(read(join(root, 'manifest.json')), expected);
  assert.deepEqual(report.identity, expected);
  assert.ok(report.turns.length <= expected.schedule.length);
  for (const [i, item] of report.turns.entries()) {
    const input = inputFor(expected.schedule[i], book.requests);
    assert.deepEqual(verifyTurn(root, i, input), item);
    assert.deepEqual(read(filesAt(root, i).turn), item);
  }
  if (report.complete) assert.equal(report.turns.length, expected.schedule.length);
  return report;
}

async function run(options) {
  for (const key of ['weights', 'tools', 'parents', 'out']) assert.ok(options[key], 'Missing --' + key);
  const root = resolve(options.out);
  const started = performance.now(), freeze = snapshot(options.revision);
  const parent = parents(resolve(options.parents), freeze);
  const book = catalog(), binding = await bindingFor(options);
  const identity = manifest(binding.model, parent.digest, freeze, book);
  const release = acquire(root, options.resume);
  let session;
  try {
    const path = join(root, 'results.json'), manifestPath = join(root, 'manifest.json');
    if (!options.resume) save(manifestPath, identity);
    assert.deepEqual(read(manifestPath), identity);
    const report = existsSync(path) ? checkedResults(root, identity, book) :
      { identity, complete: false, turns: [], sessions: [] };
    if (report.complete) return;
    const machine = { platform: platform(), arch: arch(), cpu: cpus()[0].model, available: availableParallelism() };
    const current = { from: report.turns.length, machine, started: Date.now(), preflightMs: elapsed(started) };
    report.sessions.push(current);
    const publish = () => {
      current.to = report.turns.length;
      current.wallMs = elapsed(started);
      save(path, report, true);
    };
    publish();
    const beforeLoad = performance.now();
    session = await inference(binding, options.weights);
    current.runtime = session.info;
    current.startupMs = elapsed(beforeLoad);
    publish();
    for (let i = report.turns.length; i < identity.schedule.length; i++) {
      const row = identity.schedule[i], input = inputFor(row, book.requests);
      const item = await turn(root, i, input, session);
      report.turns.push(item);
      if (i === current.from) current.firstTurnMs = elapsed(started);
      publish();
      console.log(i + 1, row.task, row.arm, item.decision.status);
    }
    await session.close();
    session = null;
    report.complete = true;
    publish();
  } finally {
    try { await session?.close(); } finally { release(); }
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: { parents: string, weights: string, tools: string, out: string,
    revision: string, resume: { type: 'boolean' } } });
  await run(values);
}
