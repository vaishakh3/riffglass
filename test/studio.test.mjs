import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { studioMonitor } from '../src/studio/monitor.mjs';
import { serveStudio, sheetReader } from '../src/studio/server.mjs';
import { initializeProject } from '../src/templates.mjs';
import { core, loadProject } from '../src/project.mjs';
import { capture } from '../src/jobs.mjs';
import { projectJobs } from '../src/mcp/jobs.mjs';
import { mixWav } from '../src/artifacts.mjs';
import { firstFrameAt, formatTimecode, frameAtSample, frameTimecode, samplesAtFrame } from '../src/studio/timing.mjs';

// Shared CI hosts, Windows and macOS above all, have taken several times longer than a desk machine to load Studio
// and draw a first frame. Waits are longer there; on a desk machine they stay short so a hang is noticed quickly.
const patience = process.env.CI ? 3 : 1;

test('rounds fractional source times and clip-frame boundaries without a floating tolerance', () => {
  assert.equal(formatTimecode('1001/2000'), '00:00.501');
  assert.equal(frameTimecode(15, '30000/1001'), '00:00.501');
  assert.equal(firstFrameAt('1001/30000', '30000/1001'), 1);
  assert.equal(firstFrameAt('1001001/30000000', '30000/1001'), 2);
});

async function workspace(t, capabilities = {}, template = 'stage') {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-studio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, template);
  const studio = await serveStudio(root, capabilities);
  t.after(() => studio.close());
  const url = new URL(studio.url);
  function request(action, input, { origin = url.origin, authorized = true, signal } = {}) {
    return fetch(url.origin + '/api', {
      method: 'POST', signal,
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
  const plan = await data('render_estimate', { target: 'KineticSignal', fingerprint: inspection.fingerprint, preset: 'proxy', temporal: 4 });
  assert.deepEqual(plan.work, { frames: 150, subframes: 600, rasterPixels: 77_760_000, rgbaBytes: 77_760_000 });
  const iris = inspection.controls.find(control => control.id === 'main.rg#nearHeight');
  const candidate = { target: 'KineticSignal', id: iris.id, expectedSha256: iris.sha256, value: 6.4 };
  assert.equal((await data('control_preview', candidate)).patch.after, '6.4m');
  assert.equal((await request('control_apply', candidate)).status, 400);
  const picture = await request('preview', { target: 'KineticSignal', frame: 90, width: 160, height: 90 });
  assert.equal(picture.headers.get('content-type'), 'image/png');
  assert.equal(picture.headers.get('x-riffglass-time'), '3');
  assert.equal(Buffer.from(await picture.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  const game = await request('picture', { target: 'DockingBay', width: 160, height: 90 });
  assert.equal(game.headers.get('content-type'), 'image/png');
  assert.equal(game.headers.get('x-riffglass-time'), '0');
});

test('Studio waits briefly for a cancelled sheet to exit and never retries a failed render', async () => {
  const stopped = Promise.withResolvers();
  const calls = [];
  const failure = Object.assign(new Error('Too many triangles.'), { code: 'RG410' });
  const read = sheetReader({ async inspect(name, signal) {
    calls.push(name);
    if (name === 'first') {
      await stopped.promise;
      signal.throwIfAborted();
    }
    if (name === 'large') throw failure;
    return name;
  } });
  const first = new AbortController();
  const live = new AbortController();
  const done = assert.rejects(read('first', first.signal), { name: 'AbortError' });
  first.abort();
  const next = read('second', live.signal);
  await assert.rejects(read('third', live.signal), { code: 'RG410' });
  assert.deepEqual(calls, ['first']);
  stopped.resolve();
  await done;
  assert.equal(await next, 'second');
  await assert.rejects(read('large', live.signal), failure);
  assert.deepEqual(calls, ['first', 'second', 'large']);
});

test('Studio cancels a sheet waiting for a slot and bounds the wait for a busy worker', async () => {
  const held = Promise.withResolvers();
  const calls = [];
  const read = sheetReader({ async inspect(name) {
    calls.push(name);
    if (name === 'held') await held.promise;
    return name;
  } }, 10);
  const live = new AbortController(), cancel = new AbortController();
  const current = read('held', live.signal);
  const pending = assert.rejects(read('waiting', cancel.signal), { name: 'AbortError' });
  cancel.abort();
  await pending;
  await assert.rejects(read('expired', live.signal), { code: 'RG410' });
  held.resolve();
  assert.equal(await current, 'held');
  assert.equal(await read('fresh', live.signal), 'fresh');
  assert.deepEqual(calls, ['held', 'fresh']);
});

const reviewSource = `
const origin = point3(0m, 0m, 0m)
const span: Length = control(1m, min = 0.5m, max = 4m, step = 0.1m, label = "Span")
const shell = box(span, 1m, 1m).paint("#ec573c").namedPart("shell")
const core = box(0.4m, 0.4m, 0.4m).namedPart("core")
const knob = box(0.3m, 0.3m, 0.3m).place(shell, "back").namedPart("knob")
const Prop = merge([shell, core, knob])
const lens = orthographic(point3(0m, 0m, 5m), origin, 4m)
const actor = object3d("lead", Prop, origin)
const screen = object3d("screen", box(2m, 2m, 0.2m), point3(0m, 0m, 2m))
const wall = sceneShot(scene3d([actor, screen], lens), 1s)
const plain = wall.onlyObjects(["lead"])
video Pass { sequence [plain.shot("open"), wall.shot("close"), plain.shot("return")] }
video Title { sequence [card("Hello", "There", 40ms)] }
export Prop to "prop.glb"
export Pass to "pass.mp4" at 12fps
export Title to "title.mp4" at 24fps
`;

async function reviewSession(t, allowWrite = false) {
  const setup = await workspace(t, { allowWrite }, 'asset');
  writeFileSync(join(setup.root, 'main.rg'), reviewSource);
  return setup;
}

test('Studio contact sheets enforce the local gate, source revision and selected fingerprint without writing', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1',
}, async t => {
  const { request, data, root } = await reviewSession(t);
  const { path, text, sha256 } = await data('source', { path: 'main.rg' });
  const { fingerprint } = await data('inspect', { target: 'Prop' });
  const saved = { target: 'Prop', fingerprint, views: ['front', 'back'], size: '96x96' };
  const sheet = input => request('contact_sheet', input);
  const draft = { mode: 'file', path, expectedSha256: sha256, text: text.replace('control(1m', 'control(2m') };
  assert.equal((await request('contact_sheet', saved, { authorized: false })).status, 403);
  assert.equal((await request('contact_sheet', saved, { origin: 'https://unrelated.example' })).status, 403);
  for (const invalid of [{ target: saved.target }, { ...saved, apply: true }, { ...saved, out: 'build/review.png' },
    { ...saved, views: new Array(9).fill('front') }, { ...saved, draft: { ...draft, expectedSha256: null } },
    { ...saved, draft: { ...draft, mode: 'plan' } }]) {
    assert.equal((await (await sheet(invalid)).json()).diagnostic.code, 'RG420');
  }
  const current = await data('contact_sheet', saved);
  const expected = openProject(root).inspect('Prop', { views: saved.views, size: saved.size });
  assert.equal(current.png, expected.png.toString('base64'));
  assert.deepEqual(current.report, expected.report);
  const proposed = await data('contact_sheet', { ...saved, fingerprint: undefined, draft });
  assert.notEqual(current.png, proposed.png);
  assert.notEqual(current.report.fingerprint, proposed.report.fingerprint);
  assert.equal(proposed.report.draft.applied, false);
  const reviewed = { path, expectedSha256: sha256, text: draft.text, target: saved.target, previewFingerprint: proposed.report.fingerprint };
  assert.equal((await (await request('sheet_apply', reviewed)).json()).diagnostic.code, 'RG414');
  assert.equal(readFileSync(join(root, path), 'utf8'), text);
  assert.equal(existsSync(join(root, 'build', '_inspection')), false);
  const failure = async input => (await (await sheet(input)).json()).diagnostic.code;
  assert.equal(await failure({ ...saved, draft: { ...draft, path: '../main.rg' } }), 'RG401');
  assert.equal(await failure({ ...saved, draft }), 'RG426');
  writeFileSync(join(root, path), draft.text);
  assert.equal(await failure(saved), 'RG426');
  assert.equal(await failure({ target: saved.target, draft }), 'RG411');
});

test('Studio measures only the requested named part and keeps the film fingerprint guard', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1',
}, async t => {
  const { request, data, root } = await reviewSession(t);
  const target = 'Pass', source = join(root, 'main.rg');
  writeFileSync(source, reviewSource.replace('"core"', '"case/core"'));
  const { fingerprint } = await data('inspect', { target });
  const selection = { subject: 'lead', part: 'case/core', frames: [0, 12] };
  const input = { target, fingerprint, ...selection };
  const { report } = await data('contact_sheet', input);
  assert.deepEqual(report, openProject(root).inspect(target, selection).report);
  assert.equal(report.part, 'case/core');
  assert.deepEqual(report.tiles.map(t => t.flags), [['blocked'], ['blocked']]);
  assert.equal(report.tiles[0].subject.blockers[0].part, 'shell');
  assert.equal(report.tiles[1].subject.blockers[0].object, 'screen');
  const failure = async input => (await (await request('contact_sheet', input)).json()).diagnostic.code;
  assert.equal(await failure({ ...input, subject: undefined }), 'RG405');
  writeFileSync(source, reviewSource);
  assert.equal(await failure(input), 'RG426');
});

async function sheetPage(t, url) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', problem => errors.push(problem.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(30_000 * patience);
  await page.goto(url.href);
  await page.getByAltText('Pass, frame 0').waitFor();
  const dialog = page.getByRole('dialog', { name: /^Contact sheet/ });
  const tiles = dialog.locator('#sheet-grid button');
  async function review(action = () => page.locator('#open-sheet').click()) {
    const response = page.waitForResponse(response => response.request().postDataJSON()?.action === 'contact_sheet');
    await action();
    const result = await (await response).json();
    assert.equal(result.ok, true, JSON.stringify(result.diagnostic));
    await tiles.first().waitFor();
    return result.data;
  }
  return { page, dialog, tiles, review };
}

test('Studio crops exact review frames, tracks a blocked subject and seeks the saved monitor', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 90_000 * patience,
}, async t => {
  const { root, url } = await reviewSession(t);
  const { page, dialog, tiles, review } = await sheetPage(t, url);
  await page.locator('[role="treeitem"][data-node="lead"]').click();
  const first = await review();
  assert.equal(first.report.subject, 'lead');
  assert.equal(await tiles.count(), 6);
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#switcher').isVisible(), false);
  await dialog.getByRole('button', { name: 'Keep these frame numbers' }).click();
  const numbers = dialog.getByLabel('Frame numbers');
  assert.equal(await numbers.inputValue(), first.report.tiles.map(t => t.frame).join(', '));
  const refresh = () => dialog.getByRole('button', { name: 'Update' }).click();
  await numbers.fill('12, 12');
  await refresh();
  await dialog.getByText(/different frame numbers/).waitFor();
  assert.equal(await tiles.count(), 0);
  await numbers.fill('24, 12, 0');
  await dialog.getByLabel('Margin (%)').fill('5');
  const exact = await review(refresh);
  assert.equal(exact.report.probes, 0);
  assert.equal(exact.report.margin, 0.05);
  assert.deepEqual(exact.report.tiles.map(t => t.frame), [24, 12, 0]);
  assert.equal(await tiles.nth(2).getAttribute('aria-pressed'), 'true');
  await tiles.nth(2).press('ArrowLeft');
  assert.equal(await tiles.nth(1).getAttribute('aria-pressed'), 'true');
  assert.match(await tiles.nth(1).textContent(), /Frame 12.*00:01.000.*Blocked/);
  const facts = dialog.locator('#sheet-facts');
  assert.match(await facts.textContent(), /Shotclose/);
  assert.match(await facts.textContent(), /Blocked byscreen/);
  const rgba = await tiles.evaluateAll(buttons => buttons.map(button => {
    const { width, height } = button.querySelector('canvas');
    const context = button.querySelector('canvas').getContext('2d');
    return [...context.getImageData(width / 2, height / 2, 1, 1).data];
  }));
  assert.deepEqual(rgba[0], rgba[2]);
  assert.notDeepEqual(rgba[0], rgba[1]);
  assert.equal(exact.png, openProject(root).inspect('Pass', { subject: 'lead', margin: 0.05, frames: [24, 12, 0] }).png.toString('base64'));
  const downloadReady = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Save PNG' }).click();
  const download = await downloadReady;
  assert.equal(download.suggestedFilename(), 'Pass-sheet.png');
  assert.equal(readFileSync(await download.path()).toString('base64'), exact.png);
  await page.setViewportSize({ width: 320, height: 720 });
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth));
  await dialog.getByRole('button', { name: 'Go to frame 12' }).click();
  await page.getByAltText('Pass, frame 12').waitFor();
  assert.equal(await page.locator('#scrub').inputValue(), '12');
  assert.equal(await page.locator('#preview-time').textContent(), '00:01.000');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'viewport');
  await review();
  await dialog.getByLabel('Review shot', { exact: true }).fill('close');
  const shot = await review(refresh);
  assert.deepEqual(shot.report.range, [12, 24]);
  assert.ok(shot.report.tiles.every(tile => tile.flags.includes('blocked')));
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'open-sheet');
  await page.getByRole('button', { name: 'FILM Title' }).click();
  await page.getByAltText('Title, frame 0').waitFor();
  await review();
  assert.equal(await tiles.count(), 1);
  assert.match(await tiles.first().textContent(), /No 3D camera/);
  writeFileSync(join(root, 'main.rg'), reviewSource.replace('Hello', 'Different'));
  await dialog.getByRole('button', { name: 'Go to frame 0' }).click();
  await page.locator('#view-empty').filter({ hasText: 'RG426' }).waitFor();
  assert.ok(await page.locator('#picture').isHidden());
});

