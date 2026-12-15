import assert from 'node:assert/strict';
import test from 'node:test';
import { compile, encodeProgram } from '../src/compiler.mjs';
import { applyControlPatch, controlPatch } from '../src/control-value.mjs';
import { formatModule } from '../src/format.mjs';
import { literalEdits } from '../playground/controls.mjs';

const graph = text => compile('main.rg', () => text).declarations;
const first = text => graph(text).get('main.rg#tilt');
const angle = expression => `const tilt: Angle = control(${expression}, min = -90deg, max = 90deg, step = 1deg)`;

test('a negative control spans precisely the minus and its complete operand', () => {
  const plain = angle('-1deg');
  const program = text => encodeProgram([...graph(text)]).language;
  for (const literal of ['-(1deg)', '-((1deg))', '-  ( ( 1deg ) )', '-1deg']) {
    const text = angle('(' + literal + ')') + ' // keep )\r\n';
    assert.equal(program(text), program(plain));
    for (const value of [-1, 2.5, -3.75]) {
      const patch = controlPatch(text, first(text), value);
      assert.equal(patch.before, literal);
      const edited = applyControlPatch(text, patch);
      assert.equal(edited, value === -1 ? text : text.replace(literal, value + 'deg'));
      assert.equal(first(edited).control.value, value);
    }
  }
});

test('a grouped sign keeps adjacent comments and unit suffixes on edits and undo', () => {
  const original = [
    'const tilt: Time = control(( // outer group',
    '   -( ( 1.25ms ) ) // keep )',
    '), min = -2ms, max = 6ms, step = 1ms) const gate: Bool = control(true)',
    '',
  ].join('\r\n');
  let source = original;
  const edits = literalEdits(() => source, (file, text) => { source = text; });
  const bind = () => edits.bind([...graph(source)].map(([id, { type, control }]) => ({ id, type, control })));
  bind();
  edits.edit('main.rg#tilt', 3.5);
  assert.equal(source, original.replace('-( ( 1.25ms ) )', '3.5ms'));
  bind();
  edits.edit('main.rg#gate', false);
  assert.equal(source, original.replace('-( ( 1.25ms ) )', '3.5ms').replace('true', 'false'));
  edits.history(false);
  edits.history(false);
  assert.equal(source, original);
  const formatted = formatModule('main.rg', original).text;
  const patch = controlPatch(formatted, first(formatted), -0.75);
  assert.equal(first(applyControlPatch(formatted, patch)).control.value, -0.75);
});

test('grouping inside the signed literal must fit on its one editable line', () => {
  for (const expression of ['-(\n1deg)', '-(1deg\n)', '-((1deg) // keep\r\n)', '- // comment\n(1deg)']) {
    assert.throws(() => first(angle(expression)), error =>
      error.code === 'RG429' && error.location.line === 1 && /one line/.test(error.message));
  }
});

test('a drag updates later controls on the same line, including live offsets after a rebind', () => {
  const original = 'const tilt: Int = control(-(1), min = -5, max = 5, step = 1) const gate: Bool = control(true)';
  let source = original;
  const edits = literalEdits(() => source, (file, text) => { source = text; });
  const bind = () => edits.bind([...graph(source)].map(([id, { type, control }]) => ({ id, type, control })));
  bind();
  edits.edit('main.rg#tilt', 3, true);
  assert.equal(edits.jump('main.rg#gate').offset, source.indexOf('true'));
  bind();
  edits.edit('main.rg#tilt', -4, true);
  edits.finish();
  edits.edit('main.rg#gate', false);
  assert.equal(source, original.replace('-(1)', '-4').replace('true', 'false'));
  bind();
  edits.history(false);
  edits.history(false);
  assert.equal(source, original);
});
