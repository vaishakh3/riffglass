import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { decodeStill } from '../src/ingest.mjs';
import { checkedFramePng, pngPixels } from '../src/png-input.mjs';

function chunk(name, bytes = Buffer.alloc(0)) {
  const result = Buffer.alloc(12 + bytes.length);
  result.writeUInt32BE(bytes.length);
  result.write(name, 4);
  bytes.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), 8 + bytes.length);
  return result;
}

// Inverse of a decoder, using the specification's unshortened predictor.
function fixture(width, channels, first = 0) {
  const height = 11, header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 3 ? 2 : 6;
  const size = width * channels;
  const raw = Buffer.from(Array.from({ length: height * size }, (_, i) => (i * 2491 + i * i * 37 + 57) % 256));
  if (channels === 4) raw[3] = 0;
  const expected = [];
  const filtered = [];
  for (let y = 0; y < height; y++) {
    const type = (first + y) % 5;
    filtered.push(type);
    for (let x = 0; x < size; x++) {
      const i = size * y + x;
      expected.push(raw[i]);
      if (channels === 3 && x % 3 === 2) expected.push(255);
      const a = x >= channels ? raw[i - channels] : 0;
      const b = y ? raw[i - size] : 0;
      const c = y && x >= channels ? raw[i - size - channels] : 0;
      const p = a + b - c;
      const nearest = [a, b, c].sort((u, v) => Math.abs(p - u) - Math.abs(p - v))[0];
      filtered.push(raw[i] - [0, a, b, Math.floor((a + b) / 2), nearest][type]);
    }
  }
  const compressed = deflateSync(Buffer.from(filtered));
  const start = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header)]);
  const one = chunk('IDAT', compressed.subarray(0, 3)), two = chunk('IDAT', compressed.subarray(3)), end = chunk('IEND');
  const plain = Buffer.concat([start, one, two, end]);
  const bytes = Buffer.concat([start, chunk('sRGB', Buffer.of(0)), one, two, end]);
  return { expected: Buffer.from(expected), plain, bytes, start, one, two, end, height };
}

test('embedded RGB and RGBA maps preserve all bytes through every filter without an external program', () => {
  const path = process.env.PATH;
  try {
    process.env.PATH = '';
    for (const channels of [3, 4]) for (const width of [1, 19, 512]) for (let first = 0; first < 5; first++) {
      const { expected, plain, bytes, height } = fixture(width, channels, first);
      assert.deepEqual(decodeStill(bytes, 512), { width, height, pixels: expected });
      assert.deepEqual(checkedFramePng(new Uint8Array(bytes), width, height), plain);
    }
  } finally {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
  }
});

test('bad checksums, lengths, sizes, trailing bytes and split image streams fail without launching a fallback', () => {
  const { plain, start, one, two, end, height } = fixture(19, 3);
  const corrupt = Buffer.from(plain);
  corrupt[46] ^= 1;
  for (const data of [corrupt, plain.subarray(0, -1), Buffer.concat([plain, end]),
    Buffer.concat([start, one, chunk('tEXt'), two, end]), Buffer.concat([start, chunk('IDAT', deflateSync(Buffer.alloc(1_000_000))), end])]) {
    assert.equal(pngPixels(data, 19, height), null);
    assert.equal(decodeStill(data, 512), undefined);
  }
  assert.equal(pngPixels(plain, 20, height), null);
  assert.equal(pngPixels(plain, 16384, 16384), null);
  for (const marker of ['tRNS', 'acTL', 'PLTE']) {
    const other = Buffer.concat([start, chunk(marker, Buffer.alloc(6)), one, two, end]);
    assert.equal(pngPixels(other, 19, height), undefined);
    assert.equal(checkedFramePng(other, 19, height), undefined);
  }
});
