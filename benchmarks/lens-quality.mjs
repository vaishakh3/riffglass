// Self-convergence test. This intentionally bypasses the language sample cap for the reference only.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { graphics, png } from '../src/artifacts.mjs';
import { pictureDifference } from './picture-difference.mjs';

const width = 220, height = 120;
const object = (id, x, y, z, w, h, color) => ({
  id, position: [x, y, z], mesh: [{ kind: 'box', size: [w, h, 0.01], center: [0, 0, 0], color }], yaw: 0, scale: 1,
});
const scene = {
  kind: 'scene3d', background: '#0a0b0f',
  view: { mode: 'perspective', eye: [0, 0, 0], target: [0, 0, -3], size: 40 },
  objects: [
    object('focus', -1, 0, -3, 0.15, 1, '#ff3642'),
    object('small', 1, 0, -9, 0.18, 0.18, '#ffffbb'),
    object('large', 3, 0.3, -9, 0.6, 0.6, '#88d8ff'),
    object('string', -1, -0.4, -9, 0.05, 2.5, '#ffffff'),
  ],
};
const lens = { aperture: 0.9, focus: 3, blades: 6 };
const sha256 = pixels => createHash('sha256').update(pixels).digest('hex');

export function renderStudy(samples, smooth) {
  const frame = graphics.raster(width, height);
  graphics.draw(frame, { ...scene, view: { ...scene.view, lens: { ...lens, samples, raw: !smooth } } });
  return frame.pixels;
}

export function compareStudy(pixels, reference) {
  let square = 0, worst = 0, worstLeft = 0;
  for (let i = 0; i < pixels.length; i++) {
    if (i % 4 === 3) continue;
    const error = Math.abs(pixels[i] - reference[i]);
    square += (graphics.linear[pixels[i]] - graphics.linear[reference[i]]) ** 2;
    worst = Math.max(worst, error);
    if (Math.floor(i / 4) % width < 65) worstLeft = Math.max(worstLeft, error);
  }
  return { ...pictureDifference(pixels, reference), linearRMSE: Math.sqrt(square / (3 * width * height)), worst, worstLeft };
}

function benchmark(out) {
  mkdirSync(out, { recursive: true });
  const samples = 2048;
  const reference = renderStudy(samples, false);
  const results = [];
  const strip = graphics.raster(3 * width, height);
  function panel(pixels, x) {
    for (let y = 0; y < height; y++) {
      strip.pixels.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), (y * strip.width + x * width) * 4);
    }
  }
  panel(reference, 2);
  for (const count of [8, 16, 32, 64, 128]) {
    for (const smooth of [false, true]) {
      const pixels = renderStudy(count, smooth);
      if (count === 32) panel(pixels, Number(smooth));
      results.push({ samples: count, smooth, ...compareStudy(pixels, reference), rgbaSHA256: sha256(pixels) });
    }
  }
  const report = { width, height, lens, reference: { samples, smooth: false, rgbaSHA256: sha256(reference) }, results };
  writeFileSync(join(out, 'lens-quality.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(out, 'lens-quality.png'), png(strip));
  console.table(results.map(({ rgbaSHA256, ...stats }) => stats));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) benchmark(resolve(process.argv[2] ?? 'build/lens'));
