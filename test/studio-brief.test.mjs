import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { draftModel } from '../src/brief.mjs';
import { composeModel } from '../src/model-plan.mjs';
import { repaintModel } from '../src/repaint.mjs';
import { hash } from '../src/project.mjs';
import { serveStudio } from '../src/studio/server.mjs';
import { initializeProject } from '../src/templates.mjs';

const original = [
  'use "paint.rg"',
  'const size: Length = control(1m, min = 0.5m, max = 4m, step = 0.1m, label = "Size")',
  'const Block = box(size, 1m, 1m).paint(paintColor)',
  'export Block to "block.glb"', '',
].join('\r\n');
const parts = 'A flat box base (#2da398). Two small spheres (#f1b649) above it. Overall height 40 cm.';
const generated = text => composeModel(draftModel(text).plan);
const studio = { skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' };
const browser = { skip: studio.skip || !process.env.RIFFGLASS_CHROME, timeout: 90_000 * (process.env.CI ? 3 : 1) };

async function setup(t, allowWrite = false) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-brief-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const file = join(root, 'main.rg');
  writeFileSync(file, original);
  writeFileSync(join(root, 'paint.rg'), 'pub const paintColor = "#123abc"\n');
  const server = await serveStudio(root, { allowWrite });
  t.after(() => server.close());
  const url = new URL(server.url);
  async function call(action, input, failure) {
    const response = await fetch(url.origin + '/api', {
      method: 'POST', body: JSON.stringify({ action, input }),
      headers: { Origin: url.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + url.hash.slice(1) },
    });
    const result = await response.json();
    assert.equal(result.diagnostic?.code, failure, JSON.stringify(result.diagnostic));
    assert.equal(response.status, failure ? 400 : 200);
    return result.diagnostic ?? result.data;
  }
  const base = { path: 'main.rg', text: parts, expectedSha256: hash(original) };
  return { file, root, url, call, base, disk: () => readFileSync(file, 'utf8') };
}

test('Studio previews a parts list with real source and frames in read-only mode, with no writes', studio, async t => {
  const { call, root, disk, base, url } = await setup(t);
  const asset = await fetch(url.origin + '/model-draft.mjs');
  assert.equal(asset.status, 200);
  const project = await call('project', {});
  assert.equal(project.diagnostic, undefined, JSON.stringify(project.diagnostic));
  const first = await call('brief_preview', { ...base, frame: 0 });
  assert.equal(first.applied, false);
  assert.equal(first.source, generated(parts));
  assert.equal(first.sha256, hash(first.source));
  assert.equal(first.height, 0.4);
  assert.equal(first.defaultHeight, false);
  assert.equal(first.frames, 48);
  assert.equal(first.fps, '24');
  assert.deepEqual(first.inventory, draftModel(parts).inventory);
  assert.equal(first.picture.sha256, hash(Buffer.from(first.png, 'base64')));
  const last = await call('brief_preview', { ...base, frame: 47 });
  assert.notEqual(first.png, last.png);
  assert.equal(first.fingerprint, last.fingerprint);
  assert.equal(last.picture.frame, 47);
  await call('brief_apply', { ...base, previewFingerprint: first.fingerprint, draftSha256: first.sha256 }, 'RG414');
  await call('brief_history', { ...base, historyToken: hash(parts) }, 'RG414');
  assert.equal(disk(), original);
  assert.equal(existsSync(join(root, 'build')), false);
});