test('Studio suggests hidden keys and explains part visibility in drafts and saved comparisons', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 90_000 * patience,
}, async t => {
  const { root, url } = await reviewSession(t);
  const { page, dialog, tiles, review } = await sheetPage(t, url);
  await page.locator('[role="treeitem"][data-node="lead"]').click();
  await page.getByRole('tab', { name: 'Split' }).click();
  const small = reviewSource.replace('box(0.4m, 0.4m, 0.4m)', 'box(0.04m, 0.04m, 0.04m)');
  await page.locator('#editor').fill(small);
  const requests = [];
  page.on('request', request => {
    const body = request.postDataJSON();
    if (body?.action === 'contact_sheet') requests.push(body.input);
  });
  const draft = await review(() => page.getByRole('button', { name: 'Review draft' }).click());
  assert.equal(draft.report.subject, 'lead');
  const key = dialog.getByLabel('Part key');
  const keys = dialog.locator('#sheet-keys option');
  assert.deepEqual(await keys.evaluateAll(items => items.map(item => item.value)), ['core', 'knob', 'shell']);
  const update = () => dialog.getByRole('button', { name: 'Update' }).click();
  await key.fill('core');
  assert.equal(await tiles.count(), 0);
  const focused = await review(update);
  assert.equal(focused.report.part, 'core');
  assert.equal(requests.length, 2);
  assert.match(await dialog.locator('#sheet-summary').textContent(), /Part core · 6 flagged/);
  assert.equal(requests[1].fingerprint, draft.report.fingerprint);
  await tiles.first().click();
  const details = dialog.locator('#sheet-facts');
  assert.equal(await details.getAttribute('aria-live'), 'polite');
  assert.match(await tiles.first().textContent(), /Too few rays/);
  assert.match(await details.textContent(), /Partcore.*VisibleUnknown.*Clear rays0 of 1.*Blocked bylead\/shell/);
  await dialog.getByRole('button', { name: 'Compare with saved' }).click();
  await dialog.getByRole('slider', { name: 'Saved portion' }).waitFor();
  assert.equal(requests[2].part, 'core');
  assert.equal(requests[2].draft, undefined);
  assert.deepEqual(requests[2].frames, focused.report.tiles.map(tile => tile.frame));
  await key.fill('case/absent');
  await review(update);
  assert.match(await tiles.first().textContent(), /Part missing/);
  await dialog.getByLabel('Subject', { exact: true }).fill('');
  assert.equal(await key.inputValue(), '');
  assert.ok(await key.isDisabled());
  assert.equal(await keys.count(), 0);
  assert.equal(await tiles.count(), 0);
  assert.equal(requests.length, 4);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), reviewSource);
});

test('Studio finds a part across angles and compares a guarded control proposal with the saved mesh', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 90_000 * patience,
}, async t => {
  const { root, url } = await reviewSession(t, true);
  const { page, dialog, tiles, review } = await sheetPage(t, url);
  await page.getByRole('button', { name: 'GLB Prop' }).click();
  await page.getByAltText('Prop, initial view').waitFor();
  const initial = await review();
  assert.deepEqual(initial.report.parts, ['shell', 'core', 'knob']);
  assert.deepEqual(initial.report.unsampledParts, [1]);
  assert.match(await dialog.locator('#sheet-summary').textContent(), /36 triangles · 3 pieces · 2 of 3 parts/);
  const part = dialog.getByLabel('Find part');
  await part.selectOption('core');
  assert.match(await dialog.locator('#sheet-found').textContent(), /Hit in 0 of 6/);
  await part.selectOption('knob');
  assert.match(await tiles.first().textContent(), /FrontNo hit/);
  assert.match(await tiles.nth(3).textContent(), /BackHit/);
  await dialog.getByLabel('Angles').selectOption('all');
  const all = await review(() => dialog.getByRole('button', { name: 'Update' }).click());
  assert.equal(all.report.tiles.length, 8);
  assert.equal(await part.inputValue(), 'knob');
  await page.setViewportSize({ width: 320, height: 720 });
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth));
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Controls' }).click();
  await page.getByRole('spinbutton', { name: 'Span', exact: true }).fill('2');
  await page.getByRole('button', { name: 'Preview change' }).click();
  const control = page.getByRole('dialog', { name: 'Span', exact: true });
  const edited = await review(() => control.getByRole('button', { name: 'Contact sheet' }).click());
  assert.notEqual(edited.png, initial.png);
  assert.equal(edited.report.bounds[0][1] - edited.report.bounds[0][0], 2);
  assert.equal(edited.report.draft.applied, false);
  const pixels = () => tiles.first().locator('canvas').evaluate(canvas => canvas.toDataURL());
  const proposed = await pixels();
  await dialog.getByRole('button', { name: 'Compare with saved' }).click();
  const split = dialog.getByRole('slider', { name: 'Saved portion' });
  await split.waitFor();
  assert.match(await dialog.locator('#sheet-compared').textContent(), /^[1-6] of 6 pictures changed$/);
  await split.press('Home');
  assert.equal(await pixels(), proposed);
  await split.press('End');
  const original = await pixels();
  assert.notEqual(original, proposed);
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth));
  const source = dialog.locator('#sheet-revision');
  const saved = await review(() => source.selectOption('saved'));
  assert.equal(saved.png, initial.png);
  assert.equal(await pixels(), original);
  assert.ok(await split.isHidden());
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), reviewSource);
  await page.keyboard.press('Escape');
  await control.getByRole('button', { name: 'Apply edit' }).click();
  await page.locator('#status').getByText('Control edit applied').waitFor();
  const confirmed = await review();
  assert.equal(confirmed.png, edited.png);
  assert.equal(confirmed.report.fingerprint, edited.report.fingerprint);
  assert.match(await page.locator('#editor').inputValue(), /control\(2m/);
});

test('Studio checks one unsaved buffer, returns to a diagnostic and keeps the read-only monitor on saved frames', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 90_000 * patience,
}, async t => {
  const { root, url } = await reviewSession(t);
  const { page, dialog, tiles, review } = await sheetPage(t, url);
  const editor = page.locator('#editor');
  const open = () => page.getByRole('button', { name: 'Review draft' }).click();
  await page.getByRole('tab', { name: 'Split' }).click();
  await editor.fill(reviewSource.replace('control(1m', 'control(1s'));
  await open();
  await dialog.locator('#sheet-summary.error').waitFor();
  assert.equal(await tiles.count(), 0);
  await dialog.getByRole('button', { name: 'Go to source' }).click();
  assert.ok(await editor.evaluate(e => document.activeElement === e && e.selectionStart < e.selectionEnd));
  const changed = reviewSource.replace('at 12fps', 'at 6fps');
  await editor.fill(changed);
  const draft = await review(open);
  assert.equal(draft.report.frames, 18);
  assert.equal(draft.report.draft.applied, false);
  assert.equal(await page.locator('#sheet-jump').isVisible(), false);
  assert.ok(await page.locator('#sheet-apply').isHidden());
  assert.match(await dialog.locator('#sheet-source').textContent(), /Draft · main.rg/);
  const comparing = page.waitForRequest(request => request.postDataJSON()?.action === 'contact_sheet');
  await dialog.getByRole('button', { name: 'Compare with saved' }).click();
  const compared = (await comparing).postDataJSON().input;
  assert.deepEqual(compared.frames, draft.report.tiles.map(t => t.frame));
  assert.equal(compared.draft, undefined);
  assert.equal(compared.count, undefined);
  await dialog.getByRole('slider', { name: 'Saved portion' }).waitFor();
  await dialog.getByRole('button', { name: 'Keep these frame numbers' }).click();
  const saved = await review(() => dialog.locator('#sheet-revision').selectOption('saved'));
  assert.equal(saved.report.frames, 36);
  assert.deepEqual(saved.report.tiles.map(t => t.frame), draft.report.tiles.map(t => t.frame));
  await tiles.last().click();
  await dialog.getByRole('button', { name: 'Go to frame 17' }).click();
  await page.getByAltText('Pass, frame 17').waitFor();
  assert.equal(await editor.inputValue(), changed);
  assert.ok(await page.locator('#save').isDisabled());
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), reviewSource);
  writeFileSync(join(root, 'main.rg'), reviewSource + '\n// changed on disk\n');
  await open();
  await dialog.locator('#sheet-summary.error').getByText(/RG411/).waitFor();
  assert.equal(await tiles.count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await editor.inputValue(), changed);
});

test('Studio saves the reviewed draft only while its target and imported dependencies still match', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 90_000 * patience,
}, async t => {
  const { root, url } = await reviewSession(t, true);
  const main = join(root, 'main.rg'), paint = join(root, 'paint.rg');
  const original = 'use "paint.rg"\n' + reviewSource.replace('"#ec573c"', 'finish');
  const proposed = original.replace('control(1m', 'control(2m');
  writeFileSync(main, original);
  writeFileSync(paint, 'pub const finish = "#ec573c"\n');
  const { page, dialog, review } = await sheetPage(t, url);
  await page.getByRole('tab', { name: 'Split' }).click();
  const editor = page.locator('#editor');
  await editor.fill(proposed);
  const inspect = () => review(() => page.getByRole('button', { name: 'Review draft' }).click());
  const apply = () => dialog.getByRole('button', { name: 'Apply reviewed draft' }).click();
  const initial = await inspect();
  writeFileSync(paint, 'pub const finish = "#ffee11"\n');
  await apply();
  await page.locator('#status').filter({ hasText: 'RG426' }).waitFor();
  assert.equal(readFileSync(main, 'utf8'), original);
  assert.equal(await editor.inputValue(), proposed);
  const final = await inspect();
  assert.notEqual(final.report.fingerprint, initial.report.fingerprint);
  await apply();
  await page.locator('#status').filter({ hasText: 'Source applied' }).waitFor();
  assert.equal(readFileSync(main, 'utf8'), proposed);
  assert.ok(await page.locator('#draft-sheet').isHidden());
  const saved = await review();
  assert.equal(saved.report.fingerprint, final.report.fingerprint);
  assert.equal(saved.png, final.png);
});

