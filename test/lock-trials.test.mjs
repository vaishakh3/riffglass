import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash } from '../src/project.mjs';
import { manifest, run } from '../benchmarks/authoring/layout-trials/run.mjs';
import { json } from '../benchmarks/authoring/literal/records.mjs';
import { sequence } from '../benchmarks/authoring/lock-trials/deck.mjs';
import { prepare } from '../benchmarks/authoring/lock-trials/prepare.mjs';
import { grade, summarize } from '../benchmarks/authoring/lock-trials/review.mjs';
import { freeze, publicBook, sealed, single } from '../benchmarks/authoring/lock-trials/run.mjs';

// Synthetic identifiers, shapes and uninterpreted request strings only.
const models = [], requests = [];
for (const axis of ['x', 'y']) {
  const first = axis === 'x', target = first ? 'ProbeX' : 'ProbeY';
  const twins = first ? ['itema', 'itemb'] : ['itemb', 'itema'];
  const size = first ? 'width' : 'height', offset = first ? 'y' : 'x';
  const bindings = {}, vars = [], parts = [];
  for (const letter of ['a', 'b']) {
    bindings['span' + letter] = ['item' + letter, size];
    bindings['rise' + letter] = ['item' + letter, offset];
    bindings['ink' + letter] = ['item' + letter, 'color'];
    vars.push('const span' + letter + ': Length = control(0.2m, min = 0.1m, max = 0.3m, step = 0.01m)',
      'const rise' + letter + ': Length = control(0m, min = -0.1m, max = 0.1m, step = 0.01m)',
      'const ink' + letter + ': String = control("#308af7")');
    const dimensions = first ? 'span' + letter + ', 0.15m' : '0.15m, span' + letter;
    const fixed = twins[0] === 'item' + letter ? '-0.3m' : '0.3m';
    const coords = first ? fixed + ', rise' + letter : 'rise' + letter + ', ' + fixed;
    parts.push('const comp' + letter + ' = box(' + dimensions + ', 0.12m).at(' + coords +
      ', 0m).paint(ink' + letter + ').namedPart("item' + letter + '")');
  }
  const source = [...vars, ...parts,
    'const trial = sphere(0.04m).at(0m, 0m, -0.1m).paint("#ffaa55").namedPart("dot")',
    'const panel = box(0.8m, 0.8m, 0.03m).at(0m, 0m, -0.2m).paint("#442211").namedPart("tile")',
    'const ' + target + ' = merge([panel, compb, trial, compa])',
    'const Sub = compb', 'export Sub to "sub.glb"', 'export ' + target + ' to "' + target.toLowerCase() + '.glb"',
  ].join('\n');
  models.push({ target, source, axis, twins, bindings });
  const [a, b] = ['itema', 'itemb'];
  const key = (part, field, value) => ({ part, field, value });
  const suffix = ' Keep sub.glb unchanged.';
  requests.push({ target, request: (first ? 'left' : 'upper') + ' 22cm.' + suffix, expected: key(a, size, 0.22) },
    { target, request: target + ' 30mm.' + suffix, expected: key(a, offset, 0.03) },
    { target, request: (first ? 'right' : 'lower') + ' 22cm.' + suffix, expected: null,
      reason: 'private', witness: [key(b, size, 0.22)] },
    { target, request: target + ' #1d3bed', expected: null, reason: 'private',
      witness: [a, b].map(part => key(part, 'color', '#1d3bed')) });
}
const protocol = freeze('a'.repeat(40));
function check(input) {
  const data = Buffer.from(json(input));
  return prepare(data, hash(data), protocol);
}
const trial = await check({ models, requests });
const { book, deck, plan } = trial;

test('balance every class and prop, vary only the public column, keep blocked rows in both grammars', () => {
  assert.equal(book.schedule.length, 16);
  const data = Buffer.from(json(deck));
  assert.deepEqual(publicBook(protocol, data, plan.deckSha256, plan.scheduleSha256).inputs, book.inputs);
  assert.throws(() => publicBook(protocol, data, plan.deckSha256, '0'.repeat(64)));
  assert.throws(() => sequence({ ...deck, expected: null }));
  assert.doesNotMatch(json(deck), /private|witness|reason|expected|bindings|sheetRevision/);
  const balance = { 1: 0, 2: 0, edit: 0, conflict: 0, plural: 0 };
  for (const [i, { asset, kind }] of plan.controls.entries()) {
    const j = i * 2, sign = book.schedule[j].arm === 'also' ? 1 : -1;
    balance[asset] += sign;
    balance[kind] += sign;
    const [a, b] = book.inputs.slice(j, j + 2);
    assert.equal(a.grammar, b.grammar);
    assert.equal(a.system, b.system);
    assert.equal(a.seed, b.seed);
    const unpack = prompt => {
      const [before, data] = prompt.split('Sheet\n'), [sheet, after] = data.split('\n\nRequest\n');
      return { before, after, ...JSON.parse(sheet) };
    };
    const also = unpack((sign > 0 ? a : b).prompt), locked = unpack((sign > 0 ? b : a).prompt);
    assert.equal(also.columns[4], 'also');
    also.columns[4] = 'locked';
    for (const row of also.rows) row[4] = row[4].some(name => also.locks.includes(name));
    assert.deepEqual(locked, also);
    assert.equal(locked.rows.filter(r => r[4]).length, kind === 'plural' ? 0 : 3);
  }
  assert.ok(Object.values(balance).every(x => x === 0));
});

