import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash } from '../src/project.mjs';
import { checkEdit } from '../benchmarks/authoring/field-trials/assets.mjs';
import { arms, cards, grammar, input, prepare, readRequests, score, seed } from '../benchmarks/authoring/field-trials/protocol.mjs';
import { freeze, manifest, run, verify } from '../benchmarks/authoring/field-trials/run.mjs';
import { summarize } from '../benchmarks/authoring/field-trials/summary.mjs';
import { filesAt } from '../benchmarks/authoring/literal/run.mjs';
import { json, read, save } from '../benchmarks/authoring/literal/records.mjs';

// Arbitrary test values and synthetic strings. No withheld requests or models.
const data = [];
for (const [target, values] of Object.entries({
  Freight: [['drum','radius',0.17], ['inbound','width',0.4], ['outbound','depth',0.25],
    ['signal','x',-0.1], ['drum','z',0.01], ['inbound','color','#5e39c2']],
  Wayfinder: [['foot','radius',0.39], ['quay','width',0.86], ['museum','height',0.2],
    ['garden','x',-0.22], ['alley','z',0.01], ['quay','color','#ac82ae']],
})) {
  for (const [index, row] of [...values, null, null].entries()) {
    const id = target.toLowerCase() + index;
    const key = row ? { expected: { part: row[0], field: row[1], value: row[2] } } : { expected: null, reason: 'private refusal key' };
    data.push({ id, target, request: 'Synthetic request ' + data.length, ...key });
  }
}
const bytes = Buffer.from(JSON.stringify(data));
const book = await prepare(bytes, hash(bytes));
const answer = choice => ({ stop: 'eogToken', calls: 1, input: 20, output: 4, text: JSON.stringify(choice) });
const judge = (index, choice) => score(book, index, answer(choice));

test('identical source and question, actual sheets, no revision or key, balanced six orders per asset', () => {
  assert.equal(book.schedule.length, 48);
  const protocol = freeze('a'.repeat(40));
  assert.equal(manifest(protocol, book).protocolSha256, hash(json(protocol)));
  assert.ok(!grammar.includes('diameter') && !grammar.includes('main.rg'));
  for (const [i, { id, target, arm }] of book.schedule.entries()) {
    const project = book.projects[target], request = data[Math.floor(i / 3)].request;
    const message = book.inputs[i];
    assert.deepEqual(message, input(project, arm, request));
    assert.equal(message.seed, seed);
    assert.equal(message.grammar, grammar);
    assert.ok(message.prompt.includes(project.source) && message.prompt.includes(cards[arm]));
    for (const privateValue of [id, 'private refusal key', 'sheetRevision', 'expected', '#5e39c2']) {
      assert.ok(!message.prompt.includes(privateValue));
    }
  }
  for (const project of Object.values(book.projects)) {
    const { typed, annotated, part } = project.sheets;
    assert.deepEqual(annotated.rows.map(row => row.slice(0, -1)), typed.rows);
    assert.equal(part.rows.length, 11);
    const slots = book.schedule.filter(r => r.target === project.target && r.kind === 'edit');
    const orders = Array.from({ length: 6 }, (_, i) => slots.slice(3 * i, 3 * i + 3).map(r => r.arm));
    assert.equal(new Set(orders.map(o => o.join(','))).size, 6);
    for (const order of orders) assert.deepEqual(order.toSorted(), arms.toSorted());
    // A swap of two fields with the same starting value must still fail.
    for (const f of project.fields) {
      const part = [f.key, f.field, ...(f.range ? ['by', '+30mm'] : ['#123456'])];
      const proposal = project.sdk.proposeControl(project.target, { sheetRevision: project.sheets.part.sheetRevision, part });
      assert.equal(proposal.id, f.id);
    }
  }
});

test('verify shared and unshared geometry, absolute and relative units and visible paint', async () => {
  for (const [index, value] of [
    [0, ['main.rg#drumRadius', 0.17]],
    [2, ['drum', 'diameter', 'by', '+60mm']],
    [10, ['main.rg#signalCenter', -0.1]],
    [40, ['quay', 'color', '#AC82AE']],
  ]) {
    const result = await judge(index, value);
    assert.equal(result.status, 'pass', JSON.stringify(result));
    const { preview, glbs, affected } = result.checked;
    assert.notEqual(preview.saved, preview.edited);
    assert.ok(preview.pixels.some(Boolean));
    assert.equal(affected.length, index === 10 ? 1 : 2);
    assert.equal(Object.keys(glbs).length, 2);
    assert.ok(Object.values(glbs).every(g => g.errors === 0));
  }
  const project = book.projects.Freight;
  const request = { sheetRevision: project.sheets.typed.sheetRevision, selection: ['main.rg#drumRadius', 0.17] };
  const proposal = project.sdk.proposeControl('Freight', request);
  await assert.rejects(checkEdit(project, request, { ...proposal, offset: 1 }, data[0].expected), /invalid source patch/);
  await assert.rejects(checkEdit(project, request, { ...proposal, affectedTargets: ['Freight'] }, data[0].expected), /invalid source patch/);
});