test('works through editing, capture and event-frame preview in the browser', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 60_000 * patience,
}, async t => {
  const { root, url, data } = await workspace(t, { allowJobs: true, allowWrite: true });
  const { chromium } = await import('playwright');
  const launching = performance.now();
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  const launched = Math.round(performance.now() - launching);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1040 } });
  page.setDefaultTimeout(8_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('status of 400')) errors.push(message.text()); });
  // The first load on a cold host has exceeded 8 s on Windows CI. It gets a longer limit,
  // and any slow load prints where the time went so the cause can be found.
  const loading = performance.now();
  const finished = [];
  const record = request => finished.push(`${Math.round(performance.now() - loading)} ms ${new URL(request.url()).pathname}`);
  page.on('requestfinished', record);
  try {
    await page.goto(url.href, { timeout: 30_000 });
  } finally {
    page.off('requestfinished', record);
    const loaded = Math.round(performance.now() - loading);
    if (loaded > 8_000) t.diagnostic(`Slow Studio load: browser launch ${launched} ms, page load ${loaded} ms; ${finished.join(', ')}`);
  }
  await page.getByAltText('KineticSignal, frame 0').waitFor();
  const monitor = page.getByRole('region', { name: 'Picture monitor' });
  const focus = page.getByRole('button', { name: 'Focus monitor' });
  const width = (await monitor.boundingBox()).width;
  await monitor.focus();
  await page.keyboard.press('f');
  assert.equal(await focus.getAttribute('aria-pressed'), 'true');
  assert.ok(await page.getByRole('complementary', { name: 'Project navigator' }).isHidden());
  assert.ok((await monitor.boundingBox()).width > width);
  await focus.click();
  assert.equal(await focus.getAttribute('aria-pressed'), 'false');
  await page.locator('#track').getByRole('button', { name: 'KINETIC SIGNAL' }).click();
  await page.getByAltText('KineticSignal, frame 90').waitFor();
  assert.match(await page.locator('#target-inspector').textContent(), /orthographic/);

  await page.keyboard.press('ControlOrMeta+k');
  const quickOpen = page.getByRole('dialog', { name: 'Quick open' });
  const search = quickOpen.getByRole('combobox');
  await search.fill('nothing matches');
  await quickOpen.getByText('No matching outputs or files.').waitFor();
  await search.fill('signal film');
  await search.press('ArrowDown');
  assert.equal(await quickOpen.getByRole('option', { selected: true }).innerText(), 'Signal Broadcast\nFILM');
  await search.press('Enter');
  await quickOpen.waitFor({ state: 'hidden' });
  await page.getByAltText('SignalBroadcast, frame 0').waitFor();
  const previousCut = page.getByRole('button', { name: 'Previous cut' });
  const nextCut = page.getByRole('button', { name: 'Next cut' });
  assert.equal(await page.locator('#cut-index').textContent(), 'Clip 1 / 2');
  assert.ok(await previousCut.isDisabled());
  await page.getByLabel('Zoom').selectOption('2');
  await nextCut.click();
  await page.getByAltText('SignalBroadcast, frame 90').waitFor();
  assert.equal(await page.locator('#cut-name').textContent(), 'Orthographic');
  assert.ok(await nextCut.isDisabled());
  assert.ok(await page.locator('#timeline-scroll').evaluate(element => element.scrollLeft > 0));
  await monitor.focus();
  await page.keyboard.press('[');
  await page.getByAltText('SignalBroadcast, frame 0').waitFor();
  await page.getByRole('button', { name: 'Collapse timeline' }).click();
  await page.locator('#timeline-body').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Expand timeline' }).click();
  await page.locator('#timeline-body').waitFor({ state: 'visible' });
  assert.equal(await page.getByLabel('Zoom').inputValue(), '2');
  await page.getByLabel('Zoom').selectOption('1');
  await page.getByRole('button', { name: 'Quick open' }).click();
  await search.press('Escape');
  assert.ok(await page.getByRole('button', { name: 'Quick open' }).evaluate(button => button === document.activeElement));
  await page.locator('#overlay-tracks').getByRole('button', { name: 'Dissolve' }).click();
  await page.getByAltText('SignalBroadcast, frame 75').waitFor();
  await page.getByRole('button', { name: 'Safe area guides' }).click();
  await page.locator('#guides-layer').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Safe area guides' }).click();
  await page.getByLabel('Zoom').selectOption('2');
  assert.ok(await page.locator('#timeline-scroll').evaluate(element => element.scrollWidth > element.clientWidth * 1.9));
  await page.getByLabel('Zoom').selectOption('1');
  await page.getByRole('region', { name: 'Picture monitor' }).focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await page.getByAltText('SignalBroadcast, frame 65').waitFor();
  await page.getByLabel('Frame', { exact: true }).fill('36');
  await page.getByLabel('Frame', { exact: true }).press('Tab');
  await page.getByAltText('SignalBroadcast, frame 36').waitFor();
  await page.locator('#track .clip-thumb').first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('#track .clip-thumb').length === 8);
  const alignment = await page.locator('#track button').evaluateAll(([first, second]) => {
    const cut = second.getBoundingClientRect().left;
    const track = first.parentElement.getBoundingClientRect();
    return Math.abs((cut - track.left) / track.width - 3 / 5.5);
  });
  assert.ok(alignment < 0.001);
  if (process.env.RIFFGLASS_STUDIO_SCREENSHOT) {
    await page.locator('#picture').evaluate(image => image.decode());
    await page.locator('#track .clip-thumb').evaluateAll(images => Promise.all(images.map(image => image.decode())));
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: process.env.RIFFGLASS_STUDIO_SCREENSHOT });
  }

  const previewTab = page.getByRole('tab', { name: 'Preview' });
  await previewTab.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'Source' }).getAttribute('aria-selected'), 'true');
  await page.locator('#source-highlight .syntax-keyword').first().waitFor();
  if (process.env.RIFFGLASS_STUDIO_SOURCE_SCREENSHOT) {
    await page.getByRole('tab', { name: 'Bindings' }).click();
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: process.env.RIFFGLASS_STUDIO_SOURCE_SCREENSHOT });
  }
  const original = readFileSync(join(root, 'main.rg'), 'utf8');
  const editor = page.getByRole('textbox', { name: 'Riffglass source' });
  const splitTab = page.getByRole('tab', { name: 'Split' });
  await splitTab.click();
  const split = page.getByRole('tabpanel', { name: 'Split' });
  await split.getByAltText('SignalBroadcast, frame 36').waitFor();
  await split.getByRole('textbox', { name: 'Riffglass source' }).waitFor();
  const [pictureBox, editorBox] = await Promise.all([monitor.boundingBox(), editor.boundingBox()]);
  assert.ok(pictureBox.x + pictureBox.width <= editorBox.x, 'Split places the editor beside the monitor on desktop');
  const divider = split.getByRole('separator', { name: 'Resize picture and source' });
  await divider.press('ArrowRight');
  assert.equal(await divider.getAttribute('aria-valuenow'), '58');
  assert.ok((await monitor.boundingBox()).width > pictureBox.width);
  const splitBox = await split.boundingBox();
  const dividerBox = await divider.boundingBox();
  const dividerY = dividerBox.y + dividerBox.height / 2;
  await page.mouse.move(dividerBox.x + dividerBox.width / 2, dividerY);
  await page.mouse.down();
  await page.mouse.move(splitBox.x + splitBox.width * 0.53, dividerY);
  await page.mouse.up();
  await page.mouse.move(0, 0);
  assert.equal(await divider.getAttribute('aria-valuenow'), '53');
  if (process.env.RIFFGLASS_STUDIO_SPLIT_SCREENSHOT) {
    await page.locator('#picture').evaluate(image => image.decode());
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: process.env.RIFFGLASS_STUDIO_SPLIT_SCREENSHOT });
  }
  await editor.fill(original.replace('5.3m', '5.3s'));
  await page.locator('#check').click();
  await page.locator('#status').getByText('RG204', { exact: false }).waitFor();
  let sourceReads = 0;
  const countSourceReads = request => {
    if (request.method() === 'POST' && request.postDataJSON()?.action === 'source') sourceReads++;
  };
  page.on('request', countSourceReads);
  await page.getByRole('button', { name: 'Go to source' }).click();
  assert.equal(await splitTab.getAttribute('aria-selected'), 'true');
  assert.ok(await monitor.isVisible());
  assert.equal(await editor.evaluate(element => element.value.slice(element.selectionStart, element.selectionEnd)), '5.3s');
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), original);
  const edited = original.replace('5.3m', '5m');
  await page.keyboard.insertText('5m');
  assert.ok(await editor.evaluate((element, text) => element.value === text, edited));
  page.off('request', countSourceReads);
  assert.equal(sourceReads, 0, 'Jumping within the draft does not reload its text');
  // Hold the file on reload to prove a fast click can't expose or overwrite a
  // blank editor before its actual source and recovered draft are available.
  const requested = Promise.withResolvers(), resumeSource = Promise.withResolvers();
  t.after(() => resumeSource.resolve());
  const deferSource = async route => {
    if (route.request().postDataJSON()?.action === 'source') {
      requested.resolve();
      await resumeSource.promise;
    }
    await route.continue();
  };
  await page.route('**/api', deferSource);
  await page.reload();
  await requested.promise;
  const sourceTab = page.getByRole('tab', { name: 'Source' });
  assert.ok(await sourceTab.isDisabled() && await splitTab.isDisabled());
  await previewTab.press('ArrowRight');
  assert.equal(await previewTab.getAttribute('aria-selected'), 'true');
  resumeSource.resolve();
  await sourceTab.click();
  await page.unroute('**/api', deferSource);
  assert.ok(await editor.evaluate((element, text) => element.value === text, edited), 'The corrected draft survived reload');
  await splitTab.click();
  await page.locator('#targets').getByRole('button', { name: 'FILM SignalBroadcast' }).click();
  await page.getByAltText('SignalBroadcast, frame 0').waitFor();
  await page.getByLabel('Frame', { exact: true }).fill('120');
  await page.getByLabel('Frame', { exact: true }).press('Tab');
  const appliedFrame = split.getByAltText('SignalBroadcast, frame 120');
  await appliedFrame.evaluate(image => image.decode());
  const beforeApply = await appliedFrame.screenshot();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.locator('#status').getByText('Source applied').waitFor();
  assert.equal(await splitTab.getAttribute('aria-selected'), 'true');
  await appliedFrame.evaluate(image => image.decode());
  assert.notDeepEqual(await appliedFrame.screenshot(), beforeApply, 'Applying a camera edit refreshes the picture at the same frame');
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), edited);

  await page.getByRole('tab', { name: 'Preview' }).click();
  await page.locator('#targets').getByRole('button', { name: 'FILM SignalBroadcast' }).click();
  await page.getByAltText('SignalBroadcast, frame 0').waitFor();
  await page.getByLabel('Frame', { exact: true }).fill('120');
  await page.getByLabel('Frame', { exact: true }).press('Tab');
  await page.getByAltText('SignalBroadcast, frame 120').waitFor();
  await page.getByRole('tab', { name: 'Controls' }).click();
  const height = page.getByLabel('Orthographic height', { exact: true });
  await height.fill('6.4');
  await page.getByRole('button', { name: 'Preview change' }).click();
  const review = page.getByRole('dialog', { name: 'Orthographic height' });
  await review.waitFor();
  await review.getByAltText('Proposed Signal Broadcast preview').evaluate(image => image.decode());
  assert.match(await review.getByLabel('Proposed source').textContent(), /control\(6\.4m/);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), edited);
  if (process.env.RIFFGLASS_STUDIO_CONTROLS_SCREENSHOT) {
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: process.env.RIFFGLASS_STUDIO_CONTROLS_SCREENSHOT });
  }
  await page.setViewportSize({ width: 393, height: 852 });
  assert.ok(await review.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
  if (process.env.RIFFGLASS_STUDIO_CONTROLS_MOBILE_SCREENSHOT) {
    await review.screenshot({ path: process.env.RIFFGLASS_STUDIO_CONTROLS_MOBILE_SCREENSHOT });
  }
  await page.setViewportSize({ width: 1440, height: 1040 });
  await review.getByRole('button', { name: 'Apply edit' }).click();
  await page.locator('#status').getByText('Control edit applied').waitFor();
  const adjusted = edited.replace('5m, min', '6.4m, min');
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), adjusted);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.locator('#status').getByText('Control edit undone').waitFor();
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), edited);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await page.locator('#status').getByText('Control edit redone').waitFor();
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), adjusted);

  await page.locator('#targets').getByRole('button', { name: 'GAME DockingBay' }).click();
  await page.getByText('Game target checked').waitFor();
  await page.getByAltText('DockingBay, initial view').waitFor();
  const format = page.getByLabel('Take format');
  assert.equal(await format.inputValue(), 'auto');
  await format.selectOption('compact');
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.locator('#jobs').getByText('succeeded').waitFor();
  assert.equal(JSON.parse(readFileSync(join(root, 'takes/final.take'))).format, 'riffglass.stage-take/3');
  // A trace of the same script lists what each tick changed, without a job.
  await page.getByRole('button', { name: 'Trace', exact: true }).click();
  const traceDialog = page.getByRole('dialog', { name: 'Trace of DockingBay' });
  await traceDialog.waitFor();
  assert.match(await traceDialog.locator('#trace-range').textContent(), /^ticks 1 to \d+ of \d+$/);
  assert.match(await traceDialog.locator('#trace-ticks').textContent(), /Tick \d+keys \w+[^]*→/);
  assert.match(await traceDialog.locator('#trace-timing').textContent(), /^Step time here, not in a browser: median \d/);
  if (process.env.RIFFGLASS_STUDIO_TRACE_SCREENSHOT) await page.screenshot({ path: process.env.RIFFGLASS_STUDIO_TRACE_SCREENSHOT });
  await traceDialog.getByRole('button', { name: 'Close trace' }).click();
  await page.locator('#targets').getByRole('button', { name: 'FILM DockReview' }).click();
  await page.getByAltText('DockReview, frame 0').waitFor();
  await page.locator('#waveform').waitFor({ state: 'visible' });
  await page.getByLabel('Frame', { exact: true }).fill('12');
  await page.getByLabel('Frame', { exact: true }).press('Tab');
  await page.getByAltText('DockReview, frame 12').waitFor();
  assert.equal(await page.locator('#preview-time').textContent(), '00:00.500');
  if (process.env.RIFFGLASS_STUDIO_AUDIO_SCREENSHOT) {
    await page.locator('#picture').evaluate(image => image.decode());
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: process.env.RIFFGLASS_STUDIO_AUDIO_SCREENSHOT });
  }
  const delivery = page.getByLabel('Delivery');
  const sampling = page.getByLabel('Sampling');
  await delivery.selectOption('1080p-portrait');
  await sampling.selectOption('both');
  await page.locator('#render-estimate').getByText('1080 × 1920 · 30 fr · 120 samples').waitFor();
  await delivery.selectOption('4k');
  assert.equal(await sampling.inputValue(), 'motion');
  await page.locator('#render-estimate').getByText('3840 × 2160 · 30 fr · 120 samples').waitFor();
  await sampling.selectOption('thirty-two');
  await page.locator('#render-estimate').getByText('3840 × 2160 · 30 fr · 960 samples').waitFor();
  await page.setViewportSize({ width: 393, height: 852 });
  assert.ok(await page.locator('#render-field').evaluate(element => element.scrollWidth <= element.clientWidth));
  await delivery.selectOption('stems');
  await page.locator('#render-estimate').getByText('2 WAV tracks · 48 kHz').waitFor();
  assert.equal(await sampling.isVisible(), false);
  await page.getByRole('button', { name: 'Render', exact: true }).click();
  await page.locator('#jobs').getByText('build/film/dock-review.mix.wav', { exact: true }).waitFor();
  assert.equal(readFileSync(join(root, 'build/film/dock-review.mix.wav')).readUInt32LE(40), 240_000);
  const stem = page.locator('#jobs').getByText(/^build\/film\/dock-review\.mix\.stems\/[a-f0-9]+\/effects\.wav$/);
  await stem.waitFor();
  assert.deepEqual(readFileSync(join(root, await stem.textContent())), readFileSync(join(root, 'build/film/dock-review.mix.wav')));
  // The job says how loud the sound is; with a level chosen, the next delivery is brought to it.
  const loud = page.locator('#jobs').getByText(/^Sound -\d+\.\d LUFS, peak -\d+\.\d dBFS$/);
  await loud.first().waitFor();
  await page.getByLabel('Sound level').selectOption('-23');
  await page.getByRole('button', { name: 'Render', exact: true }).click();
  const levelled = page.locator('#jobs').getByText(/^Sound -\d+\.\d LUFS, peak -\d+\.\d dBFS \((raised|lowered) \d+\.\d dB/);
  await levelled.waitFor();
  await page.getByLabel('Sound level').selectOption('');
  await page.getByRole('tab', { name: 'Bindings' }).click();
  await page.locator('#source-bindings').getByRole('button', { name: 'DockReview video' }).click();
  await page.locator('#source').waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('tab', { name: 'Source' }).getAttribute('aria-selected'), 'true');
  assert.match(await editor.evaluate(element => element.value.slice(element.selectionStart, element.selectionEnd)), /video/);
  await page.getByRole('tab', { name: 'Preview' }).click();
  await page.setViewportSize({ width: 393, height: 852 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.waitForFunction(() => {
    const marks = document.querySelectorAll('#track-scale .ruler-mark:not(.minor)');
    const labels = Array.from(marks, label => label.getBoundingClientRect());
    return labels.length > 1 && labels.slice(1).every((next, index) => next.left >= labels[index].right);
  });
  if (process.env.RIFFGLASS_STUDIO_MOBILE_SCREENSHOT) {
    await page.screenshot({ path: process.env.RIFFGLASS_STUDIO_MOBILE_SCREENSHOT, fullPage: true });
  }
  await splitTab.click();
  const [mobilePicture, mobileEditor] = await Promise.all([monitor.boundingBox(), editor.boundingBox()]);
  assert.ok(await divider.isHidden());
  assert.ok(mobilePicture.y + mobilePicture.height <= mobileEditor.y, 'Split stacks the editor below the monitor on phones');
  await page.setViewportSize({ width: 320, height: 720 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.locator('#targets').getByRole('button', { name: 'FILM SignalScope' }).click();
  await page.getByAltText('SignalScope, frame 0').waitFor();
  await page.locator('#target-inspector').getByText('Ellipse', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Controls' }).click();
  const feather = page.getByLabel('Scope feather', { exact: true });
  await feather.fill('0.1');
  await page.locator('.control-form').filter({ has: feather }).getByRole('button', { name: 'Preview change' }).click();
  await page.getByRole('dialog', { name: 'Scope feather' }).getByAltText('Proposed Signal Scope preview').evaluate(image => image.decode());
  await page.keyboard.press('Escape');
  const earlier = projectJobs(root);
  earlier.start({ kind: 'render', target: 'SignalScope', pngOnly: true, size: '1280x720', temporal: 4 });
  const queued = earlier.start({ kind: 'render', target: 'SignalScope', frame: 44, size: '128x72' });
  assert.equal(queued.status, 'queued');
  await earlier.close();
  assert.equal((await data('job_status', { id: queued.id })).status, 'interrupted');
  await page.getByRole('tab', { name: 'Jobs' }).click();
  const resume = page.locator(`#jobs [data-job-action="resume:${queued.id}"]`);
  await resume.click();
  await page.locator('#jobs').getByText(/frame-000044\.png$/).waitFor();
  const { jobs } = await data('job_list', { limit: 8 });
  assert.equal(jobs.find(job => job.retryOf === queued.id).status, 'succeeded');
  assert.deepEqual(errors, []);
});

test('serves authenticated sample windows that join to the exact export mix', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1',
}, async t => {
  const { root, request, data } = await workspace(t);
  const project = loadProject(root);
  capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const target = 'DockReview';
  const inspection = await data('inspect', { target });
  assert.deepEqual(inspection.playbackAudio, { rate: 48_000, samples: 60_000 });
  const requestBlock = { target, fingerprint: inspection.fingerprint, start: 0, count: 24_000 };
  assert.equal((await request('audio_preview', requestBlock, { authorized: false })).status, 403);
  assert.equal((await request('audio_preview', requestBlock, { origin: 'https://unrelated.example' })).status, 403);
  assert.equal((await request('audio_preview', { ...requestBlock, count: 96_001 })).status, 400);
  assert.equal((await request('audio_preview', { ...requestBlock, start: 60_000 })).status, 400);
  const first = await request('audio_preview', requestBlock);
  const second = await request('audio_preview', { ...requestBlock, start: 24_000, count: 96_000 });
  assert.equal(first.headers.get('content-type'), 'audio/wav');
  assert.equal(first.headers.get('x-riffglass-sample-end'), '24000');
  assert.equal(second.headers.get('x-riffglass-sample-start'), '24000');
  assert.equal(second.headers.get('x-riffglass-sample-end'), '60000');
  const pieces = await Promise.all([first, second].map(async response => Buffer.from(await response.arrayBuffer()).subarray(44)));
  const mix = mixWav(core.timeline(project.plan(project.target(target)).value)).subarray(44);
  assert.deepEqual(Buffer.concat(pieces), mix);
  for (const frame of [1, 12, 53999]) {
    const start = samplesAtFrame(frame, '30000/1001', 48_000);
    assert.equal(frameAtSample(start, '30000/1001', 48_000), frame);
    assert.equal(frameAtSample(start - 1, '30000/1001', 48_000), frame - 1);
  }
  const source = join(root, 'main.rg');
  writeFileSync(source, readFileSync(source, 'utf8').replace('MODULE DOCKED', 'ARRIVAL'));
  const checks = await Promise.all([
    request('audio_preview', requestBlock),
    request('preview', { target, frame: 12, fingerprint: inspection.fingerprint }),
    request('waveform', { target, fingerprint: inspection.fingerprint }),
  ]);
  for (const response of checks) {
    assert.equal(response.status, 400);
    assert.equal((await response.json()).diagnostic.code, 'RG426');
  }
});

test('keeps the picture on the audio clock across a delayed block and stops sound on a target switch', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 30_000 * patience,
}, async t => {
  const { root, url } = await workspace(t);
  capture(loadProject(root), 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  appendFileSync(join(root, 'main.rg'), `
video ListeningCut {
  let beat = docking.window(250ms, 1750ms)
  sequence [beat, beat, beat, beat, beat]
}
export ListeningCut to "film/listening.mp4" at 24fps
`);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(12_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    const stop = AudioBufferSourceNode.prototype.stop;
    const connect = AudioBufferSourceNode.prototype.connect;
    window.playback = { sources: [], gains: [], stopped: 0 };
    AudioBufferSourceNode.prototype.connect = function (destination, ...args) {
      window.playback.gains.push(destination.gain);
      return connect.call(this, destination, ...args);
    };
    AudioBufferSourceNode.prototype.start = function (when) {
      window.playback.sources.push({ when, length: this.buffer.length, rate: this.buffer.sampleRate });
      return start.call(this, when);
    };
    AudioBufferSourceNode.prototype.stop = function (...args) {
      window.playback.stopped++;
      return stop.apply(this, args);
    };
  });
  const blocked = Promise.withResolvers();
  const calls = [];
  await page.route('**/api', async route => {
    const payload = route.request().postDataJSON();
    if (payload.action === 'audio_preview') {
      calls.push(payload.input.start);
      if (payload.input.start === 120_000) await blocked.promise;
    }
    await route.continue();
  });
  try {
    await page.goto(url.href);
    await page.getByRole('button', { name: 'FILM ListeningCut' }).click();
    await page.getByAltText('ListeningCut, frame 0').waitFor();
    const field = page.getByLabel('Frame', { exact: true });
    await field.fill('12');
    await field.press('Tab');
    await page.getByAltText('ListeningCut, frame 12').waitFor();
    const mute = page.getByRole('button', { name: 'Mute' });
    assert.ok(await mute.isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => window.playback.sources.length === 1);
    await mute.focus();
    await page.keyboard.press('Space');
    assert.equal(await mute.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => window.playback.gains[0].value), 0);
    await page.waitForFunction(() => document.querySelector('#play-label').textContent === 'Buffering' &&
      document.querySelector('#frame').value === '59');
    assert.deepEqual(calls.slice(0, 2), [24_000, 120_000]);
    blocked.resolve();
    await page.waitForFunction(() => window.playback.sources.length >= 2 && Number(document.querySelector('#frame').value) >= 60);
    const [first, second] = await page.evaluate(() => window.playback.sources);
    assert.equal(first.rate, 48_000);
    assert.equal(first.length, 96_000);
    assert.ok(second.when > first.when + 2);
    // Typing over the frame number a while after selecting it: taking the field stops playback, so the number
    // typed replaces the selection and is not added to a newer frame number.
    await field.focus();
    await field.evaluate(input => input.select());
    await page.waitForTimeout(250);
    await page.keyboard.insertText('27');
    await field.press('Tab');
    await page.getByAltText('ListeningCut, frame 27').waitFor();
    const stopped = await page.evaluate(() => window.playback.stopped);
    assert.ok(stopped >= 1);
    const previouslyStarted = await page.evaluate(() => window.playback.sources.length);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(previous => window.playback.sources.length > previous, previouslyStarted);
    assert.ok(calls.includes(54_000));
    await page.getByRole('button', { name: 'FILM KineticSignal' }).click();
    await page.getByAltText('KineticSignal, frame 0').waitFor();
    assert.equal(await mute.isVisible(), false);
    assert.ok(await page.evaluate(previous => window.playback.stopped > previous, stopped));
    assert.deepEqual(errors, []);
  } finally { blocked.resolve(); }
});

