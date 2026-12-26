// Author a tile of crushed slate in damp silt, 3.2 m square. One height
// profile drives the exposed rock, occluded rims and tangent-space normals.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ingest } from '../../../../src/ingest.mjs';
import { png } from '../../../../src/artifacts.mjs';

const size = 512;
const count = size * size;
const index = (x, y) => (x & (size - 1)) + (y & (size - 1)) * size;
const clamp = t => Math.min(1, Math.max(0, t));
const smooth = t => t * t * (3 - 2 * t);
let seed = 674931;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}

// Wrap each octave and each individual stone across the boundary before
// differentiating. The normal and color maps have identical repeat periods.
function octave(step) {
  const field = Float32Array.from({ length: count }, () => random() - 0.5);
  return (x, y) => {
    const u = smooth(x % step / step), v = smooth(y % step / step);
    x -= x % step;
    y -= y % step;
    const row = y => (1 - u) * field[index(x, y)] + u * field[index(x + step, y)];
    return (1 - v) * row(y) + v * row(y + step);
  };
}
const [silt, sand, grit, fines] = [32, 16, 4, 2].map(octave);
const height = new Float32Array(count);
const albedo = new Float32Array(count);
const glaze = new Float32Array(count);
const hue = new Float32Array(count);
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
  const i = index(x, y);
  const grain = grit(x, y) + fines(x, y) * 0.56 + (random() - 0.5) * 0.48;
  const clumps = silt(x, y) + sand(x, y) * 0.67;
  height[i] = clumps * 1.4 + grain * 0.74;
  albedo[i] = 126 + clumps * 58 + grain * 67;
  glaze[i] = 195 + 66 * clumps + 41 * grain;
  hue[i] = 12 + 18 * clumps;
}

function pebble(radius) {
  const cx = random() * size, cy = random() * size, turn = random() * Math.PI;
  const c = Math.cos(turn), s = Math.sin(turn), aspect = 0.42 + 0.55 * random();
  const pitch = random() - 0.5, skew = random() - 0.5;
  const tint = random() ** 1.25 * 151 + 82, warmth = 32 * (random() - 0.32);
  const bevel = 0.18 + random() * 0.39, extent = radius * 1.35;
  for (let y = Math.floor(cy - extent); y <= cy + extent; y++) {
    for (let x = Math.floor(cx - extent); x <= cx + extent; x++) {
      const u = ((x - cx) * c + (y - cy) * s) / radius;
      const v = ((y - cy) * c - (x - cx) * s) / (radius * aspect);
      const r = Math.max(Math.hypot(u, v) * 0.92, Math.abs(0.87 * u + 0.81 * v + skew * 0.21),
        Math.abs(v - 0.53 * u + 0.11)) + grit(x & 511, y & 511) * 0.14;
      if (r > 1.16) continue;
      const i = index(x, y);
      const rock = smooth(clamp((1 - r) / bevel));
      const rim = smooth(clamp((1.16 - r) / 0.23));
      const face = 1 + pitch * u + skew * v;
      height[i] += 0.37 * radius ** 0.83 * face * rock;
      albedo[i] = albedo[i] * (1 - rock) * (1 - 0.47 * rim) + (tint + 24 * (face - 1)) * rock;
      glaze[i] += (234 - glaze[i]) * rock;
      hue[i] += (warmth - hue[i]) * rock;
    }
  }
}
for (let i = 0; i < 17300; i++) pebble(0.83 + 2.5 * random() ** 2);
for (let i = 0; i < 1850; i++) pebble(2.4 + 5.9 * random() ** 2);
for (let i = 0; i < 123; i++) pebble(6.3 + 5.4 * random());

const maps = ['silt', 'relief', 'finish'].map(() => new Uint8ClampedArray(count * 4));
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
  const i = index(x, y);
  const dx = height[index(x - 1, y)] - height[index(x + 1, y)];
  const dy = height[index(x, y + 1)] - height[index(x, y - 1)];
  const scale = 127.5 / Math.hypot(dx, dy, 2);
  maps[0].set([albedo[i] + hue[i], albedo[i], albedo[i] - hue[i], 255], 4 * i);
  maps[1].set([127.5 + scale * dx, 127.5 + scale * dy, 127.5 + scale * 2, 255], 4 * i);
  maps[2].set([255, glaze[i], 255, 255], 4 * i);
}
const root = new URL('../', import.meta.url);
mkdirSync(new URL('build/gravel/', root), { recursive: true });
for (const [i, channel] of ['silt', 'relief', 'finish'].entries()) {
  const path = 'build/gravel/gravel-' + channel + '.png';
  writeFileSync(new URL(path, root), png({ width: size, height: size, pixels: maps[i] }));
  console.log(channel, ingest(fileURLToPath(root), path).output);
}
