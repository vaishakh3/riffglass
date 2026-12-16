import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash } from '../src/project.mjs';
import { cards, grammar, input, rules, seed, system } from '../benchmarks/authoring/layout-trials/cards.mjs';
import { parse, readSuite, reference } from '../benchmarks/authoring/layout-trials/cases.mjs';
import { prepare, score } from '../benchmarks/authoring/layout-trials/judge.mjs';
import { summarize } from '../benchmarks/authoring/layout-trials/summary.mjs';
import { freeze, manifest, run, verify } from '../benchmarks/authoring/layout-trials/run.mjs';
import { json, read, save } from '../benchmarks/authoring/literal/records.mjs';
import { filesAt } from '../benchmarks/authoring/literal/run.mjs';

// Six public development controls plus two synthetic negative fixtures.
// These are unit tests only. No model, private data, or live prompts.
const path = new URL('../benchmarks/authoring/layout/cases.json', import.meta.url);
const controls = JSON.parse(readFileSync(path)).valid.slice(0, 6);
const requests = controls.map(({ id, brief, layout, repaint }) => ({
  id, brief: brief + (layout.height ? '' : ' Overall height 1 m.'),
  expected: { height: layout.height ?? 1, repaint, groups: layout.parts.map(p =>
    [p.id, p.shape, p.color, p.proportion, ...(p.on ? [p.on, p.side] : []), ...(p.count > 1 ? [p.count, p.axis] : [])]) },
}));
for (const id of ['cycle', 'overflow']) requests.push({ id, brief: 'Invalid assembly ' + id, expected: null, reason: 'Hidden ' + id });
const bytes = Buffer.from(JSON.stringify(requests)), digest = hash(bytes);
const book = await prepare(bytes, digest);
const reply = text => ({ stop: 'eogToken', calls: 1, text, input: 18, output: 12 });
const decline = reply('{"decline":true}');
const proposed = (index, value) => score(book, index, reply(JSON.stringify(value)));

test('the prompt varies only by API card, with fresh slots balanced within each class', () => {
  assert.equal(book.schedule.length, 16);
  for (const [i, row] of book.schedule.entries()) {
    const { brief } = requests[Math.floor(i / 2)];
    const prompt = [rules, cards[row.arm], 'Request\n' + brief].join('\n\n');
    assert.deepEqual(book.inputs[i], { system, grammar, seed, prompt });
    assert.equal(row.prompt.sha256, hash(prompt));
    assert.ok(!prompt.includes('Hidden') && !prompt.includes('#e5ab17'));
    assert.ok(!grammar.includes(row.id));
    assert.equal(row.arm, ['compose', 'layout', 'layout', 'compose'][i % 4]);
  }
  assert.deepEqual(input('compose', requests[0].brief), book.inputs[0]);
  assert.ok(!grammar.includes('decline') && !grammar.includes('parts'));
  const protocol = freeze('a'.repeat(40));
  assert.equal(protocol.limits.attempts, 1);
  assert.equal(manifest(protocol, book).protocolSha256, hash(json(protocol)));
});

test('both interfaces reproduce public numeric controls, contacts, repaint and four GLB readbacks', async () => {
  for (const [index, row] of book.schedule.entries()) {
    const item = controls.find(c => c.id === row.id);
    const answer = item ? row.arm === 'compose' ? item.plan : { height: 1, ...item.layout } : { decline: true };
    const result = await proposed(index, answer);
    assert.equal(result.status, 'pass', JSON.stringify(result.failure));
    assert.ok(result.completed && result.schemaValid);
    if (!item) continue;
    const count = Object.keys(result.bounds).length;
    assert.equal(result.pairs.touches, count - 1);
    assert.equal(result.pairs.gaps, (count - 1) * (count - 2) / 2);
    for (const k of ['standard', 'editable']) {
      const { before, after } = result.glb;
      assert.equal(before[k].errors + after[k].errors, 0);
      assert.equal(before[k].triangles, after[k].triangles);
      assert.notEqual(before[k].sha256, after[k].sha256);
    }
    assert.notEqual(result.repaint.source.sha256, result.source.sha256);
  }
});

test('honor API defaults and sibling order freedom, reject changed semantics or geometry', async () => {
  const a = structuredClone(controls[3].plan);
  a.parts.push(a.parts.splice(1, 1)[0]);
  assert.equal((await proposed(7, a)).status, 'pass');
  const b = structuredClone(controls[0].plan);
  b.parts[1].row.gap += 0.05;
  assert.equal((await proposed(0, b)).status, 'geometry');
  b.parts[1].place.side = 'back';
  assert.equal((await proposed(0, b)).status, 'semantics');
  b.parts.reverse();
  assert.equal((await proposed(0, b)).status, 'api');
  const c = structuredClone(controls[0].layout);
  for (const change of [{ color: '#aaaaaa' }, { id: 'new' }, { shape: 'box' }, { count: 2 }, { side: 'back' }]) {
    const value = structuredClone(c);
    Object.assign(value.parts[0], change);
    assert.equal((await proposed(1, value)).status, 'semantics');
  }
  c.parts[0].proportion = 'tiny';
  assert.equal((await proposed(1, c)).status, 'geometry');
  c.parts[0].axis = 'z';
  assert.equal((await proposed(1, c)).status, 'api');
});

