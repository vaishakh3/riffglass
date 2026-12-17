// Rehearse the isolated two-take site without exposing the private build tree.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { chromium } from 'playwright';

const [folder, output] = process.argv.slice(2);
if (!folder || !output || process.argv.length !== 4) throw Error('Pass SITE NEW_REPORT');
mkdirSync(output);
const origin = 'http://127.0.0.1:18874';
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.css': 'text/css',
  '.mp4': 'video/mp4', '.json': 'application/json', '.bin': 'application/octet-stream' };
const problems = [];
const loaded = [];
const browser = await chromium.launch({ headless: true, executablePath: process.env.RIFFGLASS_CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking',
    '--disable-component-update', '--disable-crash-reporter', '--disable-dev-shm-usage', '--mute-audio',
    '--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 },
    serviceWorkers: 'block', hasTouch: true });
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin && url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    const file = url.pathname.slice(1) || 'index.html';
    if (url.origin !== origin || req.method() !== 'GET' || file !== 'identity.bin' &&
        !/^(b\/)?(index\.html|(?:screen|takes)\.css|config\.json|take\.bin|pair\/shared\.mjs|(?:studio|native)\.mp4|(?:runtime\/)?[a-z-]+\.mjs)$/.test(file)) {
      problems.push('Unexpected request ' + file);
      return route.abort();
    }
    loaded.push(file);
    return route.fulfill({ path: join(folder, file), contentType: types[extname(file)] });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(180000);
  page.on('pageerror', e => { problems.push(e.message); console.error(e.message); });
  page.on('requestfailed', r => console.error(r.url(), r.failure()?.errorText));
  const at = id => page.locator('#' + id);
  const settle = () => page.evaluate(() => new Promise(done =>
    requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  async function view(side) {
    try {
      await page.waitForFunction(() => !document.querySelector('#transport').disabled || document.querySelector('#status.error'));
    } catch (error) {
      console.error({ side, loaded, problems, status: await at('status').textContent() });
      await page.screenshot({ path: join(output, side + '-loading.png') });
      throw error;
    }
    assert.equal(await at('status').isHidden(), true, await at('status').textContent());
    assert.equal(await page.locator('nav [aria-current]').innerText(), 'Take ' + side);
    const prefix = side === 'A' ? '' : 'b/';
    const cfg = JSON.parse(readFileSync(join(folder, prefix, 'config.json')));
    assert.equal(await at('line').innerText(), '“' + cfg.line + '”');
    const video = await at('video').isVisible();
    assert.equal(video, !!(cfg.studio || cfg.proxy));
    const moments = page.locator('[data-cue]');
    assert.ok(await moments.count() >= 2);
    for (const [width, height] of [[1366,768],[960,900],[390,844],[360,740],[320,568],[568,320]]) {
      await page.setViewportSize({ width, height });
      await settle();
      const boxes = await page.evaluate(() => {
        const nodes = document.querySelectorAll('.portrait, .desk, nav a, [data-cue], #clock, #toggle, #mode, #frame');
        return Array.from(nodes, el => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return { name: el.id || el.className || el.innerText, x, y, r: x + width, b: y + height, width, height };
        }).filter(b => b.width);
      });
      const bad = boxes.filter(b => b.x < -1 || b.y < -1 || b.r > width + 1 || b.b > height + 1);
      if (bad.length) problems.push({ side, width, height, bad });
      if (bad.length || side === 'A' && [1366,390,320].includes(width)) {
        await page.screenshot({ path: join(output, side + '-' + width + '.png'), fullPage: true });
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    if (cfg.captions?.length) {
      const cc = page.getByRole('button', {name: /caption/i});
      await cc.tap();
      assert.equal(await cc.getAttribute('aria-pressed'), 'false');
      await cc.tap();
      assert.equal(await cc.getAttribute('aria-pressed'), 'true');
    }
    await at('toggle').tap();
    await page.waitForFunction(() => document.querySelector('#frame').valueAsNumber >= 1);
    for (const i of [1,0,await moments.count() - 1,0]) {
      const button = moments.nth(i);
      const f = await button.getAttribute('data-cue');
      await button.tap();
      await settle();
      assert.equal(await at('toggle').innerText(), 'Play');
      assert.equal(await at('frame').inputValue(), f);
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
      if (video) await page.waitForFunction(i => {
        const v = document.querySelector('video');
        return !v.seeking && v.paused && Math.abs(v.currentTime * 24 - i) < .01;
      }, Number(f));
    }
    await at('forward').tap();
    await settle();
    assert.equal(await moments.first().getAttribute('aria-pressed'), 'false');
    await at('back').tap();
    await settle();
    assert.equal(await moments.first().getAttribute('aria-pressed'), 'true');
    if (video) {
      assert.ok(!loaded.includes(prefix + 'take.bin'));
      if (side === 'A') assert.ok(!loaded.includes('identity.bin'));
      await at('mode').tap();
      await page.waitForFunction(() => !document.querySelector('#transport').disabled && !document.querySelector('#stage').hidden);
      await moments.nth(1).tap();
      await settle();
      assert.equal(await at('frame').inputValue(), await moments.nth(1).getAttribute('data-cue'));
      assert.ok(loaded.includes(prefix + 'take.bin'));
    }
    if (cfg.shared) {
      assert.equal(cfg.shared.src, prefix ? '../identity.bin' : './identity.bin');
      assert.ok(loaded.includes('identity.bin') && loaded.includes(prefix + 'take.bin'));
    }
    await page.screenshot({ path: join(output, side + '-live.png') });
  }
  await page.goto(origin);
  await view('A');
  assert.ok(!loaded.some(n => n.startsWith('b/')));
  await page.locator('nav a').last().tap();
  await page.waitForURL('**/b/index.html');
  await view('B');
  await page.locator('nav a').first().tap();
  await page.waitForURL(origin + '/index.html');
  await page.waitForSelector('nav a[aria-current]');
  assert.equal(await page.locator('nav [aria-current]').innerText(), 'Take A');
  assert.deepEqual(problems, []);
  console.log('Verified take changes, playback, live poses and frame controls across six viewport sizes.');
} finally {
  await browser.close();
}
