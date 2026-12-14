import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { serveStudio } from '../src/studio/server.mjs';
import { initializeProject } from '../src/templates.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { loadProject } from '../src/project.mjs';
import { build } from '../src/jobs.mjs';
import { buildPlayground } from '../scripts/build-playground.mjs';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const patience = process.env.CI ? 3 : 1;

// axe-core's WCAG 2.2 A and AA rules. It reports what it can decide alone; `unsure` lists what it leaves to a person.
async function audit(page) {
  await page.evaluate(axe);
  const result = await page.evaluate(() => axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }));
  const list = entries => entries.map(entry => `${entry.id}: ${entry.nodes.map(node => node.target.join(' ')).join(', ')}`);
  return { failed: list(result.violations), unsure: list(result.incomplete), passed: result.passes.length };
}

// Tab from the top of the page until focus comes round again. Every control a pointer can use must take focus, and
// each must look different when it has it.
async function tabThrough(page) {
  const expected = await page.evaluate(() => [...document.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')].filter(element => {
    if (element.disabled || element.tabIndex < 0 || (element.tagName !== 'SUMMARY' && element.closest('details:not([open])')) || !element.getClientRects().length || getComputedStyle(element).visibility === 'hidden') return false;
    // A radio group takes one stop; arrow keys move within it.
    return !(element.type === 'radio' && !element.checked && document.querySelector(`input[type=radio][name="${element.name}"]:checked`));
  }).map((element, at) => { element.dataset.stop = at; return at; }));
  await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
  const [reached, plain] = [new Set(), []];
  for (let step = 0; step < expected.length * 2 + 4; step++) {
    // A code editor keeps Tab for indenting and must say how to leave: Escape first.
    const leave = await page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA' && document.getElementById(document.activeElement.getAttribute('aria-describedby'))?.textContent);
    if (leave) {
      assert.match(leave, /Esc/);
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body || element.dataset.stop === undefined) return undefined;
      const style = getComputedStyle(element);
      const marked = (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none';
      return { at: Number(element.dataset.stop), marked, name: element.id || element.textContent.trim().slice(0, 30) || element.tagName };
    });
    if (!stop) continue;
    if (reached.has(stop.at)) break;
    reached.add(stop.at);
    if (!stop.marked) plain.push(stop.name);
  }
  const missed = await page.evaluate(reached => [...document.querySelectorAll('[data-stop]')]
    // The playground swaps its preview between two canvases as frames arrive; one hidden since the walk began is not missed.
    .filter(element => element.getClientRects().length && !reached.includes(Number(element.dataset.stop)))
    .map(element => element.id || element.textContent.trim().slice(0, 30) || element.tagName), [...reached]);
  return { stops: expected.length, missed, plain };
}

