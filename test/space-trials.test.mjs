import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash } from '../src/project.mjs';
import { json } from '../benchmarks/authoring/literal/records.mjs';
import { partGrammar } from '../benchmarks/authoring/field-choice.mjs';
import { assets } from '../benchmarks/authoring/space-trials/assets.mjs';
import { collect } from '../benchmarks/authoring/space-trials/cases.mjs';
import { directions, prepare, score } from '../benchmarks/authoring/space-trials/judge.mjs';
import { audit } from '../benchmarks/authoring/space-trials/native.mjs';
import { checkPlan, freeze, manifest, run, verify } from '../benchmarks/authoring/space-trials/run.mjs';
import { summarize } from '../benchmarks/authoring/space-trials/summary.mjs';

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
  function add(request, expected, ...witness) {
    const id = 'synthetic-' + requests.length;
    requests.push({ id, target, request: target + ' ' + request, expected,
      ...(expected ? {} : { witness, reason: 'hidden witness' }) });
  }
  const field = (key, name, value) => ({ part: 'item' + key, field: name, value });
  add('input 25cm Keep sub.glb unchanged.', field('a', size, 0.25));
  add('input 190mm', field('b', size, 0.19));
  add('input 0.06m', field('a', offset, 0.06));
  add('input #2f9551', field('b', 'color', '#2f9551'));
  add('input 22cm Keep sub.glb unchanged.', null, field('b', size, 0.22));
  add('two #ffcc44', null, field('a', 'color', '#ffcc44'), field('b', 'color', '#ffcc44'));
}

const bundle = { models, requests }, bytes = Buffer.from(json(bundle));
const book = await prepare(bytes, hash(bytes));
const protocol = freeze('a'.repeat(40)), identity = manifest(protocol, book);
const answer = choice => ({ text: JSON.stringify(choice), stop: 'eogToken', input: 4, output: 2, calls: 1 });

test('twin inputs change only the model evidence, alternate by target and class, and carry identical grammars', async () => {
  assert.equal(book.schedule.length, 24);
  const seen = new Map();
  for (const [i, row] of requests.entries()) {
    const { request, target, expected } = row;
    const pair = book.schedule.slice(2 * i, 2 * i + 2);
    const [one, two] = pair, key = target + '/' + one.kind;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    assert.deepEqual(pair.map(s => s.arm), n % 2 ? ['spatial', 'source'] : ['source', 'spatial']);
    assert.equal(one.kind, expected ? 'edit' : 'refusal');
    assert.ok(identity.references[target].front.every(r => r.visible >= 8 && r.visible === r.potential));
    assert.deepEqual(one.grammar, two.grammar);
    assert.equal(one.control, two.control);
    assert.deepEqual(one.locks, request.includes('sub.glb') ? ['Sub'] : []);
    const p = book.projects.get(target), { sheetRevision, ...sheet } = p.sheets.part;
    const grammar = partGrammar(sheet);
    for (const [index, slot] of pair.entries()) {
      const { prompt, seed, grammar: chosen } = book.inputs[2 * i + index];
      assert.equal(seed, 17);
      assert.equal(chosen, grammar);
      assert.doesNotMatch(prompt, /synthetic-|hidden witness|sheetRevision|witness|expected/);
      assert.equal(prompt.includes(p.source), slot.arm === 'source');
      assert.equal(prompt.includes('spana'), slot.arm === 'source');
      assert.equal(prompt, [directions, slot.arm === 'source' ? 'main.rg\n' + p.source : 'Parts\n' + JSON.stringify(p.spatial),
        'Sheet\n' + JSON.stringify({ ...sheet, exports: p.files, locks: one.locks }), 'Request\n' + request].join('\n\n'));
      assert.deepEqual(slot.prompt, { bytes: Buffer.byteLength(prompt), sha256: hash(prompt) });
    }
  }
  assert.deepEqual([...seen.values()], [4, 2, 4, 2]);
  assert.equal(identity.protocolSha256, hash(json(protocol)));
  checkPlan(protocol, book, hash(json(identity)));
  assert.throws(() => checkPlan(protocol, book, hash('another plan')), /PLAN_SHA256/);
  await assert.rejects(prepare(bytes, hash('another file')), /digest/);
});

test('a swapped key, computed or duplicate component, hidden dependency or shifted twin invalidates the collection', async () => {
  for (const change of [
    m => { [m.bindings.spana, m.bindings.spanb] = [m.bindings.spanb, m.bindings.spana]; },
    m => { m.source = m.source.replace('0.15m', '0.14m + 0.01m'); },
    m => { m.source = m.source.replace('"itema"', '"itemb"'); },
    m => { m.source += '\nuse "other.rg"'; },
    m => { m.source = m.source.replace('0.15m', '0.16m'); },
    m => { m.source = m.source.replace('-0.2m', '0.2m'); },
    m => { m.source = m.source.replace('const Sub = compb', 'const Sub = compa'); },
    m => { m.source = m.source.replace('min = 0.1m', 'min = 0.11m'); },
  ]) {
    const copy = structuredClone(models);
    change(copy[0]);
    await assert.rejects(assets(copy));
  }
});