test('Studio blocks malformed, stale, unreviewed and non-entry drafts, then saves the exact reviewed Film', studio, async t => {
  const { file, call, base, disk } = await setup(t, true);
  const bad = await call('brief_preview', { ...base, frame: 0, text: 'A box #123' }, 'RG448');
  assert.deepEqual(bad.span, [6, 10]);
  await call('brief_preview', { ...base, frame: 0, text: 'é'.repeat(4097) }, 'RG448');
  for (const options of [{ frame: -1 }, { frame: 0.5 }, { apply: true }, { mode: 'file' }, { path: '../outside.rg' }]) {
    await call('brief_preview', { ...base, frame: 0, ...options }, options.path ? 'RG401' : 'RG420');
  }
  await call('brief_preview', { ...base, frame: 48 }, 'RG420');
  const draft = await call('brief_preview', { ...base, frame: 0 });
  const input = { ...base, previewFingerprint: draft.fingerprint, draftSha256: draft.sha256 };
  for (const key of ['previewFingerprint', 'draftSha256', 'expectedSha256']) {
    await call('brief_apply', { ...input, [key]: undefined }, 'RG420');
  }
  await call('brief_apply', { ...input, target: 'Model' }, 'RG420');
  await call('brief_apply', { ...input, text: base.text.replace('40 cm', '60 cm') }, 'RG426');
  await call('brief_apply', { ...input, previewFingerprint: '0'.repeat(64) }, 'RG426');
  await call('brief_apply', { ...input, draftSha256: '0'.repeat(64) }, 'RG426');
  const other = await call('source', { path: 'paint.rg' });
  await call('brief_apply', { ...input, path: other.path, expectedSha256: other.sha256 }, 'RG447');
  await call('draft_keep', { path: other.path, text: other.text + '\n', expectedSha256: other.sha256 });
  await call('brief_apply', input, 'RG411');
  await call('draft_drop', { path: other.path });
  const control = { target: 'Block', id: 'main.rg#size' };
  await call('control_draft_keep', { ...control, value: 3, from: 1 });
  await call('brief_apply', input, 'RG411');
  await call('control_draft_keep', control);
  assert.equal(disk(), original);
  writeFileSync(file, original + '// another editor\n');
  await call('brief_apply', input, 'RG411');
  assert.equal(disk(), original + '// another editor\n');
  writeFileSync(file, original);
  const result = await call('brief_apply', input);
  assert.equal(result.applied, true);
  assert.equal(result.sha256, draft.sha256);
  assert.equal(result.previousSha256, base.expectedSha256);
  assert.equal(disk(), generated(parts));
  const film = await call('inspect', { target: 'Film' });
  assert.equal(film.fingerprint, draft.fingerprint);
  assert.ok(film.controls.some(control => control.id === 'main.rg#duration'));
  const revert = { path: base.path, text: original, expectedSha256: result.sha256, historyToken: result.historyToken };
  await call('brief_history', { ...revert, historyToken: '0'.repeat(64) }, 'RG411');
  await call('brief_history', { ...revert, text: original + '\n' }, 'RG411');
  await call('draft_keep', { path: base.path, text: 'pending', expectedSha256: result.sha256 });
  await call('brief_history', revert, 'RG411');
  await call('draft_drop', { path: base.path });
  assert.equal(disk(), generated(parts));
  await call('brief_history', revert);
  assert.equal(disk(), original);
});

const panel = 'A #314562 box panel. Two #ff9836 spheres lamps on the front and back of the panel.';
const front = 'Repaint the front lamp (+Z) #55bbff. Keep the rear lamp #ff9836.';
const rear = 'Paint id lamps_back #cf8857.';

