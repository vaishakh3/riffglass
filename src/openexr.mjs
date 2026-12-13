// OpenEXR v2, single part, increasing scanlines with lossless 16-row ZIP.
// All channels are 32-bit floats, including the bit patterns in Cryptomatte.
// Encode one chunk at a time to avoid holding a second uncompressed image.
import { deflateSync } from 'node:zlib';
import { Diagnostic } from './diagnostic.mjs';

const zstring = value => Buffer.from(value + '\0');
function words(values, floating = false) {
  const bytes = Buffer.alloc(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    if (floating) bytes.writeFloatLE(values[i], 4 * i);
    else bytes.writeUInt32LE(values[i] >>> 0, 4 * i);
  }
  return bytes;
}
function attribute(name, type, value) {
  return Buffer.concat([zstring(name), zstring(type), words([value.length]), value]);
}

function header(width, height, channels, strings, frame, fps) {
  const window = words([0, 0, width - 1, height - 1]);
  const fields = [
    words([20000630, 2]),
    attribute('channels', 'chlist', Buffer.concat([
      ...channels.map(({ name }) => Buffer.concat([zstring(name), words([2, 0, 1, 1])])),
      Buffer.of(0),
    ])),
    attribute('compression', 'compression', Buffer.of(3)),
    attribute('dataWindow', 'box2i', window),
    attribute('displayWindow', 'box2i', window),
    attribute('lineOrder', 'lineOrder', Buffer.of(0)),
    attribute('pixelAspectRatio', 'float', words([1], true)),
    attribute('screenWindowCenter', 'v2f', words([0, 0], true)),
    attribute('screenWindowWidth', 'float', words([1], true)),
    attribute('chromaticities', 'chromaticities', words([0.64, 0.33, 0.30, 0.60, 0.15, 0.06, 0.3127, 0.3290], true)),
    attribute('riffglassFrame', 'int', words([frame])),
  ];
  if (fps && fps.n <= 0x7fffffffn && fps.d <= 0xffffffffn) {
    fields.push(attribute('framesPerSecond', 'rational', words([Number(fps.n), Number(fps.d)])));
  }
  for (const [key, value] of Object.entries(strings)) fields.push(attribute(key, 'string', Buffer.from(value)));
  return Buffer.concat([...fields, Buffer.of(0)]);
}

// The ZIP predictor separates alternating bytes, then stores the signed
// difference from the previous byte around 128. Never expand a raw chunk.
function compress(raw) {
  const encoded = Buffer.allocUnsafe(raw.length);
  let at = 0, previous;
  for (let side = 0; side < 2; side++) {
    for (let i = side; i < raw.length; i += 2) {
      const next = raw[i];
      encoded[at] = at === 0 ? next : next - previous + 128;
      previous = next;
      at++;
    }
  }
  const zip = deflateSync(encoded, { level: 4 });
  return zip.length < raw.length ? zip : raw;
}

export function encodeExr(width, height, planes, strings, frame, fps) {
  const channels = Object.keys(planes).sort().map(name => ({ name, get: planes[name] }));
  const start = header(width, height, channels, strings, frame, fps);
  const offsets = Buffer.alloc(Math.ceil(height / 16) * 8);
  const output = [start, offsets];
  let position = start.length + offsets.length;
  for (let top = 0; top < height; top += 16) {
    const bottom = Math.min(height, top + 16);
    const raw = Buffer.allocUnsafe((bottom - top) * width * channels.length * 4);
    let offset = 0;
    for (let y = top; y < bottom; y++) {
      for (const { name, get } of channels) {
        for (let i = y * width; i < (y + 1) * width; i++) {
          const value = Math.fround(get(i));
          if (!Number.isFinite(value)) throw new Diagnostic('RG408', 'A value outside the OpenEXR float range occurred in ' + name + '.');
          raw.writeFloatLE(value, offset);
          offset += 4;
        }
      }
    }
    const bytes = compress(raw);
    offsets.writeBigUInt64LE(BigInt(position), top / 2);
    output.push(words([top, bytes.length]), bytes);
    position += bytes.length + 8;
  }
  return Buffer.concat(output, position);
}
