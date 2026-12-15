import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { serveStudio } from '../src/studio/server.mjs';
import { initializeProject } from '../src/templates.mjs';

const original = `const coat: String = control("#aa4422", format = "hex6", label = "Shell color", aliases = ["outer shell"],
    choices = [choice("Jade", "#167a66"), choice("Copper", "#b15634")])
const span: Length = control(1m, min = 0.5m, max = 3m, step = 0.25m, label = "Width")
const shell = box(span, 0.6m, 0.35m).paint(coat)
const dial = box(0.6m, 0.15m, 0.05m).place(shell, "front").paint("#facb8d")
const cap = box(0.65m, 0.08m, 0.15m).place(shell, "above").paint("#392e37")
const Radio = merge([shell, dial, cap])
const Badge = box(0.4m, 0.1m, 0.1m).paint(coat)
const Fixed = box(0.4m, 0.4m, 0.4m)
export Radio to "radio.glb"
export Badge to "badge.glb"
export Fixed to "fixed.glb"
`;
const enabled = process.env.RIFFGLASS_STUDIO_TEST === '1' && process.env.RIFFGLASS_CHROME;
const patience = process.env.CI ? 3 : 1;
const run = { skip: !enabled, timeout: 120_000 * patience };
const action = key => response => response.request().postDataJSON()?.action === key;

async function session(t, allowWrite, main = original) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-direction-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const file = join(root, 'main.rg');
  writeFileSync(file, main);
  const server = await serveStudio(root, { allowWrite });
  t.after(() => server.close());
  const url = new URL(server.url);
  async function call(action, input, failure) {
    const response = await fetch(url.origin + '/api', {
      method: 'POST', headers: { Origin: url.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + url.hash.slice(1) },
      body: JSON.stringify({ action, input }),
    });
    const { diagnostic, data } = await response.json();
    assert.equal(diagnostic?.code, failure, JSON.stringify(diagnostic));
    assert.equal(response.status, failure ? 400 : 200);
    return data;
  }
  return { url, file, call, disk: () => readFileSync(file, 'utf8') };
}