test('Studio rebuilds split-pair colors, rejects stale chains and saves only an exact reviewed plan', studio, async t => {
  const { call, base, disk } = await setup(t, true);
  const input = { ...base, text: panel };
  const preview = options => call('brief_preview', { ...input, frame: 0, ...options });
  const originalDraft = await preview({});
  const one = await preview({ repaints: [front] });
  const two = await preview({ repaints: [front, rear], frame: 19 });
  const after = repaintModel(draftModel(panel).plan, front);
  assert.deepEqual(one.plan, after.plan);
  assert.deepEqual(one.changes, [{ id: 'lamps_front', before: '#ff9836', after: '#55bbff' }]);
  assert.equal(one.inventory[1].swatch, one.inventory[2].swatch);
  assert.equal(one.source, composeModel(after.plan));
  assert.notEqual(one.png, originalDraft.png);
  assert.deepEqual(two.plan, repaintModel(after.plan, rear).plan);
  assert.equal(two.source, composeModel(two.plan));
  assert.equal(two.picture.frame, 19);
  const save = { ...input, repaints: [front], repaintToken: one.repaintToken, previewFingerprint: one.fingerprint, draftSha256: one.sha256 };
  for (const changes of [{ repaintToken: undefined }, { repaintToken: '0'.repeat(64) }, { text: panel + ' ' },
    { repaints: [front + ' '] }, { repaints: [front, rear] }, { previewFingerprint: two.fingerprint },
    { draftSha256: two.sha256 }, { repaints: undefined }]) {
    await call('brief_apply', { ...save, ...changes }, 'RG426');
  }
  const bad = await call('brief_preview', { ...input, frame: 0, repaints: [front, 'Paint id lamps_back #abc'] }, 'RG448');
  assert.equal(bad.repaint, 1);
  assert.deepEqual(bad.span, [20, 24]);
  await call('brief_preview', { ...input, frame: 0, repaints: ['Repaint the lamps #deadbe.'] }, 'RG448');
  await call('brief_preview', { ...input, frame: 0, repaints: [front, rear.padEnd(8192)] }, 'RG448');
  await call('brief_preview', { ...input, frame: 0, repaints: Array(13).fill('x') }, 'RG420');
  await call('brief_preview', { ...input, frame: 0, plan: after.plan }, 'RG420');
  await call('brief_apply', { ...save, plan: originalDraft.plan }, 'RG420');
  const other = await call('source', { path: 'paint.rg' });
  await call('brief_preview', { ...input, path: other.path, expectedSha256: other.sha256, frame: 0, repaints: [front] }, 'RG447');
  assert.equal(disk(), original);
  const saved = await call('brief_apply', save);
  assert.equal(saved.sha256, one.sha256);
  assert.equal(disk(), one.source);
  assert.equal((await call('inspect', { target: 'Film' })).fingerprint, one.fingerprint);
  await call('brief_apply', save, 'RG411');
  await call('brief_history', { path: base.path, text: original, expectedSha256: saved.sha256, historyToken: saved.historyToken });
  assert.equal(disk(), original);
});

// Simulate completed network traffic whose decoding outlives cancellation.
async function holdPreview(page, match) {
  await page.evaluate(match => {
    const fetch = window.fetch;
    window.fetch = async (url, options) => {
      const { action, input } = JSON.parse(options.body);
      const response = await fetch(url, options);
      if (action === 'brief_preview' && (!match.text || input.text === match.text) &&
          (!match.repaint || input.repaints?.at(-1) === match.repaint)) {
        const payload = await response.json();
        window.fetch = fetch;
        await new Promise(resolve => { window.releaseDraft = resolve; });
        return Response.json(payload);
      }
      return response;
    };
  }, match);
}

