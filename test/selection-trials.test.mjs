import assert from 'node:assert/strict';
import test from 'node:test';
import { hash } from '../src/project.mjs';
import { json } from '../benchmarks/authoring/literal/records.mjs';
import { checks, excerpt, sequence } from '../benchmarks/authoring/selection-trials/deck.mjs';
import { freeze, publicBook } from '../benchmarks/authoring/selection-trials/run.mjs';
import { grade, prepare } from '../benchmarks/authoring/selection-trials/review.mjs';
import { outcome, summarize } from '../benchmarks/authoring/selection-trials/summary.mjs';

// Artificial preflight data only. No held-out questions or model outputs.
function fixture() {
  const requests = [], models = [];
  for (const axis of ['x', 'y']) {
    const x = axis === 'x', target = x ? 'MockX' : 'MockY';
    const size = x ? 'width' : 'height', move = x ? 'y' : 'x';
    const twins = x ? ['pqa', 'pqb'] : ['pqb', 'pqa'];
    const bindings = {}, lines = [];
    for (const suffix of ['a', 'b']) {
      const key = 'pq' + suffix, fixed = twins[0] === key ? '-0.3m' : '0.3m';
      const w = 'len' + suffix, m = 'pos' + suffix, c = 'hue' + suffix;
      bindings[w] = [key, size];
      bindings[m] = [key, move];
      bindings[c] = [key, 'color'];
      lines.push('const ' + w + ': Length = control(0.2m, min = 0.1m, max = 0.3m, step = 0.01m)',
        'const ' + m + ': Length = control(0m, min = -0.1m, max = 0.1m, step = 0.01m)',
        'const ' + c + ': String = control("#3366cc")',
        'const obj' + suffix + ' = box(' + (x ? w + ',0.18m' : '0.18m,' + w) + ',0.14m)\n' +
        '  .at(' + (x ? fixed + ',' + m : m + ',' + fixed) + ',0m).paint(' + c + ').namedPart("' + key + '")');
    }
    lines.push('const aa = box(0.9m,0.9m,0.1m).at(0m,0m,-0.3m).paint("#aaff11").namedPart("bb")',
      'const cc = sphere(0.04m).at(0m,0m,0m).paint("#ee7744").namedPart("dd")',
      'const Side = objb', 'const ' + target + ' = merge([cc,objb,aa,obja])',
      'export Side to "side.glb"', 'export ' + target + ' to "' + target.toLowerCase() + '.glb"');
    models.push({ target, axis, twins, source: lines.join('\n'), bindings });
    const edit = (suffix, field, value) => ({ part: 'pq' + suffix, field, value });
    const add = (label, expected, ...witness) => requests.push({ id: 'undisclosed-' + requests.length,
      target, request: target + ' ' + label, expected, ...(expected ? {} : { witness, reason: 'private explanation' }) });
    add('tag 21cm Keep side.glb unchanged.', edit('a', size, 0.21));
    add('tag 190mm', edit('b', size, 0.19));
    add('tag 180mm Keep side.glb unchanged.', null, edit('b', size, 0.18));
    add('tag #123456', null, edit('a', 'color', '#123456'), edit('b', 'color', '#123456'));
    add('tag 50mm', edit('a', move, 0.05));
    add('tag #cc7722', edit('b', 'color', '#cc7722'));
  }
  return Buffer.from(json({ models, requests }));
}

const protocol = freeze('a'.repeat(40));
const data = fixture(), prepared = await prepare(data, hash(data), protocol);
const { deck, plan, book } = prepared;
const bytes = Buffer.from(json(deck));

test('only the intended source block and public lock checks vary, in balanced orders without oracle data', () => {
  assert.equal(protocol.turnsPerProfile, 36);
  assert.deepEqual(publicBook(protocol, bytes, plan.deckSha256, plan.scheduleSha256).inputs, book.inputs);
  assert.doesNotMatch(json(deck), /expected|witness|private explanation|undisclosed|bindings|sheetRevision/);
  const order = [];
  for (let i = 0; i < 36; i += 3) {
    const slots = book.schedule.slice(i, i + 3), { target } = slots[0];
    order.push(slots.map(s => s.arm).join('/'));
    const messages = Object.fromEntries(slots.map((s, j) => [s.arm, book.inputs[i + j]]));
    const { source, sheet } = deck.models.find(m => m.sheet.target === target);
    const short = excerpt(source);
    assert.equal(short.match(/namedPart/g).length, 4);
    assert.ok(short.includes('\n  .at('));
    assert.doesNotMatch(short, /control|merge|export/);
    const a = messages.source;
    const b = a.prompt.replace('main.rg\n' + source, 'main.rg excerpt\n' + short);
    assert.deepEqual(messages.excerpt, { ...a, prompt: b });
    const locked = deck.requests[i / 3].request.endsWith(' Keep side.glb unchanged.');
    const blocked = locked ? sheet.rows.filter(r => r[0] === 'pqb').map(r => r.slice(0, 2)) : [];
    assert.deepEqual(messages.guided, { ...a,
      prompt: b.replace('Request\n', checks + JSON.stringify(blocked) + '\n\nRequest\n') });
    assert.ok(messages.guided.prompt.length < a.prompt.length);
  }
  for (const start of [0, 6]) {
    assert.equal(new Set(order.slice(start, start + 6)).size, 6);
    for (let i = 0; i < 3; i++) assert.deepEqual(order[start + i].split('/').reverse(), order[start + 5 - i].split('/'));
  }
});

