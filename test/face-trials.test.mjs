import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compare, score, sha256, summary, validate } from '../benchmarks/authoring/face-trials/judge.mjs';
import { draftModel } from '../src/brief.mjs';
import { Diagnostic } from '../src/diagnostic.mjs';
import { composeModel } from '../src/model-plan.mjs';
import { core } from '../src/project.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { graphics } from '../src/artifacts.mjs';
import { partContacts } from '../src/part-contact.mjs';

const engine = { composeModel, core, compile, reachable, graphics, partContacts };
const actual = { draftModel, Diagnostic };
const block = (id, size, place, color = '#eeeeee') => ({ id, shape: 'box', color, size, ...(place ? { place } : { at: [0, 0, 0] }) });
const face = (side, x = 0) => ({ part: 'rail', side, offset: [x, 0, 0] });
const rail = block('rail', [5, 4, 3]);
const pads = { ...block('pads', [0.5, 0.5, 0.5], face('back')), row: { count: 3, axis: 'y', gap: 0.2 } };
const role = (name, bias) => ({ name, bias, shape: 'box', count: 1, side: 'back', axis: null });
const row = { id: 'r', text: 'Test vertical row', expected: { anchor: 'rail', parts: [
  { ...role('pad', null), count: 3, axis: 'y' },
] } };
const twins = { id: 's', text: 'Test two latches', expected: { anchor: 'rail', parts: [role('lever', 'left'), role('switch', 'right')] } };
const left = block('lever', [1, 1, 1], face('back', -1), '#da88a3');
const right = block('switch', [1, 1, 1], face('back', 1), '#8ad77b');
const supply = (parts, inventory = []) => ({ Diagnostic, draftModel: () => ({ inventory, plan: { parts } }) });
const run = (test, ...parts) => score(test, supply([rail, ...parts]), engine);

test('a real contact for every copy and the measured row must agree with the answer key', () => {
  const good = run(row, pads);
  assert.equal(good.pass, true);
  assert.equal(good.inspection.contacts.length, 3);
  assert.equal(good.inspection.skippedByBounds, 3);
  const wrong = run(row, { ...pads, row: { count: 3, gap: 0.2 } });
  assert.deepEqual(wrong.errors, ['plan-axis', 'measured-axis']);
  const floating = run(row, { ...pads, place: { ...face('back'), gap: 0.03 } });
  assert.equal(floating.pass, false);
  assert.ok(floating.errors.includes('support-gap'));
  const reversed = run(row, { ...pads, place: { ...face('back'), offset: [0, 0, 3.5] } });
  assert.deepEqual(reversed.errors, ['measured-face']);
  const away = run(row, { ...pads, place: face('right') });
  assert.ok(away.errors.includes('plan-face') && away.errors.includes('measured-face'));
  const lost = run(row, { ...pads, row: { count: 2, axis: 'y' } });
  assert.deepEqual(lost.errors, ['shape-or-count']);
  const extra = run(row, pads, left);
  assert.deepEqual(extra.errors, ['group-count']);
});

test('inspect the actual surfaces, including curved support gaps and interrupted queries', () => {
  const ball = { ...rail, shape: 'sphere', size: [1.5] };
  const curved = score(row, supply([ball, pads]), engine);
  assert.ok(curved.errors.includes('support-gap'));
  assert.deepEqual(curved.inspection.contacts.map(c => c.kind), ['gap', 'touch', 'gap']);
  const limited = score(row, supply([rail, pads]), { ...engine, partContacts() {
    return { checked: 0, unchecked: 1, shown: [], limited: ['work'] };
  } });
  assert.deepEqual(limited.errors, ['inspection-limited']);
  assert.equal(limited.pass, false);
  assert.ok(!limited.stages.includes('inspect'));
});

