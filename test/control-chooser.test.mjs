import assert from 'node:assert/strict';
import fs, { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os, { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash, json } from '../src/project.mjs';
import { generate } from '../benchmarks/authoring/run-study.mjs';
import { freeze, run, verify } from '../benchmarks/authoring/chooser/run.mjs';
import { decision, prepare, score } from '../benchmarks/authoring/chooser/protocol.mjs';
import { summarize } from '../benchmarks/authoring/chooser/summary.mjs';
import { acquire, turn } from '../benchmarks/authoring/chooser/journal.mjs';

// Only the published transfer. No loader, local weights, private input or user config.
const bytes = readFileSync(new URL('../docs/benchmarks/authoring/directions/transfer/requests.json', import.meta.url));
const book = prepare(bytes), pilot = prepare(bytes, { pilot: 5 });
const identity = { ...freeze(pilot, 'a'.repeat(40)), model: { name: 'simulation' } };
const read = file => JSON.parse(readFileSync(file));
const save = (file, item) => writeFileSync(file, json(item));
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rg-chooser-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function key({ target, expect }) {
  return JSON.stringify(expect === null ? null : [book.projects[target].independent.path + '#' + expect.name, expect.value]);
}
function fake(text, input, log, stop = 'eogToken') {
  const context = { contextMs: 2, promptTokens: 31, wrapper: 'simulated' };
  const runtime = { usedInputTokens: 30, usedOutputTokens: 4 };
  log(context);
  log({ text, inferenceMs: 4, runtime });
  return { ...context, text, seed: input.seed, promptSha256: hash(input.prompt),
    calls: 1, stop, input: 31, output: 4, responseTokens: 3, runtime, firstTextMs: 4, inferenceMs: 5,
    inferenceCpuMs: 8, maxRssKiB: 123 };
}
function simulator(outputs) {
  const seen = [];
  return { seen, async start() {
    return { info: { simulated: true }, async close() {}, async answer(input, log) {
      const n = seen.push(input) - 1;
      const text = outputs[n];
      if (typeof text === 'function') return text(input, log);
      return fake(text, input, log);
    } };
  } };
}

test('inputs contain the complete original sheet and request only, with explicit D2-only pilots', () => {
  assert.equal(book.inputs.length, 64);
  assert.equal(new Set(book.inputs.map(input => input.system)).size, 1);
  assert.equal(new Set(book.inputs.map(input => input.grammar)).size, 1);
  for (const [i, input] of book.inputs.entries()) {
    const { request, target } = book.schedule[i], { sheet, sheetRevision } = book.projects[target];
    assert.deepEqual(Object.keys(input).sort(), ['grammar', 'prompt', 'seed', 'system']);
    assert.equal(input.seed, 17);
    assert.deepEqual(JSON.parse(input.prompt), { sheet, request });
    assert.ok(!input.prompt.includes(sheetRevision));
    assert.equal(sheet.rows.length, target === 'Campaign' ? 9 : 7);
  }
  assert.deepEqual(prepare(bytes, { pilot: 3, offset: 5 }).inputs, book.inputs.slice(5, 8));
  assert.throws(() => prepare(Buffer.concat([bytes, Buffer.from('\n')])));
  for (const options of [{ offset: 1 }, { pilot: 0 }, { pilot: 1.5 }, { pilot: 2, offset: 63 }]) {
    assert.throws(() => prepare(bytes, options));
  }
});

test('answer-key plumbing checks every public transfer item against the original graph', () => {
  const rows = book.schedule.map(entry => ({ ...entry, ...score(book.projects[entry.target], entry.expect,
    { calls: 1, stop: 'eogToken', text: key(entry) }) }));
  const { combined, byTarget } = summarize(book.schedule, rows);
  assert.equal(combined.strictEdits, 48);
  assert.equal(combined.correctRefusals, 16);
  assert.equal(combined.wrongOrUnsafe, 0);
  assert.equal(combined.collateral, 0);
  assert.equal(combined.tokensPerStrictEdit, null);
  assert.equal(byTarget.Workshop.strict, 28);
  assert.equal(byTarget.Campaign.strict, 36);
  const edit = rows.find(r => r.response.status === 'proposed');
  const project = book.projects[edit.target];
  const altered = { ...project, propose: () => ({ ...edit.response, offset: edit.response.offset + 1 }) };
  const checked = score(altered, edit.expect, { text: key(edit), calls: 1, stop: 'eogToken' });
  assert.equal(checked.literal, true);
  assert.equal(checked.strict, false);
  assert.deepEqual(checked.checks.errors, ['span']);
});

test('only explicit null earns a refusal, blocked guesses and partial completions stay failed', () => {
  const project = book.projects.Campaign;
  const answer = text => ({ text, calls: 1, stop: 'eogToken' });
  const valid = key(book.schedule.find(r => r.target === 'Campaign' && r.expect));
  const wrong = score(project, null, answer(valid));
  assert.equal(wrong.strict, false);
  assert.equal(wrong.response.status, 'proposed');
  const [id] = JSON.parse(valid);
  for (const text of ['["missing",1]', JSON.stringify([id, {}]), JSON.stringify([id, 1e100]),
    '[1,2]', '{}', '"null"', '', '[1,2,3]', 'null then edit', '["x",1e500]', '["x",null]']) {
    assert.equal(score(project, null, answer(text)).strict, false);
  }
  assert.ok(score(project, null, answer('null')).strict);
  const blocked = score(project, null, answer('["unknown",true]'));
  assert.equal(blocked.response.status, 'declined');
  assert.equal(blocked.literal, false);
  for (const stop of ['input_limit','abort','maxTokens','interrupted','error']) {
    assert.equal(score(project, null, { ...answer('null'), stop }).strict, false);
  }
  assert.equal(decision({ ...answer('null'), calls: 0 }).status, 'invalid');
  assert.equal(decision({ ...answer(valid), output: 1201 }).status, 'budget');
});

test('immutable inputs, strict replay, per-call accounting and one exclusive attempt per slot', async t => {
  const out = join(folder(t), 'run');
  const model = simulator(pilot.schedule.map(key));
  const result = await run(out, pilot, identity, model.start);
  assert.deepEqual(model.seen, pilot.inputs);
  assert.equal(result.complete, true);
  assert.ok(result.pilotProjection);
  assert.deepEqual(verify(out, pilot, identity), result);
  const total = result.summary.combined;
  assert.equal(total.strict, 5);
  assert.equal(total.usage.calls.total, 5);
  assert.equal(total.usage.output.total, 20);
  assert.equal(total.tokensPerStrictEdit, 35);
  assert.equal(total.timings.inferenceMs.p95, 5);
  assert.equal(total.timings.firstTextMs.p50, 4);
  assert.equal(total.maxRssKiB, 123);
  await assert.rejects(run(out, pilot, identity, model.start));
  await run(out, pilot, identity, model.start, { resume: true });
  assert.equal(model.seen.length, 5);
  assert.throws(() => verify(out, pilot, { ...identity, revision: 'b'.repeat(40) }));
  const files = ['results.json','manifest.json','turn-01/row.json','turn-02/input.json',
    'turn-03/stream.jsonl','turn-04/answer.json'];
  for (const file of files) {
    const path = join(out, file), original = readFileSync(path);
    if (file.endsWith('.jsonl')) appendFileSync(path, '{}\n');
    else save(path, { ...read(path), edited: true });
    assert.throws(() => verify(out, pilot, identity), file);
    writeFileSync(path, original);
  }
});

test('a reservation survives interruption and keeps partial tokens without a second generation', async t => {
  const out = folder(t), first = join(out, 'turn-01');
  mkdirSync(first);
  save(join(first, 'input.json'), { started: 12, input: pilot.inputs[0] });
  writeFileSync(join(first, 'stream.jsonl'), '{"text":"nu","runtime":{"usedInputTokens":35,"usedOutputTokens":1}}\n{"text":');
  const item = await turn(out, 0, pilot, { answer: () => assert.fail('No retry') });
  assert.equal(item.answer.text, 'nu');
  assert.equal(item.choice.status, 'interrupted');
  const total = summarize(pilot.schedule, [item]).combined;
  assert.equal(total.usage.input.observed, 36);
  assert.equal(total.usage.input.total, null);
  assert.equal(total.usage.output.observed, 1);
  assert.equal(total.outcomes.unattempted, 4);
  assert.equal(total.tokensPerStrictEdit, null);
  const release = acquire(out, true);
  try { assert.throws(() => acquire(out, true)); } finally { release(); }
});

test('only a confirmed local zombie with no remaining workers permits recovery', t => {
  const out = folder(t), lock = join(out, '.running'), pid = process.pid + 1, host = hostname();
  const zombie = `Name:\tnode\nState:\tZ (zombie)\nTgid:\t${pid}\nPid:\t${pid}\nThreads:\t1\n`;
  let status = () => zombie, platform = 'linux';
  t.mock.method(os, 'platform', () => platform);
  const probe = t.mock.method(process, 'kill', (id, signal) => {
    assert.deepEqual([id, signal], [pid, 0]);
    return true;
  });
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (file !== `/proc/${pid}/status`) return readFileSync(file, ...args);
    return status();
  });
  function refuse(owner, pattern) {
    save(lock, owner);
    assert.throws(() => acquire(out, true), pattern);
    assert.deepEqual(read(lock), owner);
    assert.deepEqual(fs.readdirSync(out), ['.running']);
  }
  for (const invalid of [0, -1, 0.5, '42', 2 ** 31]) refuse({ host, pid: invalid }, /prior owner/);
  refuse({ host: host + '-other', pid }, /prior owner/);
  assert.equal(probe.mock.callCount(), 0);
  const owner = { host, pid };
  probe.mock.mockImplementationOnce(() => { throw Object.assign(Error('Denied'), { code: 'EPERM' }); });
  refuse(owner, /Denied/);
  for (const data of ['', zombie.replace('Z (zombie)', 'R (running)'), zombie + 'State:\tR (running)\n',
    zombie.replace('Threads:\t1', 'Threads:\t2'), zombie.replace(`Pid:\t${pid}`, 'Pid:\t1')]) {
    status = () => data;
    refuse(owner, /Already running/);
  }
  status = () => { throw Object.assign(Error('Unreadable status'), { code: 'ESRCH' }); };
  refuse(owner, /Unreadable status/);
  status = () => zombie;
  platform = 'darwin';
  refuse(owner, /Already running/);
  platform = 'linux';
  status = () => { status = () => zombie.replace('Z (zombie)', 'S (sleeping)'); return zombie; };
  refuse(owner, /Already running/);
  status = () => zombie;
  const release = acquire(out, true);
  assert.deepEqual(read(lock), { host, pid: process.pid });
  release();
  const [archive] = fs.readdirSync(out);
  assert.match(archive, /^\.abandoned-/);
  assert.deepEqual(read(join(out, archive)), owner);
});

