import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { composeModel } from '../src/model-plan.mjs';
import { hash } from '../src/project.mjs';
import { recipe, recipeNames } from '../src/recipes.mjs';
import { modelSource } from '../src/studio/monitor.mjs';
import { modelApply, modelPreview, serveStudio } from '../src/studio/server.mjs';
import { initializeProject } from '../src/templates.mjs';

const studio = { skip: process.env.RIFFGLASS_STUDIO_TEST !== '1' };
const browser = { skip: studio.skip || !process.env.RIFFGLASS_CHROME, timeout: 120_000 * (process.env.CI ? 3 : 1) };

async function workshop(t, allowWrite = false) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-studio-recipe-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const file = join(root, 'main.rg');
  const original = 'const Block = box(1m, 1m, 1m)\nexport Block to "block.glb"\n';
  writeFileSync(file, original);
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
  const base = { path: 'main.rg', recipe: 'CedarPencil', expectedSha256: hash(original) };
  return { file, root, url, call, base, original, disk: () => readFileSync(file, 'utf8') };
}

test('Studio presents bundled workshop defaults and preserves typed limits in every generated module', () => {
  for (const name of ['ArcLamp', 'DeskFan', 'DeskPlant', 'FlatFile', 'Sketchbook', 'CedarPencil', 'PencilCup']) assert.ok(recipeNames.includes(name));
  for (const name of recipeNames) {
    const { params } = recipe(name);
    const draft = modelSource({ recipe: name });
    const defaults = Object.fromEntries(params.filter(item => item.preset === undefined).map(item => [item.name, item.value]));
    assert.deepEqual(draft.plan.parts, [{ id: 'prop', recipe: name, args: defaults, at: [0, 0, 0] }]);
    assert.equal(draft.source, composeModel({ parts: [{ id: 'prop', recipe: name, at: [0, 0, 0] }] }));
    assert.ok(!draft.source.includes('use "'));
    assert.ok(modelPreview.safeParse({ path: 'main.rg', expectedSha256: 'a'.repeat(64), frame: 0,
      recipe: name, args: defaults }).success);
    for (const { name: key, type, bounds } of params) {
      const changed = value => modelSource({ recipe: name, args: { [key]: value } });
      for (const value of bounds ? bounds.slice(0, 2) : type === 'Bool' ? [false, true] : ['#00ffCC']) {
        assert.equal(changed(value).plan.parts[0].args[key], value);
      }
      for (const value of bounds ? [bounds[0] - 1, bounds[1] + 1, '1'] : type === 'Bool' ? [0, 'true'] : ['red', '#abc']) {
        assert.throws(() => changed(value), { code: 'RG446' });
      }
      if (type === 'Int') assert.throws(() => changed(bounds[0] + 0.5), { code: 'RG446' });
    }
  }
});

test('Studio refuses unbounded, mixed and caller-authored recipe inputs before rendering', () => {
  const base = { path: 'main.rg', expectedSha256: 'a'.repeat(64), recipe: 'ArcLamp' };
  const apply = { ...base, previewFingerprint: '0'.repeat(64), draftSha256: '0'.repeat(64), recipeToken: '0'.repeat(64) };
  const preview = { ...base, frame: 0 };
  const text = { path: base.path, expectedSha256: base.expectedSha256, text: 'A box #bb7733' };
  assert.ok(modelPreview.safeParse({ ...text, frame: 47 }).success);
  assert.ok(modelPreview.safeParse(preview).success);
  assert.ok(modelApply.safeParse(apply).success);
  assert.ok(!modelPreview.safeParse({ ...preview, frame: 48 }).success);
  assert.ok(!modelPreview.safeParse({ ...preview, frame: 0.5 }).success);
  assert.ok(!modelPreview.safeParse({ ...text, frame: 0, args: {} }).success);
  const { recipe: ignored, ...review } = apply;
  assert.ok(!modelApply.safeParse({ ...review, text: text.text }).success);
  assert.ok(!modelApply.safeParse({ ...apply, recipeToken: undefined }).success);
  assert.ok(!modelApply.safeParse({ ...apply, repaintToken: apply.recipeToken }).success);
  for (const bad of [
    { recipe: 'NoSuchProp' }, { recipe: '../outside' }, { path: null }, { expectedSha256: null },
    { text: 'A box #bb7733' }, { repaints: ['Paint the box #ffffff'] }, { mode: 'file' },
    { plan: { parts: [] } }, { args: '[]' }, { args: null }, { args: { glow: Infinity } }, { args: { length: [] } }, { args: { bad: { deep: 1 } } },
    { args: { color: '#1234567' } }, { args: { ['__proto__']: true } }, { args: Array(4).fill(1) },
    { args: Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['key' + i, i])) },
  ]) {
    assert.ok(!modelPreview.safeParse({ ...preview, ...bad }).success);
    assert.ok(!modelApply.safeParse({ ...apply, ...bad }).success);
  }
});

