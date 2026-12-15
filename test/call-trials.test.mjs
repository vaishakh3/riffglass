import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash } from '../src/project.mjs';
import { cases, grammar, seed, system } from '../benchmarks/authoring/call-trials/cases.mjs';
import { prepare, score } from '../benchmarks/authoring/call-trials/protocol.mjs';
import { replay, turn } from '../benchmarks/authoring/call-trials/journal.mjs';
import { checkModel, freeze, run, summarize, verify } from '../benchmarks/authoring/call-trials/run.mjs';

const book = prepare();
const identity = freeze(book, '1'.repeat(40));
const repair = (index, text, extra) => score(book, index * 2, { text, stop: 'eogToken', calls: 1, ...extra });
const read = path => JSON.parse(readFileSync(path));
function folder(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-call-trials-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return join(root, 'study');
}

test('six frozen pairs differ only by the note, with counterbalanced first arms', () => {
  assert.equal(book.schedule.length, 12);
  assert.equal(identity.limits.attempts, 1);
  assert.equal(identity.limits.seed, 17);
  for (const [i, item] of cases.entries()) {
    const a = 2 * i + i % 2, b = 2 * i + 1 - i % 2;
    const [generic, guided] = [book.schedule[a], book.schedule[b]];
    assert.equal(generic.id, item.id);
    assert.equal(guided.id, item.id);
    assert.equal(generic.arm, 'generic');
    assert.equal(guided.arm, 'guided');
    const suffix = guided.feedback.slice(generic.feedback.length);
    assert.match(suffix, /^\n  .+$/);
    assert.deepEqual(book.inputs[b], { system, grammar, seed, prompt: book.inputs[a].prompt + suffix });
    assert.ok(book.inputs[a].prompt.includes(item.broken));
    assert.ok(!book.inputs[b].prompt.includes(item.after));
    assert.equal(hash(book.inputs[b].prompt), guided.promptSha256);
    assert.equal(repair(i, item.after).status, 'pass');
    assert.equal(repair(i, item.before).status, 'diagnostic');
  }
});

test('compiling wrong repairs lose even if only the motion, id, order or parameter changes', () => {
  const equivalent = ['const rim = cylinder(0.22m, 0.08m, 16)', 'let handle: Mesh = box(0.14m, amount, 0.11m);',
    'const vane = fin(0.64m,0.16m)', 'const Model = merge([shell,roof])',
    'const sign = object3d("flag", Model, point3(0m,0m,0m))', 'const reveal = sceneShot(stage, 1s)'];
  const wrong = ['const rim = cylinder(0.22m, 0.08m, 12)', 'let handle = box(0.14m, 0.48m, 0.11m)',
    'const vane = fin(0.16m,0.64m)', 'const Model = merge([roof,shell])',
    'const sign = object3d("bad", Model, center)', 'const reveal = sceneShot(stage, 2s)'];
  for (const [i, line] of equivalent.entries()) {
    assert.equal(repair(i, line).status, 'pass');
    const result = repair(i, wrong[i]);
    assert.equal(result.compiled, true);
    assert.equal(result.status, 'incorrect');
  }
  assert.deepEqual(repair(4, wrong[4]).differences, ['frames']);
  assert.equal(repair(0, 'const rim = cylinder(0.22m, 0.08m, 3)').code, 'RG302');
  assert.equal(repair(5, 'const reveal = Model.turntable(1s)').status, 'unsupported');
});

test('no line extraction, statement smuggling, leaked files, budget or stop bypass', () => {
  const line = cases[0].after;
  for (const text of ['', ' ', line + '\n', line + ' // done', line + '; const hidden = 1', line + ' '.repeat(145),
    'use "private.rg"', 'pub ' + line, line.replace('rim', 'Rim'), 'é', '~~~' + line + '~~~']) {
    assert.equal(repair(0, text).compiled, false);
  }
  assert.equal(repair(1, cases[1].after.replace('let', 'var')).status, 'invalid');
  assert.equal(repair(1, cases[1].after + '; let x = 1').status, 'invalid');
  for (const bad of [{ stop: 'maxTokens' }, { stop: 'abort' }, { stop: 'input_limit' }, { input: 6001 }, { output: 1201 }]) {
    assert.equal(repair(0, line, bad).status, 'budget');
  }
  assert.equal(repair(0, line, { calls: 0 }).status, 'error');
  assert.equal(repair(0, line, { stop: 'customStopTrigger' }).status, 'error');
});

const first = { promptTokens: 101, wrapper: 'simulated', contextMs: 1 };
const runtime = { usedInputTokens: 100, usedOutputTokens: 11 };
function simulate(input, record, text) {
  record(first);
  record({ text, runtime, inferenceMs: 2 });
  return { ...first, seed, calls: 1, stop: 'eogToken', promptSha256: hash(input.prompt), text,
    input: 101, output: 11, runtime, responseTokens: 10, inferenceMs: 3, inferenceCpuMs: 3, maxRssKiB: 100 };
}

