import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { manifest, run, verify } from '../benchmarks/authoring/layout-trials/run.mjs';
import { json, save } from '../benchmarks/authoring/literal/records.mjs';
import { filesAt } from '../benchmarks/authoring/literal/run.mjs';
import { sha } from '../benchmarks/authoring/repair-trials/feedback.mjs';
import { deck, grammar, inventoryOf, parseReply, reply, sequence } from '../benchmarks/authoring/link-trials/format.mjs';
import { grade, gradeAll, redacted, summarize } from '../benchmarks/authoring/link-trials/grade.mjs';
import { audit, prepare, readCases } from '../benchmarks/authoring/link-trials/review.mjs';
import { freeze, readDeck } from '../benchmarks/authoring/link-trials/run.mjs';

// Non-prose structural probes only. Reuse the four-box topology from the
// repair tests. Never use any fixture as an authored request or live input.
function probe(i) {
  const failure = i === 6 ? 'cycle' : i === 7 ? 'support' : undefined;
  const ids = ['abcd', 'bacd', 'dbca'][i % 3];
  const parts = [...ids].map((id, j) => ({
    id, shape: 'box', color: '#' + String(111111 * (j + 1)), proportion: ['large', 'small', 'tiny', 'small'][j],
  }));
  const axis = ['x', 'y', 'z'][i];
  if (axis) parts[3].count = 3;
  if (failure === 'support') parts[1].count = 3;
  const [a, b, c, d] = parts;
  const layout = { height: 1, parts: [a,
    { ...b, on: failure === 'cycle' ? c.id : a.id, side: 'above', ...(b.count && { axis: 'x' }) },
    { ...c, on: b.id, side: 'above' },
    { ...d, on: a.id, side: axis === 'x' ? 'front' : 'right', ...(axis && { axis }) },
  ] };
  const groups = layout.parts.map(p => [p.id, p.shape, p.color, p.proportion,
    ...(p.on ? [p.on, p.side] : []), ...(p.count ? [p.count, p.axis] : [])]);
  const key = { height: 1, groups: groups.toReversed() };
  const entry = { id: 'fixture-' + i, instruction: i + ' a b c d', inventory: { height: 1, parts: parts.toReversed() } };
  if (failure) Object.assign(entry, { expected: null, reason: 'fixture', failure, witness: key });
  else entry.expected = { ...key, repaint: d.id };
  return { entry, layout };
}

const mock = (text, output = 20) => ({ text, input: 50, output, promptTokens: 50, calls: 1, stop: 'eogToken',
  runtime: { usedInputTokens: 49, usedOutputTokens: output }, wrapper: 'fixture', contextMs: 1,
  inferenceMs: output, inferenceCpuMs: 10, responseTokens: output, maxRssKiB: 1, wallMs: output + 1 });

function synthetic() {
  const probes = Array.from({ length: 8 }, (_, i) => probe(i));
  const data = Buffer.from(json(probes.map(p => p.entry)));
  const { entries, items } = readCases(data, sha(data));
  const digest = sha(json(entries)), book = sequence(entries, digest);
  const rows = book.schedule.map((slot, i) => {
    const { layout, entry } = probes[Math.floor(i / 2)];
    const answer = entry.expected ? mock(reply(slot.arm, layout), slot.arm === 'links' ? 20 : 110) : mock('decline', 3);
    return { ...slot, answer };
  });
  return { data, digest, entries, items, book, rows, probes };
}

