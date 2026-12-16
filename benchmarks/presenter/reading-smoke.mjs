// Verify the distributed editor from disk, without a server or external requests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { verify } from './web/words.mjs';

const [folder] = process.argv.slice(2);
if (!folder || process.argv.length !== 3) throw Error('Pass the folder created by read.py.');
const entry = join(folder, 'words.html');
const main = readFileSync(join(folder, 'project', 'main.rg'), 'utf8');
const browser = await chromium.launch({
  headless: true, executablePath: process.env.RIFFGLASS_CHROME,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-dev-shm-usage',
    '--host-resolver-rules=MAP * ~NOTFOUND'],
});
try {
  for (const [width, height] of [[1366, 768], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 500, offline: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()); });
    page.setDefaultTimeout(60000);
    await page.goto(pathToFileURL(entry).href);
    const { seed, start } = JSON.parse(await page.locator('#data').textContent());
    const download = async () => {
      const pending = page.waitForEvent('download');
      await page.locator('#save').click();
      const file = await pending;
      const text = readFileSync(await file.path(), 'utf8');
      await file.delete();
      const info = verify(seed, text);
      return { text, info };
    };
    const toggle = page.locator('#include'), reset = page.locator('#reset');
    assert.equal(await toggle.isChecked(), start.captions);
    assert.ok(await reset.isDisabled());
    assert.equal((await download()).text, main);
    await toggle.click();
    await page.locator('#high').click();
    const changed = await download();
    assert.equal(changed.info.accents, 1);
    assert.equal(Boolean(changed.info.captions), !start.captions);
    await reset.click();
    assert.equal((await download()).text, main);
    await page.locator('#file').setInputFiles({
      name: 'take.rg', mimeType: 'text/plain', buffer: Buffer.from(changed.text),
    });
    await page.locator('#status').filter({ hasText: 'Reopened' }).waitFor();
    assert.equal((await download()).text, changed.text);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ width, height, saved: 4, captions: start.captions, errors }));
    await page.close();
  }
} finally {
  await browser.close();
}