test('Studio rejects mixed inputs before starting a worker or changing a project', studio, async t => {
  const { root, call, base, original, disk } = await workshop(t, true);
  await call('brief_preview', { ...base, frame: 0, text: 'A box #bb7733' }, 'RG420');
  await call('brief_apply', { ...base, previewFingerprint: '0'.repeat(64), draftSha256: '0'.repeat(64) }, 'RG420');
  await call('recipes', { path: 'main.rg' }, 'RG420');
  assert.equal(existsSync(join(root, 'build')), false);
  assert.equal(disk(), original);
});

test('Studio previews a self-contained read-only recipe with catalogued settings and no project changes', studio, async t => {
  const { root, call, base, original, disk, url } = await workshop(t);
  assert.equal((await fetch(url.origin + '/recipe-dialog.mjs')).status, 200);
  const catalogue = await call('recipes', {});
  assert.deepEqual(catalogue, JSON.parse(JSON.stringify(recipeNames.map(name => ({ name, params: recipe(name).params })))));
  const bad = await call('brief_preview', { ...base, frame: 0, args: { length: 0.221 } }, 'RG446');
  assert.equal(bad.parameter, 'parts[0].args.length');
  await call('brief_preview', { ...base, frame: 0, args: { core: 'red' } }, 'RG446');
  await call('brief_preview', { ...base, frame: 0, args: { typo: true } }, 'RG446');
  const draft = await call('brief_preview', { ...base, frame: 0 });
  assert.equal(draft.applied, false);
  assert.equal(draft.source, composeModel(draft.plan));
  assert.equal(draft.sha256, hash(draft.source));
  assert.equal(draft.picture.sha256, hash(Buffer.from(draft.png, 'base64')));
  assert.equal(draft.frames, 48);
  assert.match(draft.recipeToken, /^[0-9a-f]{64}$/);
  await call('brief_apply', { ...base, recipeToken: draft.recipeToken, draftSha256: draft.sha256, previewFingerprint: draft.fingerprint }, 'RG414');
  assert.equal(existsSync(join(root, 'build')), false);
  assert.equal(disk(), original);
});

test('Studio keeps the original Desk Plant glaze until an explicit color is reviewed', studio, async t => {
  const { call, base, original, disk } = await workshop(t, true);
  const plant = { ...base, recipe: 'DeskPlant' };
  const native = await call('brief_preview', { ...plant, frame: 4 });
  assert.deepEqual(native.plan.parts[0].args, { fine: true });
  assert.doesNotMatch(native.source, /cfg_prop_pot/);
  const save = { ...plant, recipeToken: native.recipeToken, draftSha256: native.sha256, previewFingerprint: native.fingerprint };
  await call('brief_apply', { ...save, args: { pot: '#245b95' } }, 'RG426');
  assert.equal(disk(), original);
  for (const pot of ['', '#abc', 'blue', '245b95']) {
    const failure = await call('brief_preview', { ...plant, args: { pot }, frame: 4 }, 'RG446');
    assert.equal(failure.parameter, 'parts[0].args.pot');
  }
  const args = { pot: '#245b95' };
  const glaze = await call('brief_preview', { ...plant, args, frame: 4 });
  assert.deepEqual(glaze.plan.parts[0].args, { fine: true, ...args });
  assert.match(glaze.source, /cfg_prop_pot: String = control\("#245b95", format = "hex6"\)/);
  assert.notEqual(glaze.picture.sha256, native.picture.sha256);
  assert.equal(disk(), original);
});

