// Common path for embedded glTF maps and finished frames from external
// renderers. Preserve the encoded, straight-alpha RGB values, including
// invisible colors and the linear data stored in normal and surface maps.
import { crc32, inflateSync } from 'node:zlib';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const maxBytes = 64 * 1024 * 1024;

// Return null for a malformed stream and undefined for other PNG profiles
// that stills may pass to the full decoder. Neither can be checkpointed.
function scanPng(source, width, height) {
  if (!(source instanceof Uint8Array) || source.length < 57 || source.length > maxBytes ||
      !(width > 0 && height > 0 && width * height * 4 <= maxBytes)) return null;
  const bytes = Buffer.isBuffer(source) ? source : Buffer.from(source);
  if (!bytes.subarray(0, 8).equals(signature)) return null;
  const data = [];
  const kept = [signature];
  let channels, stride, ended = false, complete = false;
  for (let at = 8; at < bytes.length;) {
    if (bytes.length - at < 12 || ended || data.length > 65536) return null;
    const count = bytes.readUInt32BE(at);
    const end = at + count + 8;
    if (end + 4 > bytes.length || crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)) return null;
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (at === 8) {
      if (type !== 'IHDR' || count !== 13 || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height) return null;
      if (bytes[24] !== 8 || ![2, 6].includes(bytes[25]) || bytes[26] || bytes[27] || bytes[28]) return undefined;
      channels = bytes[25] === 6 ? 4 : 3;
      stride = width * channels + 1;
    } else if (type === 'IDAT') {
      if (complete) return null;
      data.push(bytes.subarray(at + 8, end));
    } else if (type === 'IEND') {
      if (count) return null;
      ended = true;
    } else {
      if (['acTL', 'fcTL', 'fdAT', 'tRNS', 'PLTE'].includes(type)) return undefined;
      // Optional metadata is stripped on receipt. IDATs must be consecutive.
      if (!/^[a-z][a-zA-Z]{3}$/.test(type)) return null;
      if (data.length) complete = true;
      at = end + 4;
      continue;
    }
    kept.push(bytes.subarray(at, end + 4));
    at = end + 4;
  }
  if (!ended || !data.length) return null;
  const compressed = data.length === 1 ? data[0] : Buffer.concat(data);
  const size = stride * height;
  let scan;
  try {
    scan = inflateSync(compressed, { maxOutputLength: size, info: true });
  } catch { return null; }
  if (scan.engine.bytesWritten !== compressed.length || scan.buffer.length !== size) return null;
  for (let at = 0; at < size; at += stride) if (scan.buffer[at] > 4) return null;
  return { rows: scan.buffer, stride, channels, kept };
}

export function checkedFramePng(bytes, width, height) {
  const scan = scanPng(bytes, width, height);
  return scan && Buffer.concat(scan.kept);
}

function paeth(left, above, corner) {
  const h = Math.abs(above - corner), v = Math.abs(left - corner);
  const d = Math.abs(left + above - 2 * corner);
  return h <= v && h <= d ? left : v <= d ? above : corner;
}

export function pngPixels(bytes, width, height) {
  const scan = scanPng(bytes, width, height);
  if (!scan) return scan;
  const { rows, stride, channels } = scan;
  const pixels = Buffer.allocUnsafe(width * height * 4);
  let at = 0;
  for (let y = 0; y < height; y++) {
    const start = y * stride + 1, end = start + stride - 1;
    const filter = rows[start - 1];
    // Undo the per-byte predictors in place before adding any alpha.
    if (filter) for (let i = start; i < end; i++) {
      const left = i >= start + channels ? rows[i - channels] : 0;
      const above = y ? rows[i - stride] : 0;
      const corner = y && i >= start + channels ? rows[i - stride - channels] : 0;
      rows[i] += filter === 1 ? left : filter === 2 ? above : filter === 3 ? (left + above) >> 1 : paeth(left, above, corner);
    }
    if (channels === 4) {
      rows.copy(pixels, at, start, end);
      at += width * 4;
    } else for (let i = start; i < end; i += 3) {
      pixels[at++] = rows[i];
      pixels[at++] = rows[i + 1];
      pixels[at++] = rows[i + 2];
      pixels[at++] = 255;
    }
  }
  return pixels;
}
