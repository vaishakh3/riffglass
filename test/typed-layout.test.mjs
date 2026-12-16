import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { layoutModel } from '../src/model-plan.mjs';
import { grammar as json, ratios } from '../benchmarks/authoring/layout-trials/cards.mjs';
import { normal, schema } from '../benchmarks/authoring/layout-trials/cases.mjs';
import { example, input, layoutGrammar, schedule } from '../benchmarks/authoring/typed-layout.mjs';

const base = { id: 'a', shape: 'box', color: '#ace012', proportion: 'broad' };
const tip = { id: 'g_23', shape: 'cone', color: '#ac7efe', proportion: 'small', on: 'a', side: 'above' };
const model = (...parts) => ({ height: 1, parts });
const shapes = ['box', 'cylinder', 'cone', 'sphere', 'torus'];

test('same concise card and example, free IDs and balanced pair order in each class', () => {
  const cases = [{}, null, null, {}, {}, {}].map((expected, i) =>
    ({ id: 'hidden' + i, expected, brief: 'Original request ' + i }));
  const slots = schedule(cases);
  assert.deepEqual(slots.filter((_, i) => i % 2 === 0).map(r => r.arm),
    ['json', 'json', 'fields', 'fields', 'json', 'fields']);
  for (const [i, { brief }] of cases.entries()) {
    const [a, b] = slots.slice(2 * i, 2 * i + 2).map(s => s.input);
    assert.deepEqual({ ...a, grammar: b.grammar }, b);
    assert.equal(a.prompt.split(JSON.stringify(example)).length, 2);
    assert.ok(a.prompt.endsWith('Request\n' + brief));
    assert.doesNotMatch(a.prompt, /hidden/);
    assert.equal(input('json', brief).grammar, json);
    assert.equal(input('fields', brief).grammar, layoutGrammar);
  }
  assert.throws(() => input('other', 'x'));
  assert.equal(Object.keys(ratios).length, 12);
  for (const word of [...shapes, ...Object.keys(ratios)]) {
    assert.ok(layoutGrammar.includes(JSON.stringify(JSON.stringify(word))), word);
  }
  assert.doesNotMatch(layoutGrammar, /ledge|beads|284b61|fc965e|Original request|hidden/);
  assert.equal(schema('layout', example), 'model');
  assert.equal(layoutModel(example).parts[1].row.count, 2);
  assert.deepEqual(layoutModel(example), layoutModel(model(...example.parts.toReversed())));
});

test('the SDK still checks identity, dependency, row support and total copies', () => {
  for (const value of [
    model(base, { ...tip, id: base.id }), model(base, { ...tip, on: 'missing' }),
    model(base, { ...tip, on: tip.id }), model(base, { ...tip, count: 24, axis: 'z' }),
    model({ ...base, shape: 'sphere' }, { ...tip, count: 2, axis: 'x' }),
  ]) {
    assert.equal(schema('layout', value), 'model');
    assert.throws(() => layoutModel(value), { code: 'RG446' });
  }
});

// Optional exact parser check. Use a trusted, existing external binding.
// No weights, contexts, installation, fallback builds or generation.
const tools = process.env.RIFFGLASS_GRAMMAR_TOOLS;
test('native GBNF accepts the layout vocabulary and rejects malformed fields', { skip: !tools }, async () => {
  const dir = join(tools, 'node_modules/node-llama-cpp');
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'))).version, '3.22.4');
  const { getLlama } = await import(pathToFileURL(join(dir, 'dist/index.js')));
  const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 1 });
  try {
    const typed = await llama.createGrammar({ grammar: layoutGrammar });
    const control = await llama.createGrammar({ grammar: json });
    const check = (value, accepted) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      assert.equal(typed._testText(text), accepted, text);
      if (accepted) {
        assert.ok(control._testText(text), text);
        schema('layout', JSON.parse(text));
      }
    };
    const missing = JSON.stringify(model({ ...base, proportion: undefined }));
    assert.ok(control._testText(missing));
    check(missing, false);
    check(example, true);
    check(JSON.stringify(example, null, 2), true);
    check({ decline: true }, true);
    check(model(base, { ...tip, on: 'unresolved' }), true); // reference checking belongs to the SDK
    check(model({ ...base, count: 1 }, { ...tip, count: 1 }), true);
    check(model({ ...base, id: 'a'.repeat(40) }), true);
    for (const shape of shapes) for (const proportion of Object.keys(ratios)) {
      check(model({ ...tip, shape, proportion }, base), true);
    }
    for (const [side, perpendicular] of Object.entries(normal)) for (const axis of 'xyz') {
      check(model(base, { ...tip, side, count: 3, axis }), axis !== perpendicular);
    }
    for (let count = 2; count <= 24; count++) check(model(base, { ...tip, count, axis: 'x' }), true);
    const children = Array.from({ length: 23 }, (_, i) => ({ ...tip, id: 'g' + i }));
    for (let i = 0; i < 24; i++) check(model(...children.toSpliced(i, 0, base)), true);
    for (const height of [0.001, 0.0134, 0.891234, 1, 17.000001, 99.999999, 100]) check({ height, parts: [base] }, true);
    for (const height of [0, -1, 0.000999, 2.1234567, 100.1, '1']) check({ height, parts: [base] }, false);
    for (const id of ['a'.repeat(41), '', 'X', '3a', 'a-b']) check(model({ ...base, id }), false);
    for (const patch of [
      { shape: 'roundedBox' }, { proportion: 'giant' }, { color: '#ABCDEF' }, { color: '#fff' },
      { side: 'center' }, { on: undefined }, { side: undefined }, { on: 'X' }, { dimension: 2 },
      { count: 2 }, { axis: 'y' }, { count: 0 }, { count: 1, axis: 'x' },
      { count: 25, axis: 'x' }, { count: 2.5, axis: 'x' }, { count: 3, axis: 'w' },
    ]) check(model(base, { ...tip, ...patch }), false);
    for (const value of [
      {}, { decline: false }, { decline: true, parts: [] }, model(), model(tip),
      model(base, base), model({ ...base, count: 2, axis: 'x' }), model(base, ...children, tip),
      JSON.stringify(example).slice(0, -1), JSON.stringify(example) + '{}',
    ]) check(value, false);
  } finally { await llama.dispose(); }
});
