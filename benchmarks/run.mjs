import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, arch, release, tmpdir, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { core, json, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { filmFixture, workflowEvidence } from './workflow.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, output: { type: 'string' }, image: { type: 'string' },
  view: { type: 'string' }, size: { type: 'string' }, headed: { type: 'boolean' }, smoke: { type: 'boolean' },
  instances: { type: 'string' },
  swiftshader: { type: 'boolean' }, gpu: { type: 'boolean' }, film: { type: 'boolean' }, 'dual-context': { type: 'boolean' },
} });
const view = values.view ?? 'chase';
assert.ok(['chase', 'top', 'stage', 'lit'].includes(view), 'Choose --view chase, top, stage or lit.');
const instances = values.instances === undefined ? undefined : Number(values.instances);
assert.ok(instances === undefined || (['stage', 'lit'].includes(view) && Number.isSafeInteger(instances) && instances >= 2 && instances <= (view === 'lit' ? 4096 : 256)),
  'Choose --instances 2 through 256 with --view stage, or 2 through 4096 with --view lit.');
const dimensions = /^(\d+)x(\d+)$/.exec(values.size ?? '640x360');
assert.ok(dimensions, 'Set --size in WIDTHxHEIGHT format.');
const [width, height] = dimensions.slice(1).map(Number);
assert.ok([width, height].every(value => Number.isSafeInteger(value) && value >= 64 && value <= 3840));
const warmup = values.smoke ? 12 : 60;
const frames = values.smoke ? 30 : 360;
const order = ['riffglass', 'three', 'three', 'riffglass'];
assert.ok(!values.film || (view === 'chase' && !values.image && !values.smoke),
  'Use --film with the chase scene and omit --image and --smoke.');
assert.ok(!values['dual-context'] || values.film, 'Use --dual-context with --film.');
function gameplayFixture() {
  const project = loadProject(resolve(root, 'templates/rover-rally'));
  const { value: game, evaluator } = project.game(view === 'top' ? 'TimeTrial2D' : 'TimeTrial3D');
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
  return { game, samples };
}

function stageGameFixture() {
  const project = loadProject(resolve(root, 'templates/stage'));
  const plan = project.plan(project.target('KineticSignal'));
  const timeline = core.timeline(plan.value);
  const raw = Array.from({ length: 150 }, (_, frame) => timeline.sample(core.frameTime(frame, plan.fps)));
  const meshes = [];
  const ids = new Map();
  const side = Math.ceil(Math.sqrt(instances ?? 1));
  const repeated = raw[0].objects.find(object => object.id === 'rotor').mesh.slice(0, 4);
  const fields = instances === undefined ? raw : raw.map((sample, frame) => ({
    view: { mode: 'perspective', eye: [14, 21, 27], target: [0, 0, 0], size: 40 },
    background: sample.background,
    objects: Array.from({ length: instances }, (_, index) => ({
      mesh: repeated, id: `rotor_${index}`, scale: 0.4,
      position: [(index % side - (side - 1) / 2) * 1.19, 0, (Math.floor(index / side) - (side - 1) / 2) * 1.19],
      yaw: (index * 23 + frame * 2) % 360,
    })),
  }));
  const samples = fields.map(({ view, background, objects }) => ({
    view, background, objects: objects.map(({ mesh, ...object }) => {
      if (!ids.has(mesh)) {
        ids.set(mesh, meshes.length);
        meshes.push(mesh);
      }
      return { ...object, mesh: ids.get(mesh) };
    }),
  }));
  return { meshes, samples };
}