test('Studio binds the exact prop to its reviewed settings, entry, source digest and Film, and replays history', studio, async t => {
  const { file, call, base, original, disk } = await workshop(t, true);
  const input = { ...base, args: { length: 0.15, color: '#a94255' } };
  const draft = await call('brief_preview', { ...input, frame: 47 });
  assert.equal(draft.picture.frame, 47);
  const save = { ...input, recipeToken: draft.recipeToken, draftSha256: draft.sha256, previewFingerprint: draft.fingerprint };
  for (const changes of [{ recipe: 'DeskFan' }, { args: {} }, { args: { ...input.args, length: 0.18 } },
    { recipeToken: '0'.repeat(64) }, { draftSha256: '0'.repeat(64) }, { previewFingerprint: '0'.repeat(64) }]) {
    await call('brief_apply', { ...save, ...changes }, 'RG426');
  }
  await call('brief_preview', { ...input, frame: 0, path: 'other.rg' }, 'RG447');
  await call('draft_keep', { path: base.path, text: original + '// pending\n', expectedSha256: base.expectedSha256 });
  await call('brief_apply', save, 'RG411');
  await call('draft_drop', { path: base.path });
  writeFileSync(file, original + '// external edit\n');
  await call('brief_apply', save, 'RG411');
  assert.equal(disk(), original + '// external edit\n');
  writeFileSync(file, original);
  const saved = await call('brief_apply', { ...save, args: { color: '#a94255', length: 0.15 } });
  assert.equal(saved.sha256, draft.sha256);
  assert.equal(saved.fingerprint, draft.fingerprint);
  assert.equal(disk(), draft.source);
  await call('brief_history', { path: base.path, text: original, expectedSha256: saved.sha256, historyToken: saved.historyToken });
  assert.equal(disk(), original);
  await call('brief_history', { path: base.path, text: draft.source, expectedSha256: base.expectedSha256, historyToken: saved.historyToken });
  assert.equal(disk(), draft.source);
});

async function openDialog(t, writable, viewport) {
  const { chromium } = await import('playwright');
  const setup = await workshop(t, writable);
  const session = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => session.close());
  const page = await session.newPage({ viewport });
  const errors = [];
  page.on('pageerror', problem => errors.push(problem.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(process.env.CI ? 60_000 : 20_000);
  await page.goto(setup.url.href);
  await page.getByAltText('Block, initial view').waitFor();
  const trigger = page.getByRole('button', { name: 'Draft model' });
  const dialog = page.getByRole('dialog', { name: 'Draft a model' });
  const picture = dialog.locator('#brief-picture');
  const apply = dialog.getByRole('button', { name: 'Replace file' });
  const source = dialog.getByLabel('Generated source');
  const brief = dialog.getByRole('radio', { name: 'Write a brief' });
  const recipes = dialog.getByRole('radio', { name: 'Workshop recipes' });
  const prop = name => dialog.getByRole('button', { name, exact: true });
  async function turntable(name, frame = 4) {
    await dialog.getByAltText(name + ' turntable, frame ' + frame, { exact: true }).waitFor();
  }
  async function open() {
    await trigger.focus();
    await page.keyboard.press('Enter');
    await picture.waitFor();
  }
  async function escape() {
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('#open-model-draft:focus').waitFor();
  }
  async function fits() {
    assert.ok(await dialog.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
        el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth &&
        Array.from(el.querySelectorAll('.recipe-field, #recipe-options button')).every(
          child => child.scrollWidth <= child.clientWidth + 1);
    }));
  }
  async function download(label, filename) {
    const pending = page.waitForEvent('download');
    await dialog.getByRole('link', { name: label }).click();
    const result = await pending;
    assert.equal(result.suggestedFilename(), filename);
    return readFileSync(await result.path(), 'utf8');
  }
  await open();
  return { ...setup, page, dialog, picture, source, apply, brief, recipes, prop, turntable, open, escape, fits, download };
}

