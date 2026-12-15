import assert from 'node:assert/strict';
import test from 'node:test';
import { partMetres } from '../src/part-units.mjs';

test('one signed or unsigned measurement converts to canonical metres', () => {
  for (const [text, expected] of [
    ['.5 m', 0.5], ['+0.29m', 0.29], ['29 cm', 0.29], ['290mm', 0.29], ['-.5cm', -0.005],
    ['-12.5 mm', -0.0125], ['0m', 0], ['-0.00cm', 0], ['+000.001 mm', 0.000001],
    ['0'.repeat(62) + '1m', 1], ['9007199254740991000mm', Number.MAX_SAFE_INTEGER],
  ]) assert.equal(partMetres(text), expected, text);
  assert.equal(partMetres('58cm', { diameter: true }), 0.29);
  assert.equal(partMetres('.001 mm', { diameter: true }), 5e-7);
});

test('relative dimensions halve the diameter change before adding it to the radius', () => {
  assert.equal(partMetres('+0.2m', { from: 0.1 }), 0.3);
  assert.equal(partMetres('-20 cm', { from: 0.3 }), 0.1);
  assert.equal(partMetres('+10mm', { from: -0.01 }), 0);
  assert.equal(partMetres('-.5 m', { from: 0 }), -0.5);
  assert.equal(partMetres('+400mm', { from: 0.1, diameter: true }), 0.3);
  assert.equal(partMetres('-40cm', { from: 0.3, diameter: true }), 0.1);
  assert.equal(partMetres('+0.0004 mm', { from: 1e-7, diameter: true }), 3e-7);
  assert.equal(partMetres('+0m', { from: Number.MIN_VALUE }), Number.MIN_VALUE);
});

test('declines lost digits, unsafe integers, invalid options and unsigned deltas', () => {
  for (const text of ['0.30000000000000001m', '9007199254740992m', '-9007199254740993m', '9'.repeat(63) + 'm']) {
    assert.equal(partMetres(text), undefined, text);
  }
  assert.equal(partMetres('+0.00000000000000001m', { from: 0.3 }), undefined);
  assert.equal(partMetres('+1m', { from: Number.MAX_SAFE_INTEGER }), undefined);
  assert.equal(partMetres('1mm', { from: 0 }), undefined);
  for (const options of [null, [], 'm', { diameter: 1 }, { from: null }, { from: '1' }, { from: NaN }, { from: Infinity }]) {
    assert.equal(partMetres('+1mm', options), undefined);
  }
});

test('rejects overlong, ambiguous or non-ASCII input without coercion', () => {
  for (const text of [
    null, 1, [], { toString() { throw Error('coerced'); } }, '', '.m', '1.m', '1', 'mm', '+ m', '++1m',
    ' 1m', '1m ', '1  mm', '1\tmm', '1m\n', '1\u00a0m', '−1m', '１m', '1MM', '1metre', '1in', '10ms',
    '1e-3m', '0x10m', 'Infinitym', 'NaNm', '2,5m', '2+3m', '2m 3cm', '1m//x', '1m\0', '0'.repeat(63) + '1m',
  ]) assert.equal(partMetres(text), undefined);
});
