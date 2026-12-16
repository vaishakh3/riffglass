// Append raw runtime events after an exclusive reservation. A reserved slot
// without a complete answer is never generated again, even on a later run.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs, { appendFileSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync,
  renameSync, rmdirSync, unlinkSync } from 'node:fs';
import os, { hostname } from 'node:os';
import { join } from 'node:path';
import { hash } from '../../../src/project.mjs';
import { bytes, clean, elapsed, read, save } from '../literal/records.mjs';
import { score } from './protocol.mjs';

const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
const stamp = path => hash(bytes(path));

function exited(pid) {
  try { process.kill(pid, 0); }
  catch (error) {
    if (error.code === 'ESRCH') return true;
    throw error;
  }
  // A zombie still answers signal zero. Its thread group may still have live workers.
  if (os.platform() !== 'linux') return false;
  const fields = fs.readFileSync(`/proc/${pid}/status`, 'utf8').split('\n')
    .filter(line => /^(State|Tgid|Pid|Threads):/.test(line));
  return fields.length === 4 && fields.includes('State:\tZ (zombie)') && fields.includes('Threads:\t1') &&
    fields.includes(`Tgid:\t${pid}`) && fields.includes(`Pid:\t${pid}`);
}

export function acquire(root, resume) {
  if (!resume) mkdirSync(root, { mode: 0o700 });
  assert.ok(lstatSync(root).isDirectory());
  const lock = join(root, '.running');
  if (resume && existsSync(lock)) {
    const owner = read(lock), { host, pid } = owner;
    assert.ok(host === hostname() && Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff,
      'Cannot establish prior owner.');
    assert.ok(exited(pid), 'Already running.');
    // Two resumers can see the same dead owner. Never archive the winner's new lock.
    const guard = join(root, '.recovering');
    mkdirSync(guard, { mode: 0o700 });
    try {
      assert.ok(exited(pid), 'Already running.');
      assert.deepEqual(read(lock), owner, 'Study owner changed.');
      renameSync(lock, join(root, '.abandoned-' + randomUUID()));
    } finally { rmdirSync(guard); }
  }
  const fd = openSync(lock, 'wx', 0o600);
  try {
    appendFileSync(fd, JSON.stringify({ host: hostname(), pid: process.pid }));
    fsyncSync(fd);
  } finally { closeSync(fd); }
  return () => unlinkSync(lock);
}

function paths(root, index) {
  const dir = join(root, 'turn-' + String(index + 1).padStart(2, '0'));
  return { dir, reserved: join(dir, 'input.json'), stream: join(dir, 'stream.jsonl'),
    answer: join(dir, 'answer.json'), row: join(dir, 'row.json') };
}

// Only complete journal lines are available after a crash. A partial meter
// is a lower bound. Missing observations must not contribute a zero cost.
function interrupted(stream) {
  const answer = { stop: 'interrupted', incomplete: true, text: '', calls: null, input: null, output: null };
  if (existsSync(stream)) {
    for (const line of bytes(stream).toString('utf8').split('\n').slice(0, -1)) {
      const { text = '', ...event } = JSON.parse(line);
      answer.text += text;
      Object.assign(answer, event);
    }
    if (answer.runtime) {
      const { usedInputTokens, usedOutputTokens } = answer.runtime;
      Object.assign(answer, { calls: 1, input: usedInputTokens + Number(usedOutputTokens > 0), output: usedOutputTokens });
    }
  }
  return answer;
}