test('the Library shows every output with its picture, filters by kind and opens the one chosen', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 90_000 * patience,
}, async t => {
  const { root, url } = await workspace(t);
  appendFileSync(join(root, 'main.rg'), '\nconst LatticeModel = Lattice()\nexport LatticeModel to "models/lattice.glb"\n');
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const errors = [];
  for (const viewport of [{ width: 1280, height: 900 }, { width: 360, height: 740 }]) {
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(30_000 * patience);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url.href);
    await page.getByRole('button', { name: 'Library' }).click();
    const cards = page.locator('#library-items button');
    await page.waitForFunction(() => document.querySelectorAll('#library-items button').length === 6);
    // Every card ends as a drawn picture or as the reason there is none.
    await page.waitForFunction(() => [...document.querySelectorAll('#library-items button')].every(card =>
      card.querySelector('img')?.naturalWidth === 320 || (card.querySelector('.thumb') && card.querySelector('.thumb').textContent !== 'Drawing…')));
    const state = await cards.evaluateAll(all => all.map(card => [card.getAttribute('aria-label'), Boolean(card.querySelector('img')), card.querySelector('.thumb')?.textContent ?? '']));
    assert.deepEqual(state.map(([label, drawn]) => [label, drawn]), [
      ['FILM KineticSignal', true], ['GAME DockingBay', true], ['FILM DockReview', false], ['FILM SignalBroadcast', true],
      ['FILM SignalScope', true], ['GLB LatticeModel', true],
    ]);
    assert.match(state[2][2], /take/i, 'a film whose take is not captured yet says so in place of its picture');
    // Pictures of different outputs are different pictures.
    const pictures = await cards.locator('img').evaluateAll(images => images.map(image => {
      const canvas = new OffscreenCanvas(320, 180);
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      let sum = 0;
      context.getImageData(0, 0, 320, 180).data.forEach((value, index) => { sum = (sum * 31 + value + index) % 2147483647; });
      return sum;
    }));
    assert.equal(new Set(pictures).size, 5);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the Library fits the window');
    await page.getByRole('button', { name: 'GLB 1' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#library-items button').length === 1);
    assert.equal(await page.getByRole('button', { name: 'GLB 1' }).getAttribute('aria-pressed'), 'true');
    await cards.first().click();
    await page.waitForFunction(() => !document.querySelector('#library').open);
    await page.waitForFunction(() => document.querySelector('[data-nav][aria-current="true"]')?.getAttribute('aria-label') === 'GLB LatticeModel');
    // Reopening marks the open output and draws nothing again.
    let asked = 0;
    page.on('request', request => { if (request.postData()?.includes('"width":320')) asked++; });
    await page.getByRole('button', { name: 'Library' }).click();
    await page.waitForFunction(() => document.querySelector('#library-items img')?.naturalWidth === 320);
    assert.equal(await page.locator('#library-items button[aria-current="true"]').getAttribute('aria-label'), 'GLB LatticeModel');
    assert.equal(asked, 0);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#library').open);
    await page.close();
  }
  assert.deepEqual(errors, []);
});

