import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import test from 'node:test';
import validator from 'gltf-validator';
import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { pngPixels } from '../src/png-input.mjs';
import { launchPlayground } from './playground-browser.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { createCore } from '../src/core.mjs';
import { examples } from '../playground/examples.mjs';
import { literalEdits } from '../playground/controls.mjs';

function controls(text) {
  const program = compile('main.rg', () => text);
  return [...program.declarations].filter(([, d]) => d.control)
    .map(([id, { type, control }]) => ({ id, type, control }));
}

test('live controls change only their literal, track neighboring spans and group a drag for exact undo', () => {
  const original = [
    '// keep indentation and comments',
    'const tilt: Angle = control(-  1.50deg, min = -90deg, max = 90deg, step = 1deg) ' +
      'const title: String = control("Hello") const gate: Bool = control(false)',
    'const count: Int = control(1, min = 1, max = 10, step = 1)',
    '',
  ].join('\r\n');
  let source = original;
  const edits = literalEdits(() => source, (file, text) => {
    assert.equal(file, 'main.rg');
    source = text;
  });
  const [tilt, title, gate, count] = controls(source).map(d => d.id);
  edits.bind(controls(source));
  edits.edit(tilt, 1, true);
  edits.bind(controls(source)); // Worker catches up during a drag.
  edits.edit(tilt, 57, true);
  edits.finish();
  const changed = original.replace('-  1.50deg', '57deg');
  assert.equal(source, changed);
  assert.equal(edits.jump(title).offset, changed.indexOf('"Hello"'));
  const message = 'Sign "A"\n</textarea>\\next';
  edits.edit(title, message);
  edits.edit(gate, true);
  assert.equal(source, changed.replace('"Hello"', JSON.stringify(message)).replace('false', 'true'));
  assert.deepEqual(controls(source).map(d => d.control.value), [57, message, true, 1]);
  edits.bind(controls(source));
  for (let i = 0; i < 3; i++) edits.history(false);
  assert.equal(source, original);
  assert.ok(!edits.canUndo && edits.canRedo);
  edits.history(true);
  assert.equal(source, changed);
  for (const invalid of [0, 11, 1.5, NaN, true, '1']) {
    assert.throws(() => edits.edit(count, invalid), { code: 'RG429' });
  }
  assert.throws(() => edits.edit(title, 'x'.repeat(4097)), /4096/);
  assert.equal(source, changed);
  edits.edit(count, 9);
  assert.equal(edits.canRedo, false);
  const typed = source + '// manually edited';
  source = typed;
  assert.throws(() => edits.edit(tilt, 1), /source changed/);
  assert.throws(() => edits.history(false), /source changed/);
  assert.equal(source, typed);
  edits.reset();
  assert.ok(!edits.canUndo && !edits.canRedo);
  assert.throws(() => edits.edit(count, 2), /no longer/);
});

test('all example targets respond to controls at both ends of their ranges', () => {
  const core = createCore();
  for (const [name, source] of examples) for (const bound of ['min', 'max']) {
    let text = source;
    const edits = literalEdits(() => text, (_, updated) => { text = updated; });
    edits.bind(controls(text));
    for (const { id, control } of edits.controls) {
      if (control.kind === 'number') edits.edit(id, control[bound]);
    }
    const program = compile('main.rg', () => text);
    for (const target of program.exports.values()) {
      const declarations = reachable(program, target.id, target.settings);
      assert.ok([...declarations.values()].some(d => d.control), name + ' / ' + target.name);
      const evaluate = core.createEvaluator(declarations, {
        bakeTexture(id, size, make) {
          return { id, width: size, height: size, rgba: Buffer.from(make()).toString('base64') };
        },
      });
      const value = evaluate.evaluate(target.id);
      if (target.type === 'Video') core.timeline(value).sample(core.zero);
      if (target.type === 'Game' && ['grid', 'stage'].includes(value.kind)) core.makeAuthoredGame(value, evaluate);
    }
  }
});