// A yard of props under a sun with shadows, a sky, one lamp and an ACES curve. Three meshes: matte crates, metal
// lathe-turned posts with smooth normals, and glowing plastic cones.
function litGameFixture() {
  const count = instances ?? 144;
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-lit-'));
  try {
    initializeProject(directory, 'stage');
    writeFileSync(join(directory, 'main.rg'), `
const floor = box(60m, 0.2m, 60m).paint("#808080")
const crate = merge([box(0.8m, 0.8m, 0.8m).paint("#ff8040"), box(0.5m, 0.2m, 0.5m).at(0m, 0.5m, 0m).paint("#40302a")])
const post = revolve([point2(0m, 0m), point2(0.35m, 0m), point2(0.4m, 0.3m), point2(0.25m, 0.7m), point2(0.15m, 0.9m), point2(0m, 1m)], 32)
  .paint("#c0a040").material(1, 0.35).smooth(80deg)
const marker = revolve([point2(0m, 0m), point2(0.4m, 0m), point2(0m, 0.9m)], 24).paint("#3060c0").material(0, 0.5, "#102040")
const nodes = [object3d("floor", floor, point3(0m, -0.1m, 0m)), object3d("crate", crate, point3(0m, 0.4m, 0m)),
  object3d("post", post, point3(2m, 0m, 0m)), object3d("cone", marker, point3(4m, 0m, 0m))]
const view = perspective(point3(4m, 3m, 5m), point3(0m, 0.3m, 0m), 40deg)
video Look { sequence [sceneShot(scene3d(nodes, view, background = "#203040")
  .lit(point3(1m, 2m, 0.5m), sun = "#fff0e0", sunStrength = 2, sky = "#a0c0ff", skyStrength = 0.4)
  .withShadows().withLamp(point3(0m, 2.5m, 0m), "#ffb060", 8, 14m).graded(1, "aces"), 1s)] }
export Look to "look.mp4" at 30fps
`);
    const project = loadProject(directory);
    const frame = core.timeline(project.plan(project.target('Look')).value).sample(core.decimal(0));
    const [floor, ...props] = frame.objects;
    const side = Math.ceil(Math.sqrt(count));
    const span = side * 1.4;
    const meshes = [floor.mesh, ...props.map(prop => prop.mesh)];
    // Large yards take fewer camera steps round the same circle so the fixture stays a size the page can load.
    const steps = Math.min(150, Math.max(30, Math.floor(150 * 1024 / count)));
    const samples = Array.from({ length: steps }, (_, step) => {
      const angle = step * 2 * Math.PI / steps;
      return {
        view: { mode: 'perspective', size: 40, target: [0, 0.3, 0],
          eye: [Math.cos(angle) * span * 0.75, span * 0.5 + 1, Math.sin(angle) * span * 0.75] },
        background: frame.background,
        objects: [{ id: 'floor', mesh: 0, position: floor.position, yaw: 0, scale: 1 },
          ...Array.from({ length: count }, (_, index) => ({
            id: `prop_${index}`, mesh: 1 + index % props.length, scale: 1,
            position: [(index % side - (side - 1) / 2) * 1.4, props[index % props.length].position[1], (Math.floor(index / side) - (side - 1) / 2) * 1.4],
            yaw: (index * 23 + step * 2) % 360,
          }))],
      };
    });
    return { meshes, samples, light: frame.light };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const input = values.film ? await filmFixture() : view === 'lit' ? litGameFixture() : view === 'stage' ? stageGameFixture() : gameplayFixture();
const { samples, fps, eventFrame } = input;
const fixture = json(input.meshes ? { meshes: input.meshes, width, height, samples, ...(input.light ? { light: input.light } : {}) } : { game: input.game, width, height, samples });
const html = `<!doctype html><meta charset="utf-8">
<style>
html{color-scheme:dark;background:#14101d}body{margin:0}main{margin:0}
main.comparison{padding:16px;display:grid;gap:16px;grid-template-columns:1fr 1fr}
figure{margin:0;min-width:0}figcaption{font:700 15px system-ui;color:#f8e5db;padding:0 0 10px}
img,canvas{display:block;width:100%;height:auto}canvas{width:${width}px;height:${height}px}
</style>
<script type="importmap">{"imports":{"three":"/three/three.module.js"}}</script>
<main></main><script type="module" src="/benchmarks/webgl-page.mjs"></script>`;
const routes = new Map([
  ['/', { body: html, type: 'text/html' }],
  ['/fixture.json', { body: fixture, type: 'application/json' }],
  ...['benchmarks/webgl-page.mjs', 'benchmarks/stage-page.mjs', 'benchmarks/lit-page.mjs', 'src/chase.mjs', 'src/top.mjs', 'src/webgl-batch.mjs', 'src/graphics.mjs', 'src/stage-gl.mjs']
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

async function measureFilm(pages) {
  assert.deepEqual([samples.length, eventFrame], [90, 30]);
  const sequential = samples.map((_, index) => index);
  const shuffled = sequential.map(index => (index * 37 + 11) % sequential.length);
  const runs = [];
  let canonical;
  for (const [pass, name] of order.entries()) {
    const indices = pass < 2 ? sequential : shuffled;
    const start = performance.now();
    const parts = await Promise.all(pages.map((page, index) => {
      const assigned = indices.filter((_, frame) => Math.floor(frame / 4) % pages.length === index);
      return page.evaluate(args => window.measureFilm(...args), [name, assigned]);
    }));
    const wallMs = performance.now() - start;
    const hashes = parts.flatMap(part => part.hashes).toSorted(([a], [b]) => a - b);
    canonical ??= hashes;
    assert.deepEqual(hashes, canonical, 'Frame hashes changed across renderer or seek order.');
    assert.ok(parts.every(part => JSON.stringify(part.profile) === JSON.stringify(parts[0].profile)));
    runs.push({ name, profile: parts[0].profile, durations: parts.flatMap(part => part.durations),
      bytes: parts.reduce((sum, part) => sum + part.bytes, 0), wallMs,
      order: pass < 2 ? 'sequential' : 'shuffled' });
  }
  const results = Object.fromEntries([...new Set(order)].map(name => {
    const group = runs.filter(run => run.name === name);
    const durations = group.flatMap(run => run.durations);
    const passTimeMs = group.map(run => pages.length > 1 ? run.wallMs : run.durations.reduce((total, batch) => total + batch.ms, 0));
    return [name, {
      profile: group[0].profile,
      batchTimeMs: summarize(durations.filter(batch => batch.count === 8).map(batch => batch.ms)),
      passTimeMs,
      pngBytes: group[0].bytes,
      framesPerSecond: 1000 * 2 * samples.length / passTimeMs.reduce((total, elapsed) => total + elapsed, 0),
    }];
  }));
  assert.deepEqual(results.riffglass.profile, results.three.profile);
  return { results, runs, frames: samples.length, fps, eventFrame, matchingPngs: canonical.length, pngHashes: canonical };
}

async function measureGame(page) {
  const runs = [];
  for (const name of order) {
    const run = await page.evaluate(args => window.measure(...args), [name, warmup, frames]);
    assert.equal(run.cpu.length, frames);
    assert.equal(run.rafIntervals.length, frames - 1);
    runs.push(run);
  }
  const batchFrames = values.smoke ? 4 : 30;
  const throughput = [];
  // Whichever engine went first after the timed-query runs was slow for its first few batches, so one unrecorded
  // pass of each comes first.
  if (view === 'lit') for (const name of new Set(order)) await page.evaluate(args => window.measureThroughput(...args), [name, 4, batchFrames]);
  if (view === 'lit') for (const name of order) {
    throughput.push(await page.evaluate(args => window.measureThroughput(...args), [name, values.smoke ? 2 : 12, batchFrames]));
  }
  const comparison = await page.evaluate(() => window.compareFrames());
  if (values.image) await page.locator('main').screenshot({ path: resolve(values.image) });
  // The lit profile compares two different pipelines, so it reports the difference and only refuses a different scene.
  assert.ok(comparison.meanAbsoluteChannelError <= (view === 'lit' ? 4 : .1),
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
      ...(throughput.length ? { frame: { batchFrames, ...summarize(throughput.filter(run => run.name === name).flatMap(run => run.frameMs)) } } : {}),
    }];
  }));
  if (view !== 'lit') assert.deepEqual(results.riffglass.geometry, results.three.geometry);
  assert.deepEqual(results.riffglass.profile, results.three.profile);
  if (view === 'lit') return { results, comparison, runs, throughput };
  if (view === 'stage') return { results, comparison, runs };
  const workflow = await workflowEvidence();
  return {
    results, comparison, runs,
    workflow: { ...workflow, edit: { ...workflow.edit, timeMs: summarize(workflow.edit.revisionMs) } },
  };
}

