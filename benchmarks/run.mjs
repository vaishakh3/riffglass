import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, arch, release, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { core, json, loadProject } from '../src/project.mjs';
import { workflowEvidence } from './workflow.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, output: { type: 'string' }, image: { type: 'string' },
  headed: { type: 'boolean' }, smoke: { type: 'boolean' }, swiftshader: { type: 'boolean' },
} });
const width = 640;
const height = 360;
const warmup = values.smoke ? 12 : 60;
const frames = values.smoke ? 30 : 360;
const order = ['riffglass', 'three', 'three', 'riffglass'];
const project = loadProject(resolve(root, 'templates/rover-rally'));
const { value: game, evaluator } = project.game('TimeTrial3D');
const race = core.makeRace(game, evaluator);
let lastGate = -Infinity;
let previous = 1;
const samples = Array.from({ length: 480 }, (_, index) => {
  const steer = index % 100 < 50 ? 140 : -140;
  const state = race.step([1000, steer, 0]);
  if (state.next !== previous) lastGate = state.tick;
  previous = state.next;
  return { state: { ...state, steer }, camera: { angle: 10 + 3 * Math.sin(index / 46), distance: 4.65 },
    eventAge: Number.isFinite(lastGate) ? (state.tick - lastGate) / game.tickRate : null };
});
assert.equal(race.snapshot().finishTick, 480);
const fixture = json({ game, width, height, samples });
const html = `<!doctype html><meta charset="utf-8">
<style>
html{color-scheme:dark;background:#14101d}body{margin:0}main{margin:0}
main.comparison{padding:16px;display:grid;gap:16px;grid-template-columns:1fr 1fr}
figure{margin:0;min-width:0}figcaption{font:700 15px system-ui;color:#f8e5db;padding:0 0 10px}
img,canvas{display:block;width:100%;height:auto}canvas{width:${width}px;height:${height}px}
</style>
<script type="importmap">{"imports":{"three":"/three/three.module.js"}}</script>
<main></main><script type="module" src="/benchmarks/chase-page.mjs"></script>`;
const routes = new Map([
  ['/', { body: html, type: 'text/html' }],
  ['/fixture.json', { body: fixture, type: 'application/json' }],
  ...['benchmarks/chase-page.mjs', 'src/chase.mjs', 'src/graphics.mjs']
    .map(file => ['/' + file, { path: resolve(root, file), type: 'text/javascript' }]),
  ...['three.module.js', 'three.core.js']
    .map(file => ['/three/' + file, { path: resolve(root, 'node_modules/three/build', file), type: 'text/javascript' }]),
]);

const percentile = (sorted, fraction) => sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
function summarize(numbers) {
  const sorted = numbers.toSorted((a, b) => a - b);
  if (!sorted.length) return null;
  return { samples: sorted.length, p50: percentile(sorted, .5), p95: percentile(sorted, .95),
    over20ms: sorted.filter(value => value > 20).length };
}

const browser = await chromium.launch({
  executablePath: values.chrome, headless: !values.headed,
  args: values.swiftshader ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [],
});
try {
  const page = await browser.newPage({ viewport: { width: 1312, height: 460 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Static, isolated origin supplied entirely in-process. No external requests.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const asset = url.origin === 'https://riffglass.test' ? routes.get(url.pathname) : null;
    if (!asset) return route.abort();
    await route.fulfill({
      ...(asset.path ? { path: asset.path } : { body: asset.body }),
      contentType: asset.type,
      headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
    });
  });
  await page.goto('https://riffglass.test/');
  await page.waitForFunction(() => window.benchmarkReady, undefined, { timeout: 15_000 }).catch(error => {
    throw new Error(`Benchmark page failed to start. ${errors.join('; ')}`, { cause: error });
  });
  const { three, isolate } = await page.evaluate(() => window.benchmarkReady);
  assert.equal(isolate, true);
  const runs = [];
  for (const name of order) {
    const run = await page.evaluate(args => window.measure(...args), [name, warmup, frames]);
    assert.equal(run.cpu.length, frames);
    assert.equal(run.rafIntervals.length, frames - 1);
    runs.push(run);
  }
  const comparison = await page.evaluate(() => window.compareFrames());
  if (values.image) await page.locator('main').screenshot({ path: resolve(values.image) });
  assert.ok(comparison.meanAbsoluteChannelError <= .1,
    `Renderers exceeded the permitted RGB mean error: ${JSON.stringify(comparison)}.`);
  const results = Object.fromEntries([...new Set(order)].map(name => {
    const group = runs.filter(run => run.name === name);
    assert.deepEqual(group[0].stats, group[1].stats);
    assert.deepEqual(group[0].profile, group[1].profile);
    return [name, {
      profile: group[0].profile, geometry: group[0].stats,
      cpu: summarize(group.flatMap(run => run.cpu)),
      rafIntervals: summarize(group.flatMap(run => run.rafIntervals)),
      gpu: summarize(group.flatMap(run => run.gpu)),
    }];
  }));
  assert.deepEqual(results.riffglass.geometry, results.three.geometry);
  assert.deepEqual(results.riffglass.profile, results.three.profile);
  assert.deepEqual(errors, []);

  const workflow = await workflowEvidence();
  const report = {
    engine: { three: `r${three}`, chrome: browser.version(), node: process.versions.node, headless: !values.headed },
    host: { platform: platform(), arch: arch(), release: release(), cpu: cpus()[0]?.model, memoryBytes: totalmem() },
    profile: { width, height, warmup, frames, order, fixture: createHash('sha256').update(fixture).digest('hex') },
    results, comparison,
    workflow: { ...workflow, edit: { ...workflow.edit, timeMs: summarize(workflow.edit.revisionMs) } },
    runs,
  };
  if (values.output) writeFileSync(resolve(values.output), json(report));
  const { runs: _, ...summary } = report;
  console.log(json(summary));
} finally {
  await browser.close();
}