const noChromium = !process.env.RIFFGLASS_CHROME || (process.env.RIFFGLASS_PLAYGROUND_BROWSER ?? 'chromium') !== 'chromium';
const wait = process.env.CI ? 60_000 : 15_000;
async function open(browser, home, t, mobile = false) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 760 };
  const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(wait);
  const settled = async () => {
    await page.waitForFunction(() => window.riffglassPlayground?.ready && !document.body.dataset.compiling);
    assert.match(await page.textContent('#problem'), /^No problems/);
  };
  await page.goto(home);
  await settled();
  assert.equal(await page.textContent('#play'), 'Play', 'Reduced motion starts paused.');
  assert.equal(await page.locator('#fields .setting').count(), 6);
  return { page, settled };
}

async function download(page, selector, expected) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  assert.equal(download.suggestedFilename(), expected);
  return readFileSync(await download.path());
}

async function picture(page) {
  const bytes = await download(page, '#download', 'Turn.png');
  const pixels = pngPixels(bytes, 960, 540);
  assert.ok(pixels, 'Valid 960 × 540 PNG');
  let lit = 0;
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 180 && pixels[i + 1] > 140 && pixels[i + 3]) lit++;
  assert.ok(lit > 2000, 'The lit lens is visible in the downloaded picture.');
  return pixels;
}

async function geometry(page) {
  const bytes = await download(page, '#download', 'Beacon.glb');
  const report = await validator.validateBytes(bytes);
  assert.equal(report.issues.numErrors, 0);
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  const colors = new Set();
  scene.traverse(object => { if (object.isMesh) colors.add(object.material.color.getHexString()); });
  return { height: new Box3().setFromObject(scene, true).getSize(new Vector3()).y, colors };
}

