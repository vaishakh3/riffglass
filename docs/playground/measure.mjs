// Headless, local-only comparison for trusted revisions of this checkout.
// See README.md for the exact invocation and limits.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { servePlayground } from '../../test/playground-browser.mjs';

const [revision, output] = process.argv.slice(2);
assert.match(revision ?? '', /^[0-9a-f]{40}$/, 'Give a full trusted commit SHA and a new output directory.');
mkdirSync(output);
const require = createRequire(import.meta.url);
const axe = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const wcag = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const headless = { executablePath: process.env.RIFFGLASS_CHROME, headless: true,
  args: ['--disable-background-networking', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'] };
const work = mkdtempSync(join(tmpdir(), 'riffglass-playground-measure-'));
let browser, site;
try {
  const archive = execFileSync('git', ['archive', revision, 'src', 'playground', 'scripts/build-playground.mjs', 'package.json'],
    { maxBuffer: 64 * 1024 * 1024 });
  execFileSync('tar', ['-xf', '-', '-C', work], { input: archive });
  const { buildPlayground } = await import(pathToFileURL(join(work, 'scripts/build-playground.mjs')));
  site = await servePlayground(buildPlayground(join(work, 'site')));
  browser = await chromium.launch(headless);
  const result = {
    revision, tree: execFileSync('git', ['rev-parse', revision + '^{tree}'], { encoding: 'utf8' }).trim(),
    date: new Date().toISOString(), scene: 'Turning beacon',
    host: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, node: process.version },
    chromium: browser.version(), args: headless.args, playwright: require('playwright/package.json').version,
    axe: require('axe-core/package.json').version, wcag, layouts: [],
  };
  for (const [width, height] of [[1280, 760], [390, 844], [320, 640]]) {
    const mobile = width < 500;
    const options = { viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 };
    const page = await browser.newPage(options);
    page.setDefaultTimeout(90_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const settle = async () => {
      await page.waitForFunction(() => window.riffglassPlayground?.ready && !document.body.dataset.compiling);
      assert.match(await page.textContent('#problem'), /^No problems/);
    };
    await page.goto(site.home);
    await settle();
    assert.equal(await page.inputValue('#target'), 'Turn');
    const frames = await page.evaluate(() => Number(document.body.dataset.frames));
    await page.locator('#time').evaluate(el => {
      el.value = '0';
      el.dispatchEvent(new Event('input'));
    });
    await page.waitForFunction(old => Number(document.body.dataset.frames) > old &&
      document.querySelector('#clock').textContent === '0.00 / 3.00 s', frames);
    await page.evaluate(axe);
    const audit = await page.evaluate(async runOnly => {
      const report = await axe.run(document, { runOnly });
      const list = group => group.map(({ id, nodes }) => ({ id, nodes: nodes.map(n => n.target) }));
      return { passed: report.passes.length, violations: list(report.violations), incomplete: list(report.incomplete) };
    }, wcag);
    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
    });
    const measure = async name => {
      const layout = await page.evaluate(() => {
        const box = selector => {
          const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
          return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
        };
        const css = getComputedStyle(document.querySelector('#source'));
        const settings = [...document.querySelectorAll('#fields .setting')];
        const luminance = rgb => {
          const [r, g, b] = rgb.match(/\d+/g).map(Number).map(c => c / 255)
            .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const ratio = (luminance(css.color) + 0.05) / (luminance(css.backgroundColor) + 0.05);
        return {
          target: document.querySelector('#target').value,
          canvas: box('canvas:not([hidden])'), source: box('#source'),
          page: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight },
          frame: document.querySelector('canvas:not([hidden])').id,
          controls: settings.map(el => el.querySelector('label').textContent),
          visibleControls: settings.filter(el => el.getBoundingClientRect().bottom <= innerHeight).length,
          hasSourceDownload: Boolean(document.getElementById('source-download')?.getClientRects().length),
          sourceContrast: Number(ratio.toFixed(2)), colors: [css.color, css.backgroundColor], note: document.querySelector('#note').textContent,
          status: document.querySelector('#problem').textContent,
        };
      });
      const screenshot = await page.screenshot({ path: join(output, name + '-' + width + '.png'), fullPage: true });
      return { ...layout, screenshotSha256: createHash('sha256').update(screenshot).digest('hex') };
    };
    const film = await measure('film');
    await page.selectOption('#target', 'Beacon');
    await settle();
    const mesh = await measure('mesh');
    assert.equal(mesh.target, 'Beacon');
    result.layouts.push({ ...options, renderer, audit, film, mesh, errors });
    await page.close();
  }
  writeFileSync(join(output, 'measurements.json'), JSON.stringify(result, null, 2) + '\n');
} finally {
  await browser?.close();
  site?.close();
  rmSync(work, { recursive: true, force: true });
}