test('a competing resume cannot archive the winner after probing the same stale owner', t => {
  const out = folder(t), lock = join(out, '.running'), owner = { host: hostname(), pid: process.pid + 1 };
  save(lock, owner);
  let winner, first = true;
  t.mock.method(process, 'kill', () => {
    if (first) { first = false; winner = acquire(out, true); }
    throw Object.assign(Error('Gone'), { code: 'ESRCH' });
  });
  assert.throws(() => acquire(out, true), /Study owner changed/);
  assert.deepEqual(read(lock), { host: hostname(), pid: process.pid });
  winner();
  assert.equal(fs.readdirSync(out).length, 1);
  save(lock, owner);
  mkdirSync(join(out, '.recovering'));
  assert.throws(() => acquire(out, true), { code: 'EEXIST' });
  assert.deepEqual(read(lock), owner);
});

test('runtime exceptions, invalid answers and SDK rejections stay in the original report', async t => {
  const out = join(folder(t), 'run');
  const bad = simulator([
    () => { throw Error('Model failed'); }, '["missing",4]', 'null', 'not JSON',
    (input, log) => fake('null', input, log, 'maxTokens'),
  ]);
  const report = await run(out, pilot, identity, bad.start);
  const total = report.summary.combined;
  assert.equal(total.strict, 0);
  assert.equal(total.outcomes.budget, 1);
  assert.equal(total.outcomes.invalid, 1);
  assert.equal(total.outcomes.error, 1);
  assert.equal(total.declinedEdits, 1);
  assert.equal(total.attemptedOnNegative, 1);
  assert.equal(total.unsolicitedProposals, 0);
  assert.equal(total.blockedSelections, 1);
  assert.equal(total.usage.input.total, null);
  assert.equal(total.usage.input.observed, 124);
  assert.equal(report.pilotProjection, null);
  assert.deepEqual(verify(out, pilot, identity), report);
  assert.equal(bad.seen.length, 5);
});

