import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { serveStudio } from '../src/studio/server.mjs';
import { initializeProject } from '../src/templates.mjs';

const patience = process.env.CI ? 3 : 1;

test('Studio explains argument syntax, checks keyboard repairs and ignores stale draft suggestions', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 90_000 * patience,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-studio-arguments-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const path = join(root, 'main.rg');
  const saved = 'use "parts.rg"\nconst Panel = box(width = 1m, height = 2m, depth = 0.2m)\nexport Panel to "panel.glb"\n';
  const parts = join(root, 'parts.rg');
  writeFileSync(parts, '// Project palette\n');
  writeFileSync(path, saved);
  const reviewed = saved.replace('1m', '1.5m');
  const broken = reviewed.replaceAll(' = ', ':').replace('Panel:', 'Panel = ');
  const typed = broken.replace('width:', 'width:Time = ');
  const studio = await serveStudio(root, { allowWrite: true });
  t.after(() => studio.close());
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(18_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(studio.url);
  await page.getByRole('tab', { name: 'Source' }).click();
  const editor = page.locator('#editor');
  const check = page.locator('#check');
  const fix = page.getByRole('button', { name: 'Use = for named arguments' });
  const status = page.locator('#status');
  await editor.fill(broken);
  await check.click();
  await fix.waitFor();
  assert.match(await status.textContent(), /RG101.*name = value.*name: Type/);
  const stale = await fix.elementHandle();
  await editor.fill(typed);
  await stale.evaluate(button => button.click());
  assert.equal(await fix.count(), 0);
  assert.equal(await editor.inputValue(), typed);

  // Hold a reply until after typing, including editing back to identical text.
  async function hold(action) {
    await page.evaluate(action => {
      const fetch = window.fetch;
      window.fetch = async (...args) => {
        const response = await fetch(...args);
        if (!args[1]?.body || JSON.parse(args[1].body).action !== action) return response;
        window.fetch = fetch;
        const payload = await response.json();
        await new Promise(resolve => { window.releaseReply = resolve; });
        delete window.releaseReply;
        return Response.json(payload);
      };
    }, action);
    await check.click();
    await page.waitForFunction(() => Boolean(window.releaseReply));
  }
  const release = () => page.evaluate(() => {
    window.releaseReply();
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await editor.fill(broken);
  await hold('fixes');
  await editor.fill(typed);
  await editor.fill(broken);
  await release();
  assert.equal(await fix.count(), 0);
  await editor.fill(saved);
  await hold('edit_preview');
  await editor.fill(typed);
  await release();
  assert.doesNotMatch(await status.textContent(), /Draft passed compilation/);
  await hold('fixes');
  await release();
  assert.equal(await fix.count(), 0);
  assert.match(await status.textContent(), /RG101.*name = value/);

  await editor.fill(broken);
  await check.click();
  await fix.press('Enter');
  await page.getByText('Draft passed compilation').waitFor();
  assert.equal(await editor.inputValue(), reviewed);
  assert.equal(readFileSync(path, 'utf8'), saved);

  // A fix in another file was computed against disk. That file can have a
  // recovered local draft whose offsets are entirely different.
  await page.locator('#sources [data-nav="parts.rg"]').click();
  await page.waitForFunction(() => document.querySelector('#editor').value.startsWith('// Project'));
  const other = '// My unsaved changes\n';
  await editor.fill(other);
  await page.locator('#sources [data-nav="main.rg"]').click();
  await page.waitForFunction(text => document.querySelector('#editor').value === text, reviewed);
  const invalid = 'pub const Piece = sphere(radius:0.25m)\n';
  writeFileSync(parts, invalid);
  await check.click();
  await page.getByRole('button', { name: 'Check parts.rg for fixes' }).click();
  await page.getByText('This draft is based on an earlier revision.', { exact: false }).waitFor();
  assert.equal(await editor.inputValue(), other);
  assert.equal(readFileSync(parts, 'utf8'), invalid);
  assert.equal(readFileSync(path, 'utf8'), saved);
  assert.deepEqual(errors, []);
});