const studio = { skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' };

test('Studio checks open source and shared control drafts kept by another tab at apply time', studio, async t => {
  const { call, disk } = await session(t, true);
  const target = 'Radio';
  const { fingerprint } = await call('inspect', { target });
  const input = { target, fingerprint, request: 'Set outer shell to Copper', frame: 0 };
  const { status, apply, patch, affectedTargets, png } = await call('direction_preview', input);
  assert.equal(status, 'proposed');
  assert.ok(png);
  assert.deepEqual([patch.before, patch.after], ['"#aa4422"', '"#b15634"']);
  assert.deepEqual(affectedTargets.sort(), ['Badge', 'Radio']);
  assert.equal(disk(), original);
  const path = 'main.rg', text = original + '// pending source\n';
  await call('draft_keep', { path, text, expectedSha256: apply.expectedSha256 });
  await call('control_apply', apply, 'RG411');
  assert.equal((await call('draft_list', {})).drafts[0].text, text);
  await call('draft_drop', { path });
  const other = { target: 'Badge', id: apply.id };
  const pending = { ...other, value: '#ef1203', from: '#aa4422' };
  await call('control_draft_keep', pending);
  await call('control_apply', apply, 'RG411');
  assert.deepEqual((await call('control_draft_list', {})).controls, [pending]);
  assert.equal(disk(), original);
  await call('control_draft_keep', other);
  assert.ok((await call('control_apply', apply)).applied);
  assert.equal(disk(), original.replace('#aa4422', '#b15634'));
});

test('Studio rechecks the reviewed value and consumers outside the control module', studio, async t => {
  const main = 'use "finish.rg"\nconst Face = box(1m, 1m, 1m).paint(finish)\nexport Face to "face.glb"\n';
  const finish = 'pub const finish: String = control("#a64156", label = "Paint")\n';
  const { file, call } = await session(t, true, main);
  const palette = join(dirname(file), 'finish.rg');
  writeFileSync(palette, finish);
  const input = { target: 'Face', request: 'Set Paint to #cfd130', frame: 0 };
  const { apply } = await call('direction_preview', input);
  for (const field of ['revision', 'previewFingerprint', 'fingerprint']) {
    await call('control_apply', { ...apply, [field]: undefined }, 'RG420');
  }
  await call('control_apply', { ...apply, value: '#aa33bb' }, 'RG411');
  await call('control_apply', { ...apply, previewFingerprint: 'a'.repeat(64) }, 'RG426');
  writeFileSync(file, main + 'const Side = Face\nexport Side to "side.glb"\n');
  const next = await call('direction_preview', input);
  assert.equal(next.apply.fingerprint, apply.fingerprint);
  assert.equal(next.apply.expectedSha256, apply.expectedSha256);
  assert.notEqual(next.apply.revision, apply.revision);
  assert.deepEqual(next.affectedTargets.sort(), ['Face', 'Side']);
  await call('control_apply', apply, 'RG411');
  assert.equal(readFileSync(palette, 'utf8'), finish);
});

test('Studio shortens a read-only film at its new final frame and guards input boundaries', studio, async t => {
  const film = `const length: Time = control(2s, min = 0.5s, max = 5s, step = 0.25s, label = "Duration")
video Title { sequence [card("Good morning", "Studio", length)] }
export Title to "title.mp4" at 12fps
`;
  const { call, disk } = await session(t, false, film);
  const target = 'Title';
  const { fingerprint, frames } = await call('inspect', { target });
  const input = { target, fingerprint, request: 'Set Duration to 750ms', frame: frames - 1 };
  for (const invalid of [{ request: 'a'.repeat(513) }, { value: 1 }, { apply: true }]) {
    await call('direction_preview', { ...input, ...invalid }, 'RG420');
  }
  const refused = await call('direction_preview', { ...input, request: 'Set Duration to 50s' });
  assert.equal(refused.status, 'declined');
  assert.equal(refused.apply, undefined);
  assert.equal(refused.png, undefined);
  const { apply, patch, picture, png } = await call('direction_preview', input);
  assert.equal(picture.frame, 8);
  assert.equal(patch.after, '0.75s');
  assert.ok(png);
  await call('control_apply', apply, 'RG414');
  assert.equal(disk(), film);
});

async function workshop(t, allowWrite, viewport = { width: 1280, height: 880 }) {
  const { file, url, disk } = await session(t, allowWrite);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
  const errors = [], actions = [];
  page.on('pageerror', problem => errors.push(problem.message));
  page.on('request', request => {
    if (request.url().endsWith('/api')) actions.push(request.postDataJSON().action);
  });
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(30_000 * patience);
  await page.goto(url.href);
  await page.getByAltText('Radio, initial view').waitFor();
  const controls = page.getByRole('tab', { name: 'Controls' });
  const field = page.getByRole('textbox', { name: 'Describe one change' });
  const dialog = page.locator('#control-review');
  const apply = dialog.getByRole('button', { name: 'Apply edit' });
  async function select(name) {
    await page.getByRole('button', { name: 'GLB ' + name }).click();
    await page.getByAltText(name + ', initial view').waitFor();
    await controls.click();
  }
  await controls.click();
  await field.waitFor();
  return { page, file, actions, field, dialog, apply, select, disk };
}

test('Studio offers real project examples, refuses unsafe directions, and leaves previews read-only on a phone', run, async t => {
  const { page, actions, field, dialog, apply, select, disk } = await workshop(t, false, { width: 320, height: 640 });
  const review = page.getByRole('button', { name: 'Review edit' });
  const examples = page.getByRole('group', { name: 'Try a direction' }).getByRole('button');
  assert.deepEqual(await examples.allTextContents(), ['Set Shell color to Jade', 'Set Width to 1.25m']);
  assert.equal(await field.getAttribute('maxlength'), '512');
  assert.ok(await review.isDisabled());
  await examples.first().press('Enter');
  assert.equal(await field.inputValue(), 'Set Shell color to Jade');
  assert.ok(await field.evaluate(el => document.activeElement === el));
  await field.evaluate(el => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'x'.repeat(513));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true, bubbles: true }));
  });
  assert.match(await page.textContent('#direction-status'), /512/);
  assert.ok(await review.isDisabled());
  assert.ok(!actions.includes('direction_preview'));
  for (const bad of ['Set Width to 2m and paint outer shell Jade', 'Set Width to 4m']) {
    await field.fill(bad);
    await field.press('Enter');
    await page.locator('#direction-status.error').waitFor();
    assert.equal(await field.getAttribute('aria-invalid'), 'true');
    assert.ok(await dialog.isHidden());
  }
  await examples.first().click();
  await review.click();
  await dialog.waitFor();
  await page.locator('#control-review-picture').evaluate(el => el.decode());
  assert.ok(await apply.isHidden());
  assert.match(await page.textContent('#control-review-status'), /Read-only/);
  assert.equal(await page.textContent('#control-before mark'), '"#aa4422"');
  assert.equal(await page.textContent('#control-after mark'), '"#167a66"');
  assert.deepEqual((await page.locator('#direction-targets li').allTextContents()).sort(), ['Badge', 'Radio']);
  assert.ok(await page.locator('#direction,#control-review').evaluateAll(nodes =>
    nodes.every(node => node.scrollWidth <= node.clientWidth) && document.documentElement.scrollWidth <= innerWidth));
  await page.keyboard.press('Escape');
  await page.locator('#direction-text:focus').waitFor();
  await select('Fixed');
  assert.ok(await field.isHidden());
  await select('Radio');
  assert.equal(await field.inputValue(), '');
  assert.deepEqual(actions.filter(name => /_apply$|_keep$/.test(name)), []);
  assert.equal(disk(), original);
});

