import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pngPixels } from '../src/png-input.mjs';
import { launchPlayground } from './playground-browser.mjs';

const noChrome = !process.env.RIFFGLASS_CHROME || (process.env.RIFFGLASS_PLAYGROUND_BROWSER ?? 'chromium') !== 'chromium';
const wait = process.env.CI ? 60_000 : 15_000;

test('the software playground restores full frames after a slider drag, pause, cancel or keyboard edit', {
  skip: noChrome, timeout: wait * 4,
}, async t => {
  // --disable-webgl alone still leaves WebGL2 available inside Chromium workers.
  const { browser, home } = await launchPlayground(t, [
    '--disable-webgl', '--disable-webgl2', '--disable-3d-apis', '--disable-gpu', '--disable-software-rasterizer',
  ]);
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(wait);
  const settle = async () => {
    await page.waitForFunction(() => window.riffglassPlayground?.ready && !document.body.dataset.compiling);
    assert.match(await page.textContent('#problem'), /^No problems/);
    assert.ok(await page.isVisible('#flat') && await page.isHidden('#draft') && await page.isHidden('#draft-note'));
    assert.ok(await page.isEnabled('#download'));
  };
  await page.goto(home);
  await settle();
  const source = `const width: Length = control(0.72m, min = 0.35m, max = 1.15m, step = 0.01m)
const Block = box(width, 1m, 1m).paint("#ff8030")
video Spin { sequence [Block.turntable(2s)] }
export Spin to "spin.mp4" at 30fps`;
  await page.fill('#source', source);
  await settle();
  const picture = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
    const pixels = pngPixels(readFileSync(await file.path()), 960, 540);
    assert.ok(pixels);
    return createHash('sha256').update(pixels).digest('hex');
  };
  const original = await picture();
  const slider = page.getByRole('slider', { name: 'width slider' });
  const box = await slider.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 10, y);
  await page.mouse.down();
  // Keep moving the native range while awaiting a slower software raster.
  await slider.evaluate(field => {
    let step = 0;
    const update = setInterval(() => {
      field.value = String(0.4 + (step++ % 20) * 0.03);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      if (!document.getElementById('draft').hidden || step > 400) clearInterval(update);
    }, 55);
    field.addEventListener('pointerup', () => clearInterval(update), { once: true });
  });
  await page.waitForSelector('#draft:not([hidden])');
  assert.ok(await page.isVisible('#draft-note') && await page.isDisabled('#download'));
  await page.mouse.move(box.x + box.width - 10, y);
  await page.mouse.up();
  await settle();
  const changed = await picture();
  const edited = await page.inputValue('#source');
  assert.notEqual(changed, original);
  await page.click('#undo');
  await settle();
  assert.equal(await page.inputValue('#source'), source);
  assert.equal(await picture(), original);
  // Recompile the exact same source outside a gesture. The result must
  // include every final pixel from the ordinary 480 × 270 preview.
  await page.fill('#source', edited);
  await settle();
  assert.equal(await picture(), changed);

  const pointer = async (event, width) => slider.evaluate((field, { event, width }) => {
    field.dispatchEvent(new PointerEvent(event, { pointerId: 9, isPrimary: true, button: 0, bubbles: true }));
    if (width) {
      field.value = width;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, { event, width });
  await pointer('pointerdown', '0.72');
  await settle(); // A stationary pointer gets a full preview before release.
  await pointer('pointerup');
  assert.equal(await picture(), original);
  await pointer('pointerdown', '0.48');
  await pointer('pointercancel');
  await settle();
  const cancel = await picture();
  assert.notEqual(cancel, original);
  await page.evaluate(() => {
    const draft = document.getElementById('draft');
    new MutationObserver(() => { document.body.dataset.sawDraft = 'yes'; }).observe(draft, { attributes: true });
  });
  await slider.press('ArrowRight');
  await settle();
  assert.equal(await page.inputValue('#setting-0'), '0.49');
  assert.equal(await page.getAttribute('body', 'data-saw-draft'), null);
  assert.deepEqual(errors, []);
});
