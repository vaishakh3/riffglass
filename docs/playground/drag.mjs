import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus, platform, release, arch, tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { servePlayground } from '../../test/playground-browser.mjs';
import { pngPixels } from '../../src/png-input.mjs';

// Drag probe for trusted commits. See drag.md for the protocol.
const [before, draft, out, driver = 'software'] = process.argv.slice(2);
assert.ok(['software', 'swiftshader'].includes(driver));
for (const revision of [before, draft]) assert.match(revision ?? '', /^[0-9a-f]{40}$/);
assert.ok(out);
const args = driver === 'software'
  ? ['--disable-background-networking', '--disable-webgl', '--disable-webgl2', '--disable-3d-apis', '--disable-gpu', '--disable-software-rasterizer']
  : ['--disable-background-networking', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'];
const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, args, headless: true });
const root = mkdtempSync(join(tmpdir(), 'riffglass-gesture-'));
const sites = {};
const viewport = { width: 1280, height: 760 };
const widths = Array.from({ length: 36 }, (_, i) => 0.4 + i * 0.02).map(v => Number(v.toFixed(2)));
const interval = 70;
const source = `const width: Length = control(0.72m, min = 0.35m, max = 1.15m, step = 0.01m)
const Block = box(width, 1m, 1m).paint("#ff8030")
export Block to "block.glb"
`;
const order = ['before', 'draft', 'draft', 'before', 'draft', 'before', 'before', 'draft'];
const require = createRequire(import.meta.url);
const result = {
  revisions: {},
  host: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, node: process.version },
  playwright: require('playwright/package.json').version, chromium: browser.version(), args,
  date: new Date().toISOString(), driver, viewport, widths, interval, source, order, runs: [],
};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
try {
  for (const [name, revision] of Object.entries({ before, draft })) {
    result.revisions[name] = {
      revision, tree: execFileSync('git', ['rev-parse', revision + '^{tree}'], { encoding: 'utf8' }).trim(),
    };
    const source = mkdtempSync(join(root, name));
    const tar = execFileSync('git', ['archive', revision, 'src', 'playground', 'scripts/build-playground.mjs', 'package.json'],
      { maxBuffer: 64 * 1024 * 1024 });
    execFileSync('tar', ['-xf', '-', '-C', source], { input: tar });
    const { buildPlayground } = await import(pathToFileURL(join(source, 'scripts/build-playground.mjs')));
    sites[name] = await servePlayground(buildPlayground(join(source, 'site')));
  }
  const cases = {};
  for (const name of order) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    page.setDefaultTimeout(90_000);
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    const settle = async () => {
      await page.waitForFunction(() => window.riffglassPlayground?.ready && !document.body.dataset.compiling);
      assert.match(await page.textContent('#problem'), /^No problems/);
      assert.equal(await page.locator('canvas:not([hidden])').getAttribute('id'), driver === 'software' ? 'flat' : 'stage');
    };
    await page.goto(sites[name].home);
    await settle();
    for (const model of ['lantern', 'box']) {
      if (model === 'box') {
        await page.fill('#source', source);
        await settle();
      }
      const initial = await page.inputValue('#source');
      const slider = model === 'box' ? 'width slider' : 'Lens height slider';
      const sample = await page.evaluate(async ({ widths, interval, slider }) => {
        const field = [...document.querySelectorAll('#fields input[type=range]')].find(el => el.getAttribute('aria-label') === slider);
        if (!field) throw Error('Missing control ' + slider);
        const next = () => new Promise(done => requestAnimationFrame(done));
        const pause = ms => new Promise(done => setTimeout(done, Math.max(0, ms)));
        const canvas = () => document.querySelector('canvas:not([hidden])');
        const ctx = new OffscreenCanvas(96, 54).getContext('2d', { willReadFrequently: true });
        const digest = () => {
          ctx.drawImage(canvas(), 0, 0, 96, 54);
          const rgba = ctx.getImageData(0, 0, 96, 54).data;
          let sum = 0;
          for (let i = 0; i < rgba.length; i += 4) sum = (sum * 31 + rgba[i]) >>> 0;
          return sum;
        };
        await next();
        await next();
        const frames = [];
        let active = true;
        let previous = digest();
        const started = performance.now();
        const elapsed = () => Math.round(performance.now() - started);
        const observe = () => {
          if (!active) return;
          const next = digest();
          if (next !== previous) {
            const draft = canvas().id === 'draft';
            if (draft && (!document.getElementById('download').disabled ||
                !document.getElementById('draft-note').getClientRects().length)) throw Error('Unmarked or downloadable draft.');
            frames.push({ at: elapsed(), draft, digest: next });
            previous = next;
          }
          requestAnimationFrame(observe);
        };
        const pointer = name => field.dispatchEvent(new PointerEvent(name, {
          pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, bubbles: true,
        }));
        pointer('pointerdown');
        requestAnimationFrame(observe);
        const events = [];
        for (const [index, width] of widths.entries()) {
          if (index) await pause(index * interval - elapsed());
          events.push(elapsed());
          field.value = String(width);
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
        await pause(widths.length * interval - elapsed());
        const released = elapsed();
        active = false;
        pointer('pointerup');
        field.dispatchEvent(new Event('change', { bubbles: true }));
        while (document.body.dataset.compiling) {
          if (elapsed() - released > 45_000) throw Error('No settled picture.');
          await next();
        }
        await next();
        const settled = elapsed();
        const image = new OffscreenCanvas(960, 540).getContext('2d', { willReadFrequently: true });
        image.drawImage(canvas(), 0, 0);
        const rgba = image.getImageData(0, 0, 960, 540).data;
        const final = [...new Uint8Array(await crypto.subtle.digest('SHA-256', rgba))].map(v => v.toString(16).padStart(2, '0')).join('');
        return { frames, events, released, releaseMs: settled - released, final, width: field.value };
      }, { widths, interval, slider });
      await settle();
      assert.equal(sample.events.length, widths.length);
      assert.equal(Number(sample.width), widths.at(-1));
      assert.equal(await page.inputValue('#source'), initial.replace('control(0.72m', 'control(' + sample.width + 'm'));
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
      const bytes = readFileSync(await download.path());
      const artifact = sha(model === 'lantern' ? pngPixels(bytes, 960, 540) : bytes);
      if (model === 'lantern') assert.equal(artifact, sample.final);
      const check = { final: sample.final, artifact, width: sample.width, sourceSha256: sha(initial) };
      cases[model] ??= check;
      assert.deepEqual(check, cases[model], 'Settled pixels or output changed.');
      await page.click('#undo');
      await settle();
      assert.equal(await page.inputValue('#source'), initial);
      result.runs.push({ name, model, ...sample, ...check });
      console.log(name, model, sample.frames.length, 'frames, first', sample.frames[0]?.at, 'release', sample.releaseMs, 'hash', sample.final.slice(0, 10));
      assert.deepEqual(errors, []);
    }
    await page.close();
  }
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const i = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
  };
  result.summary = [];
  for (const name of ['before', 'draft']) for (const model of ['lantern', 'box']) {
    const runs = result.runs.filter(row => row.name === name && row.model === model);
    const changes = runs.map(row => row.frames.length);
    const release = runs.map(row => row.releaseMs);
    const hz = runs.map(row => 1000 * row.frames.length / row.released);
    result.summary.push({
      name, model, changes, medianChangesPerSecond: Number(median(hz).toFixed(2)),
      release, medianReleaseMs: median(release), worstReleaseMs: Math.max(...release),
    });
  }
  console.log(result.summary);
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
} finally {
  await browser.close();
  for (const site of Object.values(sites)) site.close();
  rmSync(root, { recursive: true, force: true });
}