test('reports the scene tree with world positions at a frame and shows it in the inspector', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1',
  timeout: 60_000 * patience,
}, async t => {
  const { url, request, data } = await workspace(t);
  const at = frame => data('hierarchy', { target: 'KineticSignal', frame });
  const start = await at(0);
  assert.deepEqual(start.nodes.map(node => [node.id, node.parent, node.kind]), [
    ['grid', null, 'object'], ['pedestal', null, 'object'], ['pivot', null, 'group'], ['rotor', 'pivot', 'object'], ['counter', 'pivot', 'object'],
  ]);
  const node = (tree, id) => tree.nodes.find(node => node.id === id);
  // The pivot starts at 2.28 m turned 330°; a child at the pivot's origin sits where it is, and adds its own turn and scale.
  assert.deepEqual(node(start, 'pivot').position, [0, 2.28, 0]);
  assert.equal(node(start, 'pivot').yaw, 330);
  assert.equal(node(start, 'pivot').keys, 4);
  assert.deepEqual(node(start, 'rotor').position, [0, 2.28, 0]);
  assert.equal(node(start, 'counter').yaw, 60);
  assert.equal(node(start, 'counter').scale, 0.76);
  assert.ok(node(start, 'rotor').pieces > 0);
  // One second in (frame 30 at 30 fps) the second key holds exactly.
  const later = await at(30);
  assert.deepEqual(node(later, 'pivot').position, [0, 2.67, 0]);
  assert.equal(node(later, 'pivot').yaw, 65);
  assert.equal(node(later, 'counter').scale, 0.8664);
  assert.equal((await request('hierarchy', { target: 'KineticSignal', frame: 100000 })).status, 400);
  assert.equal((await request('hierarchy', { target: 'DockingBay', frame: 0 })).status, 400);
  if (!process.env.RIFFGLASS_CHROME) return;
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url.href);
  const tree = page.getByRole('tree', { name: 'Scene objects' });
  await page.waitForFunction(() => document.querySelector('.scene-tree')?.dataset.frame === '0');
  assert.deepEqual(await tree.getByRole('treeitem').evaluateAll(items => items.map(item => [item.dataset.node, item.getAttribute('aria-level')])),
    [['grid', '1'], ['pedestal', '1'], ['pivot', '1'], ['rotor', '2'], ['counter', '2']]);
  const pivot = tree.locator('[data-node="pivot"]');
  assert.equal(await pivot.locator(':scope > .scene-row .scene-where').textContent(), '0, 2.28, 0 m · 330° · 4 keys');
  assert.equal(await tree.locator('[data-node="counter"] .scene-where').textContent(), '0, 2.28, 0 m · 60° · ×0.76');
  // Moving the playhead inside the same clip moves the numbers.
  await page.locator('#frame').fill('30');
  await page.locator('#frame').press('Enter');
  await page.waitForFunction(() => document.querySelector('.scene-tree')?.dataset.frame === '30');
  assert.equal(await pivot.locator(':scope > .scene-row .scene-where').textContent(), '0, 2.67, 0 m · 65° · ×1.14 · 4 keys');
  // The keyboard walks the tree and folds a group; the fold survives a later frame.
  await tree.locator('[data-node="grid"]').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.node), 'pivot');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await pivot.getAttribute('aria-expanded'), 'false');
  assert.equal(await tree.locator('[data-node="rotor"]').isVisible(), false);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.node), 'pivot', 'a folded group is the last row');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.node), 'rotor');
  assert.deepEqual(errors, []);
});

test('graphs a scene object’s keyed motion over the clip and jumps the playhead to a key', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1',
  timeout: 60_000 * patience,
}, async t => {
  const { url, request, data } = await workspace(t);
  const first = await data('motion', { target: 'KineticSignal', frame: 0, node: 'pivot' });
  assert.deepEqual([first.firstFrame, first.lastFrame, first.easing, first.samples.length], [0, 89, 'smooth', 90]);
  assert.deepEqual(first.keys.map(key => [key.time, key.frame, key.position[1], key.yaw]),
    [['0', 0, 2.28, 330], ['1', 30, 2.67, 65], ['2', 60, 2.38, 170], ['3', undefined, 2.28, 270]]);
  // Halfway between the first two keys the smooth easing is at one half: 2.28 + 0.39 / 2, and 330° + 95° / 2 wrapped.
  assert.deepEqual(first.samples[15], { frame: 15, position: [0, 2.475, 0], yaw: 17.5, scale: 1.07 });
  assert.deepEqual(first.samples[30], { frame: 30, position: [0, 2.67, 0], yaw: 65, scale: 1.14 });
  // The second clip shows scene time 0.75 s to 2.75 s from film frame 90: keys at 1 s and 2 s land on frames 97.5 and 127.5, rounded.
  const second = await data('motion', { target: 'KineticSignal', frame: 100, node: 'pivot' });
  assert.deepEqual([second.firstFrame, second.lastFrame], [90, 149]);
  assert.deepEqual(second.keys.map(key => key.frame), [undefined, 98, 128, undefined]);
  assert.equal((await request('motion', { target: 'KineticSignal', frame: 0, node: 'nobody' })).status, 400);
  if (!process.env.RIFFGLASS_CHROME) return;
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Let the user choose a graph before the first picture arrives. The
  // completed preview must not tear down the inspector or lose its focus.
  const blocked = Promise.withResolvers();
  t.after(() => blocked.resolve());
  let motionReads = 0;
  await page.route('**/api', async route => {
    const { action } = route.request().postDataJSON();
    if (action === 'preview') await blocked.promise;
    if (action === 'motion') motionReads++;
    await route.continue();
  });
  await page.goto(url.href);
  const tree = page.getByRole('tree', { name: 'Scene objects' });
  await tree.locator('[data-node="grid"] > .scene-row').click();
  assert.equal(await page.locator('.motion').textContent(), 'grid has no keys: it stays where it is placed.');
  await tree.locator('[data-node="pivot"] > .scene-row').click();
  const graph = page.getByRole('img', { name: /^pivot over this clip/ });
  // The turn passes 360° between frames 11 and 12: 330° + 95° × smooth(11/30) = 358.95°, and smooth(12/30) gives 363.44° = 3.44°.
  assert.equal(await graph.getAttribute('aria-label'), 'pivot over this clip: Y 2.28 to 2.67 m; Turn 3.44 to 358.95 °; Scale 1 to 1.14');
  const original = await graph.elementHandle();
  blocked.resolve();
  await page.locator('#picture').waitFor({ state: 'visible' });
  assert.equal(await original.evaluate(svg => svg.isConnected), true);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.node), 'pivot');
  assert.equal(motionReads, 1);
  assert.equal(await graph.locator('path').count(), 3);
  assert.equal(await page.locator('.motion').getByText('1 of 4 keys fall outside this clip.').count(), 1);
  assert.equal(await page.locator('.motion-now').first().textContent(), '2.28 m');
  await page.getByRole('button', { name: 'Go to key 2 of pivot, frame 30' }).click();
  await page.waitForFunction(() => document.querySelector('.scene-tree')?.dataset.frame === '30');
  assert.equal(await page.locator('#frame').inputValue(), '30');
  assert.equal(await page.locator('.motion-now').first().textContent(), '2.67 m');
  const left = await page.evaluate(() => parseFloat(document.querySelector('.motion-playhead').style.insetInlineStart));
  assert.ok(Math.abs(left - 30 / 89 * 100) < 0.01, `playhead at ${left}%`);
  // The next clip keeps the chosen object and draws its motion there.
  await page.locator('#frame').fill('100');
  await page.locator('#frame').press('Enter');
  await page.getByRole('button', { name: 'Go to key 2 of pivot, frame 98' }).waitFor();
  assert.equal(await tree.locator('[data-node="pivot"]').getAttribute('aria-selected'), 'true');
  assert.deepEqual(errors, []);
});

test('offers checked replacements for a misspelled name and applies one to the draft', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1',
  timeout: 60_000 * patience,
}, async t => {
  const { root, url, data } = await workspace(t, { allowWrite: true });
  assert.deepEqual(await data('fixes'), { fixes: [] });
  const saved = readFileSync(join(root, 'main.rg'), 'utf8');
  // `pedestl` is one letter from the constant `pedestal`; `bax` is one letter from the builtins `box` and `max`.
  const broken = saved.replace('object3d("pedestal", pedestal,', 'object3d("pedestal", pedestl,');
  assert.notEqual(broken, saved);
  const typo = await data('fixes', { draft: { path: 'main.rg', text: broken } });
  assert.equal(typo.diagnostic.code, 'RG205');
  assert.deepEqual(typo.fixes.map(({ title, remaining }) => [title, remaining]), [['Replace pedestl with pedestal', undefined]]);
  const { line, column, length, replacement } = typo.fixes[0];
  const lines = broken.split('\n');
  assert.equal(lines[line - 1].slice(column - 1, column - 1 + length), 'pedestl');
  lines[line - 1] = lines[line - 1].slice(0, column - 1) + replacement + lines[line - 1].slice(column - 1 + length);
  assert.equal(lines.join('\n'), saved);
  const builtin = await data('fixes', { draft: { path: 'main.rg', text: saved.replace('box(8m, 0.96m, 6m)', 'bax(8m, 0.96m, 6m)') } });
  // `max` clears the unknown name but leaves a type error, so it is listed second and says what remains.
  assert.deepEqual(builtin.fixes.map(fix => [fix.title, fix.remaining?.code.startsWith('RG')]), [['Replace bax with box', undefined], ['Replace bax with max', true]]);
  assert.notEqual(builtin.fixes[1].remaining.code, 'RG205');
  // A name with nothing one edit away gets no offer, and another kind of error gets none.
  assert.deepEqual((await data('fixes', { draft: { path: 'main.rg', text: saved.replace('pedestal,', 'plinthish,') } })).fixes, []);
  assert.deepEqual((await data('fixes', { draft: { path: 'main.rg', text: saved + '\nconst wrong: Length = "text"\n' } })).fixes, []);
  if (!process.env.RIFFGLASS_CHROME) return;
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url.href);
  await page.getByRole('tab', { name: 'Source' }).click();
  const editor = page.locator('#editor');
  await editor.fill(broken);
  await page.locator('#check').click();
  await page.getByText('RG205 · Unknown name pedestl.').waitFor();
  const fix = page.getByRole('group', { name: 'Quick fixes' }).getByRole('button', { name: 'Replace pedestl with pedestal' });
  await fix.click();
  await page.getByText('Draft passed compilation').waitFor();
  assert.equal(await editor.inputValue(), saved);
  assert.equal(await page.getByRole('group', { name: 'Quick fixes' }).isVisible(), false);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), saved, 'a fix edits the draft, not the file');

  // A fix that adds text rather than replacing a word: a missing unit, then a missing argument.
  for (const [from, to, problem, title] of [
    ['box(8m, 0.96m, 6m)', 'box(8, 0.96m, 6m)', 'RG204 · Expected Length, found Int.', 'Write 8 as 8m'],
    ['box(8m, 0.96m, 6m)', 'box(8m, 0.96m)', 'RG206 · Missing argument depth.', 'Add depth = 1m'],
  ]) {
    const draft = saved.replace(from, to);
    assert.notEqual(draft, saved);
    await editor.fill(draft);
    await page.locator('#check').click();
    await page.getByText(problem).waitFor();
    await page.getByRole('group', { name: 'Quick fixes' }).getByRole('button', { name: title }).click();
    await page.getByText('Draft passed compilation').waitFor();
    assert.equal(await editor.inputValue(), title.startsWith('Write') ? saved : saved.replace(from, 'box(8m, 0.96m, depth = 1m)'));
  }

  // A draft that compiles but declares names nothing uses: the bar names the first, goes to it, and removes it.
  const spare = saved + '\nconst orphan: Length = 2m\nconst other: Length = 3m\n';
  const unused = await data('fixes', { draft: { path: 'main.rg', text: spare } });
  assert.deepEqual(unused.warnings.map(({ code, name, fix }) => [code, name, fix?.title]), [['RG801', 'orphan', 'Remove orphan'], ['RG801', 'other', 'Remove other']]);
  await editor.fill(spare);
  await page.locator('#check').click();
  await page.getByText('Draft passed compilation · RG801 The constant orphan is never used. (and 1 more)').waitFor();
  await page.getByRole('button', { name: 'Go to source' }).click();
  assert.equal(await editor.evaluate(area => area.value.slice(area.selectionStart).startsWith('orphan')), true);
  await page.getByRole('group', { name: 'Quick fixes' }).getByRole('button', { name: 'Remove orphan' }).click();
  await page.getByText('Draft passed compilation · RG801 The constant other is never used.', { exact: true }).waitFor();
  await page.getByRole('group', { name: 'Quick fixes' }).getByRole('button', { name: 'Remove other' }).click();
  await page.getByText('Draft passed compilation', { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), saved + '\n');
  assert.deepEqual(errors, []);
});

