import assert from 'node:assert/strict';
import test from 'node:test';
import { partContrast } from '../src/part-contrast.mjs';

const black = [0, 0, 0], white = [255, 255, 255];
const uniform = n => ({ p10: n, median: n, p90: n });

function tile(rows, color = inside => inside ? white : black) {
  const width = rows[0].length, height = rows.length;
  const mask = Uint8Array.from(rows.join(''), Number);
  const rgba = new Uint8ClampedArray(4 * mask.length);
  mask.forEach((inside, i) => rgba.set([...color(inside, i), 255], i * 4));
  return [rgba, width, height, mask];
}

test('equal colors across all four sides differ from a missing boundary', () => {
  const data = tile(['000', '010', '000'], () => [25, 19, 210]);
  const before = structuredClone(data);
  assert.deepEqual(partContrast(...data), {
    pixels: 1, touchesBorder: false, pairs: 4, excludedPairs: 0,
    deltaE: uniform(0), deltaL: uniform(0), deltaC: uniform(0), deltaAB: uniform(0),
    nearEqualThreshold: 0.02, nearEqualPairs: 4, nearEqualFraction: 1,
  });
  assert.deepEqual(data, before);
  for (const rows of [['000', '000'], ['111', '111'], ['1']]) {
    const result = partContrast(...tile(rows));
    const full = rows[0][0] === '1';
    assert.equal(result.pixels, full ? rows.join('').length : 0);
    assert.equal(result.touchesBorder, full);
    assert.equal(result.pairs + result.excludedPairs, 0);
    for (const name of ['deltaE', 'deltaL', 'deltaC', 'deltaAB', 'nearEqualFraction']) assert.equal(result[name], null);
  }
});

test('a one-pixel white ring includes twelve outside and four inside edges', () => {
  const ring = partContrast(...tile(['00000', '01110', '01010', '01110', '00000']));
  assert.equal(ring.pixels, 8);
  assert.equal(ring.pairs, 16);
  assert.equal(ring.touchesBorder, false);
  assert.deepEqual(ring.deltaE, uniform(1));
  assert.deepEqual(ring.deltaL, uniform(1));
  assert.deepEqual(ring.deltaC, uniform(0));
  assert.deepEqual(ring.deltaAB, uniform(0));
  assert.equal(ring.nearEqualFraction, 0);
});

test('counts disconnected and clipped parts without row wrap, diagonal neighbors or invented offscreen colors', () => {
  const separated = partContrast(...tile(['00000', '01010', '00000']));
  assert.equal(separated.pairs, 8);
  assert.equal(separated.touchesBorder, false);
  for (const rows of [['100', '100'], ['11', '00', '00'], ['010'], ['0', '1', '0']]) {
    const result = partContrast(...tile(rows));
    assert.equal(result.pairs, 2);
    assert.equal(result.touchesBorder, true);
  }
  const large = partContrast(...tile(Array(320).fill('0'.repeat(139) + '1' + '0'.repeat(180))));
  assert.equal(large.pixels, 320);
  assert.equal(large.pairs, 640);
});

test('saturated red and cyan can differ mainly in hue and chroma at nearly equal OKLab lightness', () => {
  const rgba = Uint8Array.of(255, 0, 0, 255, 0, 156, 158, 255);
  const result = partContrast(rgba, 2, 1, Uint8Array.of(0, 1));
  assert.deepEqual(result.deltaL, uniform(0.000001));
  assert.deepEqual(result.deltaC, uniform(0.150729));
  assert.deepEqual(result.deltaAB, uniform(0.36274));
  assert.deepEqual(result.deltaE, uniform(0.36274));
  assert.deepEqual(partContrast(rgba, 1, 2, Uint8Array.of(1, 0)), result);
});

test('non-opaque endpoints are reported separately and excluded from all distributions', () => {
  const data = tile(['000', '010', '000'], (_, index) => index === 1 ? white : black);
  const [rgba] = data;
  rgba[3 * 4 + 3] = 254;
  rgba[7 * 4 + 3] = 0;
  const partial = partContrast(...data);
  assert.equal(partial.pairs, 2);
  assert.equal(partial.excludedPairs, 2);
  assert.equal(partial.nearEqualFraction, 0.5);
  assert.deepEqual(partial.deltaE, { p10: 0, median: 0.5, p90: 1 });
  rgba[4 * 4 + 3] = 127;
  const excluded = partContrast(...data);
  assert.equal(excluded.pairs, 0);
  assert.equal(excluded.excludedPairs, 4);
  assert.equal(excluded.nearEqualFraction, null);
  assert.equal(excluded.deltaE, null);
});

test('nearest-rank tails, midpoint median and six-place proportions use measured pairs', () => {
  for (const count of [10, 11]) {
    const report = partContrast(...tile(Array(count).fill('10'), (inside, i) => {
      if (inside || i === 1) return black;
      return i === 3 ? white : [128, 128, 128];
    }));
    assert.equal(report.pairs, count);
    assert.equal(report.nearEqualFraction, count === 10 ? 0.1 : 0.090909);
    assert.deepEqual(report.deltaE, { p10: count === 10 ? 0 : 0.599871, median: 0.599871, p90: 0.599871 });
  }
});

test('near-equality uses the unrounded OKLab distance', () => {
  // Distances 0.019999597 and 0.020000353 round to the same display value.
  const a = partContrast(...tile(['10'], inside => inside ? [136, 167, 74] : [124, 163, 73]));
  const b = partContrast(...tile(['10'], inside => inside ? [226, 24, 175] : [217, 33, 181]));
  assert.deepEqual(a.deltaE, uniform(0.02));
  assert.deepEqual(a.deltaE, b.deltaE);
  assert.equal(a.nearEqualPairs, 1);
  assert.equal(b.nearEqualPairs, 0);
});

test('rejects incompatible dimensions, byte layouts and nonbinary masks', () => {
  const rgba = new Uint8Array(8), mask = Uint8Array.of(0, 1);
  for (const n of [-1, 0, 0.5, Infinity, NaN, 321, '1']) {
    assert.throws(() => partContrast(rgba, n, 1, mask), RangeError);
    assert.throws(() => partContrast(rgba, 1, n, mask), RangeError);
  }
  for (const bytes of [null, rgba.subarray(1), new Float32Array(8)]) {
    assert.throws(() => partContrast(bytes, 2, 1, mask), TypeError);
  }
  for (const invalid of [null, mask.subarray(1), new Uint16Array(2)]) {
    assert.throws(() => partContrast(rgba, 2, 1, invalid), TypeError);
  }
  assert.throws(() => partContrast(rgba, 2, 1, Uint8Array.of(0, 255)), /0 or 1/);
});
