import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { score } from '../benchmarks/shutter-quality.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { hash } from '../src/project.mjs';

const file = ext => readFileSync(new URL(`../docs/benchmarks/shutter-quality.${ext}`, import.meta.url));
const report = JSON.parse(file('json'));
const { width, height, samples, reference, results } = report;

test('shutter scores use the brightest error per pixel, all three color channels and linear light', () => {
  const a = Uint8Array.of(0, 0, 0, 128, 12, 12, 12, 255);
  const b = Uint8Array.of(255, 255, 255, 0, 12, 12, 12, 128);
  assert.deepEqual(score(a, b), { meanRGB: 127.5, p95MaxRGB: 255, peak: 255, shareOver8: 0.5, linearRMSE: Math.sqrt(0.5) });
  assert.throws(() => score(a, b.slice(0, 4)), /equally sized/);
});

test('the closed shutter is exact and all five moving frames converge toward 256 samples', () => {
  assert.deepEqual([width, height, samples, reference], [640, 360, [4, 8, 16, 32], 256]);
  assert.deepEqual(results.map(r => [r.frame, r.angle]),
    [[0, 0], [54, 180], [95, 316.666667], [108, 360], [115, 355.533854], [132, 180]]);
  const counts = samples.map(() => 0);
  const square = samples.map(() => 0);
  for (const row of results) {
    assert.match(row.referenceSHA256, /^[a-f0-9]{64}$/);
    assert.deepEqual(row.comparisons.map(c => c.samples), samples);
    for (const [i, c] of row.comparisons.entries()) {
      assert.match(c.rgbaSHA256, /^[a-f0-9]{64}$/);
      if (!row.angle) {
        assert.equal(c.rgbaSHA256, row.referenceSHA256);
        assert.deepEqual([c.linearRMSE, c.peak, c.shareOver8, c.meanRGB], [0, 0, 0, 0]);
      } else {
        assert.notEqual(c.rgbaSHA256, row.referenceSHA256);
        assert.ok(c.linearRMSE > 0 && c.linearRMSE < (row.comparisons[i - 1]?.linearRMSE ?? 1));
        counts[i] += Math.round(c.shareOver8 * width * height);
        square[i] += c.linearRMSE ** 2;
      }
    }
  }
  assert.deepEqual(counts, [8976, 1344, 82, 12]);
  assert.deepEqual(square.map(v => Math.sqrt(v / 5).toFixed(6)), ['0.004670', '0.002127', '0.001212', '0.000709']);
});

test('each published crop keeps the full-frame peak and improves on the eight-sample image',
  { skip: !process.env.RIFFGLASS_MEDIA_TEST }, () => {
    const sheet = decodeStill(file('png'), 3 * height);
    assert.deepEqual([sheet.width, sheet.height], [3 * height, 2 * height]);
    assert.equal(hash(sheet.pixels), report.sheetSHA256);
    for (const [row, frame] of [108, 115].entries()) {
      const panels = [0, 1, 2].map(col => {
        const data = new Uint8Array(height * height * 4);
        for (let y = 0; y < height; y++) {
          const start = ((row * height + y) * sheet.width + col * height) * 4;
          data.set(sheet.pixels.subarray(start, start + height * 4), y * height * 4);
        }
        return data;
      });
      const [eight, thirtyTwo] = panels.slice(0, 2).map(crop => score(crop, panels[2]));
      const { comparisons } = results.find(r => r.frame === frame);
      assert.deepEqual([eight.peak, thirtyTwo.peak], [comparisons[1].peak, comparisons[3].peak]);
      assert.ok(thirtyTwo.linearRMSE < 0.4 * eight.linearRMSE);
      assert.ok(thirtyTwo.shareOver8 < 0.05 * eight.shareOver8);
    }
  });