test('a lock is explicit in the prose and each negative has a supported witness', async () => {
  for (const change of [
    c => { c[0].request = c[0].request.replace('sub.glb', 'abc.glb'); },
    c => { c[0].request = c[0].request.replace('Keep', 'Preserve'); },
    c => { c[0].request = c[0].request.replace('input', 'itema'); },
    c => { c[4].witness[0].part = 'itema'; },
    c => { c[5].witness[0].part = 'itemb'; },
    c => { c[1].expected.value = 10; },
  ]) {
    const copy = structuredClone(bundle);
    change(copy.requests);
    await assert.rejects(collect(copy));
  }
});

test('exact edits preserve source, preview and affected exports, blocked attempts cannot earn a refusal', async () => {
  for (const [pair, selection, status, blocked] of [
    [0, ['itema', 'width', 'by', '+50mm'], 'pass'], [1, ['itemb', 'width', '19cm'], 'pass'],
    [4, ['itemb', 'width', '22cm'], 'attempted', true], [4, null, 'pass'],
    [5, ['itemb', 'color', '#ffcc44'], 'attempted'], [5, null, 'pass'],
    [0, ['itemb', 'width', '25cm'], 'field', true], [0, ['itema', 'width', '24cm'], 'value'],
    [0, ['itema', 'width', '25'], 'unit'], [0, null, 'declined'],
  ]) {
    const row = await score(book, pair * 2, answer(selection));
    assert.equal(row.status, status);
    assert.equal(Boolean(row.blockedByLock), Boolean(blocked));
    assert.deepEqual(row, await score(book, pair * 2 + 1, answer(selection)));
    if (row.checked) {
      assert.equal(row.checked.affected.length, pair + 1);
      assert.ok(row.checked.preview.pixels.some(Boolean));
    }
  }
});

test('a gain cannot hide an edit loss, new wrong proposal, missed refusal, missing meter or token increase', () => {
  const rows = book.schedule.map(({ id, kind, arm }) => ({ id, kind, arm, score: { completed: true, status: 'pass' },
    answer: { input: arm === 'source' ? 20 : 15, output: 5, calls: 1 } }));
  const totals = () => summarize(book.schedule, rows);
  assert.equal(totals().improvement, false);
  rows[0].score.status = 'invalid';
  assert.equal(totals().improvement, true);
  rows[3].score.status = 'field';
  rows[5].score.status = 'invalid';
  assert.equal(totals().edits.pairs.net, 1);
  assert.equal(totals().improvement, false);
  rows[5].score.status = 'pass';
  rows[2].score.status = 'value';
  rows[2].score.proposal = { status: 'proposed' };
  assert.deepEqual(totals().newAcceptedWrong, ['synthetic-1']);
  assert.equal(totals().improvement, false);
  rows[2].score = { completed: true, status: 'pass' };
  rows[9].score.status = 'attempted';
  assert.equal(totals().improvement, false);
  rows[9].score.status = 'pass';
  assert.equal(totals().improvement, true);
  rows[1].answer.input = null;
  assert.equal(totals().improvement, false);
  rows[1].answer.input = 76;
  assert.equal(totals().improvement, false);
  assert.equal(summarize(book.schedule, rows.slice(0, 1)).edits.pairs.net, null);
});

test('the shared journal replays 24 synthetic reservations and every grammar audit uses its own target', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'rg-space-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'results');
  let count = 0;
  const runbook = await run(out, book, identity, async () => ({
    info: { simulated: true }, close: async () => {},
    async answer(message, record) {
      const i = count++;
      assert.deepEqual(message, book.inputs[i]);
      const text = i === 1 ? '["itema","width","25cm"]' : 'null';
      const input = book.schedule[i].arm === 'source' ? 20 : 15;
      const runtime = { usedInputTokens: input - 1, usedOutputTokens: 4 };
      record({ contextMs: 1, promptTokens: input, wrapper: 'Qwen' });
      record({ text, inferenceMs: 3, runtime });
      return { text, runtime, promptSha256: hash(message.prompt), stop: 'eogToken', calls: 1, input, output: 4,
        inferenceMs: 3, inferenceCpuMs: 2, contextMs: 1, wrapper: 'Qwen', maxRssKiB: 5, responseTokens: 3, promptTokens: input };
    },
  }));
  assert.equal(count, 24);
  assert.deepEqual(await verify(out, book, identity), runbook);
  const summary = runbook.summary;
  assert.ok(summary.improvement);
  assert.equal(summary.source.observedInput, 240);
  assert.equal(summary.spatial.observedInput, 180);
  assert.equal(summary.edits.byTarget.ProbeX.spatial.passed, 1);
  assert.equal(summary.refusals.byTarget.ProbeY.source.passed, 2);
  const parsers = new Map();
  for (const s of book.schedule) {
    const source = book.references.get(s.target).shapeGrammar;
    parsers.set(s.target, { shape: { grammar: s.grammar, source, accepts: () => true } });
  }
  const check = () => audit(book, parsers, runbook, runbook.reportSha256);
  assert.deepEqual(check().mismatches, []);
  parsers.get('ProbeX').shape.accepts = text => text === 'null';
  assert.deepEqual(check().mismatches, [1]);
  runbook.rows[0].answer.text = 'altered';
  assert.throws(check, /Changed report/);
});