test('choose roles by names, source evidence and unique shapes, independently of desired placement', () => {
  assert.equal(run(twins, right, left).pass, true);
  assert.equal(run(twins, { ...left, id: 'levers' }, right).pass, true);
  const swapped = run(twins, { ...left, place: right.place }, { ...right, place: left.place });
  assert.deepEqual(swapped.errors, ['measured-bias']);
  const one = { ...left, id: 'a' }, two = { ...right, id: 'b' };
  assert.deepEqual(run(twins, one, two).errors, ['ambiguous-identity']);
  const labeled = { ...twins, text: 'A lever #da88a3. A switch #8ad77b.' };
  assert.equal(run(labeled, two, one).pass, true);
  const spans = [{ id: 'a', start: 0, end: 5 }, { id: 'b', start: 6, end: 12 }];
  assert.equal(score({ ...twins, text: 'lever switch' }, supply([rail, two, one], spans), engine).pass, true);
  assert.equal(run(row, { ...pads, id: 'other' }).pass, true);
  assert.equal(run(twins, { ...left, id: 'switch' }, { ...right, id: 'lever' }).pass, false);
});

test('physical overlap fails despite ordered centers and two correct support contacts', () => {
  const apart = run(twins, left, right);
  assert.equal(apart.pass, true);
  const overlap = run(twins, { ...left, place: face('back', -0.2) }, { ...right, place: face('back', 0.2) });
  assert.ok(overlap.errors.includes('sibling-coincident'));
  assert.ok(!overlap.errors.includes('measured-bias'));
  const crossed = run(twins, { ...left, size: [1, 1, 1.5], place: face('back', -0.3) },
    { ...right, size: [1, 1.5, 1], place: face('back', 0.3) });
  assert.equal(crossed.pass, false);
  assert.ok(crossed.errors.some(e => e.startsWith('sibling-')));
  const touching = run(twins, { ...left, place: face('back', -0.5) }, { ...right, place: face('back', 0.5) });
  assert.equal(touching.pass, true);
});

test('only a draft-stage RG448 earns a negative pass and only the request is sent', () => {
  const bad = { id: 'n', text: 'An #112233 box without a #443322 cone.', expected: null };
  const ok = score(bad, actual, engine);
  assert.ok(ok.pass && ok.refused);
  const crash = { Diagnostic, draftModel() { throw Object.assign(Error('broken'), { code: 'RG448' }); } };
  assert.deepEqual(score(bad, crash, engine).errors, ['failed-draft']);
  const late = score(bad, supply([rail]), { ...engine, composeModel() { return draftModel(bad.text); } });
  assert.deepEqual(late.errors, ['failed-compose']);
  assert.deepEqual(score(bad, supply([rail]), engine).errors, ['accepted-negative']);
  const calls = [];
  const spy = { Diagnostic, draftModel(...args) { calls.push(args); return actual.draftModel(args[0]); } };
  const result = compare([row, bad], { before: spy, after: spy }, engine);
  assert.deepEqual(calls, [[row.text], [row.text], [bad.text], [bad.text]]);
  assert.deepEqual(result.summary.positive.before.errors, { 'refused-positive': 1 });
  assert.deepEqual(result.summary.negative.both, ['n']);
});

test('a net gain of six needs every earlier correct refusal and a complete paired schedule', () => {
  const yes = { pass: true, stages: [], errors: [] }, no = { pass: false, stages: [], errors: ['measured-axis'] };
  const positives = Array.from({ length: 6 }, (_, id) => ({ id, negative: false, before: no, after: yes }));
  const kept = { id: 'n', negative: true, before: yes, after: yes };
  assert.equal(summary([...positives, kept]).met, true);
  assert.equal(summary([...positives, kept, { ...kept, id: 'p', negative: false, after: no }]).met, false);
  assert.equal(summary([...positives, { ...kept, after: no }, { ...kept, id: 'g', before: no }]).met, false);
  assert.equal(summary([...positives, kept, { ...kept, id: 'i', before: { ...no, errors: ['failed-draft'] } }]).complete, false);
  assert.equal(summary(positives).met, false);
  assert.throws(() => validate([row, row]));
  assert.throws(() => validate([{ ...row, text: 'x'.repeat(8193) }]));
  assert.throws(() => validate([{ ...row, expected: { ...row.expected, parts: [{ ...row.expected.parts[0], axis: 'v' }] } }]));
});

test('the checked-in protocol, judge, runner and synthetic tests match their frozen bytes', () => {
  const root = new URL('../benchmarks/authoring/face-trials/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('freeze.json', root)));
  for (const file of ['PROTOCOL.md', 'judge.mjs', 'run.mjs', '../../../test/face-trials.test.mjs']) {
    assert.equal(sha256(readFileSync(new URL(file, root))), manifest.files[file]);
  }
});
