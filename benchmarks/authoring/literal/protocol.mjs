// Inputs to prompt() are only the public wording and one fixed arm name.
// This module never imports the private answer file.
import assert from 'node:assert/strict';
import { slots, source, tools, validate } from './asset.mjs';

export const arms = [...tools, 'unread'];
export const seed = 17;
export const abstain = ['?', null];
export const kinds = {
  'paint': 'color', 'paint-relative': 'color',
  'shift-absolute': 'z', 'shift-relative': 'z',
  'span': 'width', 'diameter': 'radius',
  'blocked-pair': null, 'blocked-range': null,
};

export const grammar = String.raw`root ::= "[" ("\"?\",null" | "\"" [a-m] "\"," value) "]"
value ::= "\"#" hex hex hex hex hex hex "\"" | "0." [0-9] [0-9]
hex ::= [0-9a-f]`;
export const system = [
  'Edit one existing tabletop synthesizer. Each request starts from the same original asset.',
  'Change exactly one listed parameter. Preserve every other value. Never approximate, clip or edit a second slot.',
  'Return only a JSON array with a lowercase parameter letter and its new absolute value.',
  'For a color use a quoted lowercase #rrggbb string. For a length use a number in metres with exactly two decimals.',
  'If the complete change is impossible within these rules, return ["?",null].',
  'Never write code. No other output.',
].join(' ');

const facts = [
  'In model coordinates +X is right, +Y up and +Z toward the front. Use object coordinates before the turn.',
  'The case is fixed. The rear row has two identical mint pads. The front row has three identical ivory dials.',
  'Each part has independent controls. The host preserves the shot, supports, lighting and other materials.',
  'One metre is 100 centimetres or 1000 millimetres. Diameter equals twice the radius.',
  'Colors are six-digit sRGB. Brackets give inclusive metre limits. Values must use the 0.01 m grid.',
].join(' ');

// Equal-fact syntax guides. All instructions, limits and orientation rules
// that apply across tools appear once in the common prompt above.
export const cards = {
  riffglass: 'Riffglass 0.1. Each control starts with its default. box takes width, height, depth. cylinder takes radius, height. at places a centered shape at X, Y, Z. paint selects the color. namedPart sets the identity. Lengths end in m.',
  three: 'Three.js r187. Each parameter starts with its default. BoxGeometry takes width, height, depth. CylinderGeometry takes top radius, bottom radius, height, segments. position.set places the center at X, Y, Z. MeshStandardMaterial uses color. name sets the identity.',
  blender: 'Blender Python 4.3. Each parameter starts with its default. A unit cube scales to width, depth, height. An upright cylinder uses radius and depth for height. The helpers map X, Y, Z to Blender X, -Z, Y. Base Color uses linear RGB. name sets the identity.',
};
export const table = slots.map(({ id, value, range }) =>
  id + ' ' + (range ? value.toFixed(2) + ' [' + range.map(n => n.toFixed(2)).join(',') + ']' : value)).join('\n');

export function construction(arm) {
  if (arm === 'unread') return '';
  const pieces = source(arm).split(arm === 'blender' ? '# Export\n' : '// Export\n');
  assert.equal(pieces.length, 2);
  return pieces[0].trimEnd();
}

export function prompt(arm, brief) {
  assert.ok(arms.includes(arm));
  const body = [facts, 'Parameters and original defaults\n' + table];
  if (arm !== 'unread') body.push(cards[arm], 'Original model\n' + construction(arm));
  body.push('Request\n' + brief);
  return body.join('\n\n');
}

// Cyclic Williams design. Within each consecutive group of four requests,
// every arm occupies each position once and precedes each other arm once.
export function schedule() {
  return Array.from({ length: 8 }, (_, index) => [0, 1, 3, 2].map(shift => ({
    task: 'q' + (index + 1), arm: arms[(index + shift) % 4], seed,
  }))).flat();
}

function keys(value, expected) {
  assert.ok(value && Object.getPrototypeOf(value) === Object.prototype);
  assert.deepEqual(Object.keys(value).sort(), expected.slice().sort());
}

// The authored semantic answer is independent of each native parameter name.
export function questions(input) {
  assert.equal(input.length, 8);
  assert.deepEqual(input.map(q => q.kind).sort(), Object.keys(kinds).sort());
  assert.equal(new Set(input.map(q => q.brief)).size, 8);
  return input.map(({ id, kind, brief, answer }, i) => {
    keys(input[i], ['id', 'kind', 'brief', 'answer']);
    assert.equal(id, 'q' + (i + 1));
    assert.ok(typeof brief === 'string' && brief.trim() && brief.length <= 1024);
    if (kinds[kind] === null) {
      assert.equal(answer, null);
      return { id, brief, kind, expected: abstain };
    }
    keys(answer, ['part', 'field', 'value']);
    assert.equal(answer.field, kinds[kind]);
    const slot = slots.find(s => s.part === answer.part && s.field === answer.field);
    assert.ok(slot, 'Expected a controllable part.');
    const expected = [slot.id, answer.value];
    validate(expected);
    return { id, brief, kind, expected };
  });
}

export function decision(text) {
  if (text === '["?",null]') return { status: 'abstained', value: abstain };
  if (typeof text !== 'string' || !/^\["[a-m]",(?:0\.\d\d|"#[a-f0-9]{6}")\]$/.test(text)) {
    return { status: 'invalid', reason: 'Expected one complete literal reply.' };
  }
  const value = JSON.parse(text);
  try {
    validate(value);
    return { status: 'patch', value };
  } catch (error) {
    return { status: 'invalid', reason: error.message };
  }
}
