import assert from 'node:assert/strict';
import test from 'node:test';
import { hash } from '../src/project.mjs';
import { audit, withParsers } from '../benchmarks/authoring/field-choice-trials/native.mjs';
import { grammar } from '../benchmarks/authoring/field-trials/protocol.mjs';
import { json } from '../benchmarks/authoring/literal/records.mjs';

// In-memory synthetic receipts only. No journal, request or model inputs.
const stamp = text => ({ bytes: Buffer.byteLength(text), sha256: hash(text) });
const seal = body => ({ ...body, reportSha256: hash(json(body)) });
function fixture(parsers) {
  const references = Object.fromEntries([...parsers].map(([t, p]) => [t, { shapeGrammar: p.shape.source }]));
  const schedule = Array.from({ length: 32 }, (_, i) => {
    const target = i < 16 ? 'Freight' : 'Wayfinder', arm = ['json', 'shape', 'shape', 'json'][i % 4];
    return { target, arm, id: 'test-' + Math.floor(i / 2), kind: i % 16 < 12 ? 'edit' : 'refusal',
      grammar: parsers.get(target)[arm].grammar };
  });
  const rows = schedule.map(({ id, kind, arm }, index) => ({
    index, id, kind, arm, answer: { text: 'null' }, score: { completed: true },
  }));
  const protocol = { schema: 'riffglass.fieldChoiceTrials/1', jsonGrammar: grammar };
  return { complete: true, rows, identity: { references, schedule, protocol } };
}

// Exercise the audit on CI without installing a native binding.
function recordingParsers(seen) {
  const parser = source => ({ source, grammar: stamp(source), accepts(text) {
    seen.push([source, text]);
    return text === 'null';
  } });
  return new Map(['Freight', 'Wayfinder'].map(t => [t, { json: parser(grammar), shape: parser(t) }]));
}

test('audit binds the external seal, report body, grammar sources, slot and completion state', () => {
  const seen = [], parsers = recordingParsers(seen), raw = fixture(parsers);
  const report = seal(structuredClone(raw));
  assert.throws(() => audit(report, '0'.repeat(64), parsers), /seal/);
  report.rows[2].answer.text = '[]';
  assert.throws(() => audit(report, report.reportSha256, parsers), /content/);
  for (const change of [
    r => { r.complete = false; },
    r => { r.rows.pop(); },
    r => { r.identity.protocol.jsonGrammar = 'untrusted'; },
    r => { r.identity.references.Wayfinder.shapeGrammar = 'untrusted'; },
    r => { r.identity.schedule[0].grammar = stamp('untrusted'); },
    r => { r.rows[0].index = 1; },
    r => { r.rows[0].arm = 'shape'; },
    r => { r.rows[0].score.completed = 'false'; },
  ]) {
    const changed = structuredClone(raw);
    change(changed);
    assert.throws(() => audit(seal(changed), hash(json(changed)), parsers), assert.AssertionError);
  }
  assert.deepEqual(seen, []);
});

test('audit passes verbatim replies to the assigned parser and only fingerprints incomplete replies', () => {
  const seen = [], parsers = recordingParsers(seen), raw = fixture(parsers);
  raw.rows[0].answer.text = ' null\n';
  raw.rows[1].answer.text = '[\t"signal","height","11cm"]';
  raw.rows[7].answer.text = '["café"';
  raw.rows[7].score.completed = false;
  const before = structuredClone(raw), result = audit(seal(raw), hash(json(raw)), parsers);
  assert.deepEqual(raw, before);
  assert.equal(result.reportSha256, hash(json(before)));
  assert.equal(result.checked, 31);
  assert.equal(result.entries.length, 32);
  assert.deepEqual(result.mismatches, [0, 1]);
  assert.deepEqual(result.skipped, [7]);
  assert.deepEqual(result.entries[7].text, { bytes: 8, sha256: hash(raw.rows[7].answer.text) });
  assert.equal(result.entries[7].accepted, null);
  assert.deepEqual(result.entries[1].text, stamp(raw.rows[1].answer.text));
  assert.deepEqual(seen, raw.rows.filter(r => r.score.completed).map(r => [
    r.arm === 'json' ? grammar : raw.identity.schedule[r.index].target, r.answer.text,
  ]));
});

const tools = process.env.RIFFGLASS_GRAMMAR_TOOLS;
test('native GBNF checks public sheets and rejects normalized or cross-sheet answers', { skip: !tools }, async () => {
  await withParsers(tools, ({ sheets }, parsers) => {
    for (const [target, excluded] of [['Freight', 159], ['Wayfinder', 189]]) {
      const sheet = sheets[target];
      assert.deepEqual([sheet.fields, sheet.accepted, sheet.excluded], [11, 83, excluded]);
    }
    const raw = fixture(parsers);
    raw.rows[0].answer.text = '[0,"height","11cm"]';
    raw.rows[1].answer.text = '["signal","height","11cm"]';
    raw.rows[17].answer.text = '["foot","diameter","by","-5 mm"]';
    const check = () => audit(seal(raw), hash(json(raw)), parsers);
    assert.deepEqual(check().mismatches, []);
    raw.rows[1].answer.text = '[     "signal","height","11cm"]';
    raw.rows[2].answer.text = '["\\u0073ignal","height","11cm"]';
    raw.rows[5].answer.text = 'null\0';
    raw.rows[7].answer.text = '[';
    raw.rows[7].score.completed = false;
    raw.rows[17].answer.text = '["signal","height","11cm"]';
    const result = check();
    assert.deepEqual(result.mismatches, [1, 2, 5, 17]);
    assert.deepEqual(result.skipped, [7]);
  });
});
