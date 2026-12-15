import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openProject } from 'riffglass';
import { preflightBatch } from '../src/batch.mjs';
import { estimateRender, prepareRender } from '../src/jobs.mjs';
import { projectJobs } from '../src/mcp/jobs.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const size = '64x64';
const over = { code: 'RG442' };
const bad = { code: 'RG405' };

function fixture(t, renderBudget) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-budget-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const manifest = join(root, 'riffglass.json');
  const base = JSON.parse(readFileSync(manifest));
  function limits(renderBudget) {
    writeFileSync(manifest, JSON.stringify({ ...base, renderBudget }));
  }
  limits(renderBudget);
  writeFileSync(join(root, 'main.rg'), `
const optics = perspective(point3(0m, 0m, 6m), point3(0m, 0m, 0m), fov = 50deg)
const post = object3d("post", box(1m, 1m, 1m).paint("#11e0f0"), point3(0m, 0m, 0m))
const stage = scene3d([post], optics, "#060406").lit(point3(1m, 1m, 1m))
const plain = sceneShot(stage, 120ms)
const lens = plain.withLens(0.1m, samples = 5, sampling = "joint")
const trace = plain.pathTraced(2, bounces = 1)
sound Bell = tone(320, 80ms)
video Pair {
    sequence [
        plain.shot("first"),
        plain.trim(0s, 100ms).score(Bell).withAudioBus(audioBus("bell")).shot("tail")
    ]
}
video Mixed { sequence [lens, trace] }
video Layers {
    let small = lens.overlay(trace, at = 0s, width = 0.5, height = 0.5)
    sequence [plain.overlay(small, at = 10ms, width = 0.5, height = 0.5)]
}
video Glow { sequence [plain.pathTraced(2, photons = 8192, radius = 0.02m)] }
export Pair to "film/pair.mp4" at 10fps
export Mixed to "film/mixed.mp4" at 10fps
export Layers to "film/layers.mp4" at 10fps
export Glow to "film/glow.mp4" at 10fps
`);
  const film = (name = 'Pair') => openProject(root).film(name);
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [cli, 'render', 'Pair', ...args,
      '--project', root, '--json'], { encoding: 'utf8' });
    const result = JSON.parse(status === 0 ? stdout : stderr);
    assert.equal(status, result.code ? result.code === 'RG000' ? 2 : 1 : 0, stderr);
    return result;
  };
  return { root, limits, film, run, clean: () => assert.equal(existsSync(join(root, 'build')), false) };
}

test('the SDK and CLI use the same half-open schedule, mix and partial final frame', t => {
  const { root, film, run, clean } = fixture(t);
  const pair = film();
  const shot = { size, shot: 'tail', stems: true, pngOnly: true };
  const plan = pair.estimate(shot);
  assert.equal(plan.duration, '11/50');
  assert.equal(plan.selectedDuration, '1/50');
  assert.equal(plan.frames, 3);
  assert.deepEqual(plan.range, [2, 3]);
  assert.deepEqual(plan.sampleRange, [9600, 10560]);
  assert.deepEqual(plan.usage, { frames: 1, durationMs: 20, framePixels: 4096, subframes: 1, samplePixels: 4096,
    primaryRays: 0, causticPhotons: 0, audioFrames: 1920 });
  assert.deepEqual(run('--size', size, '--shot', 'tail', '--stems', '--png-only', '--check'), plan);
  const sound = { audioOnly: true, range: [2, 3], stems: true, loudness: -16 };
  const mix = pair.estimate(sound);
  assert.equal(mix.usage.samplePixels, 0);
  assert.equal(mix.analysisFrames, 6 * 10560);
  assert.equal(mix.usage.audioFrames, 1920 + mix.analysisFrames);
  assert.throws(() => pair.deliver({ ...sound, budget: { audioFrames: mix.usage.audioFrames - 1 } }), over);
  assert.throws(() => pair.deliver({ ...shot, budget: { durationMs: 19 } }), over);
  clean();
  const delivered = pair.deliver({ ...shot, budget: plan.usage });
  assert.deepEqual(delivered.mix.sampleRange, plan.sampleRange);
  const pcmBytes = [delivered.audio, ...Object.values(delivered.stems)]
    .reduce((sum, path) => sum + readFileSync(join(root, path)).length - 44, 0);
  assert.equal(pcmBytes, plan.pcmBytes);
  const wav = pair.deliver({ ...sound, budget: mix.usage });
  assert.deepEqual(wav.sampleRange, mix.sampleRange);
  assert.equal(wav.sampleFrames, 960);
});

