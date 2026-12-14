import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { graphics } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { build, capture } from '../src/jobs.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { performanceSource } from './fixtures/expressions.mjs';

const chrome = process.env.RIFFGLASS_CHROME;
const flags = process.platform === 'linux' ? ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'] : [];

function setup(t, prepared = false) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-faces-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const cast = performanceSource.replace('.withShapeClip', '.morphNormals().withShapeClip');
  const source = prepared ? cast.replace('const puppet =', 'input puppet: Mesh =') : cast;
  writeFileSync(join(root, 'main.rg'), source);
  writeFileSync(join(root, 'cast.json'), JSON.stringify({ commands: [{ keys: [], ticks: 24 }] }));
  const project = loadProject(root);
  capture(project, 'Cast', 'takes/cast.take', undefined, 'cast.json');
  return loadProject(root);
}

function compare(t, png, sample, width, height) {
  const reference = graphics.raster(width, height);
  graphics.draw(reference, sample);
  const delta = pictureDifference(decodeStill(png, width).pixels, reference.pixels);
  t.diagnostic(JSON.stringify(delta));
  assert.ok(delta.meanRGB < 1 && delta.shareOver8 < 0.02);
}

for (const backend of ['webgl', 'webgpu']) {
  const options = { skip: !chrome, timeout: 120000 };

  test(backend + ' reads mixed joint and morph frames in a shuffled batch from a recorded take', options, async t => {
    const project = setup(t);
    const width = 194, height = 146;
    const renderer = await openOfflineBrowser(width, height, chrome, { renderer: backend, antialias: false }).catch(error => {
      if (backend !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST || !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
      t.skip('No WebGPU on this host.');
    });
    if (!renderer) return;
    t.after(() => renderer.close());
    const timeline = target => core.timeline(project.plan(project.target(target)).value);
    const reference = timeline('Reference'), edited = timeline('Animated');
    const times = [13, 25, 29, 0, 40, 13].map(frame => core.tickTime(frame, 24));
    const scenes = times.map(time => edited.sample(time));
    for (const scene of scenes) for (const object of scene.objects) {
      assert.ok(object.morph && object.actor.drawPose.geometry[0].shapes);
      Object.defineProperty(object, 'mesh', {
        get() { throw new Error('The host baked the actor before sending it to the browser.'); },
      });
      Object.defineProperty(object.actor, 'pose', {
        get() { throw new Error('The host deformed the rest geometry before sending it to the browser.'); },
      });
    }
    const pictures = await renderer.render(scenes);
    assert.deepEqual(pictures.at(-1), pictures[0]);
    for (const [index, time] of times.entries()) compare(t, pictures[index], reference.sample(time), width, height);
  });

  test(backend + ' plays the same jaw, expression override and crossfade in a standalone game', options, async t => {
    const project = setup(t, backend === 'webgpu');
    if (backend === 'webgpu') {
      const { player } = project.game('Cast');
      assert.equal(player.meshes.size, 1);
      assert.doesNotMatch(player.language, /withShapeClip/);
      assert.ok(player.usedNames.has('withShape'));
    }
    const { output } = build(project, project.target('Cast'));
    const timeline = core.timeline(project.plan(project.target('Reference')).value);
    const browser = await chromium.launch({ executablePath: chrome, args: flags });
    t.after(() => browser.close());
    const width = 840, height = 472;
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.context().setOffline(true);
    const url = pathToFileURL(join(project.root, output));
    if (backend === 'webgpu') url.searchParams.set('renderer', backend);
    const epoch = new Date('2026-01-01T00:00:00Z');
    await page.clock.install({ time: epoch });
    await page.goto(url.href);
    if (backend === 'webgpu' && !await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()))) {
      assert.ok(!process.env.RIFFGLASS_WEBGPU_TEST, 'A WebGPU adapter is required.');
      return t.skip('No WebGPU on this host.');
    }
    const canvas = page.locator('canvas[data-renderer="' + (backend === 'webgl' ? 'webgl2' : backend) + '"]');
    await canvas.waitFor({ timeout: 15000 });
    await page.clock.pauseAt(new Date(epoch.getTime() + 180000));
    // Read the actual composited GPU canvas, without changing the context or
    // asking a discardable drawing buffer to outlive the frame.
    await canvas.evaluate(element => {
      document.body.append(element);
      element.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;outline:none;border:0;z-index:9999;border-radius:0';
    });
    await page.locator('#menu-play').evaluate(button => button.click());
    let milliseconds = 0;
    for (const tick of [2, 6, 13, 16, 20]) {
      const next = Math.ceil(1000 * tick / 12) + 1;
      while (milliseconds < next) {
        const step = Math.min(next - milliseconds, 190);
        await page.clock.fastForward(step);
        milliseconds += step;
      }
      assert.deepEqual(errors, []);
      assert.equal(await page.locator('#ticks').evaluate(element => element.value), 'Tick ' + tick);
      assert.equal(await canvas.count(), 1);
      compare(t, await page.screenshot(), timeline.sample(core.tickTime(tick, 12)), width, height);
    }
  });
}
