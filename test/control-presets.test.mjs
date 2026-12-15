import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { controlPresets } from '../src/studio/control-presets.mjs';
import { launchPlayground } from './playground-browser.mjs';

const long = 'L' + '脚'.repeat(63);
const source = [
  `const coat: String = control("#321132", format = "hex6", label = "Shell", aliases = ["<b>Paint</b>", "لون", "${long}"],`,
  `    choices = [choice("Blackberry", "#321132"), choice("${long}", "#2ec5c1")])`,
  'const tiers: Int = control(2, min = 0, max = 8, step = 2, choices = [choice("None", 0), choice("Odd", 3)])',
  'const warm: Bool = control(true, choices = [choice("Cool", false), choice("Warm", true)])',
  'const span: Length = control(1m, min = 0.5m, max = 2m, step = 0.1m)',
  'fn painted(enabled: Bool, count: Int) -> Mesh {',
  '    if enabled { return box(span, 1m, 1m).paint(coat) }',
  '    return box(span, 0.8m, 0.1m * (count + 1)).paint(coat)',
  '}',
  'const Block = painted(warm, tiers)',
  'export Block to "block.glb"', '',
].join('\n');

test('preset selection keeps exact types, open values and inert alias text', () => {
  class Element extends EventTarget {
    children = [];
    constructor(name) { super(); this.tagName = name; }
    append(...items) { this.children.push(...items); }
    setAttribute() {}
  }
  const row = new Element('div');
  row.ownerDocument = { createElement: name => new Element(name) };
  const graph = compile('main.rg', () => source).declarations;
  const changes = [];
  const show = name => controlPresets(row, graph.get('main.rg#' + name).control, value => changes.push(value));
  assert.equal(show('span'), undefined);
  assert.deepEqual(row.children, []);
  const tint = show('coat');
  const count = show('tiers');
  const heat = show('warm');
  assert.equal(row.children[1].children[1].textContent, '<b>Paint</b>');
  assert.equal(row.children[1].children[2].tagName, 'bdi');
  const [picker, number, toggle] = row.children.filter(item => item.tagName === 'label').map(item => item.children[0]);
  tint('#321132');
  count(7);
  heat(true);
  assert.deepEqual([picker.selectedIndex, number.selectedIndex, toggle.selectedIndex], [1, 0, 2]);
  for (const [select, index] of [[picker, 2], [number, 1], [toggle, 1]]) {
    select.selectedIndex = index;
    select.dispatchEvent(new Event('change'));
  }
  const sync = controlPresets(row, { label: 'Locked', readOnly: true, choices: [{ label: 'Set', value: 1 }] },
    () => assert.fail('locked control edited'));
  sync(1);
  row.children.at(-1).children[0].dispatchEvent(new Event('change'));
  assert.deepEqual(changes, ['#2ec5c1', 0, false]);
});

const wait = process.env.CI ? 90_000 : 30_000;
const skip = !process.env.RIFFGLASS_CHROME || (process.env.RIFFGLASS_PLAYGROUND_BROWSER ?? 'chromium') !== 'chromium';
// ArrowDown opens the native popup on macOS. Type-ahead selects the
// same long option by its initial on all three Chromium hosts.
async function chooseLong(preset) {
  await preset.press('l');
  assert.equal(await index(preset), 2);
}
const picker = page => page.getByRole('combobox', { name: 'Preset for Shell' });
const index = field => field.evaluate(el => el.selectedIndex);
async function fits(page, selector) {
  await page.getByText('Aliases (3)', { exact: true }).click();
  assert.equal(await page.locator('.control-aliases b').count(), 0);
  assert.equal(await page.locator('.control-aliases bdi').first().textContent(), '<b>Paint</b>');
  assert.ok(await page.locator(selector).evaluateAll(rows =>
    rows.length === 4 && rows.every(row => row.clientWidth >= row.scrollWidth) && document.documentElement.scrollWidth <= innerWidth));
}

test('Playground presets follow keyboard edits, custom values, undo and new source on a narrow screen', {
  skip, timeout: wait * 3,
}, async t => {
  const { browser, home } = await launchPlayground(t);
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(wait);
  await page.goto(home);
  await page.waitForFunction(() => window.riffglassPlayground?.ready);
  await page.fill('#source', source);
  const preset = picker(page);
  await preset.waitFor();
  assert.equal(await page.locator('#fields select').count(), 3);
  await fits(page, '.setting');
  await chooseLong(preset);
  assert.equal(await page.inputValue('#source'), source.replace('#321132', '#2ec5c1'));
  await page.fill('#setting-0', '#ab9282');
  await page.press('#setting-0', 'Enter');
  assert.equal(await index(preset), 0);
  await page.click('#undo');
  assert.equal(await index(preset), 2);
  await page.click('#undo');
  assert.equal(await index(preset), 1);
  await page.fill('#source', source.replace('Blackberry', 'Berry'));
  await preset.locator('option', { hasText: /^Berry$/ }).waitFor({ state: 'attached' });
});

test('Studio presets update drafts and use the existing review and undo workflow', {
  skip: skip || process.env.RIFFGLASS_STUDIO_TEST !== '1', timeout: wait * 3,
}, async t => {
  const { initializeProject } = await import('../src/templates.mjs');
  const { serveStudio } = await import('../src/studio/server.mjs');
  const { chromium } = await import('playwright');
  const root = mkdtempSync(join(tmpdir(), 'riffglass-presets-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const file = join(root, 'main.rg');
  writeFileSync(file, source);
  const server = await serveStudio(root, { allowWrite: true });
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  page.setDefaultTimeout(wait);
  await page.goto(server.url);
  await page.getByRole('button', { name: 'GLB Block' }).click();
  await page.getByRole('tab', { name: 'Controls' }).click();
  const preset = picker(page);
  await preset.waitFor();
  await fits(page, '.control-form');
  await chooseLong(preset);
  const value = page.getByRole('textbox', { name: 'Shell', exact: true });
  assert.equal(await value.inputValue(), '#2ec5c1');
  await page.getByRole('button', { name: 'Reset Shell to the source value' }).click();
  assert.equal(await index(preset), 1);
  await chooseLong(preset);
  await page.locator('.control-form').filter({ has: preset }).getByRole('button', { name: 'Preview change' }).click();
  await page.locator('#control-review').waitFor();
  assert.equal(readFileSync(file, 'utf8'), source);
  await page.click('#control-apply');
  await page.getByText('Control edit applied', { exact: true }).waitFor();
  assert.equal(readFileSync(file, 'utf8'), source.replace('#321132', '#2ec5c1'));
  await page.click('#control-undo');
  await page.getByText('Control edit undone', { exact: true }).waitFor();
  assert.equal(await index(preset), 1);
  assert.equal(readFileSync(file, 'utf8'), source);
});
