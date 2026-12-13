import assert from 'node:assert/strict';
import test from 'node:test';
import { createGraphics } from '../src/graphics.mjs';

const graphics = createGraphics();
function sky(width, height, sample) {
  const bytes = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) bytes.set(sample(x, y), (x + y * width) * 4);
  }
  return { width, height, rgbe: bytes.toString('base64') };
}

test('filtering any constant sky preserves its linear radiance, even for odd dimensions and near poles', () => {
  for (const [w, h] of [[4, 4], [19, 15], [51, 42], [127, 67], [256, 128], [341, 213], [513, 32], [17, 493]]) {
    const map = sky(w, h, () => [96, 137, 55, 131]);
    const { levels, glow, byRoughness } = graphics.skyLevels(map);
    assert.equal(graphics.skyLevels(map).levels, levels);
    assert.equal(graphics.skyGlow(map), glow);
    for (const { pixels } of [...levels, glow]) {
      assert.ok(pixels.every((x, i) => x === [3, 137 / 32, 55 / 32, 1][i % 4]), w + ' by ' + h);
    }
    assert.equal(byRoughness[0], 0);
    assert.equal(byRoughness.at(-1), levels.length - 1);
    assert.ok(byRoughness.every((lod, i) => !i || lod >= byRoughness[i - 1]));
  }
});

test('a one-pixel emitter on the seam survives odd reductions and longitude reflection', () => {
  const width = 137, height = 71;
  const maps = [0, width - 1].map(px => graphics.skyLevels(sky(width, height, (x, y) =>
    x === px && y === height - 1 ? [232, 0, 0, 141] : [0, 0, 0, 0])));
  const sets = maps.map(map => [...map.levels, map.glow]);
  for (const [i, { pixels, width: w, height: h }] of sets[0].entries()) {
    let lit = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const first = pixels[(y * w + x) * 4];
      const reverse = sets[1][i].pixels[(y * w + w - 1 - x) * 4];
      assert.ok(Math.abs(first - reverse) < 1e-4);
      lit += first;
    }
    assert.ok(lit > 0);
  }
});

test('cosine irradiance of a linear sky agrees with its closed form', () => {
  const map = sky(257, 129, (_, y) => [Math.round(128 + 120 * Math.cos((y + 0.5) * Math.PI / 129)), 0, 0, 128]);
  const { levels, glow } = graphics.skyLevels(map);
  // The first moment of the cosine-weighted unit hemisphere is 2/3 along its normal.
  for (const { width, height, pixels } of [glow, levels.at(-1)]) {
    for (let y = 0; y < height; y++) {
      const expected = 0.5 + 120 / 256 * (2 / 3) * Math.cos((y + 0.5) * Math.PI / height);
      for (let x = 0; x < width; x++) {
        assert.ok(Math.abs(pixels[(y * width + x) * 4] - expected) < 0.004);
      }
    }
  }
});

test('the GGX level matches a full hemisphere integral of the half-vector distribution', () => {
  const map = sky(64, 32, (x, y) => [x % 8 < 4 ? 220 : 9, y >= 5 && y < 12 ? 144 : 0, 12, 128]);
  const { levels } = graphics.skyLevels(map);
  assert.equal(levels.length, 4);
  const roughness = 1 - Math.sqrt(1 / 3);
  const alphaSquared = roughness ** 4;
  const direction = (x, y, { width, height }) => {
    const turn = (x + 0.5) * 2 * Math.PI / width;
    const tilt = (y + 0.5) * Math.PI / height;
    return [Math.cos(turn) * Math.sin(tilt), Math.cos(tilt), Math.sin(turn) * Math.sin(tilt)];
  };
  const dot = (a, b) => a.reduce((sum, t, i) => sum + t * b[i], 0);
  const source = levels[0], result = levels[2];
  for (const [x, y] of [[0, 0], [4, 5], [7, 2], [10, 4], [15, 7]]) {
    const n = direction(x, y, result);
    const sum = [0, 0, 0];
    let total = 0;
    for (let v = 0; v < source.height; v++) for (let u = 0; u < source.width; u++) {
      const l = direction(u, v, source);
      if (dot(l, n) <= 0) continue;
      const h = n.map((t, i) => t + l[i]);
      const nh = dot(n, h) / Math.hypot(...h);
      const area = Math.cos(v * Math.PI / source.height) - Math.cos((v + 1) * Math.PI / source.height);
      const d = alphaSquared / (Math.PI * (1 + nh * nh * (alphaSquared - 1)) ** 2);
      const weight = area * dot(l, n) * d;
      total += weight;
      sum.forEach((_, i) => { sum[i] += weight * source.pixels[(v * source.width + u) * 4 + i]; });
    }
    sum.forEach((value, i) => {
      assert.ok(Math.abs(value / total - result.pixels[(y * result.width + x) * 4 + i]) < 1e-6);
    });
  }
});