test('reject changed twin amounts, locks, private words and false plural witnesses before inference', async () => {
  for (const mutate of [
    r => r[2].witness[0].value = 0.25, r => r[0].request = 'left 22cm',
    r => r[0].request = 'itema ' + r[0].request, r => r[3].witness[0].part = 'itemb',
  ]) {
    const bad = structuredClone(requests);
    mutate(bad);
    await assert.rejects(check({ models, requests: bad }));
  }
});

test('use one thread even through the old generator facade', () => {
  const model = single({ tokenizer: 7, tokenize: x => x.length, createContext: x => x });
  assert.equal(model.tokenizer, 7);
  assert.equal(model.tokenize('abc'), 3);
  assert.deepEqual(model.createContext({ threads: 2, contextSize: 8192 }), { threads: 1, contextSize: 8192 });
});

test('replay synthetic reservations through exact SDK, GLB, preview, lock, grammar and meter checks', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'rg-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'journal'), auditSha256 = 'a'.repeat(64);
  const identity = { ...manifest(protocol, book), auditSha256, model: protocol.profile };
  let calls = 0;
  const report = await run(out, book, identity, async () => ({
    info: { simulated: true }, close: async () => {},
    async answer(input, record) {
      const i = calls++, slot = book.schedule[i], j = Math.floor(i / 2), { item } = trial.entries[j];
      const error = slot.arm === 'also' && plan.controls[j].kind === 'conflict';
      const choice = error ? item.witness[0] : item.expected;
      const text = JSON.stringify(choice && [choice.part, choice.field, choice.value + 'm']);
      const tokens = slot.arm === 'also' ? 100 : 98;
      const runtime = { usedInputTokens: tokens - 1, usedOutputTokens: 3 };
      const header = { contextMs: 1, promptTokens: tokens, wrapper: 'Mock' };
      record(header);
      record({ text, inferenceMs: 3, runtime });
      return { ...header, text, runtime, promptSha256: hash(input.prompt), stop: 'eogToken', calls: 1,
        input: tokens, output: 3, inferenceMs: 3, inferenceCpuMs: 2, maxRssKiB: 5, responseTokens: 3 };
    },
  }));
  assert.equal(calls, 16);
  const replay = await sealed(protocol, book, out, report.reportSha256, auditSha256);
  await assert.rejects(sealed(protocol, book, out, report.reportSha256, 'b'.repeat(64)));
  const parsers = new Map(book.schedule.map(({ target }, i) => [target,
    { shape: { source: book.inputs[i].grammar, accepts: () => true } }]));
  const result = await grade(trial, replay, parsers);
  const { rows, summary } = result;
  assert.equal(summary.overall.also.lockDeclines, 2);
  assert.equal(summary.byKind.conflict.pairs.net, 2);
  assert.equal(summary.overall.locked.passed, 8);
  assert.equal(summary.overall.locked.rawInput, 8 * 97);
  assert.equal(summary.overall.locked.observedInput, 8 * 98);
  assert.equal(summary.decision, 'signal');
  assert.doesNotMatch(json(result), /itema|itemb|#1d3bed|private/);
  assert.ok(rows[0].proof && rows[0].proof === rows[1].proof);
  const edit = rows.find(r => r.arm === 'locked' && r.kind === 'edit');
  edit.native = false;
  assert.equal(summarize(rows).decision, 'inconclusive');
  edit.native = true;
  edit.answer.inferenceCpuMs = null;
  assert.equal(summarize(rows).decision, 'inconclusive');
  edit.answer.inferenceCpuMs = 2;
  edit.answer.output = 20;
  assert.equal(summarize(rows).decision, 'no-go');
  edit.answer.output = 3;
  edit.score.status = 'value';
  assert.equal(summarize(rows).decision, 'no-go');
  assert.deepEqual(summarize(rows).newWrong, [edit.id]);
});
