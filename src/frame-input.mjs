// External renderers supply a finished sRGB image. Validate a PNG before
// checkpointing it, so an interrupted encode cannot pin a corrupt frame.
import { crc32, inflateSync } from 'node:zlib';
import { png } from './artifacts.mjs';
import { Diagnostic } from './diagnostic.mjs';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const maxBytes = 64 * 1024 * 1024;

export function frameInput(picture, { index, width, height }) {
  const fail = () => {
    throw new Diagnostic('RG405', `Frame ${index} needs ${width}×${height} RGBA pixels or a valid non-interlaced 8-bit RGB or RGBA PNG.`);
  };
  const pixels = picture?.pixels;
  if (pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray) {
    if (picture.width !== width || picture.height !== height || pixels.length !== width * height * 4) fail();
    return png({ width, height, pixels });
  }
  if (!(picture instanceof Uint8Array) || picture.length < 57 || picture.length > maxBytes) fail();
  const bytes = Buffer.from(picture);
  if (!bytes.subarray(0, 8).equals(signature)) fail();
  const data = [];
  const kept = [signature];
  let stride, ended = false;
  for (let at = 8; at < bytes.length;) {
    if (bytes.length - at < 12 || ended) fail();
    const count = bytes.readUInt32BE(at);
    const end = at + count + 8;
    if (end + 4 > bytes.length || crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)) fail();
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (at === 8) {
      if (type !== 'IHDR' || count !== 13 || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height ||
          bytes[24] !== 8 || ![2, 6].includes(bytes[25]) || bytes[26] || bytes[27] || bytes[28]) fail();
      stride = width * (bytes[25] === 6 ? 4 : 3) + 1;
    } else if (type === 'IDAT') {
      data.push(bytes.subarray(at + 8, end));
    } else if (type === 'IEND') {
      if (count) fail();
      ended = true;
    } else {
      // A single finished picture has no animation, alternate transparency
      // or external color conversion. Drop optional metadata on receipt.
      if (!/^[a-z][a-zA-Z]{3}$/.test(type) || ['acTL', 'fcTL', 'fdAT', 'tRNS'].includes(type)) fail();
      at = end + 4;
      continue;
    }
    kept.push(bytes.subarray(at, end + 4));
    at = end + 4;
  }
  if (!ended || !data.length) fail();
  const compressed = Buffer.concat(data);
  const size = stride * height;
  let scan;
  try {
    scan = inflateSync(compressed, { maxOutputLength: size, info: true });
  } catch { fail(); }
  if (scan.engine.bytesWritten !== compressed.length || scan.buffer.length !== size) fail();
  for (let y = 0; y < height; ++y) if (scan.buffer[y * stride] > 4) fail();
  return Buffer.concat(kept);
}

export function frameOrder(first, last, order) {
  const count = last - first;
  if (order === undefined) return Array.from({ length: count }, (_, i) => i + first);
  if (!Array.isArray(order) || order.length !== count || order.some(i => !Number.isInteger(i) || i < first || i >= last) ||
      new Set(order).size !== count || order.includes(undefined)) {
    throw new Diagnostic('RG405', `List each frame index from ${first} to ${last - 1} exactly once.`);
  }
  return order.slice();
}