test('offline replay rebuilds all scores and catches raw evidence, report and identity drift', async t => {
  const out = folder(t);
  let calls = 0, closed = 0;
  const session = {
    info: { simulated: true },
    answer(input, record) {
      const row = book.schedule[calls++];
      const item = cases.find(c => c.id === row.id);
      return simulate(input, record, row.arm === 'guided' ? item.after : item.before);
    },
    async close() { closed++; },
  };
  const report = await run(out, book, identity, () => session);
  assert.equal(calls, 12);
  assert.equal(closed, 1);
  assert.equal(report.summary.guided.passed, 6);
  assert.equal(report.summary.generic.passed, 0);
  assert.equal(report.summary.all.observedInput, 1212);
  assert.equal(report.summary.all.observedOutput, 132);
  assert.deepEqual(report.summary.pairs.guidedOnly, cases.map(c => c.id));
  assert.deepEqual(verify(out, book, identity), report);
  const forbidden = () => assert.fail('No reload for a completed study');
  assert.deepEqual(await run(out, book, identity, forbidden, { resume: true }), report);
  await assert.rejects(run(out, book, { ...identity, revision: '2'.repeat(40) }, forbidden, { resume: true }));
  assert.throws(() => checkModel({ sha256: '3'.repeat(64) }));
  for (const [name, alter] of [
    ['input.json', value => { value.input.prompt += 'x'; }],
    ['answer.json', value => { value.answer.runtime.usedOutputTokens++; }],
    ['answer.json', value => { value.answer.text = cases[0].after; }],
    ['row.json', value => { value.score.status = 'pass'; }],
  ]) {
    const path = join(out, 'turn-01', name), original = readFileSync(path), value = read(path);
    alter(value);
    writeFileSync(path, JSON.stringify(value));
    assert.throws(() => verify(out, book, identity));
    writeFileSync(path, original);
  }
  const stream = join(out, 'turn-01', 'stream.jsonl'), original = readFileSync(stream);
  writeFileSync(stream, original.toString().replace('radius', 'height'));
  assert.throws(() => verify(out, book, identity));
  writeFileSync(stream, original);
  const file = join(out, 'results.json'), saved = read(file);
  saved.summary.guided.passed--;
  writeFileSync(file, JSON.stringify(saved));
  assert.throws(() => verify(out, book, identity), /Report hash mismatch/);
});

test('reservations consume slots across crashes and stream failures, preserving unknown usage', async t => {
  const out = folder(t);
  mkdirSync(out);
  let calls = 0;
  const session = { answer(input, record) {
    calls++;
    record(first);
    record({ text: 'partial', runtime, inferenceMs: 2 });
    throw Error('simulated model failure');
  } };
  for (let i = 0; i < 2; i++) {
    const dir = join(out, 'turn-0' + (i + 1));
    mkdirSync(dir);
    writeFileSync(join(dir, 'input.json'), JSON.stringify({ input: book.inputs[i], started: 0 }));
    if (i) writeFileSync(join(dir, 'stream.jsonl'), JSON.stringify(first) + '\n' +
      JSON.stringify({ text: 'prefix', runtime, inferenceMs: 2 }) + '\n{"text":"cut');
  }
  const rows = [];
  for (let i = 0; i < 3; i++) {
    rows.push(await turn(out, i, book, session));
    assert.deepEqual(await turn(out, i, book, session), rows[i]);
    assert.deepEqual(replay(out, i, book), rows[i]);
  }
  assert.equal(calls, 1);
  assert.equal(rows[0].answer.input, null);
  assert.equal(rows[1].answer.text, 'prefix');
  assert.equal(rows[2].answer.error, 'simulated model failure');
  const { all, pairs } = summarize(book, rows);
  assert.equal(all.scheduled, 12);
  assert.equal(all.unknownCalls, 1);
  assert.equal(all.observedCalls, 2);
  assert.equal(all.lowerBound, true);
  assert.deepEqual(all.statuses, { interrupted: 2, error: 1 });
  assert.deepEqual(pairs.neither, ['dial']);
  assert.equal(pairs.pending.length, 5);
});

test('startup failure preserves an incomplete report, releases the lock and permits resume', async t => {
  const out = folder(t);
  await assert.rejects(run(out, book, identity, async () => { throw Error('startup failure'); }), /startup failure/);
  assert.equal(existsSync(join(out, '.running')), false);
  assert.throws(() => verify(out, book, identity), /Incomplete study/);
  let calls = 0;
  const report = await run(out, book, identity, () => ({
    info: { simulated: true },
    answer(input, record) { calls++; return simulate(input, record, ''); },
    async close() {},
  }), { resume: true });
  assert.equal(calls, 12);
  assert.equal(report.sessions[0].error, 'startup failure');
  assert.equal(report.sessions.length, 2);
  assert.equal(report.summary.all.passed, 0);
  assert.equal(report.summary.pairs.neither.length, 6);
});