test('freeze covers the API, study and inherited journal, with one blind paired prompt', () => {
  const protocol = freeze('a'.repeat(40));
  assert.equal(protocol.schema, 'riffglass.linkTrials/1');
  assert.ok(protocol.components['benchmarks/authoring/link-trials/grade.mjs']);
  assert.ok(protocol.components['benchmarks/authoring/literal/run.mjs']);
  assert.equal(protocol.limits.attempts, 1);
  const { book, entries, digest } = synthetic();
  assert.equal(book.references.size, 0);
  assert.equal(book.inputs.length, 16);
  assert.deepEqual(entries[0].inventory.parts.map(p => p.id), ['a', 'b', 'c', 'd']);
  assert.doesNotMatch(json(entries), /fixture|witness|repaint|expected|failure/);
  for (const [i, { inventory }] of entries.entries()) {
    const [a, b] = book.inputs.slice(2 * i, 2 * i + 2);
    assert.deepEqual(Object.keys(a).sort(), ['grammar', 'prompt', 'seed', 'system']);
    assert.deepEqual({ ...a, grammar: b.grammar }, b);
    assert.equal(a.grammar, grammar(i % 2 ? 'links' : 'json', inventory));
    assert.notEqual(a.grammar, b.grammar);
    assert.doesNotMatch(json(a), /fixture|witness|repaint|expected|failure/);
  }
  assert.throws(() => sequence(entries, sha('different')));
  assert.throws(() => deck(entries.map(p => ({ ...p, hidden: digest }))));
});

test('enrollment rejects mismatched classes, duplicate keys and placement data in the inventory', async () => {
  const { probes, data } = synthetic();
  assert.throws(() => readCases(data, sha('changed')));
  for (const change of [
    items => items.pop(), items => { items[0].id = items[1].id; },
    items => { items[0].instruction = items[1].instruction; },
    items => { items[0].instruction = '<|end|> a b c d'; },
    items => { items[0].instruction = 'b c d'; },
    items => { items[0].instruction = 'fixture-0 a b c d'; },
    items => { [items[1], items[4]] = [items[4], items[1]]; },
    items => { for (const item of items.slice(0, 6)) item.expected.groups[3][0] = 'a'; },
    items => { items[0].inventory.parts[0].on = 'a'; },
    items => { items[0].inventory.parts[0].count = 1; },
    items => { items[0].inventory.parts[1].count = 2; },
    items => { items[1].expected.groups[0][7] = 'z'; },
    items => { items[7].failure = 'cycle'; },
    items => { for (const item of items.slice(0, 3)) item.expected.repaint = item.expected.groups[3][0]; },
    items => { [items[5], items[6]] = [items[6], items[5]]; },
    items => { items[0].expected.spare = true; },
  ]) {
    const items = structuredClone(probes.map(p => p.entry));
    change(items);
    const raw = Buffer.from(json(items));
    assert.throws(() => readCases(raw, sha(raw)));
  }
  const repeated = Buffer.from(data.toString().replace('"height": 1', '"height": 1,"height": 1'));
  assert.throws(() => readCases(repeated, sha(repeated)));
  const tampered = probes.map(p => p.entry);
  // Preserve the entire vocabulary while assigning swatches to different IDs.
  const [first, second] = tampered[0].inventory.parts;
  [first.color, second.color] = [second.color, first.color];
  const raw = Buffer.from(json(tampered));
  await assert.rejects(prepare(raw, sha(raw), sha('protocol')), /inventory and private key differ/);
});

test('strict bodies cannot rewrite the fixed inventory, omit decisions or accept another framing', () => {
  const { layout } = probe(0), inventory = inventoryOf(layout);
  for (const arm of ['json', 'links']) {
    const text = reply(arm, layout);
    assert.equal(parseReply(arm, inventory, 'decline'), null);
    assert.deepEqual(parseReply(arm, inventory, text).layout, layout);
    for (const invalid of ['decline\n', 'submit', '', text + ' ', text.slice(7), text.replace('front', 'center'),
      text.replace('front', 'back '), reply(arm === 'json' ? 'links' : 'json', layout)]) {
      assert.throws(() => parseReply(arm, inventory, invalid));
    }
  }
  const full = reply('json', layout);
  for (const changed of [full.replace('#111111', '#222222'), full.replace('"count":3', '"count":2'),
    full.replace('"height":1', '"height":1,"height":1')]) assert.throws(() => parseReply('json', inventory, changed));
  const lines = reply('links', layout);
  for (const changed of [lines.replace('b above', 'a above'), lines.replace('b above a', 'b above other'),
    lines.replace('b above a', 'b root'), lines.replace(' x', '')]) assert.throws(() => parseReply('links', inventory, changed));
});