test('sample budgets cover nested insets, joint apertures, traced ranges and caustics', async t => {
  const { root, film, clean } = fixture(t);
  const settings = { size, temporal: 2, spatial: 2, frame: 1 };
  const layers = film('Layers');
  const first = layers.estimate({ ...settings, frame: 0 });
  assert.equal(first.usage.samplePixels, 2 * 128 ** 2);
  assert.equal(first.usage.primaryRays, 0);
  const estimate = layers.estimate(settings);
  assert.equal(estimate.work.lensViews, 6);
  assert.equal(estimate.usage.samplePixels, 2 * 128 ** 2 + 6 * 64 ** 2 + 2 * 32 ** 2);
  assert.equal(estimate.usage.primaryRays, 2 * 2 * 32 ** 2);
  for (const key of ['frames', 'framePixels', 'subframes', 'samplePixels', 'primaryRays']) {
    assert.throws(() => layers.deliver({ ...settings, budget: { [key]: estimate.usage[key] - 1 } }), over);
  }
  const glow = film('Glow');
  assert.equal(glow.estimate(settings).usage.causticPhotons, 2 * 8192);
  assert.throws(() => glow.deliver({ ...settings, budget: { causticPhotons: 0 } }), over);
  const mixed = film('Mixed');
  const selected = { size, range: [2, 3], renderer: 'webgl', chrome: 'no-browser-needed' };
  const traced = mixed.estimate(selected);
  assert.equal(traced.renderer, 'software');
  assert.equal(traced.usage.primaryRays, 8192);
  assert.equal(traced.usage.audioFrames, 0);
  for (const renderer of ['webgl', 'webgpu']) {
    const raster = { ...selected, renderer, range: [0, 1] };
    assert.equal(mixed.estimate(raster).renderer, renderer);
    await assert.rejects(mixed.deliverBrowser({ ...raster, budget: { samplePixels: 4096 } }), over);
  }
  clean();
  const result = await mixed.deliverBrowser({ ...selected, budget: traced.usage });
  assert.equal(result.browserStarted, false);
  assert.deepEqual(result.range, [2, 3]);
  assert.deepEqual(readFileSync(join(root, result.sequence, 'frame-000002.png')), mixed.framePng(2, 64, 64));
});

test('project ceilings survive looser requests, cache hits, custom renderers and reviewed edits', async t => {
  const { root, film, run, clean } = fixture(t, { frames: 1, samplePixels: 4096 });
  const pair = film();
  const settings = { size, frame: 2, budget: { frames: 100, samplePixels: 4096, audioFrames: 0 } };
  const exact = pair.estimate(settings);
  assert.deepEqual(exact.limits, { frames: 1, samplePixels: 4096, audioFrames: 0 });
  assert.equal(exact.usage.audioFrames, 0);
  assert.deepEqual(run('--size', size, '--frame', '2', '--check', '--budget', 'frames=100,samplePixels=4096,audioFrames=0'), exact);
  const refused = run('--size', size, '--budget', 'frames=99');
  assert.equal(refused.code, 'RG442');
  assert.match(refused.message, /frames 3 > 1, samplePixels 12288 > 4096/);
  assert.throws(() => pair.deliver({ size, range: [0, 2] }), over);
  await assert.rejects(pair.deliverWith({ size, key: 'custom', frame: () => assert.fail('custom renderer started') }), over);
  const service = projectService(root);
  const request = { target: 'Pair', size };
  assert.throws(() => service.renderEstimate(request), over);
  assert.throws(() => service.renderEstimate({ ...request, fingerprint: '0'.repeat(64) }), { code: 'RG411' });
  assert.equal(service.renderEstimate({ ...request, frame: 2 }).fingerprint, exact.fingerprint);
  // A read-only review must not be charged for a hypothetical full-film delivery.
  assert.deepEqual(pair.framing({ frame: 2 }).range, [2, 3]);
  assert.equal(openProject(root).inspect('Pair', { size, frames: [2] }).report.tiles[0].frame, 2);
  clean();
  const first = pair.deliver(settings);
  assert.deepEqual(first.sampleTimes, exact.sampleTimes);
  assert.equal(first.reusedFrames, 0);
  assert.equal(pair.deliver(settings).reusedFrames, 1);
  assert.throws(() => pair.deliver({ ...settings, budget: { samplePixels: 4095 } }), over);
  assert.equal(pair.deliver(settings).reusedFrames, 1);
});