// axe cannot evaluate a gradient. Measure the rendered background behind
// each of the two text labels against the computed light foreground.
async function contrast(t, locator) {
  const { color, previous } = await locator.evaluate(element => {
    const color = getComputedStyle(element).color;
    const previous = element.style.color;
    element.style.color = 'transparent';
    return { color, previous };
  });
  const bytes = await locator.screenshot();
  await locator.evaluate((element, previous) => { element.style.color = previous; }, previous);
  const { pixels } = decodeStill(bytes, 2048);
  const linear = Array.from({ length: 256 }, (_, i) => {
    const x = i / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  const y = (r, g, b) => linear[r] * 0.2126 + linear[g] * 0.7152 + linear[b] * 0.0722;
  const text = y(...color.match(/\d+/g).map(Number));
  let light = 0;
  for (let i = 0; i < pixels.length; i += 4) light = Math.max(light, y(pixels[i], pixels[i + 1], pixels[i + 2]));
  const ratio = (text + 0.05) / (light + 0.05);
  t.diagnostic(locator + ' minimum contrast ' + ratio.toFixed(2));
  assert.ok(ratio >= 4.5);
}

async function chrome(t) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  return browser;
}

function check(name, report, keys) {
  if (process.env.RIFFGLASS_ACCESS_REPORT) console.log(JSON.stringify({ name, ...report, ...keys }));
  assert.deepEqual(report.failed, [], `${name} fails WCAG rules`);
  assert.ok(report.passed >= 10, `${name}: only ${report.passed} rules applied`);
  assert.ok(keys.stops >= 3, `${name}: ${keys.stops} controls`);
  assert.deepEqual(keys.missed, [], `${name}: controls the Tab key does not reach`);
  assert.deepEqual(keys.plain, [], `${name}: controls with no visible focus mark`);
}

test('Studio passes the automated WCAG rules, and every control takes keyboard focus and shows it', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME, timeout: 120_000 * patience,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-access-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'rover-rally');
  const studio = await serveStudio(root, {});
  t.after(() => studio.close());
  const page = await (await chrome(t)).newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(30_000 * patience);
  await page.goto(studio.url);
  // The initial film needs a recording. Exercise both the diagnostic
  // and a loaded preview without waiting for an impossible first frame.
  await page.locator('#view-empty p').filter({ hasText: 'RG402' }).waitFor();
  await page.waitForLoadState('networkidle');
  await contrast(t, page.locator('#view-empty p'));
  await contrast(t, page.locator('#track > .muted'));
  check('Studio missing input', await audit(page), await tabThrough(page));
  await page.locator('#targets').getByRole('button', { name: 'GLB Scout', exact: true }).click();
  await page.locator('#picture').waitFor();
  await page.waitForLoadState('networkidle');
  await contrast(t, page.locator('#track > .muted'));
  check('Studio model', await audit(page), await tabThrough(page));
});

test('the playground passes the automated WCAG rules, and every control takes keyboard focus and shows it', { skip: !process.env.RIFFGLASS_CHROME, timeout: 120_000 * patience }, async t => {
  const out = buildPlayground(join(mkdtempSync(join(tmpdir(), 'riffglass-access-')), 'site'));
  t.after(() => rmSync(join(out, '..'), { recursive: true, force: true }));
  const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.css': 'text/css' };
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    try {
      const body = readFileSync(join(out, path === '/' ? 'index.html' : path));
      response.writeHead(200, { 'content-type': types[extname(path)] ?? 'text/html' });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(resolve => server.once('listening', resolve));
  const page = await (await chrome(t)).newPage({ viewport: { width: 1280, height: 760 } });
  page.setDefaultTimeout(30_000 * patience);
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.riffglassPlayground?.ready);
  await page.getByText(/^No problems/).waitFor();
  check('playground', await audit(page), await tabThrough(page));
});

test('packaged games pass the automated WCAG rules before and after Start, and every control takes keyboard focus and shows it', { skip: !process.env.RIFFGLASS_CHROME, timeout: 180_000 * patience }, async t => {
  const browser = await chrome(t);
  for (const [template, name] of [['stage', 'DockingBay'], ['game', 'Switchyard'], ['rover-rally', 'TimeTrial2D'], ['rover-rally', 'TimeTrial3D']]) {
    const root = mkdtempSync(join(tmpdir(), 'riffglass-access-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    initializeProject(root, template);
    // A license and author put the Credits list on the page, so it is judged too.
    const manifest = join(root, 'riffglass.json');
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), license: 'MIT', author: 'Asha Rao' }));
    const project = loadProject(root);
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(30_000 * patience);
    await page.goto(pathToFileURL(join(root, build(project, project.target(name)).output)).href);
    await page.locator('canvas').first().waitFor();
    await page.locator('#credits summary').click();
    await page.getByText('Asha Rao, MIT').waitFor();
    check(`${name} at its menu`, await audit(page), await tabThrough(page));
    const start = page.getByRole('button', { name: 'Start' });
    if (await start.count()) {
      await start.first().click();
      check(`${name} in play`, await audit(page), await tabThrough(page));
    }
    await page.close();
  }
});
