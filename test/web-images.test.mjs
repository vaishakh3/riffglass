import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { openImages, packImage } from '../src/web-package.mjs';

function image(width, height, sky, color) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) pixels.set(color(i), 4 * i);
  return { id: 'atlas', width, height, [sky ? 'rgbe' : 'rgba']: pixels.toString('base64') };
}

// Encode the fixtures independently. Exercise per-row reset, wrap around
// the byte boundary, differing color components and the sky exponent.
function wire(source, layout) {
  const sky = 'rgbe' in source;
  const channels = sky ? 4 : 3;
  const bytes = Buffer.from(source[sky ? 'rgbe' : 'rgba'], 'base64');
  const count = source.width * source.height;
  const encoded = Buffer.alloc(count * channels);
  for (let i = 0; i < count; i++) {
    const rowStart = i % source.width === 0;
    const delta = c => bytes[i * 4 + c] - (rowStart ? 0 : bytes[(i - 1) * 4 + c]);
    for (let c = 0; c < channels; c++) {
      const index = layout === 'p:' ? count * c + i : i * channels + c;
      encoded[index] = layout === 'r:' ? bytes[i * 4 + c] :
        delta(c) - (layout === 'g:' && c !== 1 ? delta(1) : 0);
    }
  }
  return { id: source.id, width: source.width, height: source.height,
    [sky ? 'packedSky' : 'packed']: layout + deflateSync(encoded).toString('base64') };
}

test('all game image layouts deliver the same bytes and lazy serialization', async () => {
  for (const sky of [false, true]) {
    const source = image(7, 11, sky, i => [i * 137, 250 - 17 * i, i * i, sky ? 127 + i % 7 : 255]);
    const layouts = sky ? ['', 'p:'] : ['', 'p:', 'g:', 'r:'];
    const decoded = await openImages(layouts.map(layout => wire(source, layout)));
    for (const result of decoded) {
      assert.deepEqual(Buffer.from(result.decoded), Buffer.from(source.rgba ?? source.rgbe, 'base64'));
      assert.equal(JSON.stringify(result), JSON.stringify(source));
    }
  }
  await assert.rejects(openImages([{ packed: 'x:AA==' }]), /layout/);
  await assert.rejects(openImages([{ packedSky: 'g:AA==' }]), /layout/);
});

test('the size trial is bounded and rejects noisy samples that mispredict the whole image', async () => {
  let seed = 42;
  const rand = () => (seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 24;
  const source = image(256, 127, false, () => [rand(), rand(), 255, 255]);
  const calls = [];
  const packed = packImage(source, bytes => {
    calls.push(bytes.length);
    return deflateSync(bytes);
  });
  assert.ok(packed.packed.length + 1024 < wire(source, '').packed.length);
  assert.deepEqual(await openImages([packed]), [source]);
  assert.equal(calls.filter(n => n === source.width * source.height * 3).length, 2);
  assert.ok(calls.length <= 6);
  // Only let an alternative win on the sample. The full trial grows.
  const original = Buffer.from(wire(source, '').packed, 'base64');
  let trial = 0;
  const fallback = packImage(source, bytes => {
    trial++;
    if (trial === 1) return original;
    if (trial === 2) return Buffer.alloc(100);
    return Buffer.alloc(bytes.length === calls[0] ? original.length + 200 : 10);
  });
  assert.equal(trial, 6);
  assert.equal(fallback.packed, original.toString('base64'));
});
