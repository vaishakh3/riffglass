import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { inspectSide } from '../benchmarks/angle-recovery/contrast.mjs';
import { createGlb } from '../src/glb.mjs';
import { partContrast } from '../src/part-contrast.mjs';

const { png } = createGlb({ Buffer, deflate: deflateSync });
const hash = data => createHash('sha256').update(data).digest('hex');

// A single pixel floats in a 64 px tile. In the last four frames it
// expands into a two-pixel bar. No angle search or archived asset is read.
function fixture(side = 'after', same = 4) {
  const hidden = side === 'before', width = 64, height = 64;
  const image = { width: width * 4, height: (height + 24) * 2, pixels: Buffer.alloc(4 * width * 4 * (height + 24) * 2) };
  const tiles = [], samples = [], frames = [], pictures = [];
  const grid = [65, 37];
  for (let i = 0; i < 8; i++) {
    const frame = i + 2, x = i % 4 * width, y = Math.floor(i / 4) * (height + 24);
    const mask = new Uint8Array(width * height), pixels = Buffer.alloc(mask.length * 4, 255);
    if (!hidden) mask.fill(1, width + 2, width + (i < 4 ? 3 : 4));
    if (i >= same) mask.forEach((visible, j) => { if (visible) pixels.fill(0, 4 * j, 4 * j + 3); });
    for (let r = 0; r < height; r++) {
      pixels.copy(image.pixels, 4 * ((y + r) * image.width + x), 4 * r * width, 4 * (r + 1) * width);
    }
    const sample = { frame, shot: 'detail', flags: hidden ? ['blocked'] : [], subject: { visible: hidden ? 0 : 1, potential: 1 } };
    samples.push(sample);
    tiles.push({ ...structuredClone(sample), x, y, contrast: partContrast(pixels, width, height, mask) });
    pictures[frame] = png({ width, height, pixels });
    frames[frame] = { frame, [side]: { sha256: hash(pictures[frame]) } };
  }
  const sheet = png(image), sha256 = hash(sheet);
  const row = { size: '64x64', part: 'pin', frames, [side]: {
    source: { sha256: 'test' }, sheet: { sha256 }, framing: { grid, samples } } };
  const report = { subject: 'product', part: 'pin', quality: 'layout', tile: { width, height }, grid,
    width: image.width, height: image.height, sha256, tiles };
  const film = { frames: 12, fps: 8, seconds: 1.5, framePng: i => pictures[i],
    framing: () => structuredClone(row[side].framing) };
  const sdk = { film: () => film, inspect: () => ({ png: sheet, report }) };
  return { run: () => inspectSide(sdk, row, side), row, film, pictures, report };
}

test('absence of any visible pixel is expected for the concealed side', () => {
  const before = fixture('before').run();
  assert.deepEqual(before.errors, []);
  assert.equal(before.samples.length, 8);
  assert.equal(before.summary.categories.hidden, 8);
  assert.equal(before.summary.frameMedians.deltaE, null);
  assert.equal(before.summary.pooledNearEqualFraction, null);
  assert.equal(before.summary.predictionCriterion, null);
});

test('equal-frame and pooled fractions have distinct denominators and the prediction does not gate validity', () => {
  const after = fixture().run();
  assert.deepEqual(after.errors, []);
  assert.equal(after.summary.categories.measured, 8);
  assert.equal(after.summary.pairs, 40);
  assert.equal(after.summary.nearEqualPairs, 16);
  assert.equal(after.summary.pooledNearEqualFraction, 0.4);
  assert.equal(after.summary.frameMedians.nearEqualFraction, 0.5);
  assert.equal(after.summary.frameMedians.deltaE, 0.5);
  assert.equal(after.summary.predictionCriterion, true);
  const miss = fixture('after', 3).run();
  assert.equal(miss.summary.predictionCriterion, false);
  assert.deepEqual(miss.errors, []);
});

test('retains mismatches, unsupported readings and unrelated tiles without treating missing measurements as black', () => {
  const { run, row, film, report, pictures } = fixture();
  report.tiles[0].contrast = { reason: 'unsupported layer' };
  report.tiles[1].contrast.pairs = -1;
  report.tiles[2].subject.visible = 0;
  report.tiles[3].contrast = fixture('before').report.tiles[3].contrast;
  row.after.sheet.sha256 = 'corrupt';
  film.framing = () => ({});
  pictures[6] = pictures[2];
  const result = run(), errors = result.errors.join('\n');
  for (const issue of ['framing differs', 'Sheet SHA', 'unsupported', 'invalid contrast', 'disagrees',
    'got hidden', 'PNG SHA', 'tile differs']) assert.ok(errors.includes(issue), issue);
  assert.equal(result.samples.length, 8);
  assert.equal(result.samples[0].contrast.reason, 'unsupported layer');
  assert.equal(result.summary.categories.invalid, 1);
  assert.equal(result.summary.categories.unsupported, 1);
  assert.equal(result.summary.predictionCriterion, null);
  assert.equal(result.samples.at(-1).category, 'measured');
});

test('a framing exception preserves the independent sheet and PNG measurements', () => {
  const { film, run } = fixture();
  film.framing = () => { throw Error('Deliberate failure'); };
  const result = run();
  assert.match(result.errors.join(' '), /Deliberate failure/);
  assert.equal(result.summary.categories.measured, 8);
  assert.equal(result.summary.predictionCriterion, null);
  assert.ok(result.samples.every(s => s.sha256 && s.contrast.pairs));
});
