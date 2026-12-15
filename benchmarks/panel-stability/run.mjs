import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { graphics } from '../../src/artifacts.mjs';

const width = 32, height = 20;
const base = { kind: 'box', size: [4, 4, 0.1], center: [0, 0, -0.05], color: '#cc8b5f' };
const block = { kind: 'box', size: [0.41, 1.1, 0.7], center: [0.08, 0, 0.35], color: '#8e8780' };
const key = { at: [1, 0.6, 1.18], right: [1.2, 0, 0], up: [0, 1.1, 0], color: '#fffeda', strength: 1.5 };
const view = { mode: 'orthographic', eye: [0, 0, 4], target: [0, 0, 0], size: 2 };

function frame({ keyFirst, seed = 7, samples = 4, denoise = false, bounces = 0, metal }, strength, color) {
  const fill = { at: [0.5, 0.01, 2], right: [0.6, 0, 0], up: [0, 0.44, 0], color, strength };
  const surface = metal ? { ...base, material: { metallic: 0.8, roughness: 0.4, emissive: '#000000' } } : base;
  const panels = keyFirst ? [key, fill] : [fill, key];
  const scene = {
    kind: 'scene3d', view, background: '#101018', tracing: { seed, samples, bounces, denoise, clamp: 0 },
    light: { toSun: [0, 0, 1], sun: '#ffffff', sunStrength: 0, sky: '#ffffff', skyStrength: 0, panels },
    objects: [surface, block].map((part, i) => ({ id: String(i), mesh: [part], position: [0, 0, 0], scale: 1, yaw: 0 })),
  };
  const canvas = graphics.raster(width, height);
  graphics.draw(canvas, scene);
  return canvas.pixels;
}

function compare(a, b) {
  let sum = 0, max = 0, changed = 0, over8 = 0;
  for (let i = 0; i < a.length; i += 4) {
    let peak = 0;
    for (let c = 0; c < 3; c++) {
      const delta = Math.abs(a[i + c] - b[i + c]);
      sum += delta;
      peak = Math.max(peak, delta);
    }
    max = Math.max(max, peak);
    if (peak) changed++;
    if (peak > 8) over8++;
  }
  return { changed, over8, max, mae: Number((sum / (width * height * 3)).toFixed(4)) };
}

const cases = {
  direct: {}, directKeyFirst: { keyFirst: true },
  bounce: { bounces: 1 }, bounceKeyFirst: { bounces: 1, keyFirst: true },
  metal: { metal: true }, filtered: { denoise: true }, sixteen: { samples: 16, seed: 212 },
};
const rows = [];
for (const [name, options] of Object.entries(cases)) {
  const off = frame(options, 0, '#000000');
  assert.deepEqual(frame(options, 0, '#000000'), off);
  const black = compare(off, frame(options, 1, '#000000'));
  const fade = compare(off, frame(options, 1e-11, '#ffffff'));
  const lit = frame(options, 1, '#ffffff');
  const control = compare(off, lit);
  assert.ok(control.changed > 0);
  const sha256 = createHash('sha256').update(lit).digest('hex');
  rows.push({ name, black, fade, control, sha256 });
}
console.log(JSON.stringify({ width, height, rows }, null, 2));
if (process.argv.includes('--check')) {
  for (const { name, black, fade } of rows) {
    assert.equal(black.changed, 0, name);
    assert.equal(fade.changed, 0, name);
  }
}