test('pages through a long trace and shows a failing step, with jobs off', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 60_000 * patience,
}, async t => {
  const { root, url, data, request } = await workspace(t);
  const script = JSON.parse(readFileSync(join(root, 'solve.json'), 'utf8'));
  writeFileSync(join(root, 'long.json'), JSON.stringify({ commands: [{ ticks: 300, keys: [] }, ...script.commands] }));
  const whole = await data('trace', { target: 'DockingBay', input: 'long.json' });
  assert.deepEqual([whole.first, whole.last, whole.total, whole.ticks.length], [1, 256, 323, 256]);
  assert.equal((await (await request('trace', { target: 'DockingBay', input: '../long.json' })).json()).ok, false);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url.href);
  await page.locator('#targets').getByRole('button', { name: 'GAME DockingBay' }).click();
  await page.getByAltText('DockingBay, initial view').waitFor();
  // With jobs off, the trace and its script stay and the job buttons go.
  assert.equal(await page.locator('#capture-field').isHidden(), true);
  assert.deepEqual(await page.locator('#job-primary, #job-capture').evaluateAll(buttons => buttons.map(button => button.hidden)), [true, true]);
  await page.getByLabel('Input script').fill('long.json');
  await page.getByRole('button', { name: 'Trace', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Trace of DockingBay' });
  await dialog.getByText('ticks 1 to 256 of 323').waitFor();
  assert.equal(await dialog.locator('#trace-ticks').textContent(), 'Ticks 1 to 256: no change');
  assert.equal(await dialog.getByRole('button', { name: 'Earlier ticks' }).isVisible(), false);
  await dialog.getByRole('button', { name: 'Later ticks' }).click();
  await dialog.getByText('ticks 257 to 323 of 323').waitFor();
  assert.match(await dialog.locator('#trace-ticks').textContent(), /Tick 301keys rightx-3 → -2/);
  // A later page opens on the game as its first tick finds it, and a stage game's picture follows a move.
  const before = await tracePicture(dialog, 256);
  await dialog.getByRole('button', { name: 'Tick 301', exact: true }).click();
  assert.notEqual(await tracePicture(dialog, 301), before);
  assert.equal(await dialog.getByRole('button', { name: 'Later ticks' }).isVisible(), false);
  await dialog.getByRole('button', { name: 'Earlier ticks' }).click();
  await dialog.getByText('ticks 1 to 256 of 323').waitFor();
  await page.keyboard.press('Escape');
  // A step that divides by zero ends the list there and leads to its line.
  const path = join(root, 'main.rg');
  const source = readFileSync(path, 'utf8');
  const broken = source.replace('    if state.won { return state }\n', '    if state.won { return state }\n    let bad = 10m / (state.x - 1m)\n');
  assert.notEqual(broken, source);
  writeFileSync(path, broken);
  await page.getByLabel('Input script').fill('solve.json');
  await page.getByRole('button', { name: 'Trace', exact: true }).click();
  await dialog.getByText('ticks 1 to 7 of 23').waitFor();
  await dialog.getByText('Stopped: RG301: Arithmetic result is out of range or divides by zero.').waitFor();
  assert.match(await dialog.locator('#trace-ticks').textContent(), /state given\{"x":1,/);
  await dialog.getByRole('button', { name: /^Go to main\.rg:\d+$/ }).click();
  await page.locator('#source').waitFor({ state: 'visible' });
  assert.equal(await dialog.isVisible(), false);
  assert.deepEqual(errors, []);
});

test('a grid game\'s trace picture carries its HUD, tick by tick', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 60_000 * patience,
}, async t => {
  const { url, data } = await workspace(t, {}, 'game');
  const start = await data('trace_picture', { target: 'Switchyard', input: 'solve.json', tick: 0 });
  const done = await data('trace_picture', { target: 'Switchyard', input: 'solve.json', tick: 24 });
  assert.deepEqual([start.total, start.width, start.height, start.hud.map(({ kind, text }) => text ?? kind)], [24, 220, 180, ['Moves 0', 'bar']]);
  assert.ok(done.hud.some(({ text }) => text === 'Yard clear'));
  assert.notEqual(start.png, done.png);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url.href);
  await page.locator('#targets').getByRole('button', { name: 'GAME Switchyard' }).click();
  await page.getByLabel('Input script').fill('solve.json');
  await page.getByRole('button', { name: 'Trace', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Trace of Switchyard' });
  const first = await tracePicture(dialog, 0);
  assert.equal(await dialog.locator('#trace-hud').textContent(), 'Moves 0');
  await page.keyboard.press('ArrowRight');
  assert.notEqual(await tracePicture(dialog, 1), first);
  assert.equal(await dialog.locator('#trace-hud').textContent(), 'Moves 1');
  // The HUD sits inside the picture: its text at the left edge, its bar within the frame.
  const [frame, words, bar] = await Promise.all(['#trace-frame', '#trace-hud .hud-text', '#trace-hud .hud-bar'].map(part => dialog.locator(part).boundingBox()));
  assert.ok(Math.abs(words.x - (frame.x + frame.width * 0.03)) < 2 && words.height > 6);
  assert.ok(bar.x > frame.x + frame.width * 0.7 && bar.x + bar.width <= frame.x + frame.width + 1 && bar.height > 2);
  // Presses made before a picture has come still count, and stop at the last tick.
  for (let step = 0; step < 3; step++) await page.keyboard.press('Shift+ArrowRight');
  await tracePicture(dialog, 24);
  assert.match(await dialog.locator('#trace-hud').textContent(), /Yard clear/);
  assert.equal(await dialog.getByRole('button', { name: 'Next tick' }).isDisabled(), true);
  assert.deepEqual(errors, []);
});

// The picture a trace shows, read once it has drawn for the tick asked: its tick and a digest of its pixels.
async function tracePicture(dialog, tick) {
  const picture = dialog.locator(`#trace-picture[data-tick="${tick}"]`);
  await picture.waitFor();
  return picture.evaluate(async image => {
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    let sum = 0;
    for (const [index, value] of context.getImageData(0, 0, canvas.width, canvas.height).data.entries()) sum = (sum + value * (index % 251 + 1)) % 1_000_000_007;
    return `${image.naturalWidth}x${image.naturalHeight}:${sum}`;
  });
}

test('traces a rally game without a script, steady driving folded into runs', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 60_000 * patience,
}, async t => {
  const { url, data } = await workspace(t, {}, 'rover-rally');
  const traced = await data('trace', { target: 'TimeTrial3D' });
  assert.deepEqual([traced.kind, traced.first, traced.last, traced.total], ['rally', 1, 256, 540]);
  assert.deepEqual(traced.ticks[0], { tick: 1, through: 74, keys: ['up'],
    changes: [{ field: 'z', before: 0, after: 2975 }, { field: 'speed', before: 0, after: 3000 }], events: [] });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url.href);
  await page.locator('#targets').getByRole('button', { name: 'GAME TimeTrial3D' }).click();
  await page.getByRole('button', { name: 'Trace', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Trace of TimeTrial3D' });
  await dialog.getByText('ticks 1 to 256 of 540').waitFor();
  // The script is optional for a rally game, and empty until one is named.
  assert.equal(await page.getByLabel('Input script').inputValue(), '');
  const listed = await dialog.locator('#trace-ticks').textContent();
  assert.match(listed, /^Ticks 1 to 74keys upz0 → 2975speed0 → 3000Tick 75keys upz2975 → 3025next1 → 2eventmain\.rg#CheckpointPassed /);
  // The dialog opens on the game at the start; a tick's name draws the game after it.
  const start = await tracePicture(dialog, 0);
  assert.match(start, /^640x360:/);
  assert.equal(await dialog.locator('#trace-picture-caption').textContent(), 'At the start, before tick 1 of 540 · 0.00 s · gate 0 of 5 · 0.0 m/s');
  assert.equal(await dialog.getByRole('button', { name: 'Previous tick' }).isDisabled(), true);
  const run = dialog.getByRole('button', { name: 'Ticks 1 to 74' });
  await run.click();
  const moved = await tracePicture(dialog, 74);
  assert.notEqual(moved, start);
  assert.equal(await run.getAttribute('aria-pressed'), 'true');
  assert.equal(await dialog.locator('#trace-picture-caption').textContent(), 'After tick 74 of 540 · 1.23 s · gate 0 of 5 · 3.0 m/s');
  // The arrow keys and the two buttons step the picture a tick at a time, Shift ten, and the entry that tells the tick is marked.
  await page.keyboard.press('ArrowRight');
  assert.notEqual(await tracePicture(dialog, 75), moved);
  assert.equal(await dialog.getByRole('button', { name: 'Tick 75', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await run.getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('Shift+ArrowRight');
  await tracePicture(dialog, 85);
  assert.equal(await dialog.getByRole('button', { name: 'Ticks 76 to 134' }).getAttribute('aria-pressed'), 'true');
  await dialog.getByRole('button', { name: 'Previous tick' }).click();
  await tracePicture(dialog, 84);
  await run.click();
  assert.equal(await tracePicture(dialog, 74), moved);
  assert.equal(await dialog.getByAltText('TimeTrial3D after tick 74').count(), 1);
  // Stepping past the listed ticks turns the list to the page that tells the shown tick, and back again.
  for (let step = 0; step < 19; step++) await page.keyboard.press('Shift+ArrowRight');
  await tracePicture(dialog, 264);
  await dialog.getByText('ticks 257 to 512 of 540').waitFor();
  assert.equal(await dialog.locator('.tick-look[aria-pressed="true"]').count(), 1);
  assert.equal(await dialog.locator('#trace-picture-caption').textContent().then(text => text.split(' · ')[0]), 'After tick 264 of 540');
  await page.keyboard.press('Shift+ArrowLeft');
  await tracePicture(dialog, 254);
  await dialog.getByText('ticks 1 to 256 of 540').waitFor();
  assert.equal(await dialog.locator('.tick-look[aria-pressed="true"]').count(), 1);
  // The same tick asked of the server twice draws the same bytes, and a tick past the script is refused.
  const [one, two] = [await data('trace_picture', { target: 'TimeTrial3D', tick: 74 }), await data('trace_picture', { target: 'TimeTrial3D', tick: 74 })];
  assert.deepEqual(one, two);
  assert.deepEqual([one.total, one.hud, Buffer.from(one.png, 'base64').subarray(1, 4).toString()], [540, [], 'PNG']);
  await assert.rejects(data('trace_picture', { target: 'TimeTrial3D', tick: 541 }), /RG405|from 0 to 540/);
  await dialog.getByRole('button', { name: 'Later ticks' }).click();
  await dialog.getByText('ticks 257 to 512 of 540').waitFor();
  assert.match(await dialog.locator('#trace-ticks').textContent(), /Tick 495keys up[^]*finishTicknull → 495/);
  assert.deepEqual(errors, []);
});

test('a recovered draft in a file other than the entry file is opened on the Source tab', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 60_000 * patience,
}, async t => {
  const { root, url, data } = await workspace(t, {}, 'rover-rally');
  const kit = readFileSync(join(root, 'kit.rg'), 'utf8');
  const { sha256 } = await data('source', { path: 'kit.rg' });
  await data('draft_keep', { path: 'kit.rg', text: kit + '\n// an unsaved thought\n', expectedSha256: sha256 });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000 * patience);
  await page.goto(url.href);
  await page.locator('#status').getByText('Recovered unsaved edits in kit.rg. They stay drafts', { exact: false }).waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Source' }).getAttribute('aria-selected'), 'true');
  assert.match(await page.locator('#source-name').textContent(), /kit\.rg.*draft/);
  assert.equal(await page.locator('#editor').inputValue(), kit + '\n// an unsaved thought\n');
  assert.equal(readFileSync(join(root, 'kit.rg'), 'utf8'), kit);
  assert.equal(await page.getByRole('button', { name: /^Open .*\.rg$/ }).count(), 0);
});

test('with recovered drafts in several files, the entry file opens and the message offers the others', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 60_000 * patience,
}, async t => {
  const { root, url, data } = await workspace(t, {}, 'rover-rally');
  const text = Object.fromEntries(['main.rg', 'kit.rg'].map(path => [path, readFileSync(join(root, path), 'utf8')]));
  for (const path of ['main.rg', 'kit.rg']) {
    const { sha256 } = await data('source', { path });
    await data('draft_keep', { path, text: text[path] + `\n// unsaved in ${path}\n`, expectedSha256: sha256 });
  }
  // The file under the second draft changes on disk while Studio is not looking.
  appendFileSync(join(root, 'kit.rg'), '\n// changed on disk\n');
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000 * patience);
  await page.goto(url.href);
  await page.locator('#status').getByText('Recovered unsaved edits in', { exact: false }).waitFor();
  assert.match(await page.locator('#source-name').textContent(), /main\.rg.*draft/);
  assert.equal(await page.locator('#editor').inputValue(), text['main.rg'] + '\n// unsaved in main.rg\n');
  assert.equal(await page.getByRole('button', { name: 'Open main.rg', exact: true }).count(), 0);
  // Both files carry the mark in the project list.
  const marked = () => page.locator('#sources button:has(.draft-mark) .file-name').allTextContents();
  assert.deepEqual(await marked(), ['main.rg', 'kit.rg']);
  assert.equal(await page.getByRole('button', { name: 'kit.rg draft', exact: true }).count(), 1);
  // The default shot cannot be inspected before a run has been captured.
  // Wait for the failed inspection so it can't race the recovery click.
  await page.locator('#view-empty p').filter({ hasText: 'RG402' }).waitFor({ state: 'attached' });
  assert.match(await page.locator('#status').textContent(), /Recovered unsaved edits/);
  await page.getByRole('button', { name: 'Open kit.rg', exact: true }).click();
  await page.locator('#source-name').getByText('kit.rg', { exact: false }).waitFor();
  assert.equal(await page.locator('#editor').inputValue(), text['kit.rg'] + '\n// unsaved in kit.rg\n');
  // That draft is stale, and says so once it is the open file.
  await page.locator('#status').getByText('RG411', { exact: false }).waitFor();
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), text['main.rg']);
  // Discarded, the mark goes; typed again, it comes back.
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#discard').click();
  await page.locator('#status').getByText('Reloaded source from disk').waitFor();
  assert.deepEqual(await marked(), ['main.rg']);
  await page.locator('#editor').press('End');
  await page.locator('#editor').pressSequentially(' ');
  assert.deepEqual(await marked(), ['main.rg', 'kit.rg']);
});