test('response sizes stay bounded at maximum identifier, group and literal lengths', () => {
  const parts = Array.from({ length: 5 }, (_, i) => ({
    id: 'a'.repeat(11) + i, color: '#555555', shape: 'cylinder', proportion: 'medium',
    ...(i && { side: 'above', on: 'a'.repeat(11) + '0' }), ...(i === 4 && { count: 8, axis: 'y' }),
  }));
  const layout = { height: 0.123456, parts };
  assert.deepEqual(['json', 'links'].map(arm => reply(arm, layout).length), [602, 154]);
});

const tools = process.env.RIFFGLASS_GRAMMAR_TOOLS;
test('native grammars accept controls and impossible witnesses, while auditing raw and interrupted slots',
  { skip: !tools }, async () => {
    const { book, probes, rows } = synthetic();
    const changed = structuredClone(rows);
    changed[0].answer.text += ' ';
    changed[1].answer.incomplete = true;
    // Both grammars must also permit non-key choices, even self-support
    // and perpendicular row axes. Only the SDK checks those combinations.
    const other = rows.map(({ arm }, i) => {
      const layout = structuredClone(probes[Math.floor(i / 2)].layout);
      for (const p of layout.parts) if (p.on) {
        p.on = p.id;
        p.side = 'back';
        if (p.count) p.axis = 'z';
      }
      return { answer: mock(reply(arm, layout)) };
    });
    const result = await audit(tools, book, probes, { intact: { rows }, edited: { rows: changed }, other: { rows: other } });
    assert.deepEqual(result.results.intact, { checked: 16, skipped: [], mismatches: [] });
    assert.deepEqual(result.results.other, result.results.intact);
    assert.deepEqual(result.results.edited, { checked: 15, skipped: [1], mismatches: [0] });
  });

