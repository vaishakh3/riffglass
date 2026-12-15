// Run with node benchmarks/shadow-spans.mjs > results.json. Measures only
// directional shadow map construction, including projection and clipping.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { graphics } from '../src/artifacts.mjs';
import { previewScene } from '../src/film-preview.mjs';
import { capture, prepareRender } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { nearest } from '../test/fixtures/shadow-reference.mjs';

function measure(scene, frame, fn) {
  const start = process.cpuUsage();
  const tick = performance.now();
  const maps = graphics.shadowMaps(scene, frame, fn);
  const wallMs = performance.now() - tick;
  const { user, system } = process.cpuUsage(start);
  const digest = createHash('sha256');
  for (const { depths, veil } of maps) {
    digest.update(depths);
    if (veil) digest.update(veil.depths).update(veil.passes);
  }
  return { cpuMs: (user + system) / 1000, wallMs, sha256: digest.digest('hex'), levels: maps.length };
}

const root = mkdtempSync(join(tmpdir(), 'riffglass-shadow-'));
try {
  for (const file of ['main.rg', 'table.rg', 'riffglass.json', 'riffglass.lock.json', 'route.json']) {
    copyFileSync(new URL('../docs/examples/aphelion/' + file, import.meta.url), join(root, file));
  }
  capture(loadProject(root), 'Aphelion', 'takes/orbit.take', undefined, 'route.json', { compact: true });
  const project = loadProject(root);
  const item = project.target('Eclipse');
  const prep = prepareRender(project, item, { size: '240x136' }, project.plan(item));
  const pairs = [];
  const warmup = 54;
  for (const index of [warmup, 0, 66, 108, 150, 189, 225, 264, 311]) {
    const scene = previewScene(prep.timeline.sample(core.frameTime(index, prep.fps)), 'layout');
    const frame = graphics.shadowFrame(scene);
    const pair = { index, size: frame.size };
    const order = [['scalar', nearest], ['spans', graphics.shadowTriangle]];
    if (pairs.length % 2) order.reverse();
    for (const [key, fn] of order) pair[key] = measure(scene, frame, fn);
    assert.equal(pair.scalar.sha256, pair.spans.sha256, `shadow map mismatch at ${index}`);
    if (index !== warmup) pairs.push(pair);
    console.error('Frame', index, 'CPU ms', pair.scalar.cpuMs, pair.spans.cpuMs);
  }
  const median = values => {
    const sorted = values.sort((a, b) => a - b);
    return (sorted[3] + sorted[4]) / 2;
  };
  const summary = {};
  for (const name of ['cpuMs', 'wallMs']) {
    summary[name] = {
      scalar: median(pairs.map(p => p.scalar[name])),
      spans: median(pairs.map(p => p.spans[name])),
      pairedRatio: median(pairs.map(p => p.spans[name] / p.scalar[name]))
    };
  }
  console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch,
    cpu: cpus()[0].model, warmup, summary, pairs }, null, 2));
} finally {
  rmSync(root, { recursive: true, force: true });
}