test('a control edit reaches the paused film pixels, source, independent GLB reader and history', {
  skip: noChromium, timeout: wait * 4,
}, async t => {
  const { browser, home } = await launchPlayground(t);
  const { page, settled } = await open(browser, home, t);
  const source = await page.inputValue('#source');
  const initial = await picture(page);
  const enter = async (selector, value) => {
    await page.fill(selector, value);
    await page.press(selector, 'Enter');
  };
  await enter('#setting-0', '#abcd');
  assert.match(await page.textContent('#control-note'), /hexadecimal/);
  await enter('#setting-2', '99');
  assert.match(await page.textContent('#control-note'), /0\.35m.*1\.15m/);
  assert.equal(await page.inputValue('#source'), source);
  // A worker can report a completed draw before Chromium has published it
  // to the page. Keep the transferred canvas readback on its previous frame
  // through the next download, without changing the worker or its renderer.
  const restore = await page.evaluateHandle(() => {
    const stage = document.querySelector('#stage');
    const previous = new OffscreenCanvas(stage.width, stage.height);
    previous.getContext('2d').drawImage(stage, 0, 0);
    const proto = CanvasRenderingContext2D.prototype;
    const draw = proto.drawImage;
    proto.drawImage = function (image, ...args) {
      return draw.call(this, image === stage ? previous : image, ...args);
    };
    return () => { proto.drawImage = draw; };
  });
  await enter('#setting-0', '#38cfdf');
  await settled();
  assert.equal(await page.inputValue('#source'), source.replace('#df5835', '#38cfdf'));
  assert.equal(await page.textContent('#play'), 'Play');
  const changed = await picture(page);
  await restore.evaluate(reset => reset());
  await restore.dispose();
  let switched = 0;
  for (let i = 0; i < changed.length; i += 4) {
    if (initial[i] - changed[i] > 20 && changed[i + 2] - initial[i + 2] > 20) switched++;
  }
  assert.ok(switched > 1500, 'The red enamel turns cyan in the downloaded picture.');
  await page.fill('#time', '0.5');
  await enter('#setting-5', '6');
  await settled();
  assert.equal(await page.textContent('#clock'), '3.00 / 6.00 s');
  await page.fill('#time', '1');
  await page.waitForFunction(() => document.querySelector('#clock').textContent === '6.00 / 6.00 s');
  await picture(page);
  await page.selectOption('#target', 'Beacon');
  await settled();
  assert.equal(await page.locator('#fields .setting').count(), 4, 'No camera or film controls on the model.');
  assert.ok(await page.isDisabled('#undo'));
  await page.click('#inspector summary');
  assert.equal(await page.locator('#parts li').count(), 17);
  assert.match(await page.locator('#parts li').first().textContent(), /base.*#38cfdf.*Metallic 0\.24.*Roughness 0\.28/);
  const first = await geometry(page);
  assert.ok(first.colors.has('38cfdf'), 'The GLB uses the new enamel.');
  await page.getByRole('slider', { name: 'Lens height slider' }).fill('1.02');
  await settled();
  const taller = await geometry(page);
  assert.ok(Math.abs(taller.height - first.height - 0.30) < 0.001);
  assert.match(await page.textContent('#note'), /17 parts.*triangles/);
  await enter('#setting-3', '9');
  await settled();
  assert.match(await page.textContent('#note'), /20 parts/);
  assert.equal(await page.locator('#parts li:visible').count(), 20);
  await page.click('#undo');
  await settled();
  assert.equal(await page.inputValue('#setting-3'), '6');
  await page.click('#redo');
  await settled();
  const edited = source.replace('#df5835', '#38cfdf').replace('0.72m', '1.02m').replace('control(3s', 'control(6s')
    .replace('control(6,', 'control(9,');
  assert.equal((await download(page, '#source-download', 'main.rg')).toString(), edited);
  await page.fill('#source', 'const Wrong = box(1m)');
  assert.ok(await page.isDisabled('#download'));
  await page.locator('#problem.bad').waitFor();
  assert.ok(await page.locator('#fields').evaluate(el => el.inert));
  assert.ok(await page.isDisabled('#download'));
  await page.press('#problem', 'Enter');
  assert.ok(await page.locator('#source').evaluate(el => el === document.activeElement));
});

test('the mobile preview fits, handles touch, and edits the authoring file through a shared link', {
  skip: noChromium, timeout: wait * 4,
}, async t => {
  const { browser, home } = await launchPlayground(t);
  const { page, settled } = await open(browser, home, t, true);
  async function fit() {
    const layout = await page.evaluate(() => {
      const view = document.querySelector('canvas:not([hidden])').getBoundingClientRect();
      const rows = [...document.querySelectorAll('.setting, .setting-input')];
      return {
        fits: document.documentElement.scrollWidth <= innerWidth && rows.every(el => el.scrollWidth <= el.clientWidth),
        first: view.top < innerHeight / 3 && view.bottom < innerHeight,
      };
    });
    assert.deepEqual(layout, { fits: true, first: true });
  }
  await fit();
  await page.setViewportSize({ width: 320, height: 640 });
  await fit();
  await page.setViewportSize({ width: 390, height: 844 });
  const height = page.getByRole('slider', { name: 'Lens height slider' });
  const box = await height.boundingBox();
  await height.tap({ position: { x: box.width - 10, y: box.height / 2 } });
  await settled();
  assert.ok(Number(await page.inputValue('#setting-2')) > 0.9);
  await page.tap('#undo');
  await settled();
  assert.equal(await page.inputValue('#setting-2'), '0.72');

  const parts = `// Controls defined beside the code.
pub const width: Length = control(0.7m, min = 0.1m, max = 2m, step = 0.1m, label = "<b>Width</b>")
pub const tall: Bool = control(false, label = "Upright")
pub const caption: String = control("A", label = "Name", description = "Try a short word.")
pub const other: Bool = control(true)
`.replaceAll('\n', '\r\n');
  const main = `use "parts.rg"
const tint: String = control("#7b4192")
fn height() -> Length {
    if tall { return 2m }
    if caption == "A" { return 1m }
    return 1.5m
}
const Block = box(width, height(), 1m).paint(tint)
export Block to "block.glb"`;
  await page.setInputFiles('#picked', { name: 'parts.rg', mimeType: 'text/plain', buffer: Buffer.from(parts) });
  await page.locator('#files li').filter({ hasText: 'parts.rg' }).waitFor();
  await page.fill('#source', main);
  await settled();
  assert.deepEqual(await page.locator('.setting label').allTextContents(), ['tint', '<b>Width</b>', 'Upright', 'Name']);
  assert.equal(await page.locator('.setting label b').count(), 0);
  await page.fill('#setting-1', '1.2');
  await page.press('#setting-1', 'Enter');
  await settled();
  assert.equal(await page.inputValue('#source'), main);
  assert.match(await page.textContent('#note'), /^1\.2 × 1 × 1 m/);
  await page.tap('#setting-2');
  await settled();
  assert.match(await page.textContent('#note'), /^1\.2 × 2 × 1 m/);
  const typed = 'Sign "A"\n</textarea><i>Hi</i>';
  await page.fill('#setting-3', typed);
  await page.press('#setting-3', 'Enter');
  await settled();
  await page.getByRole('button', { name: 'Show <b>Width</b> in parts.rg at line 2' }).tap();
  assert.equal(await page.locator('#source').evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '1.2m');
  const edited = parts.replace('0.7m', '1.2m').replace('false', 'true').replace('"A"', JSON.stringify(typed));
  assert.equal((await download(page, '#source-download', 'parts.rg')).toString(), edited);
  assert.equal(await page.locator('.setting i').count(), 0);
  await page.fill('#setting-0', '#d04e1b');
  await page.press('#setting-0', 'Enter');
  await settled();
  await page.tap('#share');
  await page.waitForFunction(() => location.hash.startsWith('#work='));
  const reader = await browser.newPage({ reducedMotion: 'reduce' });
  await reader.goto(page.url());
  await reader.waitForFunction(() => window.riffglassPlayground?.ready && !document.body.dataset.compiling);
  assert.equal(await reader.inputValue('#source'), main.replace('#7b4192', '#d04e1b'));
  assert.equal(await reader.inputValue('#setting-1'), '1.2');
  assert.ok(await reader.isChecked('#setting-2'));
  assert.equal(await reader.inputValue('#setting-3'), typed);

  // Switch tabs inside the editor's debounce window, then reload without
  // a hash. IndexedDB must contain the draft rather than its older copy.
  await page.tap('button[title="Edit parts.rg"]');
  await page.evaluate(() => {
    const source = document.getElementById('source');
    source.value = source.value.replace('1.2m', '1.4m');
    source.dispatchEvent(new Event('input'));
    document.querySelector('button[title="Edit main.rg"]').click();
  });
  await settled();
  assert.ok(!new URL(page.url()).hash);
  await page.waitForFunction(() => document.querySelector('#storage').dataset.state === 'saved');
  await page.reload();
  await settled();
  assert.equal(await page.inputValue('#setting-1'), '1.4');

  // Free text can happen to look like a color. Keep its field and history.
  await page.fill('#setting-3', '#abcdef');
  await page.press('#setting-3', 'Enter');
  await settled();
  await page.tap('#undo');
  await settled();
  assert.equal(await page.inputValue('#setting-3'), typed);

  // A large, poorly compressible comment exceeds the argument limit
  // when the packed bytes are spread into one fromCharCode call.
  const padding = Array.from({ length: 4500 }, (_, i) => createHash('sha256').update(String(i)).digest('base64')).join('');
  const long = main + '\n// ' + padding;
  await page.fill('#source', long);
  await settled();
  await page.tap('#share');
  await page.waitForFunction(() => location.hash.length > 150000);
  await reader.goto(page.url());
  await reader.reload();
  await reader.waitForFunction(() => window.riffglassPlayground?.ready && !document.body.dataset.compiling);
  assert.equal((await reader.inputValue('#source')) === long, true);
});