const browser = await chromium.launch({
  executablePath: values.chrome, headless: !values.headed,
  // --gpu asks headless Chrome for the machine's graphics card through Vulkan; without it headless Chrome on
  // Linux falls back to a software rasterizer. The report records which renderer WebGL actually got.
  args: values.swiftshader ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : values.gpu ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] : [],
});
try {
  const errors = [];
  async function openFixture() {
    const page = await browser.newPage({ viewport: { width: 1312, height: 460 }, deviceScaleFactor: 1 });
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
    await page.waitForFunction(() => window.benchmarkReady, undefined, { timeout: 60_000 }).catch(error => {
      throw new Error(`Benchmark page failed to start. ${errors.join('; ')}`, { cause: error });
    });
    const { three, isolate } = await page.evaluate(() => window.benchmarkReady);
    assert.equal(isolate, true);
    return { page, three };
  }
  const { page, three } = await openFixture();
  const pages = values['dual-context'] ? [page, (await openFixture()).page] : [page];
  const evidence = await (values.film ? measureFilm(pages) : measureGame(page));
  assert.deepEqual(errors, []);

  const report = {
    engine: { three: `r${three}`, chrome: browser.version(), node: process.versions.node, headless: !values.headed },
    host: { platform: platform(), arch: arch(), release: release(), cpu: cpus()[0]?.model, memoryBytes: totalmem() },
    profile: { view, width, height, ...(instances === undefined ? {} : { instances }),
      ...(values.film ? { batch: 8, contexts: pages.length } : { warmup, frames }), order,
      fixture: createHash('sha256').update(fixture).digest('hex') },
    ...evidence,
  };
  if (values.output) writeFileSync(resolve(values.output), json(report));
  const { runs: _, throughput: _batches, pngHashes: _hashes, ...summary } = report;
  console.log(json(summary));
} finally {
  await browser.close();
}
