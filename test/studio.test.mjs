import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { serveStudio } from '../src/studio/server.mjs';
import { initializeProject } from '../src/templates.mjs';

async function workspace(t, capabilities = {}) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-studio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const studio = await serveStudio(root, capabilities);
  t.after(() => studio.close());
  const url = new URL(studio.url);
  function request(action, input, { origin = url.origin, authorized = true } = {}) {
    return fetch(url.origin + '/api', {
      method: 'POST',
      body: JSON.stringify({ action, input }),
      headers: { Origin: origin, 'Content-Type': 'application/json',
        ...(authorized ? { Authorization: 'Bearer ' + url.hash.slice(1) } : {}) },
    });
  }
  async function data(action, input = {}) {
    const response = await request(action, input);
    const reply = await response.json();
    assert.equal(reply.ok, true, JSON.stringify(reply));
    return reply.data;
  }
  return { root, url, request, data };
}

test('Studio authenticates its loopback API, checks edits and serves seekable previews', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1',
}, async t => {
  const { url, root, request, data } = await workspace(t);
  const document = await fetch(url.origin);
  assert.equal(document.status, 200);
  assert.match(document.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await document.text(), /Riffglass Studio/);
  assert.equal((await request('project', {}, { authorized: false })).status, 403);
  assert.equal((await request('project', {}, { origin: 'https://unrelated.example' })).status, 403);
  assert.equal((await request('__proto__', {})).status, 400);
  const project = await data('project');
  assert.equal(project.name, 'Stage Workshop');
  assert.equal(project.capabilities.applySource, false);
  const file = await data('source', { path: 'main.rg' });
  const proposal = { path: file.path, expectedSha256: file.sha256, text: file.text.replace('5.3m', '5m') };
  assert.equal((await data('edit_preview', proposal)).applied, false);
  assert.equal((await request('edit_apply', proposal)).status, 400);
  assert.equal((await request('job_start', { kind: 'build', target: 'DockingBay' })).status, 400);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), file.text);
  const inspection = await data('inspect', { target: 'KineticSignal' });
  assert.equal(inspection.frames, 150);
  const picture = await request('preview', { target: 'KineticSignal', frame: 90, width: 160, height: 90 });
  assert.equal(picture.headers.get('content-type'), 'image/png');
  assert.equal(picture.headers.get('x-riffglass-time'), '3');
  assert.equal(Buffer.from(await picture.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
});

test('works through editing, capture and event-frame preview in the browser', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 30_000,
}, async t => {
  const { root, url } = await workspace(t, { allowJobs: true, allowWrite: true });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1040 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('status of 400')) errors.push(message.text()); });
  await page.goto(url.href);
  await page.getByAltText('KineticSignal, frame 0').waitFor();
  await page.locator('#track').getByRole('button', { name: 'KINETIC SIGNAL' }).click();
  await page.getByAltText('KineticSignal, frame 90').waitFor();
  assert.match(await page.locator('#target-inspector').textContent(), /orthographic/);
  if (process.env.RIFFGLASS_STUDIO_SCREENSHOT) await page.screenshot({ path: process.env.RIFFGLASS_STUDIO_SCREENSHOT });

  await page.locator('#targets').getByRole('button', { name: 'FILM SignalBroadcast' }).click();
  await page.locator('#overlay-tracks').getByRole('button', { name: 'Dissolve' }).click();
  await page.getByAltText('SignalBroadcast, frame 75').waitFor();

  const previewTab = page.getByRole('tab', { name: 'Preview' });
  await previewTab.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'Source' }).getAttribute('aria-selected'), 'true');
  const original = readFileSync(join(root, 'main.rg'), 'utf8');
  const editor = page.getByRole('textbox', { name: 'Riffglass source' });
  await editor.fill(original.replace('5.3m', '5.3s'));
  await page.getByRole('button', { name: 'Check' }).click();
  await page.locator('#status').getByText('RG204', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Go to source' }).click();
  assert.ok(await editor.evaluate(element => element.selectionStart > 100));
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), original);
  const edited = original.replace('5.3m', '5m');
  await editor.fill(edited);
  await page.reload();
  await page.getByRole('tab', { name: 'Source' }).click();
  assert.equal(await editor.inputValue(), edited);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.locator('#status').getByText('Source applied').waitFor();
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), edited);

  await page.locator('#targets').getByRole('button', { name: 'GAME DockingBay' }).click();
  await page.getByText('Game target checked').waitFor();
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.locator('#jobs').getByText('succeeded').waitFor();
  await page.locator('#targets').getByRole('button', { name: 'FILM DockReview' }).click();
  await page.getByAltText('DockReview, frame 0').waitFor();
  await page.locator('#waveform').waitFor({ state: 'visible' });
  await page.getByLabel('Frame', { exact: true }).fill('12');
  await page.getByLabel('Frame', { exact: true }).press('Tab');
  await page.getByAltText('DockReview, frame 12').waitFor();
  assert.equal(await page.locator('#preview-time').textContent(), '00:00.500');
  await page.setViewportSize({ width: 393, height: 852 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(errors, []);
});
