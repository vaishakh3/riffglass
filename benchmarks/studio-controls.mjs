import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { hash, json } from '../src/project.mjs';
import { serveStudio } from '../src/studio/server.mjs';
import { initializeProject } from '../src/templates.mjs';

const { values } = parseArgs({ options: { chrome: { type: 'string' }, output: { type: 'string' } } });
const root = mkdtempSync(join(tmpdir(), 'riffglass-control-benchmark-'));
const warmup = 6;
const sampleCount = 32;
let studio;
let browser;
try {
  initializeProject(root, 'stage');
  const sourcePath = join(root, 'main.rg');
  const original = readFileSync(sourcePath);
  studio = await serveStudio(root);
  browser = await chromium.launch({ headless: true, executablePath: values.chrome ?? process.env.RIFFGLASS_CHROME });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(studio.url);
  await page.getByAltText('KineticSignal, frame 0').waitFor();
  await page.locator('#targets').getByRole('button', { name: 'FILM SignalBroadcast' }).click();
  await page.getByAltText('SignalBroadcast, frame 0').waitFor();
  await page.getByLabel('Frame', { exact: true }).fill('120');
  await page.getByLabel('Frame', { exact: true }).press('Tab');
  await page.getByAltText('SignalBroadcast, frame 120').waitFor();
  await page.getByRole('tab', { name: 'Controls' }).click();
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  const field = page.getByRole('spinbutton', { name: 'Orthographic height' });
  const review = page.getByRole('dialog', { name: 'Orthographic height' });

  const samples = [];
  const digests = new Map();
  for (let index = 0; index < warmup + sampleCount; index++) {
    const height = index % 2 ? '6.4' : '3.8';
    await field.fill(height);
    await page.evaluate(() => {
      const form = document.getElementById('control-value-0').form;
      const image = document.getElementById('control-review-picture');
      window.controlTiming = new Promise(resolve => {
        let start;
        form.addEventListener('submit', () => { start = performance.now(); }, { capture: true, once: true });
        image.addEventListener('load', async () => {
          await image.decode();
          resolve(performance.now() - start);
        }, { once: true });
      });
    });
    const response = page.waitForResponse(reply => reply.url().endsWith('/api') && reply.request().postDataJSON()?.action === 'control_preview');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await review.waitFor();
    const elapsed = await page.evaluate(() => window.controlTiming);
    assert.ok(Number.isFinite(elapsed) && elapsed >= 0);
    const proposed = await review.getByLabel('Proposed source').textContent();
    assert.ok(proposed.includes('control(' + height + 'm,'));
    const { data } = await (await response).json();
    const digest = hash(Buffer.from(data.png, 'base64'));
    assert.equal(digest, data.picture.sha256);
    if (digests.has(height)) assert.equal(digest, digests.get(height));
    digests.set(height, digest);
    if (index >= warmup) samples.push({ heightMeters: Number(height), ms: elapsed });
    await review.getByRole('button', { name: 'Close control preview' }).click();
    await review.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !document.getElementById('control-review-picture').hasAttribute('src'));
  }
  assert.equal(new Set(digests.values()).size, 2);
  assert.deepEqual(readFileSync(sourcePath), original);
  const ordered = samples.map(sample => sample.ms).sort((a, b) => a - b);
  const percentile = fraction => ordered[Math.ceil(fraction * ordered.length) - 1];
  const report = {
    target: 'SignalBroadcast', frame: 120, resolution: [480, 270], warmup, sampleCount,
    node: process.versions.node, chromium: browser.version(),
    host: { platform: platform(), arch: arch(), release: release(), cpu: cpus()[0]?.model },
    p50Ms: percentile(0.5), p95Ms: percentile(0.95), maxMs: ordered.at(-1),
    previewSha256ByHeight: Object.fromEntries(digests), sourceSha256: hash(original), samples,
  };
  if (values.output) writeFileSync(values.output, json(report));
  console.log(json({ ...report, samples: undefined }));
} finally {
  await browser?.close();
  await studio?.close();
  rmSync(root, { recursive: true, force: true });
}