test('Studio applies one reviewed literal with the exact revision pins, supports undo, and rejects stale saves', run, async t => {
  const { page, file, actions, field, dialog, apply, disk } = await workshop(t, true);
  const request = 'Set outer shell to Copper';
  await field.fill(request);
  const preview = page.waitForResponse(action('direction_preview'));
  await field.press('Enter');
  const { data, diagnostic } = await (await preview).json();
  assert.equal(data?.status, 'proposed', JSON.stringify(diagnostic));
  await dialog.waitFor();
  assert.equal(await page.textContent('#direction-request'), request);
  assert.equal(await page.textContent('#control-after mark'), '"#b15634"');
  await page.locator('#control-review-picture').evaluate(el => el.decode());
  assert.equal(disk(), original);
  assert.deepEqual(actions.filter(name => /_apply$|_keep$/.test(name)), []);
  const sheet = page.waitForResponse(action('contact_sheet'));
  await dialog.getByRole('button', { name: 'Contact sheet' }).click();
  const { data: contact } = await (await sheet).json();
  assert.equal(contact.report.fingerprint, data.apply.previewFingerprint);
  assert.equal(contact.report.draft.applied, false);
  await page.locator('#sheet-grid button').first().waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await dialog.isVisible());
  const submission = page.waitForResponse(action('control_apply'));
  await apply.click();
  const input = (await submission).request().postDataJSON().input;
  assert.deepEqual(input, data.apply);
  assert.ok(input.revision && input.fingerprint && input.previewFingerprint && input.expectedSha256);
  assert.equal(input.request, undefined);
  const edited = original.replace('#aa4422', '#b15634');
  for (const [step, expected] of [['applied', edited], ['undone', original], ['redone', edited]]) {
    if (step !== 'applied') await page.locator(step === 'undone' ? '#control-undo' : '#control-redo').click();
    await page.locator('#status').getByText('Control edit ' + step).waitFor();
    assert.equal(await field.inputValue(), '');
    assert.equal(await page.inputValue('#editor'), expected);
    assert.equal(disk(), expected);
  }
  await field.fill('Set Width to 150 cm');
  await field.press('Enter');
  await dialog.waitFor();
  assert.deepEqual(await page.locator('#direction-targets li').allTextContents(), ['Radio']);
  const later = edited.replace('outer shell', 'casing');
  writeFileSync(file, later);
  await apply.click();
  await page.locator('#control-review-status.error').waitFor();
  assert.ok(await apply.isDisabled());
  assert.equal(disk(), later);
});

test('Studio drops a late preview and protects pending manual edits on another export', run, async t => {
  const { page, field, dialog, apply, select, disk } = await workshop(t, true);
  // Delay a completed response even if the browser has already aborted the fetch.
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (JSON.parse(args[1]?.body ?? '{}').action !== 'direction_preview') return response;
      const data = await response.json();
      window.fetch = original;
      await new Promise(resolve => { window.deliver = resolve; });
      return Response.json(data);
    };
  });
  await field.fill('Set Width to 2m');
  await field.press('Enter');
  await page.waitForFunction(() => window.deliver);
  await field.fill('Set Width to 3m');
  await page.evaluate(() => window.deliver());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await page.locator('#direction-review').isEnabled());
  assert.ok(await dialog.isHidden());
  assert.equal(await field.inputValue(), 'Set Width to 3m');
  const color = page.getByRole('textbox', { name: 'Shell color', exact: true });
  await color.fill('#facbad');
  await select('Badge');
  await field.fill('Set Shell color to Jade');
  await field.press('Enter');
  await dialog.waitFor();
  assert.ok(await apply.isDisabled());
  assert.match(await page.textContent('#control-review-status'), /pending value/);
  await page.keyboard.press('Escape');
  await select('Radio');
  assert.equal(await color.inputValue(), '#facbad');
  await page.getByRole('spinbutton', { name: 'Width', exact: true }).fill('2');
  await page.locator('.control-form').filter({ hasText: 'Width' }).getByRole('button', { name: 'Preview change' }).click();
  await dialog.waitFor();
  assert.ok(await page.locator('#direction-proposal').isHidden());
  assert.ok(await apply.isEnabled());
  assert.equal(await page.textContent('#control-after mark'), '2m');
  assert.equal(disk(), original);
});
