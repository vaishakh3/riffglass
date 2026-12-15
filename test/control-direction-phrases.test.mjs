import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDirection } from '../src/control-direction.mjs';

const control = (id, label, type, value, unit = '') => ({
  id: 'score.rg#' + id, name: id, kind: typeof value, label, type, value, unit,
});
const score = [
  control('x', 'Page width', 'Length', 0.21, 'm'),
  control('y', 'Page height', 'Length', 0.3, 'm'),
  control('lead', 'Opening heading', 'String', 'Warm up'),
  control('end', 'Closing heading', 'String', 'Finale'),
  control('grid', 'Staff bars per line', 'Int', 4),
  control('ink', 'Border color', 'String', '#132a43'),
];
const target = 'ViolaGuide', other = 'CelloGuide';
function read(request, controls = score, outputs = [target, other], type = 'Video') {
  const consumers = id => id.endsWith('#ink') ? outputs : [target];
  return resolveDirection(controls, request, consumers, target, outputs, type);
}

test('bind inflected requests to the declared property and typed value', () => {
  for (const [request, name, value] of [
    ['How about 180mm for the page width?', 'x', 0.18],
    ['Narrow the page to 19cm. Keep the height fixed.', 'x', 0.19],
    ['Widen the page itself to 260 mm, leave height alone', 'x', 0.26],
    ['Use 25cm for the width of the page in this video. CelloGuide must remain unchanged.', 'x', 0.25],
    ['Can we use 28 cm for page height in ViolaGuide only? Keep the other exports intact.', 'y', 0.28],
    ['The opening heading is fine, so leave it. Try 5 bars on each line for the staff.', 'grid', 5],
    ['Use 6 bars per line for the staff.', 'grid', 6],
    ['Label the closing shot “  Bow, then exit  ” as its heading', 'end', '  Bow, then exit  '],
    ['Set opening heading to "Prelude", keep the heading on the closing shot as written.', 'lead', 'Prelude'],
    ['Match the border to this swatch #325669', 'ink', '#325669'],
    ['The swatch for the border is #8d2a09. Please use that colour.', 'ink', '#8d2a09'],
    ['Change the border color to #26367c for both guides.', 'ink', '#26367c'],
    ['Set the border color to #8aaadf. It’s okay if Cello Guide changes too.', 'ink', '#8aaadf'],
    ['I need a page height of 32cm for this video. Could you do that?', 'y', 0.32],
  ]) {
    const result = read(request);
    assert.deepEqual([result.control?.name, result.value], [name, value], request);
  }
});

test('reject incorrect directions, incomplete references and conflicting scope', () => {
  for (const request of [
    'Narrow the page to 27 cm', 'Widen the page by 2cm', 'Widen the page to 250ms',
    'Narrow the page to 18 cm, keep the width fixed',
    'Set the page width to 20cm, keep the unknown settings unchanged',
    'Use 5 bars per line for the orchestra', 'Use 5.6 bars per line for the staff',
    'The opening heading looks good, so keep it. Set opening heading to "New".',
    'Label the shot "Hello" as its heading', 'Label the closing shot Hello as its heading',
    'Set closing heading to "End" without changing the heading on the closing shot',
    'Match opening heading to the swatch, #17bf02', 'Match border to this swatch: indigo',
    'The swatch for the border is #5aff72. Please apply it to the heading.',
    'Set border color to #112233 in ViolaGuide only',
    'Try #112233 for border color in Cello Guide only',
    'Set border color to #112233. Cello Guide should stay the same.',
    'Try #112233 for border color in this film. Leave the other outputs alone.',
    'Set page height to 26cm for both guides', 'Set border color to #172254 on both posters',
    'Set the border color to #283654. It is fine if PianoGuide changes too.',
    'Set border color to #112233. It is fine if CelloGuide changes and page height changes too.',
    'Set the border color to #112233. It is not fine if Cello Guide changes too.',
    'Raise the page width by 2 cm. Can you do that?',
    'Set the page width to 22cm and height to 25cm. Can you do that?',
  ]) assert.equal(read(request).control, undefined, request);
});

test('guard aliases, sibling properties and multiple export names against collisions', () => {
  const collides = extra => [...score, extra];
  const low = control('lower', 'Closing shot heading', 'String', 'Finish');
  assert.equal(read('Label the closing shot "Coda" in its heading', collides(low)).control, undefined);
  assert.equal(read('Label the closing shot "Coda" in its heading', score, [target], 'Mesh').control, undefined);
  const alt = { ...control('rows', 'Columns', 'Int', 2), aliases: ['Column height'] };
  assert.equal(read('Narrow page to 20cm, leave height alone', collides(alt)).control, undefined);
  const extra = [target, other, 'PianoGuide'];
  assert.equal(read('Use #ffffcc for border color in both guides', score, extra).control, undefined);
  assert.equal(read('Set border to #111222. It is fine if CelloGuide changes too.', score, extra).control, undefined);
  const shared = 'Set border to #111222. It is fine if CelloGuide and PianoGuide change too.';
  assert.equal(read(shared, score, extra).value, '#111222');
  const pair = control('pair', 'Cello Guide and Piano Guide', 'Bool', true);
  assert.equal(read(shared.replace('CelloGuide and PianoGuide', pair.label), collides(pair), extra).control, undefined);
});