test('malformed limits, ambiguous selectors and unknown settings fail before writes', async t => {
  const { film, limits, run, clean } = fixture(t);
  const pair = film();
  for (const budget of [null, {}, [], 'yes', { frames: -1 }, { frames: 0.5 }, { samples: 1 },
    { frames: 2 ** 53 }, { frames: NaN }, { primaryRays: '3' }, { constructor: 1 }]) {
    assert.throws(() => pair.estimate({ budget }), bad);
  }
  for (const options of [{ frame: -1 }, { frame: null }, { range: [0] }, { range: [1, 1] }, { range: '1:2' },
    { frame: 1, range: [1, 3] }, { shot: 'tail', range: [0, 1] }, { frames: [1, 3] }]) {
    assert.throws(() => pair.deliver(options), bad);
  }
  await assert.rejects(pair.deliverBrowser({ audioOnly: true, range: [1, 2] }), bad);
  assert.equal(run('--budget', 'frames=2', '--budget', 'frames=10', '--check').code, 'RG000');
  assert.equal(run('--budget', 'frames=-2', '--check').code, 'RG000');
  assert.equal(run('--budget', 'samples=1000', '--check').code, 'RG405');
  for (const invalid of [null, { frame: 2 }, { frames: '2' }]) {
    limits(invalid);
    assert.throws(() => film().estimate(), { code: 'RG403' });
  }
  clean();
});

test('budgeted preflight rejects batches per variant and checks GLB and EXR before delivery', t => {
  const { root, clean } = fixture(t, { frames: 3, samplePixels: 3 * 4096, primaryRays: 0 });
  const spec = Buffer.from(JSON.stringify({ format: 'riffglass.batch/1', id: 'copies', variants: [
    { id: 'first', target: 'Pair', size }, { id: 'second', target: 'Pair', size, temporal: 2 },
  ] }));
  const report = preflightBatch(root, spec);
  assert.equal(report.status, 'partial');
  assert.equal(report.variants[0].status, 'ready');
  assert.equal(report.variants[1].diagnostics[0].code, 'RG442');
  const project = loadProject(root);
  const item = project.target('Mixed');
  assert.throws(() => prepareRender(project, item, { size, exr: true, passes: true, frame: 2 }), over);
  assert.throws(() => prepareRender(project, item, { size, glb: true, budget: { frames: 1 } }), over);
  const glb = estimateRender(prepareRender(project, item, { size, glb: true, frame: 2 }));
  assert.equal(glb.kind, 'glb');
  assert.ok(glb.scene.objects > 0);
  assert.equal(glb.usage.samplePixels, 0);
  assert.equal(glb.usage.primaryRays, 0);
  clean();
});

test('the MCP job worker checks configured limits on each attempt before rendering', async t => {
  const { root, limits } = fixture(t, { frames: 1 });
  const jobs = projectJobs(root);
  // The lease and failed attempt stay in local history. No render artifacts may appear.
  const clean = () => assert.deepEqual(readdirSync(join(root, 'build')), ['_mcp-jobs']);
  const signal = new AbortController().signal;
  try {
    const request = { kind: 'render', target: 'Pair', size, range: [1, 3] };
    assert.throws(() => jobs.start({ ...request, budget: { frames: 5 } }), { code: 'RG412' });
    const first = await jobs.wait(jobs.start(request).id, 30000, signal);
    assert.equal(first.status, 'failed');
    assert.equal(first.diagnostic.code, 'RG442');
    assert.match(first.diagnostic.message, /frames 2 > 1/);
    clean();
    limits({ framePixels: 4095 });
    const retry = await jobs.wait(jobs.resume(first.id).id, 30000, signal);
    assert.equal(retry.retryOf, first.id);
    assert.equal(retry.status, 'failed');
    assert.equal(retry.diagnostic.code, 'RG442');
    assert.match(retry.diagnostic.message, /framePixels 4096 > 4095/);
    clean();
  } finally {
    await jobs.close();
  }
});