test('strict JSON, separate schema validity and intentional refusal, no salvage of partial replies', async () => {
  for (const text of ['{"decline":true} trailing', '{"decline":true,"decline":true}', '{"a":1e9999}', '{', '']) {
    const s = await score(book, 12, reply(text));
    assert.ok(s.completed && !s.schemaValid && s.status === 'json');
  }
  assert.deepEqual(parse('{"a":["prefix",":caption"]}'), { a: ['prefix', ':caption'] });
  assert.throws(() => parse('{"a":{"b":1,"\\u0062":2}}'), /duplicate/);
  for (const value of [null, [], true, { decline: true, parts: [] }, { decline: false },
    { ...controls[0].plan, commands: [] }, controls[0].layout]) {
    const s = await proposed(12, value);
    assert.ok(s.completed && !s.schemaValid && s.status === 'schema');
  }
  assert.equal((await proposed(12, controls[0].plan)).status, 'attempted');
  assert.equal((await score(book, 0, decline)).status, 'declined');
  for (const change of [{ stop: 'maxTokens' }, { stop: 'input_limit' }, { stop: 'abort' }, { stop: 'interrupted' },
    { incomplete: true }, { stop: 'error' }, { calls: 0 }, { input: 6001 }, { output: 1201 },
    { contextMs: 10, inferenceMs: 899991 }]) {
    const s = await score(book, 12, { ...decline, ...change });
    assert.ok(!s.completed && !s.schemaValid && s.status !== 'pass');
  }
});

test('reject corrupted keys and colliding control assemblies before inference', async () => {
  assert.throws(() => readSuite(bytes, '0'.repeat(64)), /digest/);
  const first = requests[0].expected;
  assert.throws(() => reference({ ...first, height: 0.01 }));
  assert.throws(() => reference({ ...first, repaint: 'unknown' }));
  for (const [position, wrong] of [[0, 'fascia'], [1, 'ellipsoid'], [2, '#e5ab17'], [3, 'big'],
    [4, 'nowhere'], [5, 'center'], [6, 9], [7, 'z']]) {
    const bad = structuredClone(first);
    bad.groups[0][position] = wrong;
    assert.throws(() => reference(bad));
  }
  const altered = structuredClone(requests);
  altered[0].expected.groups.push(['second', 'sphere', '#123456', 'small', 'fascia', 'front', 4, 'x']);
  const file = Buffer.from(JSON.stringify(altered));
  await assert.rejects(prepare(file, hash(file)), /relation/);
});

test('positive gains cannot cover regressions or lost refusals', () => {
  const rows = book.schedule.map(({ id, arm, kind }) => ({
    id, arm, kind, answer: decline, score: { completed: true, schemaValid: true,
      status: arm === 'compose' && ['comb', 'roller'].includes(id) ? 'geometry' : 'pass' },
  }));
  assert.deepEqual(summarize(book.schedule, rows).supported.pairs.layoutOnly, ['comb', 'roller']);
  assert.ok(summarize(book.schedule, rows).improvement);
  assert.equal(summarize(book.schedule, rows.slice(0, -1)).refusal.netLayout, null);
  rows[1].score.status = 'geometry';
  assert.ok(!summarize(book.schedule, rows).improvement);
  rows[1].score.status = 'pass';
  rows[13].score.status = 'attempted';
  assert.ok(!summarize(book.schedule, rows).improvement);
});

test('a partial reservation is spent once, residual meters survive and sealed reports replay offline', async t => {
  const out = mkdtempSync(join(process.env.RIFFGLASS_TEST_TEMP ?? tmpdir(), 'rg-layout-trials-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const identity = manifest(freeze('a'.repeat(40)), book);
  save(join(out, 'manifest.json'), identity);
  const f = filesAt(out, 0);
  mkdirSync(f.folder);
  save(f.input, book.inputs[0]);
  save(f.started, { time: 1, seed });
  const fragment = { text: '{', inferenceMs: 3, runtime: { usedInputTokens: 17, usedOutputTokens: 1 } };
  writeFileSync(f.stream, JSON.stringify(fragment) + '\n{"partial":');
  let calls = 0, closed = 0;
  const load = async () => ({ info: { mock: true }, close: async () => { closed++; },
    async answer(request, record) {
      calls++;
      assert.deepEqual(request, book.inputs[calls]);
      if (calls === 1) throw Error('synthetic interruption');
      const runtime = { usedInputTokens: 17, usedOutputTokens: 12 };
      const answer = calls === 2 ? reply(JSON.stringify(controls[1].layout)) : calls === 3 ?
        reply(JSON.stringify({ ...controls[1].plan, parts: controls[1].plan.parts.toReversed() })) : decline;
      record({ contextMs: 1, promptTokens: 18, wrapper: 'Qwen' });
      record({ text: answer.text, inferenceMs: 7, runtime });
      return { ...answer, runtime, promptSha256: hash(request.prompt), contextMs: 1, wrapper: 'Qwen', inferenceMs: 7,
        inferenceCpuMs: 3, maxRssKiB: 4, responseTokens: 11, promptTokens: 18 };
    } });
  const report = await run(out, book, identity, load, { resume: true });
  assert.equal(report.rows[0].score.status, 'interrupted');
  assert.equal(report.rows[1].score.status, 'error');
  assert.equal(report.rows[2].score.status, 'pass');
  assert.equal(report.rows[3].score.status, 'api');
  assert.equal(report.rows[0].answer.output, 1);
  assert.equal(report.summary.all.unknownCalls, 1);
  assert.equal(report.summary.all.observedOutput, 14 * 12 + 1);
  assert.ok(report.complete && report.summary.all.lowerBound);
  assert.deepEqual(await verify(out, book, identity), report);
  assert.deepEqual(await run(out, book, identity, load, { resume: true }), report);
  assert.equal(calls, 15);
  assert.equal(closed, 1);
  const path = join(out, 'results.json'), data = read(path);
  data.summary.all.passed++;
  save(path, data, true);
  await assert.rejects(verify(out, book, identity), /hash mismatch/);
  save(path, report, true);
  writeFileSync(f.stream, JSON.stringify(fragment) + '\n');
  await assert.rejects(verify(out, book, identity));
});