test('failed setup keeps all slots and resumes without omitting or replacing a trial', async t => {
  const out = join(folder(t), 'run');
  await assert.rejects(run(out, pilot, identity, async () => { throw Error('Binding unavailable'); }));
  assert.throws(() => verify(out, pilot, identity), /Incomplete/);
  const pending = verify(out, pilot, identity, true);
  assert.equal(pending.summary.combined.outcomes.unattempted, 5);
  assert.equal(pending.summary.combined.usage.calls.total, null);
  assert.equal(pending.sessions[0].error, 'Binding unavailable');
  const model = simulator(pilot.schedule.map(key));
  await assert.rejects(run(out, pilot, { ...identity, model: 'replacement' }, model.start, { resume: true }));
  assert.equal(model.seen.length, 0);
  const done = await run(out, pilot, identity, model.start, { resume: true });
  assert.equal(done.sessions.length, 2);
  assert.equal(done.pilotProjection, null);
  assert.equal(done.summary.combined.strict, 5);
  assert.deepEqual(done, verify(out, pilot, identity));
});

test('real metering helper on a simulated context counts success and input-limit refusal separately', async t => {
  const out = folder(t);
  let length = 6001, calls = 0, closed = 0;
  const model = {
    async createContext() {
      const tokenMeter = { getState: () => ({ usedInputTokens: calls ? 20 : 0, usedOutputTokens: calls ? 1 : 0 }) };
      return { getSequence: () => ({ tokenMeter }), async dispose() { closed++; } };
    },
    tokenize: s => [...s],
  };
  class SimulatedChat {
    constructor() {
      this.chatWrapper = { wrapperName: 'fake', generateContextState: () => ({
        contextText: { tokenize: () => Array(length) },
      }) };
    }
    getChatHistory() { return []; }
    async promptWithMeta(prompt, options) {
      assert.equal(prompt, pilot.inputs[1].prompt);
      assert.equal(options.seed, 17);
      assert.equal(options.grammar, pilot.inputs[1].grammar);
      calls++;
      options.onTextChunk('null');
      return { responseText: 'null', stopReason: 'eogToken' };
    }
    dispose() {}
  }
  const session = { answer: ({ system, prompt, grammar, seed }, log) =>
    generate(model, SimulatedChat, prompt, system, seed, grammar, log) };
  const budget = await turn(out, 0, pilot, session);
  assert.equal(budget.choice.status, 'budget');
  assert.equal(budget.answer.calls, 0);
  length = 21;
  const explicit = await turn(out, 1, pilot, session);
  assert.equal(explicit.answer.input, 21);
  assert.equal(explicit.answer.responseTokens, 4);
  assert.equal(explicit.strict, true);
  assert.equal(calls, 1);
  assert.equal(closed, 2);
});
