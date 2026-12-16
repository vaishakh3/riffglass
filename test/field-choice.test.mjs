import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { partGrammar, controlGrammar } from '../benchmarks/authoring/field-choice.mjs';
import { partMetres } from '../src/part-units.mjs';

const part = {
  columns: ['part', 'field', 'value', 'range', 'also'], unit: 'm',
  rows: [
    ['rim/dial-1', 'radius', 0.33, [0.2, 0.5], []],
    ['face', 'width', 0.5, [0.2, 0.7], []],
    ['rim/dial-1', 'color', '#cc66bb', null, ['Other']],
    ['face', 'x', 0.1, [-1, 1], []],
    ['face', 'height', 0.4, [0.2, 0.9], []],
    ['face', 'depth', 0.25, [0.2, 0.6], []],
    ['rim/dial-1', 'y', 0, [-1, 1], []],
    ['rim/dial-1', 'z', 0.3, [-1, 1], []],
  ],
};
const typed = {
  columns: ['id', 'type', 'value', 'options?'],
  rows: [
    ['main.rg#span', 'Length', 0.33, { unit: 'm', range: [0.2, 0.5], step: 0.01 }],
    ['kit/trim.rg#paint', 'String', '#cc66bb', { format: 'hex6' }],
  ],
};
const binding = { columns: [...typed.columns, 'binding'], rows: typed.rows.map(r => [...r, ['face', 'x']]) };

test('sheet names and types alone determine grammar and annotations do not change it', () => {
  const saved = structuredClone(part);
  const text = partGrammar(part);
  assert.deepEqual(part, saved);
  const changed = { ...part, target: 'Other', sheetRevision: 'rev',
    rows: part.rows.map(([id, field]) => [id, field, 'secret', null, []]) };
  assert.equal(partGrammar(changed), text);
  assert.doesNotMatch(text, /cc66bb|Other|0\.33|secret|rev/);
  assert.equal(controlGrammar(typed), controlGrammar(binding));
  assert.doesNotMatch(controlGrammar(typed), /cc66bb|0\.33|0\.01|face/);
  for (const [build, sheet] of [[partGrammar, part], [controlGrammar, typed]]) {
    assert.equal(build({ ...sheet, rows: [] }), 'root ::= "null"');
    assert.ok(Buffer.byteLength(build(sheet)) < 1024);
    assert.throws(() => build({ ...sheet, rows: [...sheet.rows, sheet.rows[0]] }), TypeError);
    assert.throws(() => build({ ...sheet, rows: Array(49).fill(sheet.rows[0]) }), RangeError);
    assert.throws(() => build({ ...sheet, rows: Array(1) }), TypeError);
  }
});

test('reject malformed or unsupported sheets without silently narrowing the options', () => {
  const set = (sheet, row) => ({ ...sheet, rows: [row] });
  for (const bad of ['bad"\nroot ::= "yes', 'a\\b', '', '2lead', 'a//b', 'x'.repeat(65)]) {
    assert.throws(() => partGrammar(set(part, [bad, 'width', 0, [0, 1], []])), TypeError);
  }
  for (const field of ['diameter', 'weight', 'color"']) {
    assert.throws(() => partGrammar(set(part, ['rim', field, 0, [0, 1], []])), TypeError);
  }
  assert.throws(() => partGrammar({ ...part, unit: 'cm' }), TypeError);
  for (const [type, options] of [
    ['Bool', {}], ['Length', { unit: 's' }], ['Length', { unit: 'm', readOnly: true }], ['String', {}],
  ]) assert.throws(() => controlGrammar(set(typed, ['file.rg#test', type, 0, options])), TypeError);
  for (const id of ['a.rg#bad"', 'file', 'file.rg#x\nroot', 'a'.repeat(160) + '.rg#x']) {
    assert.throws(() => controlGrammar(set(typed, [id, 'Length', 0, { unit: 'm' }])), TypeError);
  }
  const large = n => Array.from({ length: 48 }, (_, i) => ['a'.repeat(n) + '.rg#x' + i, 'Length', 0, { unit: 'm' }]);
  assert.ok(Buffer.byteLength(controlGrammar({ ...typed, rows: large(100) })) <= 8192);
  assert.throws(() => controlGrammar({ ...typed, rows: large(150) }), RangeError);
});

// Same optional parser check as typed-layout. No models or contexts.
const tools = process.env.RIFFGLASS_GRAMMAR_TOOLS;
test('native GBNF keeps each name with its fields and value syntax', { skip: !tools }, async () => {
  const dir = join(tools, 'node_modules/node-llama-cpp');
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'))).version, '3.22.4');
  const { getLlama } = await import(pathToFileURL(join(dir, 'dist/index.js')));
  const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 1 });
  try {
    const check = async grammar => {
      const parser = await llama.createGrammar({ grammar });
      return (value, expected) => {
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        assert.equal(parser._testText(text), expected, text);
        if (expected) JSON.parse(text);
      };
    };
    const p = await check(partGrammar(part)), c = await check(controlGrammar(typed));
    const empty = await check(partGrammar({ ...part, rows: [] }));
    for (const accept of [p, c, empty]) {
      accept(null, true);
      for (const bad of [[], {}, true, 'null[]', 'nul', '[1, 2]']) accept(bad, false);
    }
    empty(['face', 'width', '1m'], false);
    for (const name of ['face', 'rim/dial-1', 'face2']) {
      for (const field of ['width', 'height', 'depth', 'radius', 'diameter', 'x', 'y', 'z', 'color']) {
        const offered = part.rows.some(([id, f]) => id === name && f === (field === 'diameter' ? 'radius' : field));
        p([name, field, '12cm'], offered && field !== 'color');
        p([name, field, 'by', '-2 mm'], offered && field !== 'color');
        p([name, field, '#12A9fc'], offered && field === 'color');
      }
    }
    for (const value of ['+.5 mm', '1.23cm', '-4m', '.001m', '0m', '0002mm']) {
      assert.ok(Number.isFinite(partMetres(value)));
      p(['face', 'x', value], true);
    }
    p('[ \n "face" , "x", "by", "+.2 m" ]', true);
    p(['face', 'x', 'by', '+' + '0'.repeat(20) + '.' + '0'.repeat(38) + '1 mm'], true);
    for (const value of ['1', '2in', '3e2m', '1.m', '+-', '1 mm ', '1  m', 42, '1'.repeat(21) + 'm',
      '.' + '0'.repeat(40) + 'cm']) p(['face', 'x', value], false);
    for (const bad of [
      ['face', 'x', 'by', '2m'], ['face', 'x', 'to', '-2m'], ['face', 'x', '1m', '1m'],
      ['rim/dial-1', 'color', 'by', '+1m'], ['rim/dial-1', 'color', '#fff'],
      [0, 'x', '1m'], ['face', 'x'], '["face","x","2m"][]', '[     "face","x","2m"]',
    ]) p(bad, false);
    c(['main.rg#span', -0.1], true);
    c('["main.rg#span",1e-3]', true);
    c(['kit/trim.rg#paint', '#Aa02ef'], true);
    for (const bad of [
      ['kit/trim.rg#paint', '#ABCDEF0'], ['kit/trim.rg#paint', 1], ['main.rg#span', '#ffccbb'],
      ['main.rg#span', '5cm'], ['main.rg#unknown', 1], ['main.rg#span', 1, 2],
      '["main.rg#span",01]', '["main.rg#span",+1]', '["main.rg#span",1e999]',
    ]) c(bad, false);
  } finally { await llama.dispose(); }
});
