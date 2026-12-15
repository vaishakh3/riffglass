import assert from 'node:assert/strict';
import test from 'node:test';
import { graphics } from '../src/artifacts.mjs';
import { nearest } from './fixtures/shadow-reference.mjs';

const fast = graphics.shadowTriangle;

test('scanline shadow bounds keep every depth and opacity bit for clipped, degenerate and skinny projections', () => {
  let state = 135792468;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  let count = 0;
  for (const size of [15, 17, 32, 65, 256, 1024]) {
    const depths = new Float32Array(size ** 2), expected = depths.slice();
    const marks = new Float32Array(depths.length), passes = marks.slice();
    function triangle(a, b, c, reach, veil) {
      count++;
      const amount = random();
      fast(depths, size, a, b, c, reach, veil && marks, amount);
      nearest(expected, size, a, b, c, reach, veil && passes, amount);
    }
    const corner = s => [(random() * 2 - 0.5) * s, (random() * 2 - 0.5) * s, 0.001 + random() * 4];
    const n = size > 512 ? 4 : size > 128 ? 16 : 160;
    for (let batch = 0; batch < n; batch++) {
      const reach = batch % 2 ? 120 : 0;
      depths.fill(1); expected.fill(1); marks.fill(1); passes.fill(1);
      for (let trial = 0; trial < 24; trial++) {
        const scale = trial % 4 === 0 ? size * 1e6 : size;
        const a = corner(scale), b = corner(scale);
        const c = trial % 3 === 0 ? corner(scale) : a.map((v, i) => i < 2 ?
          v + 0.37 * (b[i] - v) + random() * [1e-12, 1e-8, 0.005, 3][trial % 4] : random() + 0.001);
        if (trial % 7 === 0) b[1] = a[1];
        if (trial % 5 === 0) c[0] = a[0];
        triangle(a, b, c, reach, trial % 2 === 0);
      }
      // Pixel centers exactly on edges, nearly horizontal and vertical sides,
      // identical depth ties from two transparent materials.
      for (const offset of [0, 1e-10, -1e-10]) {
        const a = [0.5, 0.5 + offset, 0.35], b = [size - 0.5, size - 0.5, 0.2], c = [0.5 + offset, size - 0.5, 0.1];
        triangle(a, b, c, reach, true);
        triangle(a, b, c, reach, true);
        triangle(c, b, a, reach, true);
        triangle(a, b, b, reach, true);
      }
      assert.ok(Buffer.from(depths.buffer).equals(Buffer.from(expected.buffer)), `depth size=${size} batch=${batch}`);
      assert.ok(Buffer.from(marks.buffer).equals(Buffer.from(passes.buffer)), `opacity size=${size} batch=${batch}`);
    }
  }
  assert.equal(count, 23760);
});
