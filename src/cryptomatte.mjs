// Cryptomatte encodes each pair of ranked IDs and their fractional
// coverages in an RGBA layer. The ID is the UTF-8 MurmurHash3 x86_32
// bit pattern adjusted to keep the float exponent in [1, 254].
import { Diagnostic } from './diagnostic.mjs';

const rotate = (x, n) => (x << n) | (x >>> (32 - n));
const mix = k => Math.imul(rotate(Math.imul(k, 0xcc9e2d51), 15), 0x1b873593);
const layer = 'CryptoObject';
const levels = 6;

export function matteID(name) {
  const bytes = Buffer.from(name, 'utf8');
  let h = 0, i = 0;
  for (; i + 4 <= bytes.length; i += 4) {
    h ^= mix(bytes.readUInt32LE(i));
    h = (Math.imul(rotate(h, 13), 5) + 0xe6546b64) | 0;
  }
  let tail = 0;
  for (let j = bytes.length - 1; j >= i; j--) tail = (tail << 8) | bytes[j];
  h ^= mix(tail) ^ bytes.length;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  const exponent = (h >>> 23) & 255;
  if (!exponent || exponent === 255) h ^= 0x00800000;
  const bits = Buffer.alloc(4);
  bits.writeUInt32LE(h >>> 0);
  return { hex: (h >>> 0).toString(16).padStart(8, '0'), value: bits.readFloatLE() };
}

export function objectMattes(names, size, samples) {
  const unique = [...new Set(names)].sort();
  // Sixteen bits hold an ordinal. The other sixteen count up to
  // 1024 paths x 8 poses x a 2x2 spatial grid for this output pixel.
  if (unique.length > 65535 || samples > 65535) throw new Diagnostic('RG408', 'Too many objects or samples for a Cryptomatte exposure.');
  const index = new Map(), ids = [0], manifest = Object.create(null), used = new Set();
  for (const name of unique) {
    const { hex, value } = matteID(name);
    if (used.has(hex)) throw new Diagnostic('RG408', 'Two object names have the same Cryptomatte hash. Rename one object near ' + name + '.');
    used.add(hex);
    manifest[name] = hex;
    index.set(name, ids.length);
    ids.push(value);
  }
  const path = 'cryptomatte/' + matteID(layer).hex.slice(0, 7) + '/';
  const strings = {
    [path + 'name']: layer, [path + 'hash']: 'MurmurHash3_32',
    [path + 'conversion']: 'uint32_to_float32', [path + 'manifest']: JSON.stringify(manifest),
  };
  // Most pixels see one object. Only allocate an overflow map when
  // at least seven objects share a pixel. Keep every count to the end.
  const pairs = new Uint32Array(size * levels), overflow = new Map();
  const pack = (key, n) => ((n << 16) | (65535 - key)) >>> 0;
  function add(i, name) {
    const key = index.get(name);
    const start = i * levels;
    for (let k = start; k < start + levels; k++) {
      const entry = pairs[k];
      if (!entry) { pairs[k] = pack(key, 1); return; }
      if ((entry & 65535) === 65535 - key) { pairs[k] += 65536; return; }
    }
    let more = overflow.get(i);
    if (!more) overflow.set(i, more = new Map());
    more.set(key, (more.get(key) ?? 0) + 1);
  }
  function channels() {
    for (let i = 0; i < size; i++) {
      const at = i * levels;
      if (!pairs[at + 1]) continue;
      for (let j = at + 1; j < at + levels && pairs[j]; j++) {
        const value = pairs[j];
        let k = j;
        while (k > at && pairs[k - 1] < value) {
          pairs[k] = pairs[k - 1];
          k--;
        }
        pairs[k] = value;
      }
    }
    for (const [i, more] of overflow) {
      const at = i * levels;
      const entries = [...pairs.subarray(at, at + levels)];
      for (const [key, count] of more) entries.push(pack(key, count));
      pairs.set(entries.sort((a, b) => b - a).slice(0, levels), at);
    }
    const result = {};
    for (let j = 0; j < levels; j++) {
      const prefix = layer + '0' + Math.floor(j / 2);
      result[prefix + (j % 2 ? '.B' : '.R')] = i => {
        const entry = pairs[i * levels + j];
        return entry ? ids[65535 - (entry & 65535)] : 0;
      };
      result[prefix + (j % 2 ? '.A' : '.G')] = i => (pairs[i * levels + j] >>> 16) / samples;
    }
    return result;
  }
  return { add, channels, strings };
}
