import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSource, composeModel, draftModel } from 'riffglass';

const asset = 'A flat #e76637 box base. A small #eeddaa sphere bead above base.';
const standard = draftModel(asset + ' Overall height 18 cm.');

test('a global measurement stays separate from the dimensions and positions of the pieces', () => {
  for (const phrase of [
    '0.18 metres high overall', '18cm tall overall', '180 mm in height overall', 'Overall 0.18 m high',
    '0.18 meters tall from bottom to top', '180 mm high from top to bottom',
    'Make the whole model 18 cm high', 'The entire assembly should be exactly 0.18 m tall',
    'The whole object measures 180mm in height',
  ]) {
    for (const text of ['🪷 ' + phrase + '. ' + asset, asset + ' ' + phrase + '.']) {
      const { plan, height, inventory } = draftModel(text);
      assert.deepEqual(height, [0.18, 0.18], text);
      assert.deepEqual(plan, standard.plan, text);
      for (const part of inventory) {
        assert.ok(text.slice(part.start, part.end).includes(part.id), text);
        assert.equal(text.slice(part.swatch, part.swatch + 7), part.color, text);
      }
    }
  }
  const draft = draftModel('A wide #d22201 box stage 15 cm high overall, a tiny #42253b sphere above it.');
  assert.equal(draft.plan.height, 0.15);
  assert.equal(draft.inventory[0].proportion, 'wide');
  assert.deepEqual(checkSource(composeModel(draft.plan)), []);
  assert.deepEqual(draftModel(asset + ' Overall height 180mm tall.').plan, standard.plan);
});

test('a part dimension, a second instruction or an invalid height cannot silently resize the model', () => {
  for (const phrase of [
    '13 cm tall', 'The base is 20cm high', '0 cm high overall', '0.0001m high overall',
    '-5 cm high overall', '−4cm tall overall', '.4m tall overall', '0.0123 mm tall overall',
    '0,4m tall overall', '20 tall overall', 'minus 1 m high overall', '2m tall overall each', '3/4m tall overall', '2 x 3m high overall', '1e-2m high overall',
    'between 1 and 2m high overall', '2 to 4 cm high overall', '1–3 m high overall', '21 in tall overall',
    '1m high overall. Height 2m', 'Height 2m. Make it 2m high overall', '101 metres high overall',
  ]) assert.throws(() => draftModel(asset + ' ' + phrase + '.'), { code: 'RG448' }, phrase);
  assert.equal(draftModel(asset + ' Height between 5 and 6 cm.').plan.height, 0.055);
  assert.equal(draftModel('A tall #aabbcc cylinder.').inventory[0].proportion, 'tall');
});

test('a bad height points to its number in the input including any earlier surrogate pair', () => {
  const text = '🎈 ' + asset + ' Make the whole model 234 m high.';
  assert.throws(() => draftModel(text), error => {
    assert.equal(error.code, 'RG448');
    assert.equal(text.slice(+error.context.start, +error.context.end), '234');
    return true;
  });
});