function validate(answer, input, stream) {
  if (answer.incomplete) {
    const restored = interrupted(stream);
    if (answer.stop === 'error') {
      assert.equal(typeof answer.error, 'string');
      Object.assign(restored, { stop: 'error', error: answer.error });
    }
    assert.deepEqual(answer, restored);
    return;
  }
  assert.equal(answer.seed, input.seed);
  assert.equal(answer.promptSha256, hash(input.prompt));
  assert.equal(typeof answer.text, 'string');
  assert.equal(typeof answer.stop, 'string');
  const { usedInputTokens, usedOutputTokens } = answer.runtime;
  assert.ok(nonnegative(usedInputTokens) && nonnegative(usedOutputTokens));
  assert.equal(answer.input, usedInputTokens + Number(usedOutputTokens > 0));
  assert.equal(answer.output, usedOutputTokens);
  for (const field of ['responseTokens', 'contextMs', 'inferenceMs', 'inferenceCpuMs', 'maxRssKiB']) {
    assert.ok(nonnegative(answer[field]), 'Invalid ' + field);
  }
  if (answer.firstTextMs !== undefined) assert.ok(nonnegative(answer.firstTextMs) && answer.firstTextMs <= answer.inferenceMs);
  assert.ok(answer.calls === 1 || (answer.calls === 0 && ['input_limit', 'error', 'abort'].includes(answer.stop)));
  if (answer.stop !== 'error') assert.ok(nonnegative(answer.promptTokens));
  const observed = interrupted(stream);
  if (observed.promptTokens !== undefined) {
    for (const field of ['promptTokens', 'wrapper', 'contextMs']) assert.equal(answer[field], observed[field]);
  }
  if (observed.runtime) {
    assert.ok(observed.input <= answer.input && observed.output <= answer.output);
    assert.ok(observed.inferenceMs <= answer.inferenceMs);
  }
}

function replay(root, index, book, saved) {
  const { id, target, expect, category } = book.schedule[index], input = book.inputs[index];
  const f = paths(root, index);
  assert.ok(lstatSync(f.dir).isDirectory());
  const record = read(f.reserved);
  assert.ok(nonnegative(record.started));
  assert.deepEqual(record.input, input);
  const { answer, wallMs } = read(f.answer);
  assert.ok(answer.incomplete ? wallMs === null : nonnegative(wallMs));
  assert.ok(answer.incomplete || existsSync(f.stream), 'Missing stream');
  validate(answer, input, f.stream);
  const evidence = { input: stamp(f.reserved), stream: existsSync(f.stream) ? stamp(f.stream) : null, answer: stamp(f.answer) };
  const start = process.hrtime.bigint();
  const outcome = score(book.projects[target], expect, answer);
  const scoreNs = saved ? saved.scoreNs : Number(process.hrtime.bigint() - start);
  assert.ok(nonnegative(scoreNs));
  return { id, target, category, expect, answer, wallMs, scoreNs, evidence, ...outcome };
}

export async function turn(root, index, book, session) {
  const f = paths(root, index), input = book.inputs[index];
  if (!existsSync(f.dir)) mkdirSync(f.dir, { mode: 0o700 });
  assert.ok(lstatSync(f.dir).isDirectory());
  if (!existsSync(f.answer)) {
    assert.ok(!existsSync(f.row), 'Missing recorded answer');
    let answer, wallMs = null;
    if (existsSync(f.reserved)) {
      assert.deepEqual(read(f.reserved).input, input);
      answer = interrupted(f.stream);
    } else {
      assert.ok(!existsSync(f.stream), 'Missing reservation');
      save(f.reserved, { started: Date.now(), input });
      const stream = openSync(f.stream, 'wx', 0o600);
      try {
        const start = performance.now();
        answer = await session.answer(structuredClone(input), event => appendFileSync(stream, JSON.stringify(event) + '\n'));
        wallMs = elapsed(start);
        if (answer.error) answer.error = clean(answer.error);
      } catch (error) {
        answer = { ...interrupted(f.stream), stop: 'error', error: clean(error) };
      } finally { closeSync(stream); }
    }
    // Persist the original completion before parsing or invoking the SDK.
    save(f.answer, { answer, wallMs });
  }
  const row = replay(root, index, book, existsSync(f.row) ? read(f.row) : undefined);
  if (!existsSync(f.row)) save(f.row, row);
  assert.deepEqual(read(f.row), row);
  return row;
}

export function verifyRows(root, rows, book) {
  for (const [index, row] of rows.entries()) {
    const observed = replay(root, index, book, row);
    assert.deepEqual(read(paths(root, index).row), observed);
    assert.deepEqual(row, observed);
  }
}
