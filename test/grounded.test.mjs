import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { checkSource, composeModel, draftModel } from 'riffglass';
import { grounded } from '../benchmarks/authoring/grounded.mjs';
import { layoutGrammar } from '../benchmarks/authoring/layout.mjs';

const [inventory, review] = grounded.modes;
const brief = 'A broad box platform #ff9911 with two small blue spheres (#123def) above the platform. Height 16 cm.';
const ctx = (mode, text, extra = {}) => ({ brief, mode: mode.id, contract: 'A prop.', text, ...extra });
const fixed = '[["broad","origin"],["small","above a"]]';

test('the same inventory and contract are supplied with and without a suggested layout', () => {
  const base = grounded.prompt(ctx(inventory));
  const proposed = grounded.prompt(ctx(review));
  assert.equal(inventory.system, review.system);
  assert.ok(proposed.startsWith(base));
  assert.ok(proposed.includes(fixed));
  assert.ok(!base.includes(fixed));
  assert.ok(base.includes('["b","blue_sphere",2,"sphere","#123def"]'));
  const control = inventory.lower(ctx(inventory, fixed));
  assert.equal(control.metadata.identical, true);
  assert.equal(control.metadata.changed, 0);
  assert.deepEqual(control.plan, draftModel(brief).plan);
  assert.deepEqual(review.lower(ctx(review, '[]')).plan, control.plan);
  assert.equal(review.lower(ctx(review, fixed)).metadata.operation, 'layout');
  assert.equal(grounded.reference(ctx(inventory)).metadata.operation, 'draft');
  assert.deepEqual(grounded.reference(ctx(inventory)).plan, control.plan);
  const changed = review.lower(ctx(review, '[["tiny","origin"],["tall","below-left a"]]'));
  assert.equal(changed.metadata.changed, 2);
  assert.deepEqual(changed.plan.parts.map(p => p.color), ['#ff9911', '#123def']);
  assert.equal(changed.plan.parts[1].row.count, 2);
  assert.ok(changed.plan.parts[1].place.offset[0] < 0);
  assert.deepEqual(checkSource(composeModel(changed.plan)), []);
  for (const bad of ['[]', 'null', '[["small","origin"]]', '[[],[]]', '[["a","origin"],["tiny","above a"]]',
    '[["small","origin"],["tiny","left b"]]', '[["small","origin"],["tiny","left aa"]]',
    '[["small","origin"],["tiny","right a","extra"]]']) assert.throws(() => inventory.lower(ctx(inventory, bad)));
});

test('revisions are one bounded change on the accepted parent only', () => {
  const parent = inventory.lower(ctx(inventory, fixed));
  const original = JSON.stringify(parent);
  const edit = { parent, parentBrief: brief, brief: 'Repaint the platform #332200.' };
  const ref = grounded.reference(edit);
  const first = inventory.lower(ctx(inventory, '["a","#332200"]', edit));
  const second = review.lower(ctx(review, '["a","#332200"]', edit));
  assert.deepEqual(first, second);
  assert.deepEqual(ref, first);
  assert.equal(JSON.stringify(parent), original);
  assert.equal(composeModel(first.plan), composeModel(parent.plan).replace('#ff9911', '#332200'));
  assert.equal(grounded.prompt(ctx(inventory, '', edit)), grounded.prompt(ctx(review, '', edit)));
  assert.equal(grounded.reference({ ...edit, brief: 'Repaint #332200' }).plan, null);
  assert.equal(grounded.reference({ ...edit, brief: 'Change #123def to #113344' }).metadata.group, 1);
  for (const wrong of ['["aa","#332200"]', '["c","#332200"]', '["b","none"]', '[]', '["b","#332200","c"]']) {
    assert.throws(() => review.lower(ctx(review, wrong, edit)));
  }
});

test('unparsed inventory falls back for both models and does not pass the reference', () => {
  const extra = { brief: 'Design a tiny souvenir in a theme of your choice.' };
  const raw = '[1,1,[["a","one","sphere","small","#fdefff","origin"]]]';
  assert.equal(grounded.reference(extra).plan, null);
  assert.equal(grounded.prompt(ctx(inventory, raw, extra)), grounded.prompt(ctx(review, raw, extra)));
  for (const arm of grounded.modes) {
    const value = ctx(arm, raw, extra);
    assert.equal(arm.grammar(value), layoutGrammar('proportions'));
    assert.equal(arm.lower(value).metadata.operation, 'fallback');
    assert.deepEqual(checkSource(composeModel(arm.lower(value).plan)), []);
  }
});

test('prompt construction is independent of task IDs, registry, seed and private fields', () => {
  const right = { ...ctx(review), task: 'secret', seed: 311, variant: 'never share', expected: ['private'] };
  assert.equal(grounded.prompt(right), grounded.prompt(ctx(review)));
  assert.equal(review.grammar(right), review.grammar(ctx(review)));
  const previous = { text: '[]', check: { errors: ['Fix the order.'], hidden: 'private' } };
  const corrected = grounded.prompt({ ...right, previous });
  assert.match(corrected, /Fix the order/);
  assert.doesNotMatch(corrected, /secret|private|never share/);
  for (const path of ['../benchmarks/authoring/grounded.mjs', '../src/brief.mjs']) {
    assert.doesNotMatch(readFileSync(new URL(path, import.meta.url), 'utf8'), /from ['"].*(judge|holdout|briefs\.json)|ctx\.(task|variant)|readFileSync|fetch\(/);
  }
});