test('scope qualifiers cannot swallow a full alias or grant access to another output', () => {
  const heading = 'Use "Coda" for closing heading in Viola Guide only';
  const shadow = { ...control('local', 'Local heading', 'String', 'Coda'), aliases: ['Closing heading in Viola Guide only'] };
  assert.equal(read(heading).control.name, 'end');
  assert.equal(read(heading, [...score, shadow]).control, undefined);
  const both = 'Use #336633 for border color in both guides';
  assert.equal(read(both).control.name, 'ink');
  for (const alias of ['Both guides', 'Both the guides', 'Cello Guide', 'Border color in both guides']) {
    const extra = { ...control('mode', 'Mode', 'Bool', true), aliases: [alias] };
    assert.equal(read(both, [...score, extra]).control, undefined, alias);
  }
  const three = [target, other, 'FluteGuide'];
  const ask = text => resolveDirection(score, text, () => [target, other], target, three, 'Video');
  assert.equal(ask(both).control, undefined);
  assert.equal(ask('Set border color to #336633. It is fine if CelloGuide changes too.').control.name, 'ink');
  assert.equal(ask('Set border color to #336633 in ViolaGuide only. It is fine if CelloGuide changes too.').control, undefined);
});

test('a short protection needs the same qualifier and cannot shadow part of the edited property', () => {
  const width = { ...control('banner', 'Banner width', 'Length', 0.28, 'm'), aliases: ['Width'] };
  for (const text of ['Widen page to 28cm, leave the width unchanged', 'Set page width to 28cm. Width must stay the same.']) {
    assert.equal(read(text, [...score, width]).control, undefined, text);
  }
  const page = control('caption', 'Page', 'Bool', true);
  assert.equal(read('Widen page to 28cm, keep page untouched', [...score, page]).control, undefined);
  const heading = control('head', 'Page heading width', 'Length', 0.21, 'm');
  const more = [...score, heading];
  assert.equal(read('Set page heading width to 28cm, keep height unchanged', more).control, undefined);
  assert.equal(read('Set page heading width to 28cm, keep page height unchanged', more).control.name, 'head');
});

test('a stated preservation condition must match one exact current value', () => {
  for (const [request, name] of [
    ['Keep page height at 30cm and set page width to 19cm', 'x'],
    ['Set page height to 36cm but keep page width at 210mm', 'y'],
    ['Keep opening heading at "Warm up" and set closing heading to "Done"', 'end'],
    ['Set opening heading to "Warm up " and keep closing heading at "Finale"', 'lead'],
    ['Keep border color at #132A43, set page width to 22cm', 'x'],
  ]) assert.equal(read(request).control?.name, name, request);
  for (const request of [
    'Keep page height at 31cm and set page width to 19cm',
    'Set page height to 36cm but keep page width at 210',
    'Keep opening heading at "Warm up " and set closing heading to "Done"',
    'Keep opening heading at "warm up" and set closing heading to "Done"',
    'Keep opening heading at "Warm up" and set opening heading to "Done"',
    'Keep border color at #222222, set page width to 22cm',
    'Set page height to 36cm but keep page width at 210mm at 21cm',
    'Set page height to 36cm but keep CelloGuide at 21cm',
  ]) assert.equal(read(request).control, undefined, request);
  const shadow = control('copy', 'Page width at 21cm', 'Int', 3);
  assert.equal(read('Keep page width at 21cm, set page height to 45cm', [...score, shadow]).control, undefined);
});

test('bind a negative alternative or self-correction to the same literal and subject', () => {
  assert.equal(read('Set page height to 36cm. Actually, make that 40cm').value, 0.4);
  assert.equal(read('Set page width to 19cm, not 20cm').value, 0.19);
  assert.equal(read('Set closing heading to "A", not "B"').value, 'A');
  for (const request of [
    'Set page width to 19cm, not 190mm',
    'Set page width to 19cm, not page height',
    'Set page height to 36cm. Actually, make that page width 40cm',
    'Set closing heading to "A", not "A"',
    'Set closing heading to "A", not B',
    'Set page width to 19cm, not 20cm, not 21cm',
  ]) assert.equal(read(request).control, undefined, request);
  const length = { ...control('span', 'Freeze duration', 'Time', 3, 's'), aliases: ['Hold time'] };
  const all = [...score, length];
  assert.equal(read('Set hold time to 4000ms', all).value, 4);
  assert.equal(read('Change hold time to 4s, keep the page height unchanged', all).value, 4);
  assert.equal(read('Change hold time to 4s, keep freeze duration unchanged', all).control, undefined);
});

test('explicit values cannot turn a conflicting name into a safe guard or excluded preset', () => {
  const width = control('banner', 'Width', 'Length', 0.21, 'm');
  const heading = control('news', 'Heading', 'String', 'Warm up');
  const clock = control('time', 'Time', 'Time', 2, 's');
  const hold = control('hold', 'Hold time', 'Time', 3, 's');
  const all = [...score, width, heading, clock, hold];
  for (const prompt of [
    'Widen page to 28cm, leave the width at 21cm',
    'Set opening heading to "Arrival", keep heading at "Warm up"',
    'Set page width to 28cm, hold time at 2s',
    'Hold time at 2s, set page width to 28cm',
  ]) assert.equal(read(prompt, all).control, undefined, prompt);
  const border = { ...score.at(-1), choices: [
    { label: 'Coral', value: '#ff0077' }, { label: 'Teal', value: '#12aaaa' }, { label: 'Page', value: '#333333' },
  ] };
  const palette = [border, { ...width, aliases: ['Page'] }];
  const ask = option => read('Set border color to Coral, not ' + option, palette, [target, 'Teal']);
  for (const option of ['Teal', 'the Teal', 'Page', 'the page']) assert.equal(ask(option).control, undefined);
  assert.equal(ask('the Teal preset').value, '#ff0077');
});
