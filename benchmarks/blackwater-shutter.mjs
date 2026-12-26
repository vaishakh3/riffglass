// Hold a Blackwater frame's exposure interval and renderer fixed while testing its time samples.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { frameExposure } from '../src/render-quality.mjs';
import { score } from './shutter-quality.mjs';

const out = resolve(process.argv[2] ?? 'build/blackwater-shutter');
const width = 640;
const height = 360;
const frames = [37, 52, 70];
const baseline = 128;
const counts = [6, 12, 24];
const folder = fileURLToPath(new URL('../docs/examples/sable-pass/', import.meta.url));
const project = loadProject(folder);
const { value, fps, fingerprint } = project.plan(project.target('BlackwaterPursuit'));
const timeline = core.timeline(value);
const report = {
  target: 'BlackwaterPursuit', fingerprint, fps: core.show(fps),
  width, height, counts, baseline, frames: [], node: process.version,
};
const pictures = new Map(frames.map(index => [index, new Map()]));
mkdirSync(out, { recursive: true });

for (const temporal of [...counts, baseline]) {
  const browser = await openOfflineBrowser(width, height, process.env.RIFFGLASS_CHROME, { temporal });
  try {
    report.renderer ??= browser.profile;
    assert.deepEqual(browser.profile, report.renderer);
    const timesFor = frameExposure(timeline, fps, { temporal, shutterDegrees: 180 });
    for (const index of frames) {
      const poses = timesFor(index).map(time => timeline.sample(time));
      assert.equal(poses.length, temporal);
      const started = performance.now();
      const [png] = await browser.render(poses);
      const elapsedMs = performance.now() - started;
      const { pixels } = decodeStill(png, width);
      pictures.get(index).set(temporal, { pixels, elapsedMs, sha256: hash(pixels) });
      writeFileSync(join(out, `${index}-${temporal}.png`), png);
    }
  } finally {
    await browser.close();
  }
}

for (const [index, variations] of pictures) {
  const master = variations.get(baseline);
  const angle = timeline.shutterAt(core.frameTime(index, fps));
  const comparisons = counts.map(samples => {
    const image = variations.get(samples);
    return { samples, ...score(image.pixels, master.pixels), sha256: image.sha256, elapsedMs: image.elapsedMs };
  });
  report.frames.push({ index, angle, reference: { sha256: master.sha256, elapsedMs: master.elapsedMs }, comparisons });
}
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.table(report.frames.map(({index, comparisons}) => ({
  frame: index,
  ...Object.fromEntries(comparisons.map(x => [x.samples + ' samples', x.meanRGB])),
})));