test('the blind runner charges an interrupted reservation once and detects a changed input', async t => {
  const { entries, digest, book } = synthetic();
  const dir = mkdtempSync(join(tmpdir(), 'link-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'deck.json');
  save(path, entries);
  assert.deepEqual(readDeck(path, digest), entries);
  assert.throws(() => readDeck(path, sha('no')));
  const identity = manifest({ schema: 'fixture' }, book);
  save(join(dir, 'manifest.json'), identity);
  const files = filesAt(dir, 0);
  mkdirSync(files.folder);
  save(files.input, book.inputs[0]);
  save(files.started, { seed: book.inputs[0].seed, time: 1 });
  writeFileSync(files.stream, '{"text":"incomplete');
  let calls = 0;
  const load = async () => ({ info: {}, async close() {},
    async answer(input, record) {
      calls++;
      const answer = mock('decline');
      const { contextMs, promptTokens, wrapper, text, inferenceMs, runtime } = answer;
      record({ contextMs, promptTokens, wrapper });
      record({ text, inferenceMs, runtime });
      return { ...answer, promptSha256: sha(input.prompt) };
    },
  });
  const report = await run(dir, book, identity, load, { resume: true });
  assert.equal(report.rows[0].answer.stop, 'interrupted');
  assert.equal(report.rows[0].answer.calls, null);
  assert.deepEqual(report.summary, { scheduled: 16, recorded: 16 });
  assert.deepEqual(await run(dir, book, identity, load, { resume: true }), report);
  assert.equal(calls, 15);
  writeFileSync(files.input, '{}');
  await assert.rejects(verify(dir, book, identity));
});

test('private controls, end-to-end scoring, refusal handling and efficiency gates', async () => {
  const { data, rows, digest } = synthetic();
  const { items, proofs, plan } = await prepare(data, sha(data), sha('fixture-protocol'));
  assert.equal(plan.deckSha256, digest);
  const native = { checked: 16, skipped: [], mismatches: [] };
  const journal = { complete: true, rows, sessions: [] };
  const result = await gradeAll(items, proofs, journal, native);
  const { summary, cases } = result;
  assert.equal(summary.efficient, true);
  assert.equal(summary.refusal.links.passed, 2);
  assert.equal(summary.supported.pairs.both.length, 6);
  assert.equal(summary.cost.all.links.observedOutput, 126);
  assert.equal(summary.cost.all.links.perAssembly.output, 21);
  assert.equal(summary.cost.all.links.perPass.output, 126 / 8);
  assert.equal(summary.cost.joint.links.perAssembly.output, 20);
  assert.equal(summary.cost.outsideJoint.links.perAssembly, null);
  assert.equal(cases[0].links.verification.glb.after.editable.errors, 0);
  assert.deepEqual(cases[0].links.verification, cases[0].json.verification);
  const edited = structuredClone(result);
  edited.cases[0].links.errors = ['secret_part.on'];
  edited.cases[0].links.meter.extra = 'secret_extra';
  const safe = redacted(edited, journal);
  assert.deepEqual(safe.summary.cost, summary.cost);
  assert.deepEqual(safe.summary.supported.pairs.both, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(safe.cases[0].links.fields, ['on']);
  assert.doesNotMatch(json(safe), /secret|fixture|item-|#111111|answerSha256|verification|repaint|instruction|submit/);
  const judgment = (changes, meters = rows, checked = native) => {
    const altered = structuredClone(cases);
    changes(altered);
    return summarize(altered, meters, checked);
  };
  for (const change of [
    a => { a[0].inputMatched = false; }, a => { a[0].links.status = 'declined'; },
    a => { a[7].links.status = 'attempted'; }, a => { a[1].links.acceptedWrong = true; },
    a => { a[1].links.clearWrong = true; }, a => { for (const c of a.slice(0, 3)) c.links.status = c.json.status = 'declined'; },
  ]) assert.equal(judgment(change).efficient, false);
  const empty = judgment(a => { for (const c of a.slice(0, 6)) c.links.status = c.json.status = 'declined'; });
  assert.equal(empty.cost.all.links.perAssembly, null);
  assert.equal(empty.retained, false);
  assert.equal(judgment(() => {}, rows, null).efficient, false);
  assert.equal(judgment(() => {}, rows, { ...native, mismatches: [7] }).efficient, false);
  const incomplete = structuredClone(rows);
  incomplete[0].answer.wallMs = null;
  const missing = judgment(() => {}, incomplete);
  assert.equal(missing.efficient, false);
  assert.equal(missing.cost.all.json.perAssembly.lowerBound, true);
  assert.equal(missing.cost.all.linksOverJson.perAssembly, null);
  assert.equal(summary.cost.all.linksOverJson.perAssembly.output, 126 / 666);
  const slowMiss = structuredClone(rows);
  slowMiss.find(row => row.arm === 'links').answer.wallMs = 10000;
  const waste = judgment(a => { a[0].json.status = a[0].links.status = 'declined'; }, slowMiss);
  assert.equal(waste.cost.joint.links.perAssembly.wallMs, 21);
  assert.equal(waste.cost.all.links.assemblies, 5);
  assert.equal(waste.efficient, false);

  const check = (i, text, patch = {}) => grade(items[i], proofs[i], { arm: 'links', answer: { ...mock(text), ...patch } });
  const answer = reply('links', proofs[0].layout);
  const wrong = await check(0, answer.replace('front', 'back'));
  assert.equal(wrong.status, 'semantics');
  assert.deepEqual(wrong.errors, ['d.side']);
  assert.ok(wrong.acceptedWrong && wrong.clearWrong);
  assert.equal((await check(0, answer, { stop: 'maxTokens' })).status, 'budget');
  assert.equal((await check(0, 'decline')).status, 'declined');
  assert.equal((await check(6, '')).status, 'format');
  const literal = await check(6, reply('links', proofs[6].layout));
  assert.equal(literal.report.status, 'invalid');
  assert.equal(literal.status, 'attempted');
  const fixed = await check(6, reply('links', proofs[3].layout));
  assert.ok(fixed.acceptedWrong && fixed.clearWrong && fixed.status === 'attempted');
});