test('Studio sends the latest control and source drafts during an immediate navigation', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 45_000 * patience,
}, async t => {
  const { root, url, data } = await workspace(t);
  const saved = readFileSync(join(root, 'main.rg'), 'utf8');
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(url.href);
  await page.locator('#targets').getByRole('button', { name: 'FILM SignalBroadcast' }).click();
  await page.getByRole('tab', { name: 'Controls' }).click();
  const field = page.getByRole('spinbutton', { name: 'Orthographic height', exact: true });
  await field.evaluate(input => {
    const edit = (node, value) => {
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
    };
    edit(input, '7');
    edit(input, '6.4');
    const editor = document.querySelector('#editor');
    edit(editor, editor.value + '// last edit\n');
    // Leave in this same task, before either debounce timer can fire.
    location.replace('about:blank');
  });
  await page.waitForURL('about:blank');
  const deadline = Date.now() + 5000 * patience;
  let controls, drafts;
  do {
    ({ controls } = await data('control_draft_list'));
    ({ drafts } = await data('draft_list'));
    if (controls.length && drafts.length) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  } while (Date.now() < deadline);
  assert.deepEqual(controls.map(({ target, value }) => [target, value]), [['SignalBroadcast', 6.4]]);
  assert.deepEqual(drafts.map(({ path, text }) => [path, text]), [['main.rg', saved + '// last edit\n']]);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), saved);
});

test('a control value typed and not applied comes back on a restarted Studio until the source moves on', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1',
  timeout: 90_000 * patience,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-studio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const saved = readFileSync(join(root, 'main.rg'), 'utf8');
  const call = async (studio, action, input = {}) => {
    const url = new URL(studio.url);
    const response = await fetch(url.origin + '/api', { method: 'POST', body: JSON.stringify({ action, input }),
      headers: { Origin: url.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + url.hash.slice(1) } });
    return response.json();
  };
  // Read-only Studio keeps them too: they change no source.
  let open = await serveStudio(root);
  t.after(() => open.close());
  const entry = { target: 'SignalBroadcast', id: 'camera.height', value: 6.4, from: 5 };
  assert.deepEqual((await call(open, 'control_draft_keep', entry)).data, { kept: true });
  assert.deepEqual((await call(open, 'control_draft_keep', { ...entry, id: 'title', value: 'Late', from: 'Early' })).data, { kept: true });
  await open.close();
  open = await serveStudio(root);
  assert.deepEqual((await call(open, 'control_draft_list')).data.controls.map(({ id, value }) => [id, value]), [['camera.height', 6.4], ['title', 'Late']]);
  // Kept with no value, an entry is dropped; a value that is no scalar, or too long, is refused.
  assert.deepEqual((await call(open, 'control_draft_keep', { target: 'SignalBroadcast', id: 'title' })).data, { kept: false });
  for (const value of [{ a: 1 }, 'x'.repeat(5000), null]) {
    assert.equal((await call(open, 'control_draft_keep', { ...entry, value })).ok, false);
  }
  assert.equal((await call(open, 'control_draft_keep', { ...entry, target: '../x' })).ok, false);
  assert.equal((await call(open, 'control_draft_list')).data.controls.length, 1);
  assert.deepEqual((await call(open, 'control_draft_keep', { target: 'SignalBroadcast', id: 'camera.height' })).data, { kept: false });
  assert.equal(existsSync(join(root, 'build/_studio-drafts/controls.json')), false);
  // A damaged file gives no drafts and does not stop Studio.
  writeFileSync(join(root, 'build/_studio-drafts/controls.json'), '{');
  assert.deepEqual((await call(open, 'control_draft_list')).data, { controls: [] });
  rmSync(join(root, 'build/_studio-drafts/controls.json'));
  if (!process.env.RIFFGLASS_CHROME) return;
  const { chromium } = await import('playwright');
  const launch = async studio => {
    const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(20_000 * patience);
    await page.goto(studio.url);
    await page.locator('#targets').getByRole('button', { name: 'FILM SignalBroadcast' }).click();
    await page.getByRole('tab', { name: 'Controls' }).click();
    return { browser, page, height: page.getByRole('spinbutton', { name: 'Orthographic height', exact: true }) };
  };
  // Values kept for a target and a control the project does not have are dropped once Studio sees they are gone.
  await call(open, 'control_draft_keep', { target: 'Departed', id: 'x', value: 1, from: 2 });
  await call(open, 'control_draft_keep', { target: 'SignalBroadcast', id: 'departed', value: 1, from: 2 });
  let session = await launch(open);
  for (let tries = 0; (await call(open, 'control_draft_list')).data.controls.length && tries < 100; tries++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.deepEqual((await call(open, 'control_draft_list')).data, { controls: [] });
  const source = await session.height.inputValue();
  // A late reply from removing a departed control is not our edit.
  const kept = session.page.waitForResponse(response => {
    const body = response.request().postDataJSON();
    return body?.action === 'control_draft_keep' && body.input.target === entry.target &&
      body.input.value === 6.4 && body.input.from === Number(source);
  });
  await session.height.fill('6.4');
  const receipt = await kept;
  const edited = receipt.request().postDataJSON().input;
  assert.deepEqual((await receipt.json()).data, { kept: true });
  assert.deepEqual((await call(open, 'control_draft_list')).data, { controls: [edited] });
  await session.page.getByText(`Not applied. The source has ${source}m.`).waitFor();
  await session.browser.close();
  await open.close();
  open = await serveStudio(root, { allowWrite: true });
  session = await launch(open);
  assert.equal(await session.height.inputValue(), '6.4');
  assert.equal(await session.page.getByLabel('Orthographic height slider').inputValue(), '6.4');
  await session.page.getByText(`Not applied. The source has ${source}m.`).waitFor();
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), saved);
  // Applied, the value is the source's and nothing is kept.
  await session.page.getByRole('button', { name: 'Preview change' }).first().click();
  const review = session.page.getByRole('dialog', { name: 'Orthographic height' });
  await review.waitFor();
  const waitForDrop = () => session.page.waitForResponse(response => {
    const body = response.request().postDataJSON();
    return body?.action === 'control_draft_keep' && body.input.target === edited.target &&
      body.input.id === edited.id && body.input.value === undefined;
  });
  const dropped = waitForDrop();
  await review.getByRole('button', { name: 'Apply edit' }).click();
  await dropped;
  await review.waitFor({ state: 'hidden' });
  assert.match(readFileSync(join(root, 'main.rg'), 'utf8'), /control\(6\.4m/);
  assert.equal(await session.height.inputValue(), '6.4');
  assert.equal(await session.page.getByText('Not applied.').count(), 0);
  assert.deepEqual((await call(open, 'control_draft_list')).data, { controls: [] });
  // Typed back to the source's value, a field keeps nothing either.
  const reset = session.page.getByRole('button', { name: 'Reset Orthographic height to the source value' });
  assert.equal(await reset.isVisible(), false);
  await session.height.fill('7');
  await session.page.getByText('Not applied. The source has 6.4m.').waitFor();
  const resetComplete = waitForDrop();
  await reset.click();
  assert.equal(await session.height.inputValue(), '6.4');
  assert.equal(await session.page.getByLabel('Orthographic height slider').inputValue(), '6.4');
  assert.equal(await session.page.getByText('Not applied.').count(), 0);
  assert.equal(await reset.isVisible(), false);
  await resetComplete;
  assert.deepEqual((await call(open, 'control_draft_list')).data, { controls: [] });
  await session.height.fill('7');
  await session.page.getByText('Not applied. The source has 6.4m.').waitFor();
  const restored = waitForDrop();
  await session.height.fill('6.4');
  await restored;
  assert.deepEqual((await call(open, 'control_draft_list')).data, { controls: [] });
});

test('a text and a checkbox control typed and not applied come back on a restarted Studio and reset to the source', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 90_000 * patience,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-studio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const saved = readFileSync(join(root, 'main.rg'), 'utf8')
    .replace('const creditLine', 'const longEnding: Bool = control(true, label = "Long ending")\nconst creditLine')
    .replace('fn title(', 'fn hold(long: Bool) -> Time {\n    if long { return 3s }\n    return 2s\n}\n\nfn title(')
    .replace('Slate("RIFFGLASS", creditLine, 3s)', 'Slate("RIFFGLASS", creditLine, hold(longEnding))');
  assert.match(saved, /hold\(longEnding\)/);
  writeFileSync(join(root, 'main.rg'), saved);
  const kept = async studio => {
    const url = new URL(studio.url);
    const response = await fetch(url.origin + '/api', { method: 'POST', body: JSON.stringify({ action: 'control_draft_list', input: {} }),
      headers: { Origin: url.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + url.hash.slice(1) } });
    return (await response.json()).data.controls.map(({ id, value, from }) => [id.split('#').at(-1), value, from]).sort();
  };
  const settled = async (studio, expected) => {
    for (let tries = 0; tries < 100 && JSON.stringify(await kept(studio)) !== JSON.stringify(expected); tries++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.deepEqual(await kept(studio), expected);
  };
  const { chromium } = await import('playwright');
  const launch = async studio => {
    const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(20_000 * patience);
    await page.goto(studio.url);
    await page.locator('#targets').getByRole('button', { name: 'FILM OrbitStudy' }).click();
    await page.getByRole('tab', { name: 'Controls' }).click();
    return { browser, page, title: page.getByRole('textbox', { name: 'Edition title', exact: true }),
      long: page.getByRole('checkbox', { name: 'Long ending', exact: true }),
      reset: label => page.getByRole('button', { name: `Reset ${label} to the source value` }) };
  };
  let open = await serveStudio(root, { allowWrite: true });
  t.after(() => open.close());
  let session = await launch(open);
  assert.equal(await session.title.inputValue(), 'ORBIT STUDY');
  assert.equal(await session.long.isChecked(), true);
  await session.title.fill('Second "cut"\nline two');
  await session.long.uncheck();
  await session.page.getByText('Not applied. The source has "ORBIT STUDY".').waitFor();
  await session.page.getByText('Not applied. The source has true.').waitFor();
  await settled(open, [['editionTitle', 'Second "cut"\nline two', 'ORBIT STUDY'], ['longEnding', false, true]]);
  await session.browser.close();
  await open.close();
  open = await serveStudio(root, { allowWrite: true });
  session = await launch(open);
  assert.equal(await session.title.inputValue(), 'Second "cut"\nline two');
  assert.equal(await session.long.isChecked(), false);
  await session.page.getByText('Not applied. The source has "ORBIT STUDY".').waitFor();
  await session.page.getByText('Not applied. The source has true.').waitFor();
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), saved);
  // Reset puts the source's text and tick back, one control at a time.
  await session.reset('Edition title').click();
  assert.equal(await session.title.inputValue(), 'ORBIT STUDY');
  assert.equal(await session.reset('Edition title').isVisible(), false);
  assert.equal(await session.long.isChecked(), false);
  await settled(open, [['longEnding', false, true]]);
  await session.reset('Long ending').click();
  assert.equal(await session.long.isChecked(), true);
  assert.equal(await session.page.getByText('Not applied.').count(), 0);
  await settled(open, []);
  // Ticked back by hand, a checkbox keeps nothing either.
  await session.long.uncheck();
  await settled(open, [['longEnding', false, true]]);
  await session.long.check();
  await settled(open, []);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), saved);
});

test('a rally game is traced and captured from a script of held keys named in Studio', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 90_000 * patience,
}, async t => {
  const { root, url } = await workspace(t, { allowJobs: true }, 'rover-rally');
  writeFileSync(join(root, 'bad.json'), JSON.stringify({ commands: [{ ticks: 5, keys: ['jump'] }] }));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url.href);
  await page.locator('#targets').getByRole('button', { name: 'GAME TimeTrial3D' }).click();
  const script = page.getByLabel('Input script');
  await script.waitFor();
  const dialog = page.getByRole('dialog', { name: 'Trace of TimeTrial3D' });
  // The field offers the project's scripts, and not the one whose key no game has.
  await page.locator('#scripts option[value="drive.json"]').waitFor({ state: 'attached' });
  assert.deepEqual(await page.locator('#scripts option').evaluateAll(options => options.map(option => [option.value, option.label])),
    [['drive.json', '460 ticks']]);
  // The scripted run steers, so its first entry ends where the straight run's does not, and it is shorter.
  await script.fill('drive.json');
  await page.getByRole('button', { name: 'Trace', exact: true }).click();
  await dialog.getByText(/^ticks 1 to 256 of (?!540)\d+$/).waitFor();
  assert.match(await dialog.locator('#trace-ticks').textContent(), /^Ticks 1 to 45keys up[^]*Ticks 46 to 70keys up leftx0 → -840/);
  await dialog.getByRole('button', { name: 'Close trace' }).click();
  // A script with a key the game does not have, and one outside the project, are refused with no trace or job.
  for (const [path, message] of [['bad.json', /jump|key/i], ['../drive.json', /RG|project|path/i]]) {
    await script.fill(path);
    await page.getByRole('button', { name: 'Trace', exact: true }).click();
    await page.locator('#status').getByText(message).first().waitFor();
    assert.equal(await dialog.isVisible(), false);
  }
  const takes = () => readFileSync(join(root, 'takes/final.take'), 'utf8');
  await script.fill('drive.json');
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.locator('#jobs').getByText('succeeded').waitFor();
  const scripted = takes();
  // With the field emptied the rover drives straight again, which is another take.
  await script.fill('');
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.locator('#jobs').getByText('succeeded').nth(1).waitFor();
  assert.notEqual(takes(), scripted);
  assert.deepEqual(errors, []);
});

