// Compare two Linux WebGL paths for the same completed Riffglass shutters.
// Launch one fresh browser of each kind per block. Both see the same poses.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, release } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { decodeStill } from '../src/ingest.mjs';
import { prepareRender } from '../src/jobs.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { hash, loadProject } from '../src/project.mjs';
import { frameExposure } from '../src/render-quality.mjs';
import { paired } from './paired-samples.mjs';
import { pictureDifference } from './picture-difference.mjs';

const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, blocks: { type: 'string', default: '5' },
  width: { type: 'string', default: '320' }, out: { type: 'string', default: 'build/linux-webgl' },
} });
assert.equal(process.platform, 'linux');
const width = Number(values.width), height = width * 9 / 16;
assert.ok(width >= 160 && width <= 1920 && width % 16 === 0);
const count = Number(values.blocks);
assert.ok(Number.isSafeInteger(count) && count >= 1 && count <= 24);
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const project = loadProject(fileURLToPath(new URL('../docs/examples/counterlight/', import.meta.url)));
const job = prepareRender(project, project.target('Counterlight'), {
  size: width + 'x' + height, temporal: 4, shutter: 116, renderer: 'webgl',
});
const { details: { quality }, timeline, fps } = job;
assert.deepEqual(quality.rasterSize, [width, height]);
const at = frameExposure(timeline, fps, quality);
const frames = [0, 60, 166];
const poses = frames.map(i => at(i).map(time => timeline.sample(time)));
const order = ['mesa', 'swiftshader', 'swiftshader', 'mesa'];
const info = { platform: process.platform, kernel: release(), cpu: cpus()[0].model, node: process.version,
  cores: availableParallelism(), lpNumThreads: process.env.LP_NUM_THREADS ?? 'auto' };
const profiles = {}, pictures = {}, reference = new Map(), blocks = [];

async function open(name) {
  const before = process.env.RIFFGLASS_GPU;
  process.env.RIFFGLASS_GPU = name === 'mesa' ? 'mesa' : '';
  try {
    return await openOfflineBrowser(width, height, values.chrome ?? process.env.RIFFGLASS_CHROME, {
      ...quality, renderer: 'webgl',
    });
  } finally {
    if (before === undefined) delete process.env.RIFFGLASS_GPU;
    else process.env.RIFFGLASS_GPU = before;
  }
}

// Include submission, resolves, readback, browser PNG compression and transfer.
// Decoding, hashing and file writes happen after each timed sequence.
async function run(browser, name) {
  const results = [];
  for (const samples of poses) {
    const start = performance.now();
    const [buffer] = await browser.render(samples);
    results.push({ buffer, ms: performance.now() - start });
  }
  results.forEach(({ buffer }, i) => {
    const image = decodeStill(buffer, 2048);
    assert.deepEqual([image.width, image.height], [width, height]);
    const id = name + '-' + frames[i];
    const digest = hash(image.pixels);
    if (reference.has(id)) assert.equal(digest, pictures[id], id + ' pixels changed');
    else {
      writeFileSync(resolve(out, id + '.png'), buffer);
      reference.set(id, image.pixels);
      pictures[id] = digest;
    }
  });
  return { name, ms: results.map(r => r.ms), total: results.reduce((sum, r) => sum + r.ms, 0) };
}

const differences = {};
for (let block = 0; block < count; block++) {
  const browsers = {};
  try {
    const warmup = [];
    for (const name of (block % 2 ? order.slice(0, 2).reverse() : order.slice(0, 2))) {
      const browser = await open(name);
      browsers[name] = browser;
      assert.match(browser.profile.device, name === 'mesa' ? /llvmpipe/i : /swiftshader/i);
      assert.equal(browser.profile.samples, 4);
      profiles[name] ??= browser.profile;
      assert.deepEqual(browser.profile, profiles[name]);
      warmup.push(await run(browser, name));
    }
    for (const frame of frames) {
      const error = pictureDifference(reference.get('mesa-' + frame), reference.get('swiftshader-' + frame));
      assert.ok(error.meanRGB < 1, JSON.stringify({ frame, error }));
      differences[frame] = error;
    }
    const trials = [];
    for (const name of order) trials.push(await run(browsers[name], name));
    blocks.push({ warmup, trials });
    console.error('Block', block + 1, trials.map(({ total }) => Math.round(total)));
  } finally {
    await Promise.all(Object.values(browsers).map(browser => browser.close()));
  }
}
const { riffglass: mesa, three: swiftshader, ...comparison } = paired(blocks.map(b => b.trials), r => r.total);
const summary = { mesa, swiftshader, ...comparison };
const report = { info, profiles, width, height, frames, temporal: quality.temporal, shutter: quality.shutterDegrees,
  pictures, differences, blocks, summary };
writeFileSync(resolve(out, 'results.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(summary));
