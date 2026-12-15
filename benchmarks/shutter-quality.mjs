// The record repeats every 54 frames. Hold lighting and camera fixed,
// then vary shutter angle and lettering orientation at constant speed.
// Only the integration reference bypasses the public sample limit.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { graphics, png } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { frameExposure, pictureQuality } from '../src/render-quality.mjs';
import { pictureDifference } from './picture-difference.mjs';

const width = 640, height = 360;
const frames = [0, 54, 95, 108, 115, 132];
const samples = [4, 8, 16, 32], reference = 256;
const projectRoot = fileURLToPath(new URL('../docs/examples/runout/', import.meta.url));
const pictureHash = pixels => hash(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength));
function panel(strip, x, y, image) {
  const size = height;
  for (let row = 0; row < size; row++) {
    const start = ((width - size) / 2 + row * width) * 4;
    strip.pixels.set(image.subarray(start, start + 4 * size), ((row + y * size) * strip.width + x * size) * 4);
  }
}

export function score(a, b) {
  let square = 0, peak = 0;
  for (let i = 0; i < a.length; i++) {
    if (i % 4 === 3) continue;
    square += (graphics.linear[a[i]] - graphics.linear[b[i]]) ** 2;
    peak = Math.max(peak, Math.abs(a[i] - b[i]));
  }
  return { ...pictureDifference(a, b), linearRMSE: Math.sqrt(square / (a.length * 0.75)), peak };
}

async function study(out) {
  mkdirSync(out, { recursive: true });
  const project = loadProject(projectRoot);
  const { value, fps, fingerprint } = project.plan(project.target('Slip'));
  const timeline = core.timeline(value);
  const images = new Map();
  const report = { width, height, node: process.version, target: 'Slip', fps: core.show(fps), fingerprint,
    sourceSHA256: hash(readFileSync(join(projectRoot, 'main.rg'))), reference, samples, results: [] };
  for (const temporal of [...samples, reference]) {
    const options = temporal === reference ? { temporal, shutterDegrees: 180 } : pictureQuality({ temporal }, width, height);
    const exposure = frameExposure(timeline, fps, options);
    const browser = await openOfflineBrowser(width, height, process.env.RIFFGLASS_CHROME, { temporal });
    try {
      report.profile ??= browser.profile;
      assert.deepEqual(browser.profile, report.profile);
      for (const index of frames) {
        const times = exposure(index);
        const angle = timeline.shutterAt(core.frameTime(index, fps));
        // Zero degrees is a stationary control. Every stratum is the same instant.
        const poses = times.map(time => timeline.sample(time));
        const [bytes] = await browser.render(poses);
        const image = decodeStill(bytes, width);
        assert.deepEqual([image.width, image.height], [width, height]);
        if (!images.has(index)) images.set(index, { angle, exposures: new Map() });
        images.get(index).exposures.set(temporal, image.pixels);
        console.log('Render', index, angle, temporal);
      }
    } finally { await browser.close(); }
  }
  const strip = graphics.raster(3 * height, 2 * height);
  for (const [frame, { angle, exposures }] of images) {
    const master = exposures.get(reference);
    const comparisons = samples.map(count => {
      const rgba = exposures.get(count);
      return { samples: count, rgbaSHA256: pictureHash(rgba), ...score(rgba, master) };
    });
    report.results.push({ frame, angle, referenceSHA256: pictureHash(master), comparisons });
    if (frame === 108 || frame === 115) {
      for (const [i, count] of [8, 32, reference].entries()) panel(strip, i, Number(frame === 115), exposures.get(count));
    }
  }
  console.table(report.results.map(({ frame, angle, comparisons }) => ({
    frame, angle, ...Object.fromEntries(comparisons.map(s => ['n' + s.samples, s.linearRMSE])),
  })));
  report.sheetSHA256 = pictureHash(strip.pixels);
  writeFileSync(join(out, 'shutter-quality.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(out, 'shutter-quality.png'), png(strip));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await study(resolve(process.argv[2] ?? 'build/shutter'));
}