test('unsaved edits come back in a new browser on a restarted Studio, stale ones are marked, and saving clears them', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1',
  timeout: 90_000 * patience,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-studio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const saved = readFileSync(join(root, 'main.rg'), 'utf8');
  const edited = saved.replace('box(8m, 0.96m, 6m)', 'box(8m, 1.2m, 6m)');
  assert.notEqual(edited, saved);
  const call = async (studio, action, input = {}) => {
    const url = new URL(studio.url);
    const response = await fetch(url.origin + '/api', { method: 'POST', body: JSON.stringify({ action, input }),
      headers: { Origin: url.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + url.hash.slice(1) } });
    return response.json();
  };
  let open = await serveStudio(root, { allowWrite: true });
  t.after(() => open.close());
  const base = (await call(open, 'source', { path: 'main.rg' })).data.sha256;
  // Over the API: a draft is kept without write permission mattering, listed, replaced and dropped; paths that leave the project are refused.
  assert.deepEqual((await call(open, 'draft_list')).data, { drafts: [] });
  assert.equal((await call(open, 'draft_keep', { path: 'main.rg', text: 'one', expectedSha256: base })).data.kept, true);
  assert.equal((await call(open, 'draft_keep', { path: 'main.rg', text: 'two', expectedSha256: base })).data.kept, true);
  const [kept, ...others] = (await call(open, 'draft_list')).data.drafts;
  assert.deepEqual([kept.path, kept.text, kept.base, others.length], ['main.rg', 'two', base, 0]);
  for (const path of ['../outside.rg', '/etc/passwd.rg', 'missing.rg']) {
    assert.equal((await call(open, 'draft_keep', { path, text: 'x', expectedSha256: base })).ok, false, path);
  }
  assert.equal((await call(open, 'draft_drop', { path: 'main.rg' })).ok, true);
  assert.deepEqual((await call(open, 'draft_list')).data, { drafts: [] });
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), saved);
  if (!process.env.RIFFGLASS_CHROME) return;
  const { chromium } = await import('playwright');
  const launch = async (studio, holdInspection) => {
    const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(20_000 * patience);
    if (holdInspection) await page.route('**/api', async route => {
      if (route.request().postDataJSON()?.action === 'inspect') await holdInspection;
      await route.continue();
    });
    await page.goto(studio.url);
    return { browser, page, editor: page.locator('#editor'), status: page.locator('#status') };
  };
  let session = await launch(open);
  await session.page.getByRole('tab', { name: 'Source' }).click();
  await session.editor.fill(edited);
  await session.page.waitForResponse(response => response.request().postDataJSON()?.action === 'draft_keep');
  // The browser and Studio both go away without a save.
  await session.browser.close();
  await open.close();
  open = await serveStudio(root, { allowWrite: true });
  session = await launch(open);
  await session.status.getByText('Recovered unsaved edits in main.rg', { exact: false }).waitFor();
  assert.equal(await session.editor.inputValue(), edited);
  assert.match(await session.page.locator('#source-name').textContent(), /draft/);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), saved);
  // The file changes on disk while Studio is shut: the recovered draft is offered as stale, not applied over it.
  await session.browser.close();
  await open.close();
  writeFileSync(join(root, 'main.rg'), saved + '\n// changed elsewhere\n');
  open = await serveStudio(root, { allowWrite: true });
  // Hold the initial target inspection until after discarding the draft.
  // Its late result must not replace the newer source status.
  const pending = Promise.withResolvers();
  t.after(() => pending.resolve());
  session = await launch(open, pending.promise);
  await session.page.getByRole('tab', { name: 'Source' }).click();
  await session.status.getByText('RG411', { exact: false }).waitFor();
  assert.equal(await session.editor.inputValue(), edited);
  session.page.once('dialog', dialog => dialog.accept());
  let dropped = session.page.waitForResponse(response => response.request().postDataJSON()?.action === 'draft_drop');
  await session.page.locator('#discard').click();
  await dropped;
  await session.status.getByText('Reloaded source from disk').waitFor();
  pending.resolve();
  await session.page.getByAltText('KineticSignal, frame 0').waitFor({ state: 'attached' });
  assert.equal(await session.status.textContent(), 'Reloaded source from disk');
  assert.equal(await session.editor.inputValue(), saved + '\n// changed elsewhere\n');
  assert.deepEqual((await call(open, 'draft_list')).data, { drafts: [] });
  // A saved edit leaves no draft behind.
  await session.editor.fill(edited);
  await session.page.waitForResponse(response => response.request().postDataJSON()?.action === 'draft_keep');
  dropped = session.page.waitForResponse(response => response.request().postDataJSON()?.action === 'draft_drop');
  await session.page.locator('#save').click();
  await session.status.getByText('Source applied').waitFor();
  await dropped;
  assert.deepEqual((await call(open, 'draft_list')).data, { drafts: [] });
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), edited);
});

test('Studio selects a named shot for EXR and estimates layers on desktop and phone', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 75_000 * patience,
}, async t => {
  const { root, url } = await workspace(t, { allowJobs: true });
  writeFileSync(join(root, 'main.rg'), `
const camera = orthographic(point3(0m, 0m, 5m), point3(0m, 0m, 0m), height = 3m)
const cube = object3d("cube", box(1m, 1m, 1m).paint("#ffa858"), point3(0m, 0m, 0m))
const litStage = scene3d([cube], camera, "#122834")
    .lit(point3(0.7m, 3m, 1m), "#ffeedd", 2, "#ddddff", 0.5)
video Plates {
    let hero = sceneShot(litStage, 250ms).pathTraced(1, 0)
    sequence [hero.shot("opening"), sceneShot(litStage, 500ms).shot("close")]
}
export Plates to "plates.mp4" at 4fps
`);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15_000 * patience);
  await page.goto(url.href);
  await page.locator('#targets').getByRole('button', { name: 'FILM Plates' }).click();
  const quality = page.getByLabel('Preview quality');
  await page.locator('#monitor-mode').getByText('Layout · Orthographic').waitFor();
  assert.equal(await quality.inputValue(), 'layout');
  for (const [value, width] of [['draft', 256], ['authored', 320], ['layout', 480]]) {
    await quality.selectOption(value);
    await page.locator('#monitor-size').getByText(`${width} × ${width * 9 / 16}`).waitFor();
    assert.equal(await page.locator('#picture').evaluate(async img => { await img.decode(); return img.naturalWidth; }), width);
  }
  await page.getByLabel('Shot', { exact: true }).selectOption('opening');
  await page.getByLabel('Sound level').selectOption('-16');
  await page.getByLabel('Delivery').selectOption('proxy-exr');
  await page.getByLabel('Channels', { exact: true }).selectOption('passes');
  assert.equal(await page.getByLabel('Sound level').isVisible(), false);
  const panel = page.locator('#render-estimate');
  await panel.getByText('23 channels · 11.9 MB before ZIP').waitFor();
  await panel.getByText('129,600 primary rays').waitFor();
  await page.getByLabel('Sampling').selectOption('eight');
  await panel.getByText('1,036,800 primary rays').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.locator('.monitor-head').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.ok(await page.locator('#render-field').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.getByLabel('Sampling').selectOption('single');
  await panel.getByText('129,600 primary rays').waitFor();
  await page.getByRole('button', { name: 'Render', exact: true }).click();
  const path = page.locator('#jobs').getByText(/shot-opening-0-1\.manifest\.json$/);
  await path.waitFor();
  const manifest = JSON.parse(readFileSync(join(root, await path.textContent())));
  assert.equal(manifest.profile.plate.channels, 23);
  assert.equal(manifest.profile.shot, 'opening');
  assert.equal(Object.keys(manifest.outputs).length, 1);
  assert.deepEqual(errors, []);
});

test('closing a monitor during worker startup drains pending reads and closes each port', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1', timeout: 20000 * patience,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-monitor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  for (let attempt = 0; attempt < 3; attempt++) {
    const monitor = studioMonitor(root);
    const responses = [new EventEmitter(), new EventEmitter()];
    const pending = responses.map(response => assert.rejects(
      monitor.read('inspect')({ target: 'KineticSignal' }, response), { code: 'RG499' }));
    await Promise.all([monitor.close(), ...pending]);
    for (const response of responses) assert.equal(response.listenerCount('close'), 0);
    await assert.rejects(monitor.read('inspect')({}, new EventEmitter()), { code: 'RG499' });
    await monitor.close();
  }
});

test('Studio can read source and replace an expensive frame while the monitor renders', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1', timeout: 20_000 * patience,
}, async t => {
  const { root, request, data } = await workspace(t);
  const program = `
const camera = orthographic(point3(0m, 0m, 5m), point3(0m, 0m, 0m), height = 3m)
const cube = object3d("cube", box(1m, 1m, 1m).paint("#ffa858"), point3(0m, 0m, 0m))
const litStage = scene3d([cube], camera, "#122834")
    .lit(point3(0.7m, 3m, 1m), "#ffeedd", 2, "#ddddff", 0.5)
video Plates {
    let hero = sceneShot(litStage, 250ms).pathTraced(1024, 5)
    sequence [hero.shot("opening"), sceneShot(litStage, 500ms).shot("close")]
}
export Plates to "plates.mp4" at 4fps
`;
  writeFileSync(join(root, 'main.rg'), program);
  const { fingerprint } = await data('inspect', { target: 'Plates' });
  const at = { target: 'Plates', frame: 0, fingerprint };
  const controller = new AbortController();
  const picture = request('preview', { ...at, quality: 'authored', width: 960, height: 540 }, { signal: controller.signal });
  const queued = new AbortController();
  const second = request('preview', { ...at, quality: 'draft' }, { signal: queued.signal });
  try {
    const { text } = await data('source', { path: 'main.rg' });
    assert.equal(text, program);
    assert.equal((await data('project')).targets[0].name, 'Plates');
  } finally {
    queued.abort();
    controller.abort();
    await Promise.all([picture, second].map(pending => assert.rejects(pending, { name: 'AbortError' })));
  }
  const replacement = await request('preview', { ...at, quality: 'layout' });
  assert.equal(replacement.status, 200);
  assert.equal(replacement.headers.get('x-riffglass-quality'), 'layout');
  assert.equal(Buffer.from(await replacement.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  assert.equal((await data('hierarchy', at)).nodes[0].id, 'cube');
});

test('the camera graph follows a retimed lens and jumps to view, shutter and focus keys', {
  skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' || !process.env.RIFFGLASS_CHROME,
  timeout: 75_000 * patience,
}, async t => {
  const { root, url, data } = await workspace(t);
  writeFileSync(join(root, 'main.rg'), `
const a = perspective(point3(0m, 0m, 5m), point3(0m, 0m, 0m), 39deg).rolled(170deg)
const b = perspective(point3(1m, 0m, 5m), point3(0m, 0m, 0m), 51deg).rolled(-170deg)
const tile = object3d("tile", box(1m, 1m, 1m), point3(0m, 0m, 0m))
const set = scene3d([tile], a)
video Pull {
    let move = sceneShot(set, 4s).withViews([viewKey(0s, a), viewKey(2s, b, "linear")])
        .withLens(0.04m, samples = 4)
        .withFocus([focusKey(0s, 2m), focusKey(1s, 3m, "linear"), focusKey(3s, 6m, "linear")])
        .withShutterTrack([shutterKey(0s, 0deg), shutterKey(1500ms, 360deg, "linear")])
    sequence [move.retime(2), sceneShot(set, 1s)]
}
export Pull to "pull.mp4" at 24fps
`);
  const target = 'Pull';
  assert.equal((await data('camera', { target, frame: 12 })).current.focus, 3);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15_000 * patience);
  await page.goto(url.href);
  await page.getByAltText('Pull, frame 0').waitFor();
  const section = page.locator('.camera-curves');
  await section.getByText('Camera path').click();
  await section.getByRole('button', { name: 'Go to focus key 2, frame 12' }).click();
  await page.getByAltText('Pull, frame 12').waitFor();
  assert.equal(await section.locator('.motion-now').first().textContent(), '3 m');
  assert.equal(await section.locator('.motion-plot path').count(), 4);
  assert.equal((await section.locator('.motion-plot path').nth(2).getAttribute('d')).split('M').length, 3);
  assert.equal(await section.locator('.motion-now').last().textContent(), '240 °');
  await section.getByRole('button', { name: 'Go to shutter key 2, frame 18' }).click();
  await page.getByAltText('Pull, frame 18').waitFor();
  assert.equal(await section.locator('.motion-now').last().textContent(), '360 °');
  await section.getByRole('button', { name: 'Go to focus key 2, frame 12' }).click();
  await page.getByAltText('Pull, frame 12').waitFor();
  await section.getByLabel('Camera curves').selectOption('Eye');
  assert.equal(await section.locator('.motion-now').first().textContent(), '0.5 m');
  await section.getByRole('button', { name: 'Go to view key 2, frame 24' }).click();
  await page.getByAltText('Pull, frame 24').waitFor();
  assert.equal(await section.locator('.motion-now').first().textContent(), '1 m');
  await page.locator('#frame').fill('49');
  await page.locator('#frame').press('Enter');
  await page.locator('#frame').blur();
  await page.getByAltText('Pull, frame 49').waitFor();
  await section.getByText('Fixed view').waitFor();
  assert.equal(await section.getByLabel('Camera curves').inputValue(), 'Eye');
  assert.equal(await section.locator('.motion-now').first().textContent(), '0 m');
  assert.deepEqual(errors, []);
});
