// Each reservation spends a slot. A missing answer is recovered as an
// interruption, never by prompting the model a second time.
import assert from 'node:assert/strict';
import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { hash } from '../../../src/project.mjs';
import { bytes, clean, elapsed, read, save } from '../literal/records.mjs';
import { score } from './protocol.mjs';

export const count = n => Number.isSafeInteger(n) && n >= 0;
const stamp = path => hash(bytes(path));
function paths(root, index) {
  const dir = join(root, 'turn-' + String(index + 1).padStart(2, '0'));
  return { dir, input: join(dir, 'input.json'), stream: join(dir, 'stream.jsonl'),
    answer: join(dir, 'answer.json'), row: join(dir, 'row.json') };
}

function meter({ usedInputTokens, usedOutputTokens }) {
  assert.ok(count(usedInputTokens) && count(usedOutputTokens));
  return { input: usedInputTokens + Number(usedOutputTokens > 0), output: usedOutputTokens };
}

// Ignore only an unterminated final record, keeping the original raw bytes.
// The last reported meter is a lower bound, never an estimate of missing work.
function partial(stream) {
  const result = { stop: 'interrupted', incomplete: true, text: '', calls: null, input: null, output: null };
  if (!existsSync(stream)) return result;
  for (const line of bytes(stream).toString('utf8').split('\n').slice(0, -1)) {
    const event = JSON.parse(line);
    if (event.promptTokens !== undefined) {
      const { promptTokens, wrapper, contextMs } = event;
      assert.ok(count(promptTokens) && count(contextMs) && typeof wrapper === 'string' && result.promptTokens === undefined);
      Object.assign(result, { promptTokens, wrapper, contextMs });
    } else {
      const { text, inferenceMs, runtime } = event;
      assert.ok(typeof text === 'string' && count(inferenceMs) && inferenceMs >= (result.inferenceMs ?? 0));
      result.text += text;
      Object.assign(result, { inferenceMs, runtime, calls: 1, ...meter(runtime) });
    }
  }
  return result;
}

function validate({ answer, wallMs }, input, stream) {
  const seen = partial(stream);
  if (answer.incomplete) {
    assert.equal(wallMs, null);
    if (answer.stop === 'error') {
      assert.equal(typeof answer.error, 'string');
      Object.assign(seen, { stop: 'error', error: answer.error });
    }
    assert.deepEqual(answer, seen);
    return;
  }
  assert.ok(existsSync(stream) && count(wallMs));
  assert.equal(answer.seed, input.seed);
  assert.equal(answer.promptSha256, hash(input.prompt));
  assert.equal(typeof answer.text, 'string');
  assert.equal(typeof answer.stop, 'string');
  for (const field of ['inferenceMs', 'contextMs', 'inferenceCpuMs', 'maxRssKiB', 'responseTokens']) {
    assert.ok(count(answer[field]), 'Invalid ' + field);
  }
  if (answer.firstTextMs !== undefined) assert.ok(count(answer.firstTextMs) && answer.firstTextMs <= answer.inferenceMs);
  assert.ok(answer.calls === 1 || (answer.calls === 0 && ['input_limit', 'error', 'abort'].includes(answer.stop)));
  assert.deepEqual({ input: answer.input, output: answer.output }, meter(answer.runtime));
  if (answer.stop !== 'error') assert.ok(count(answer.promptTokens));
  for (const field of ['promptTokens', 'contextMs', 'wrapper']) {
    if (seen[field] !== undefined) assert.equal(answer[field], seen[field]);
  }
  if (seen.runtime) {
    assert.ok(seen.input <= answer.input && seen.output <= answer.output && seen.inferenceMs <= answer.inferenceMs);
  }
}

// Regenerate feedback and the score from the pinned inputs and raw answer.
// Never use the decision recorded by a previous process as a scoring input.
export function replay(root, index, book) {
  const f = paths(root, index);
  assert.ok(lstatSync(f.dir).isDirectory());
  const { input, started } = read(f.input);
  assert.ok(count(started));
  assert.deepEqual(input, book.inputs[index]);
  const record = read(f.answer);
  validate(record, input, f.stream);
  const { id, arm, kind } = book.schedule[index];
  const evidence = { input: stamp(f.input), stream: existsSync(f.stream) ? stamp(f.stream) : null, answer: stamp(f.answer) };
  return { index, id, arm, kind, evidence, ...record, score: score(book, index, record.answer) };
}

export function verifyRows(root, rows, book) {
  for (const [i, row] of rows.entries()) {
    assert.deepEqual(row, replay(root, i, book));
    assert.deepEqual(read(paths(root, i).row), row);
  }
}

export async function turn(root, index, book, session) {
  const f = paths(root, index), input = book.inputs[index];
  assert.ok(input);
  if (!existsSync(f.dir)) mkdirSync(f.dir, { mode: 0o700 });
  assert.ok(lstatSync(f.dir).isDirectory());
  if (!existsSync(f.answer)) {
    assert.ok(!existsSync(f.row), 'Missing answer for completed turn.');
    let answer, wallMs = null;
    if (existsSync(f.input)) {
      assert.deepEqual(read(f.input).input, input);
      answer = partial(f.stream);
    } else {
      assert.ok(!existsSync(f.stream), 'Missing reservation.');
      save(f.input, { started: Date.now(), input });
      const stream = openSync(f.stream, 'wx', 0o600);
      try {
        const start = performance.now();
        answer = await session.answer(structuredClone(input), event => appendFileSync(stream, JSON.stringify(event) + '\n'));
        wallMs = elapsed(start);
        if (answer.error) answer.error = clean(answer.error);
      } catch (error) {
        answer = { ...partial(f.stream), stop: 'error', error: clean(error) };
      } finally { closeSync(stream); }
    }
    save(f.answer, { answer, wallMs });
  }
  const row = replay(root, index, book);
  if (!existsSync(f.row)) save(f.row, row);
  assert.deepEqual(read(f.row), row);
  return row;
}