test('intentional refusals, wrong field, units, wrong values and budget stops remain distinct', async () => {
  for (const [index, value, status] of [
    [0, null, 'declined'], [18, null, 'pass'], [20, null, 'pass'],
    [0, ['main.rg#signalHeight', 0.07], 'field'], [2, ['outbound', 'radius', '17cm'], 'field'],
    [2, ['drum', 'radius', 0.17], 'unit'], [2, ['drum', 'radius', '0.17'], 'unit'],
    [2, ['drum', 'radius', 'by', '3cm'], 'unit'], [1, ['main.rg#drumRadius', '17cm'], 'unit'],
    [2, ['drum', 'radius', '160mm'], 'value'], [2, ['drum', 'radius', '5m'], 'blocked'],
    [18, ['main.rg#drumRadius', 0.17], 'attempted'], [20, ['drum', 'radius', '5m'], 'attempted'],
    [2, ['drum', 'radius', 'plus', '3cm'], 'invalid'], [18, {}, 'invalid'], [0, [], 'invalid'],
  ]) assert.equal((await judge(index, value)).status, status);
  for (const patch of [{ stop: 'abort' }, { stop: 'interrupted' }, { stop: 'maxTokens' }, { stop: 'error' },
    { output: 1201 }, { input: 6001 }, { calls: 0 }, { incomplete: true }]) {
    const result = await score(book, 18, { ...answer(null), ...patch });
    assert.ok(!result.completed && result.status !== 'pass');
  }
  assert.equal((await score(book, 18, { ...answer(null), text: 'null trailing' })).status, 'invalid');
});

test('reject key drift, repeated controls and out-of-range expectations before inference', async () => {
  assert.throws(() => readRequests(bytes, 'b'.repeat(64)), /digest/);
  for (const change of [{ id: data[1].id }, { target: 'Unknown' }, { expected: data[1].expected },
    { expected: { ...data[0].expected, value: 0.99 } }, { request: '' }, { extra: true }]) {
    const altered = structuredClone(data);
    Object.assign(altered[0], change);
    const raw = Buffer.from(JSON.stringify(altered));
    await assert.rejects(prepare(raw, hash(raw)));
  }
});

test('the strict criterion requires gains against both arms without a lost success or missed refusal', () => {
  const rows = book.schedule.map((r, i) => ({ ...r, answer: answer(null),
    score: { completed: true, valid: true, status: i < 2 ? 'field' : 'pass' } }));
  const summary = () => summarize(book.schedule, rows);
  assert.ok(summary().improvement);
  assert.equal(summary().edits.partVsTyped.net, 1);
  rows[1].score.status = 'pass';
  assert.ok(!summary().improvement);
  rows[1].score.status = 'field';
  rows[4].score.status = 'field';
  assert.ok(!summary().improvement);
  rows[4].score.status = 'pass';
  rows[20].score.status = 'attempted';
  assert.ok(!summary().improvement);
  assert.equal(summarize(book.schedule, rows.slice(0, 1)).edits.partVsTyped.net, null);
});

test('resume spends a reserved turn once and replay checks original stream bytes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'rg-field-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const identity = manifest(freeze('a'.repeat(40)), book);
  save(join(root, 'manifest.json'), identity);
  const f = filesAt(root, 0);
  mkdirSync(f.folder);
  save(f.input, book.inputs[0]);
  save(f.started, { time: 1, seed });
  const line = JSON.stringify({ text: '[', runtime: { usedInputTokens: 19, usedOutputTokens: 1 } });
  writeFileSync(f.stream, line + '\n{"part":');
  let calls = 0;
  const load = async () => ({ info: { mock: true }, async close() {}, async answer(message, record) {
    assert.deepEqual(message, book.inputs[++calls]);
    if (calls === 1) throw Error('synthetic runtime failure');
    const runtime = { usedInputTokens: 19, usedOutputTokens: 4 };
    record({ contextMs: 2, promptTokens: 20, wrapper: 'Qwen' });
    record({ text: 'null', runtime, inferenceMs: 2 });
    return { ...answer(null), runtime, promptSha256: hash(message.prompt), inferenceMs: 2, inferenceCpuMs: 1,
      contextMs: 2, wrapper: 'Qwen', maxRssKiB: 1, responseTokens: 3, promptTokens: 20 };
  } });
  const result = await run(root, book, identity, load, true);
  assert.ok(result.complete && result.summary.all.lowerBound);
  assert.equal(result.summary.all.unknownCalls, 1);
  assert.equal(result.summary.all.observedOutput, 46 * 4 + 1);
  assert.equal(result.rows[0].score.status, 'interrupted');
  assert.equal(result.rows[1].score.status, 'error');
  assert.deepEqual(await verify(root, book, identity), result);
  assert.deepEqual(await run(root, book, identity, load, true), result);
  assert.equal(calls, 47);
  const path = join(root, 'results.json'), report = read(path);
  report.summary.all.passed++;
  save(path, report, true);
  await assert.rejects(verify(root, book, identity), /hash mismatch/);
  save(path, result, true);
  writeFileSync(f.stream, line + '\n');
  await assert.rejects(verify(root, book, identity));
});