test('pin the exact deck, schedule and protocol before loading a model', () => {
  assert.throws(() => publicBook(protocol, bytes, '0'.repeat(64), plan.scheduleSha256));
  assert.throws(() => publicBook(protocol, bytes, plan.deckSha256, '0'.repeat(64)));
  assert.throws(() => publicBook({ ...protocol, checks: '' }, bytes, plan.deckSha256, plan.scheduleSha256));
  const changed = structuredClone(deck);
  changed.requests[0].request += '!';
  const newData = Buffer.from(json(changed));
  assert.throws(() => publicBook(protocol, newData, hash(newData), plan.scheduleSha256));
  changed.requests[0].expected = null;
  assert.throws(() => sequence(changed));
});

function answer(arm, text = 'null') {
  const input = arm === 'source' ? 100 : arm === 'excerpt' ? 90 : 95;
  return { calls: 1, stop: 'eogToken', text, input, output: 2, promptTokens: input, responseTokens: 2,
    wallMs: 10, contextMs: 1, inferenceMs: 8, inferenceCpuMs: 12, runtime: { usedInputTokens: input - 1, usedOutputTokens: 2 } };
}

test('private grade reuses the GLB judge, checks the scheduled grammar and never publishes raw answers', async () => {
  const parsers = new Map(deck.models.map(({ sheet }) => [sheet.target, { shape: {
    source: book.inputs[book.schedule.findIndex(s => s.target === sheet.target)].grammar,
    accepts: text => text !== 'noncanonical',
  } }]));
  const rows = book.schedule.map(({ arm, id }, index) => ({ index, arm, id, kind: 'turn', answer: answer(arm) }));
  const report = { complete: true, identity: { model: { name: 'test' } }, rows };
  rows[0].answer.text = '["pqa","width","21cm"]';
  rows[1].answer.text = '["pqb","width","21cm"]';
  rows[2].answer.text = 'noncanonical';
  const result = await grade(prepared, report, parsers);
  assert.equal(result.rows[0].score.checked, true);
  assert.equal(result.rows[0].score.status, 'pass');
  assert.equal(result.rows[1].score.blockedByLock, true);
  assert.equal(result.rows[2].native, false);
  assert.equal(result.summary.decision, 'inconclusive');
  assert.doesNotMatch(json(result), /noncanonical|21cm|pqa|private explanation|undisclosed|main\.rg/);
  await assert.rejects(grade(prepared, { ...report, complete: false }, parsers));
  rows[0].arm = 'guided';
  await assert.rejects(grade(prepared, report, parsers));
});

function results() {
  return book.schedule.map((slot, index) => {
    const kind = plan.controls[Math.floor(index / 3)].kind;
    const edit = kind === 'edit';
    const miss = edit && slot.arm !== 'guided' && slot.id === 'item-01';
    const score = { completed: true, valid: true, fieldMatch: edit && !miss, checked: edit && !miss,
      decision: edit && !miss ? 'attempt' : 'decline', status: miss ? 'declined' : 'pass',
      proposal: { status: edit && !miss ? 'proposed' : 'declined' } };
    return outcome(index, slot, index < 18 ? 1 : 2, kind, answer(slot.arm), score, true);
  });
}

test('measure gains and misses by ID, including declines, accepted wrong edits and token boundaries', () => {
  const first = results();
  const summary = summarize(first);
  assert.equal(summary.decision, 'improvement');
  assert.deepEqual(summary.primary.edits.gain, ['item-01']);
  assert.equal(summary.excerptVsSource.edits.net, 0);
  assert.equal(summary.guidedVsExcerpt.edits.net, 1);
  assert.equal(summary.edits.guided.passed, 8);
  assert.equal(summary.refusals.guided.passed, 4);
  assert.equal(summary.totalsByArm.source.rawInput, 1188);
  for (const mutate of [
    row => { row.answer.input++; row.answer.runtime.usedInputTokens++; },
    row => { row.answer.output += 60; row.answer.runtime.usedOutputTokens += 60; },
    row => { row.score.status = 'field'; },
    row => { row.score.status = 'declined'; row.score.proposal.status = 'declined'; },
  ]) {
    const rows = results(), guided = rows.find(r => r.arm === 'guided' && r.id === 'item-02');
    mutate(guided);
    const result = summarize(rows);
    assert.equal(result.decision, 'no-go');
    if (guided.score.status === 'field') assert.deepEqual(result.primary.newWrong, ['item-02']);
  }
  const missing = results();
  missing.find(r => r.arm === 'guided' && r.kind === 'refusal').score.status = 'attempted';
  assert.equal(summarize(missing).decision, 'no-go');
  const few = results();
  for (const row of few.filter(r => r.kind === 'edit' && r.id !== 'item-01')) {
    row.score.status = 'declined';
    row.score.proposal.status = 'declined';
  }
  assert.equal(summarize(few).decision, 'no-go');
});

test('missing calls, incomplete streams, native rejections and unknown meters cannot establish an improvement', () => {
  for (const change of [
    r => { r.answer.calls = 0; }, r => { r.answer.promptTokens = null; }, r => { r.native = false; },
    r => { r.answer.incomplete = true; }, r => { r.answer.runtime = null; }, r => { r.score.completed = false; },
  ]) {
    const rows = results();
    change(rows[0]);
    assert.equal(summarize(rows).decision, 'inconclusive');
  }
  const rows = results();
  const interrupted = { stop: 'interrupted', incomplete: true, calls: null, input: null, output: null };
  rows[0] = outcome(0, book.schedule[0], 1, 'edit', interrupted, { completed: false, valid: false, status: 'interrupted' }, null);
  const result = summarize(rows);
  assert.equal(result.all.observedCalls, 35);
  assert.equal(result.all.lowerBound, true);
  assert.equal(result.all.unknown, 1);
  assert.equal(result.decision, 'inconclusive');
  assert.throws(() => summarize(rows.slice(1)));
  assert.throws(() => outcome(0, book.schedule[0], 1, 'edit', { ...answer('source'), input: 1 }, {}, true));
});