async function workshop(t, writable, viewport) {
  const { chromium } = await import('playwright');
  const setupData = await setup(t, writable);
  const chromiumSession = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => chromiumSession.close());
  const page = await chromiumSession.newPage({ viewport });
  const errors = [];
  page.on('pageerror', problem => errors.push(problem.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(process.env.CI ? 60_000 : 15_000);
  await page.goto(setupData.url.href);
  await page.getByAltText('Block, initial view').waitFor();
  const button = page.getByRole('button', { name: 'Draft model' });
  const dialog = page.getByRole('dialog', { name: 'Draft a model' });
  const list = dialog.getByLabel('Parts list', { exact: true });
  const picture = dialog.locator('#brief-picture');
  const apply = dialog.getByRole('button', { name: 'Replace file' });
  async function open() {
    await button.focus();
    await page.keyboard.press('Enter');
    await picture.waitFor();
    assert.ok(await list.evaluate(element => element === document.activeElement));
  }
  async function escape() {
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('#open-model-draft:focus').waitFor();
  }
  async function fits() {
    const result = await dialog.evaluate(element => {
      const box = element.getBoundingClientRect();
      return [element.scrollWidth <= element.clientWidth, box.left >= 0, box.right <= innerWidth,
        box.top >= 0, box.bottom <= innerHeight, document.documentElement.scrollWidth <= innerWidth];
    });
    assert.ok(result.every(Boolean), JSON.stringify(result));
  }
  return { ...setupData, page, button, dialog, list, picture, apply, open, escape, fits };
}

test('An immediate reload keeps startup draft recovery and ignores earlier read failures', browser, async t => {
  const { page, call, base, disk } = await workshop(t, true, { width: 390, height: 844 });
  const text = original + '// unsaved edit\n';
  await call('draft_keep', { path: base.path, text, expectedSha256: base.expectedSha256 });
  await page.addInitScript(() => {
    const fetch = window.fetch;
    window.fetch = (url, options) => {
      if (JSON.parse(options.body).action === 'project') {
        window.fetch = fetch;
        return new Promise((resolve, reject) => { window.rejectRead = () => reject(new Error('Stale read')); });
      }
      return fetch(url, options);
    };
  });
  await page.reload();
  await page.waitForFunction(() => window.rejectRead);
  await page.getByRole('button', { name: 'Reload project' }).click();
  await page.getByAltText('Block, initial view').waitFor({ state: 'attached' });
  await page.evaluate(() => window.rejectRead());
  assert.match(await page.locator('#status').textContent(), /Recovered unsaved edits in main.rg/);
  assert.equal(await page.locator('#editor').inputValue(), text.replaceAll('\r\n', '\n'));
  assert.equal(disk(), original);
});

test('Studio reviews a turntable, changes a swatch, seeks and saves with exact undo and redo', browser, async t => {
  const { page, dialog, list, picture, apply, disk, open, escape, fits } = await workshop(t, true, { width: 1280, height: 900 });
  await open();
  await fits();
  const text = await list.inputValue();
  const [seat, legs, ball] = draftModel(text).plan.parts;
  assert.equal(seat.id, 'bench');
  assert.deepEqual(legs.place, { part: 'bench', side: 'below' });
  assert.equal(legs.row.count, 2);
  assert.equal(ball.place.side, 'above');
  assert.equal(ball.place.part, 'bench');
  assert.ok(ball.place.offset[0] < 0);
  const check = dialog.getByRole('checkbox', { name: /Replace all of main.rg/ });
  assert.equal(await apply.isDisabled(), true);
  assert.equal(await check.isChecked(), false);
  assert.equal(await dialog.locator('#brief-palette input').count(), 3);
  await check.check();
  const first = await picture.getAttribute('src');
  await dialog.locator('#brief-palette input').first().fill('#1044a1');
  await page.waitForFunction(before => document.querySelector('#brief-picture').src !== before &&
    !document.querySelector('#brief-picture').hidden, first);
  assert.equal(await check.isChecked(), false);
  const recolored = text.replace(/#[a-f0-9]{6}/i, '#1044a1');
  assert.equal(await list.inputValue(), recolored);
  await dialog.getByText('Generated source').click();
  const reviewed = generated(recolored);
  assert.equal(await dialog.getByLabel('Generated source').inputValue(), reviewed);
  const slider = dialog.getByRole('slider', { name: 'Turntable' });
  await check.check();
  await slider.press('End');
  await dialog.getByAltText(/frame 47/).waitFor();
  assert.equal(await check.isChecked(), false);
  assert.equal(disk(), original);
  await check.check();
  await apply.click();
  await page.getByAltText('Film, frame 47').waitFor();
  assert.equal(disk(), reviewed);
  assert.equal(await page.locator('#editor').inputValue(), reviewed);
  assert.ok(await page.locator('#editor').isEditable());
  assert.ok(await page.getByRole('tab', { name: 'Split', selected: true }).isVisible());
  assert.ok(await page.getByRole('tab', { name: 'Controls', selected: true }).isVisible());
  const bench = page.getByRole('textbox', { name: 'color_bench', exact: true });
  const picker = page.getByLabel('Pick a color for color_bench');
  assert.equal(await picker.inputValue(), '#1044a1');
  await bench.fill('#123');
  assert.ok(await picker.isHidden());
  assert.equal(await bench.inputValue(), '#123');
  await bench.fill('#ABCDEF');
  assert.equal(await picker.inputValue(), '#abcdef');
  assert.equal(await bench.inputValue(), '#ABCDEF');
  await picker.fill('#43ae23');
  assert.equal(await bench.inputValue(), '#43ae23');
  await page.getByRole('button', { name: /Reset color_bench/ }).click();
  assert.equal(await picker.inputValue(), '#1044a1');
  assert.equal(await bench.inputValue(), '#1044a1');
  const duration = page.getByRole('spinbutton', { name: /duration/i });
  await duration.fill('3');
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.locator('#status').getByText(/no pending edits/).waitFor();
  assert.equal(disk(), reviewed);
  const cleared = page.waitForResponse(response => response.request().postDataJSON()?.action === 'control_draft_keep' &&
    response.request().postDataJSON().input.id === 'main.rg#duration' && response.request().postDataJSON().input.value === undefined);
  await page.getByRole('button', { name: /Reset duration/i }).click();
  await cleared;
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByAltText('Block, initial view').waitFor();
  assert.equal(disk(), original);
  assert.equal(await page.locator('#editor').inputValue(), original.replaceAll('\r\n', '\n'));
  assert.ok(await page.locator('#discard').isHidden());
  await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByAltText('Film, frame 0').waitFor();
  assert.equal(disk(), reviewed);
  await open();
  await dialog.getByText('This source is already saved.').waitFor();
  assert.ok(await apply.isHidden());
  await escape();
});

test('Studio keeps a mobile read-only draft local with keyboard review, diagnostics and download', browser, async t => {
  const { page, dialog, list, picture, apply, disk, open, escape, fits } = await workshop(t, false, { width: 375, height: 700 });
  const editor = page.locator('#editor');
  const savedView = await page.locator('#picture').getAttribute('src');
  await open();
  await fits();
  assert.equal(await apply.isHidden(), true);
  await dialog.getByText(/Read-only preview/).waitFor();
  await page.keyboard.press('Control+k');
  assert.ok(await page.locator('#switcher').isHidden());
  await list.fill('A small torus #123.');
  await dialog.getByRole('alert').filter({ hasText: /RG448/ }).waitFor();
  await dialog.getByRole('button', { name: 'Show in parts list' }).click();
  assert.equal(await list.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '#123');
  assert.equal(await picture.isHidden(), true);
  assert.equal(await dialog.locator('#brief-source').inputValue(), '');
  await list.fill(parts);
  await picture.waitFor();
  await dialog.getByText('Generated source').click();
  await page.setViewportSize({ width: 320, height: 480 });
  await fits();
  const file = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Download .rg' }).click();
  assert.equal(readFileSync(await (await file).path(), 'utf8'), generated(parts));
  await escape();
  assert.equal(await page.locator('#picture').getAttribute('src'), savedView);
  assert.equal(await editor.inputValue(), original.replaceAll('\r\n', '\n'));
  assert.equal(disk(), original);
});

test('Studio edits opposite faces independently, reviews, scrubs and restores the original entry', browser, async t => {
  const { page, dialog, list, picture, apply, disk, open, fits } = await workshop(t, true, { width: 1280, height: 900 });
  await open();
  await list.fill(panel);
  await picture.waitFor();
  const request = dialog.getByLabel('Repaint one group');
  const diff = dialog.getByRole('list', { name: 'Color changes' });
  const check = dialog.getByRole('checkbox');
  const source = dialog.locator('#brief-source');
  const a = dialog.getByLabel('lamps_front', { exact: true }), b = dialog.getByLabel('lamps_back', { exact: true });
  assert.equal(await a.inputValue(), '#ff9836');
  assert.equal(await b.inputValue(), '#ff9836');
  await check.check();
  await holdPreview(page, { repaint: rear });
  await request.fill(rear);
  await page.waitForFunction(() => window.releaseDraft);
  assert.ok(await apply.isDisabled());
  await request.fill(front);
  await picture.waitFor();
  await diff.getByText('lamps_front · #ff9836 → #55bbff').waitFor();
  await page.evaluate(() => window.releaseDraft());
  assert.equal(await source.inputValue(), composeModel(repaintModel(draftModel(panel).plan, front).plan));
  assert.equal(await list.inputValue(), panel);
  assert.equal(await check.isChecked(), false);
  assert.equal(await a.inputValue(), '#55bbff');
  assert.equal(await b.inputValue(), '#ff9836');
  await fits();
  const keep = dialog.getByRole('button', { name: 'Keep change' });
  await keep.click();
  await picture.waitFor();
  assert.equal(await request.inputValue(), '');
  await b.fill('#cf8857');
  await picture.waitFor();
  assert.match(await request.inputValue(), /id lamps_back/);
  assert.equal(await list.inputValue(), panel);
  await diff.getByText('lamps_back · #ff9836 → #cf8857').waitFor();
  const plan = repaintModel(repaintModel(draftModel(panel).plan, front).plan, rear).plan;
  const final = composeModel(plan);
  assert.equal(await source.inputValue(), final);
  await check.check();
  const slider = dialog.getByRole('slider', { name: 'Turntable' });
  await slider.press('End');
  await dialog.getByAltText(/frame 47/).waitFor();
  assert.equal(await check.isChecked(), false);
  assert.equal(await source.inputValue(), final);
  assert.equal(await a.inputValue(), '#55bbff');
  assert.equal(await b.inputValue(), '#cf8857');
  for (const [name, expected] of [['Plan JSON', plan], ['Download .rg', final]]) {
    const pending = page.waitForEvent('download');
    await dialog.getByRole('link', { name }).click();
    const file = readFileSync(await (await pending).path(), 'utf8');
    assert.deepEqual(name === 'Plan JSON' ? JSON.parse(file) : file, expected);
  }
  assert.equal(disk(), original);
  await check.check();
  await apply.click();
  await page.getByAltText('Film, frame 47').waitFor();
  assert.equal(disk(), final);
  assert.equal(await page.locator('#editor').inputValue(), final);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByAltText('Block, initial view').waitFor();
  assert.equal(disk(), original);
  await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByAltText('Film, frame 0').waitFor();
  assert.equal(disk(), final);
});

test('Studio keeps read-only color errors with their request and repairs the model without editing base text', browser, async t => {
  const { page, dialog, list, picture, apply, disk, open, escape, fits } = await workshop(t, false, { width: 375, height: 754 });
  await open();
  await list.fill(panel);
  await picture.waitFor();
  const request = dialog.getByLabel('Repaint one group');
  await request.fill('é'.repeat(4097));
  await dialog.getByRole('alert').filter({ hasText: /8,192 UTF-8/ }).waitFor();
  assert.ok(await picture.isHidden());
  await request.fill('Paint id lamps_back #abc');
  await dialog.getByRole('alert').filter({ hasText: /RG448/ }).waitFor();
  assert.equal(await picture.isVisible(), false);
  assert.equal(await dialog.locator('#brief-plan').isVisible(), false);
  assert.equal(await list.getAttribute('aria-invalid'), 'false');
  await dialog.getByRole('button', { name: 'Show in color request' }).click();
  assert.equal(await request.evaluate(field => field.value.slice(field.selectionStart, field.selectionEnd)), '#abc');
  await request.fill(front);
  await picture.waitFor();
  assert.ok(await apply.isHidden());
  assert.ok(await dialog.getByLabel('lamps_front', { exact: true }).isDisabled());
  await fits();
  await page.setViewportSize({ width: 320, height: 480 });
  await fits();
  await dialog.getByRole('button', { name: 'Undo color' }).click();
  await picture.waitFor();
  assert.equal(await list.inputValue(), panel);
  assert.equal(await request.inputValue(), '');
  assert.equal(await dialog.locator('#brief-source').inputValue(), generated(panel));
  await dialog.getByLabel('lamps_front', { exact: true }).fill('#998877');
  await picture.waitFor();
  await list.fill(parts);
  await picture.waitFor();
  assert.equal(await request.inputValue(), '');
  assert.equal(await dialog.getByRole('list', { name: 'Color changes' }).textContent(), '');
  assert.equal(await dialog.locator('#brief-source').inputValue(), generated(parts));
  await escape();
  assert.equal(disk(), original);
});

test('Studio blocks replacements during local edits, clears stale previews and preserves a newer entry', browser, async t => {
  const { page, dialog, list, picture, apply, disk, file, open, escape } = await workshop(t, true, { width: 1000, height: 700 });
  await page.getByRole('tab', { name: 'Source' }).click();
  const editor = page.locator('#editor');
  const clean = await editor.inputValue();
  await editor.fill(clean + '// unfinished');
  await open();
  await dialog.getByText(/pending source and control/).waitFor();
  assert.ok(await apply.isHidden());
  await escape();
  assert.equal(await editor.inputValue(), clean + '// unfinished');
  const cleared = page.waitForResponse(response => response.request().postDataJSON()?.action === 'draft_drop');
  await editor.fill(clean);
  await cleared;
  await open();
  await holdPreview(page, { text: parts });
  await list.fill(parts);
  await page.waitForFunction(() => window.releaseDraft);
  await escape();
  assert.equal(disk(), original);
  await open();
  await dialog.getByRole('button', { name: 'Reset example' }).click();
  await picture.waitFor();
  await page.evaluate(() => window.releaseDraft());
  assert.equal(await dialog.locator('#brief-source').inputValue(), generated(await list.inputValue()));
  writeFileSync(file, original + '// external change\n');
  await dialog.getByRole('checkbox').check();
  await apply.click();
  await dialog.getByRole('alert').filter({ hasText: /RG411/ }).waitFor();
  assert.equal(await apply.isDisabled(), true);
  await escape();
  assert.equal(disk(), original + '// external change\n');
});

test('Studio retains the reviewed frame across out-of-order project reloads', browser, async t => {
  const { page, dialog, apply, open } = await workshop(t, true, { width: 390, height: 844 });
  // Hold the old project and the post-save snapshot until a manual reload wins.
  await page.evaluate(() => {
    const fetch = window.fetch;
    window.reloads = [];
    window.fetch = async (url, options) => {
      const response = await fetch(url, options);
      if (JSON.parse(options.body).action === 'project' && window.reloads.length < 2) {
        const snapshot = await response.json();
        response.json = () => new Promise(resolve => window.reloads.push(() => resolve(snapshot)));
      }
      return response;
    };
  });
  const reload = page.getByRole('button', { name: 'Reload project' });
  await reload.click();
  await page.waitForFunction(() => window.reloads.length === 1);
  await open();
  await dialog.getByRole('slider', { name: 'Turntable' }).press('End');
  await dialog.getByAltText(/frame 47/).waitFor();
  await dialog.getByRole('checkbox').check();
  await apply.click();
  await page.waitForFunction(() => window.reloads.length === 2);
  await reload.click();
  await page.getByAltText(/^Film, frame /).waitFor();
  const saved = page.getByAltText('Film, frame 47');
  assert.ok(await saved.isVisible());
  await page.evaluate(() => { window.reloads[1](); window.reloads[0](); });
  assert.equal(await page.locator('#monitor-title').textContent(), 'Film');
  assert.ok(await saved.isVisible());
  await page.getByLabel('Timeline position').press('ArrowLeft');
  await page.getByAltText('Film, frame 46').waitFor();
});
