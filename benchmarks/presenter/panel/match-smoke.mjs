// Exercise a local two-seat rehearsal only. Never save automated ratings in a study.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const [folder] = process.argv.slice(2);
if (!folder || process.argv.length !== 3) throw Error('Pass a private two-seat rehearsal folder.');
const script = fileURLToPath(new URL('./match.py', import.meta.url));
const report = files => JSON.parse(execFileSync('python3', ['-B', script, 'report', folder, ...files]));
const key = report([]);
assert.equal(key.mode, 'rehearsal');
assert.equal(key.issued, 2);
const browser = await chromium.launch({ headless: true, executablePath: process.env.RIFFGLASS_CHROME,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-dev-shm-usage'] });
const temp = mkdtempSync(join(tmpdir(), 'match-'));
try {
  const files = [];
  for (const seat of [1, 2]) {
    const mobile = seat === 2;
    const viewport = mobile ? { width: 340, height: 720 } : { width: 1280, height: 850 };
    const page = await browser.newPage({ viewport, offline: true, isMobile: mobile, hasTouch: mobile });
    const errors = [], requests = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('request', req => requests.push(req.url()));
    page.setDefaultTimeout(60000);
    const url = pathToFileURL(join(folder, 'view-00' + seat + '.html')).href;
    await page.goto(url);
    const click = selector => mobile ? page.tap(selector) : page.click(selector);
    await click('#start');
    for (let i = 0; i < 18; ++i) {
      await page.waitForSelector('#notice:empty', { state: 'attached' });
      assert.equal(await page.locator('figure').count(), i < 9 ? 1 : 4);
      assert.ok(await page.isDisabled('#next'));
      if (i === 0 || i === 9) {
        await click('#zoom');
        assert.equal(await page.getAttribute('#zoom', 'aria-pressed'), 'true');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await click('#zoom');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      if (i === 2 || i === 17) {
        await click('#skip');
        continue;
      }
      const option = ' label:nth-child(' + (i % 5 + 1) + ') span';
      await click((i < 9 ? '#human' : '#choice') + option);
      if (i >= 9) {
        assert.ok(await page.isDisabled('#next'));
        await click('#confidence' + option);
      }
      await click('#next');
    }
    const download = page.waitForEvent('download');
    await click('#download');
    files.push(join(temp, seat + '.json'));
    await (await download).saveAs(files.at(-1));
    await click('#quit');
    assert.match(await page.textContent('main'), /discarded/);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, [url]);
    await page.close();
  }
  const result = report(files);
  assert.equal(result.excluded, 2);
  assert.equal(result.included, 0);
  assert.equal(result.results, null);
  console.log('Both rehearsal sessions completed offline. No human ratings recorded.');
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