test('Studio keeps the brief, repaint and prop independent through keyboard switching and read-only mobile downloads', browser, async t => {
  const { page, dialog, picture, source, apply, brief, recipes, prop, turntable, open, escape, fits, download, original, disk } =
    await openDialog(t, false, { width: 375, height: 720 });
  const list = dialog.getByLabel('Parts list', { exact: true });
  const paint = dialog.getByLabel('Repaint one group');
  await list.fill('A wide box bench (#223344).');
  await paint.fill('Repaint id bench #771122');
  await picture.waitFor();
  const text = await source.inputValue();
  assert.match(text, /#771122/);
  await brief.press('ArrowRight');
  await turntable('Arc Lamp');
  assert.ok(await recipes.isChecked());
  assert.ok(await apply.isHidden());
  assert.equal(await dialog.locator('#recipe-options button').count(), recipeNames.length);
  await fits();
  const height = dialog.getByRole('spinbutton', { name: /Hinge height/ });
  const enamel = dialog.getByRole('textbox', { name: 'Enamel', exact: true });
  const picker = dialog.getByLabel('Pick enamel color');
  const fine = dialog.getByRole('checkbox', { name: 'Fine detail' });
  assert.equal(await height.inputValue(), '306');
  await height.fill('601');
  await dialog.getByRole('alert').filter({ hasText: /190–600 mm/ }).waitFor();
  assert.equal(await height.getAttribute('aria-invalid'), 'true');
  assert.ok(await picture.isHidden());
  assert.ok(await dialog.locator('#brief-plan').isHidden());
  await height.fill('240');
  await enamel.fill('#11223344');
  assert.equal(await enamel.inputValue(), '#11223344');
  assert.ok(await picker.isHidden());
  await dialog.getByRole('alert').filter({ hasText: /#RRGGBB/ }).waitFor();
  assert.equal(await enamel.getAttribute('aria-errormessage'), 'recipe-error');
  assert.ok(await dialog.locator('#recipe-error').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  await enamel.fill('#1256DC');
  assert.equal(await picker.inputValue(), '#1256dc');
  await picker.fill('#ac507a');
  await fine.uncheck();
  await turntable('Arc Lamp');
  assert.equal(await enamel.inputValue(), '#ac507a');
  const plan = JSON.parse(await download('Plan JSON', 'ArcLamp.json'));
  assert.equal(plan.parts[0].args.height, 0.24);
  assert.equal(plan.parts[0].args.color, '#ac507a');
  assert.equal(plan.parts[0].args.fine, false);
  const program = composeModel(plan);
  await dialog.getByText('Generated source').click();
  assert.equal(await source.inputValue(), program);
  assert.equal(await download('Download .rg', 'ArcLamp.rg'), program);
  await page.setViewportSize({ width: 320, height: 480 });
  await fits();
  await prop('Pencil Cup').press('Enter');
  await turntable('Pencil Cup');
  await fits();
  const count = dialog.getByRole('slider', { name: 'Pencils slider' });
  await count.press('Home');
  assert.equal(await dialog.getByRole('spinbutton', { name: 'Pencils' }).inputValue(), '0');
  await prop('Arc Lamp').press('Enter');
  await turntable('Arc Lamp');
  assert.equal(await height.inputValue(), '240');
  assert.equal(await source.inputValue(), program);
  await recipes.press('ArrowLeft');
  await picture.waitFor();
  assert.ok(await brief.isChecked());
  assert.equal(await list.inputValue(), 'A wide box bench (#223344).');
  assert.equal(await paint.inputValue(), 'Repaint id bench #771122');
  assert.equal(await source.inputValue(), text);
  await brief.press('ArrowRight');
  await turntable('Arc Lamp');
  assert.equal(await source.inputValue(), program);
  await escape();
  await open();
  assert.ok(await dialog.locator('#recipe-mode:focus').isVisible());
  assert.equal(await source.inputValue(), program);
  await prop('Reset prop').press('Enter');
  await turntable('Arc Lamp');
  assert.equal(await height.inputValue(), '306');
  assert.ok(await fine.isChecked());
  await prop('Pencil Cup').press('Enter');
  assert.equal(await dialog.getByRole('spinbutton', { name: 'Pencils' }).inputValue(), '0');
  await escape();
  assert.equal(await page.locator('#editor').inputValue(), original);
  assert.equal(disk(), original);
});

test('Desk Plant restores its two-tone finish, keeps edits per prop and resets the optional swatch', browser, async t => {
  const { page, dialog, picture, source, recipes, prop, turntable, fits, download } =
    await openDialog(t, false, { width: 681, height: 730 });
  await recipes.check();
  await prop('Desk Plant').click();
  await turntable('Desk Plant');
  const custom = dialog.getByRole('checkbox', { name: 'Custom glaze', exact: true });
  const pot = dialog.getByRole('textbox', { name: 'Pot color', exact: true });
  assert.ok(!await custom.isChecked() && await pot.isHidden());
  assert.doesNotMatch(await source.inputValue(), /cfg_prop_pot/);
  await fits();
  await custom.press('Space');
  await turntable('Desk Plant');
  assert.equal(await pot.inputValue(), '#245b95');
  await pot.fill('plum');
  await dialog.locator('#recipe-error').waitFor();
  assert.ok(await picture.isHidden());
  await pot.fill('#941862');
  await turntable('Desk Plant');
  const plan = JSON.parse(await download('Plan JSON', 'DeskPlant.json'));
  assert.deepEqual(plan.parts[0].args, { fine: true, pot: '#941862' });
  assert.equal(await source.inputValue(), composeModel(plan));
  await page.setViewportSize({ width: 320, height: 640 });
  await fits();
  await custom.uncheck();
  await turntable('Desk Plant');
  assert.doesNotMatch(await source.inputValue(), /cfg_prop_pot/);
  await prop('Desk Fan').click();
  await turntable('Desk Fan');
  await prop('Desk Plant').click();
  await turntable('Desk Plant');
  await custom.check();
  assert.equal(await pot.inputValue(), '#941862');
  await prop('Reset prop').click();
  await turntable('Desk Plant');
  assert.ok(!await custom.isChecked() && await pot.isHidden());
  assert.deepEqual(JSON.parse(await download('Plan JSON', 'DeskPlant.json')).parts[0].args, { fine: true });
});

test('Studio retries a failed catalog, drops delayed previews and saves the reviewed prop with undo and redo', browser, async t => {
  const { page, dialog, picture, source, apply, brief, recipes, prop, turntable, fits, original, disk } =
    await openDialog(t, true, { width: 1280, height: 900 });
  const confirm = dialog.locator('#brief-confirm');
  await confirm.check();
  // Simulate an unavailable catalogue, then an already completed preview
  // whose decoding outlives the switch to a different mode.
  await page.evaluate(() => {
    const fetch = window.fetch;
    let first = true;
    window.fetch = async (url, options) => {
      const { action, input } = JSON.parse(options.body);
      if (action === 'recipes' && first) {
        first = false;
        return Response.json({ diagnostic: { code: 'RG420', message: 'Catalog unavailable.' } }, { status: 400 });
      }
      const response = await fetch(url, options);
      if (action === 'brief_preview' && input.recipe === 'ArcLamp') {
        const payload = await response.json();
        window.fetch = fetch;
        await new Promise(resolve => { window.releaseDraft = resolve; });
        return Response.json(payload);
      }
      return response;
    };
  });
  await brief.press('ArrowRight');
  await dialog.getByRole('alert').filter({ hasText: 'Catalog unavailable.' }).waitFor();
  await prop('Retry loading recipes').click();
  await page.waitForFunction(() => window.releaseDraft);
  assert.ok(await apply.isDisabled());
  assert.equal(await confirm.isChecked(), false);
  await recipes.press('ArrowLeft');
  await picture.waitFor();
  const parts = await source.inputValue();
  await page.evaluate(() => window.releaseDraft());
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await source.inputValue(), parts);
  await brief.press('ArrowRight');
  await prop('Cedar Pencil').press('Enter');
  await turntable('Cedar Pencil');
  await fits();
  await confirm.check();
  const length = dialog.getByRole('spinbutton', { name: /Length/ });
  await length.fill('150');
  await dialog.getByRole('textbox', { name: 'Lacquer', exact: true }).fill('#399585');
  await turntable('Cedar Pencil');
  assert.equal(await confirm.isChecked(), false);
  await confirm.check();
  const pending = await length.evaluate(element => {
    element.value = '151';
    element.dispatchEvent(new Event('input', { bubbles: true }));
    return [document.querySelector('#brief-picture').alt, document.querySelector('#brief-source').value,
      document.querySelector('#brief-download').hasAttribute('href'), document.querySelector('#brief-plan').hasAttribute('href'),
      document.querySelector('#brief-confirm').checked, document.querySelector('#brief-apply').disabled];
  });
  assert.deepEqual(pending, ['Previous preview', '', false, false, false, true]);
  await length.fill('150');
  await turntable('Cedar Pencil');
  const reviewed = modelSource({ recipe: 'CedarPencil', args: { length: 0.15, color: '#399585' } });
  assert.equal(await source.inputValue(), reviewed.source);
  await confirm.check();
  await dialog.getByRole('slider', { name: 'Turntable' }).press('End');
  await turntable('Cedar Pencil', 47);
  assert.equal(await confirm.isChecked(), false);
  assert.equal(disk(), original);
  await confirm.check();
  await apply.click();
  await page.getByAltText('Film, frame 47').waitFor();
  assert.equal(disk(), reviewed.source);
  assert.equal(await page.locator('#editor').inputValue(), reviewed.source);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByAltText('Block, initial view').waitFor();
  assert.equal(disk(), original);
  await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByAltText('Film, frame 0').waitFor();
  assert.equal(disk(), reviewed.source);
});
