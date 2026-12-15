// Measure the moving seal and lettering before encoding. Compare each candidate
// only to its own shutter angle. The joint aperture also visits more points at 8×.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createCampaign } from '../docs/examples/solstice-campaign/create.mjs';
import { prepareRender } from '../src/jobs.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { pngPixels } from '../src/png-input.mjs';
import { hash, json, loadProject } from '../src/project.mjs';
import { frameExposure } from '../src/render-quality.mjs';

if (process.argv.length !== 4) throw new Error('Pass a new directory and a Chromium executable.');
const root = resolve(process.argv[2]);
mkdirSync(root);
const project = loadProject(createCampaign(resolve(root, 'project')));
const item = project.target('Campaign');
const { width, height, fps, timeline, plan } = prepareRender(project, item, { size: '1280x720', renderer: 'webgl' });
const frames = [
  { frame: 21, label: 'seal', crop: [536, 492, 288, 224] },
  { frame: 26, label: 'lettering', crop: [310, 512, 712, 190] },
];
const angles = [144, 80];

function crop(bytes, [left, top, w, h]) {
  const rgba = pngPixels(bytes, width, height);
  assert.ok(rgba);
  const pixels = Buffer.alloc(w * h * 3);
  let cursor = 0;
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) {
      const offset = 4 * (y * width + x);
      for (let c = 0; c < 3; c++) pixels[cursor++] = rgba[offset + c];
    }
  }
  return pixels;
}

function rmse(sample, reference) {
  let sum = 0;
  for (let i = 0; i < sample.length; i++) sum += (sample[i] - reference[i]) ** 2;
  return Number(Math.sqrt(sum / sample.length).toFixed(4));
}

let renderer;
const captures = [];
for (const temporal of [2, 4, 8]) {
  const browser = await openOfflineBrowser(width, height, process.argv[3], { temporal });
  try {
    renderer ??= browser.profile;
    assert.deepEqual(browser.profile, renderer);
    for (const shutterDegrees of angles) {
      const sample = frameExposure(timeline, fps, { temporal, shutterDegrees });
      const images = await browser.render(frames.flatMap(({ frame }) => sample(frame).map(time => timeline.sample(time))));
      assert.equal(images.length, frames.length);
      for (const [index, bytes] of images.entries()) {
        const { frame, crop: rect } = frames[index];
        const filename = 'f' + frame + '-t' + temporal + '-s' + shutterDegrees + '.png';
        writeFileSync(resolve(root, filename), bytes);
        captures.push({ frame, temporal, shutterDegrees, filename, sha256: hash(bytes), pixels: crop(bytes, rect) });
      }
    }
  } finally {
    await browser.close();
  }
}

const samples = captures.map(({ pixels, ...entry }) => {
  if (entry.temporal === 8) return entry;
  const reference = captures.find(row => row.temporal === 8 && row.shutterDegrees === entry.shutterDegrees &&
    row.frame === entry.frame);
  return { ...entry, rmse: rmse(pixels, reference.pixels) };
});

// Keep the diagnostic detail at native scale. The numbers above come from the
// full crops, while the sheet shows their centers before H.264 compression.
const inputs = [];
const labels = [];
let track = 0;
for (const shutterDegrees of angles) {
  for (const temporal of [2, 4, 8]) {
    for (const { frame } of frames) {
      const input = samples.find(entry => entry.temporal === temporal && entry.shutterDegrees === shutterDegrees && entry.frame === frame);
      inputs.push('-threads', '1', '-f', 'image2', '-pattern_type', 'none', '-i', resolve(root, input.filename));
    }
    const title = temporal + ' samples    /    ' + shutterDegrees + '°';
    labels.push('[' + track + ':v]crop=216:224:572:492,pad=iw:ih+5:0:0:0x100e14[seal' + track + '];' +
      '[' + (track + 1) + ':v]crop=216:144:604:510[word' + track + '];' +
      '[seal' + track + '][word' + track + ']vstack,pad=iw:ih+36:0:0:0x19151a,' +
      "drawtext=fontfile=src/fonts/NotoSans-Regular.ttf:text='" + title +
      "':x=(w-tw)/2:y=h-25:fontsize=15:fontcolor=0xffefd1[t" + track + ']');
    track += 2;
  }
}
const grid = '[t0][t2][t4][t6][t8][t10]xstack=inputs=6:layout=0_0|224_0|448_0|688_0|912_0|1136_0:' +
  'fill=0x100e14,pad=iw+32:ih+32:16:16:0x100e14[v]';
const chart = execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-filter_complex_threads', '1', ...inputs,
  '-filter_complex', [...labels, grid].join(';'), '-map', '[v]', '-frames:v', '1', '-threads', '1', '-f', 'image2pipe',
  '-c:v', 'png', '-'], { cwd: fileURLToPath(new URL('..', import.meta.url)), maxBuffer: 4 * 1024 * 1024 });
writeFileSync(resolve(root, 'shutter.png'), chart);

const output = resolve(root, 'shutter.json');
writeFileSync(output, json({ renderer, width, height, fingerprint: plan.fingerprint, frames, samples, chart: hash(chart) }));
console.log(output);
