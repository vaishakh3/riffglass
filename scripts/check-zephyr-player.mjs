// Run from a checkout with Playwright and Chromium. The default checks both
// complete flights. --mode webgpu checks the first bell. --out saves pictures.
// A controlled animation clock tests input timing, not rendering throughput.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { createZephyr } from '../docs/examples/zephyr/create.mjs';
import { validateCommands } from '../src/game-recording.mjs';
import { build } from '../src/jobs.mjs';
import { loadProject } from '../src/project.mjs';

const { values: { mode, out, chrome } } = parseArgs({ options: {
  mode: { type: 'string' }, out: { type: 'string' }, chrome: { type: 'string' },
} });
if (mode !== undefined && !['keyboard', 'touch', 'webgpu'].includes(mode)) throw new Error('Choose --mode keyboard, touch or webgpu.');
if (out) mkdirSync(out, { recursive: true });
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const marks = new Map([
  [15, 'HOLD TO FLY'], [29, 'RELEASE TO DIP'], [54, '1 / 3 · 491 PTS'],
  [106, '2 / 3 · 988 PTS'], [160, '3 / 3 · 1484 PTS'], [223, 'DELIVERED'],
]);

async function play(browser, profile, root, built, commands) {
  const touch = profile === 'touch', gpu = profile === 'webgpu';
  const viewport = touch ? { width: 390, height: 844 } : { width: 1152, height: 648 };
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch });
  page.setDefaultTimeout(150_000);
  await page.context().setOffline(true);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
  // Count sound buffers that actually reach Web Audio. Keep playback intact.
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    window.starts = 0;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.starts++;
      return start.apply(this, args);
    };
  });
  const epoch = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: epoch });
  const url = pathToFileURL(join(root, built.output));
  if (gpu) url.searchParams.set('renderer', 'webgpu');
  await page.goto(url.href);
  await page.waitForSelector('#view[data-mode=title]');
  if (gpu) await page.waitForSelector('canvas[data-renderer=webgpu], canvas[data-renderer-fallback]');
  await page.clock.pauseAt(new Date(+epoch + 180_000));
  const byId = id => page.locator('#' + id);
  const click = id => byId(id).evaluate(button => button.click());
  const text = id => byId(id).textContent();
  const canvas = page.locator('canvas[data-renderer]').first();
  const hud = () => byId('hud').getAttribute('data-text');
  const stage = async () => {
    const data = await canvas.evaluate(c => ({ ...c.dataset }));
    assert.equal(data.renderer, gpu ? 'webgpu' : 'webgl2', data.rendererFallback);
    assert.equal(await text('game-error'), '');
    assert.deepEqual(errors, []);
  };
  const picture = async name => {
    if (out) await page.screenshot({ path: join(out, profile + '-' + name + '.jpg'), quality: 94 });
  };
  const center = async target => {
    const box = await target.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  await stage();
  assert.equal(await text('game-heading'), 'Zephyr');
  assert.equal(await text('menu-play'), 'Take flight');
  assert.doesNotMatch(await text('game-hints'), /Move/);
  await picture('title');
  await click('menu-settings');
  await byId('game-resolution').selectOption('640');
  await click('settings-close');
  const { x, y } = await center(byId('menu-play'));
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  assert.equal(await canvas.getAttribute('width'), '640');
  assert.equal(await byId('hud').getAttribute('width'), '1440');
  assert.equal(await page.locator('.controls button:visible').count(), touch ? 1 : 0);

  // Playwright tap() cannot sustain a hold. The first contact is on the
  // picture, then use the real Lift control for both remaining holds.
  const client = touch && await page.context().newCDPSession(page);
  const lift = page.getByRole('button', { name: 'Lift', exact: true });
  const press = async (index, down) => {
    if (touch) {
      const point = down && await center(index === 0 ? canvas : lift);
      await client.send('Input.dispatchTouchEvent', {
        type: down ? 'touchStart' : 'touchEnd', touchPoints: down ? [{ ...point, id: 1 }] : [],
      });
    } else {
      const key = index === 1 ? 'ArrowUp' : 'Space';
      if (down) await page.keyboard.down(key);
      else await page.keyboard.up(key);
    }
  };
  const stop = gpu ? 54 : 224;
  const ms = tick => tick ? Math.ceil(tick * 1000 / 30 + 0.2) : 0;
  let tick = 0, index = 0;
  for (const { ticks, keys } of commands) {
    const held = keys.includes('action');
    if (held) await press(index, true);
    const end = Math.min(stop, tick + ticks);
    while (tick < end) {
      // Stay under the player's 250 ms catch-up limit and visit each mark.
      const next = Math.min(end, tick + 7, ...[...marks.keys()].filter(t => t > tick));
      await page.clock.fastForward(ms(next) - ms(tick));
      tick = next;
      assert.equal(await text('ticks'), 'Tick ' + tick);
      if (marks.has(tick)) {
        const words = await hud();
        assert.ok(words.includes(marks.get(tick)), 'Unexpected HUD at tick ' + tick + ' — ' + words);
        if (touch) {
          const readout = byId('game-readout');
          assert.equal((await readout.textContent()).replace(/\s+/g, ' '), words);
          const points = readout.locator('span').filter({ hasText: / PTS$/ });
          assert.ok(await points.evaluate(el => el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))));
        }
        if ([29, 54, 223].includes(tick)) await picture(tick);
        if (touch && tick === 15) {
          await page.setViewportSize({ width: 844, height: 390 });
          await center(lift);
          await picture('landscape');
          await page.setViewportSize(viewport);
        }
      }
    }
    if (held) await press(index++, false);
    await stage();
    if (tick === stop) break;
  }
  assert.equal(tick, stop);
  const sounds = await page.evaluate(() => window.starts);
  assert.equal(sounds, gpu ? 2 : 5);
  const score = gpu ? '491 pts' : '1484 pts';
  if (!gpu) {
    assert.equal(await byId('view').getAttribute('data-mode'), 'result');
    assert.equal(await text('game-heading'), 'First class');
    assert.equal(await text('menu-state'), score);
    assert.match(await text('game-best'), /New personal best/);
    await picture('result');
    await click('game-session');
    const pending = page.waitForEvent('download');
    await click('download-inputs');
    const recorded = json(await (await pending).path());
    assert.equal(recorded.version, built.fingerprint);
    assert.equal(validateCommands(recorded.commands), stop);
    const timeline = list => list.flatMap(c => Array(c.ticks).fill(
      c.pointer?.phase === 'press' || c.pointer?.phase === 'hold' ? 'picture' : c.keys.join('')));
    const expected = timeline(commands);
    if (touch) expected.fill('picture', 15, 36);
    else expected.fill('up', 85, 135);
    assert.deepEqual(timeline(recorded.commands), expected);
    if (touch) assert.equal(recorded.commands.find(c => c.pointer?.phase === 'hold')?.ticks, 20);
    await page.keyboard.press('Escape');
    await click('menu-play');
    await press(0, true);
    await page.clock.fastForward(70);
    assert.match(await hud(), /RELEASE TO DIP/);
    await page.keyboard.press('Escape');
    await press(0, false);
    await page.clock.fastForward(1000);
    assert.equal(await text('ticks'), 'Tick 2');
    await click('menu-play');
    await page.clock.fastForward(70);
    assert.match(await hud(), /HOLD TO RISE/);
    await stage();
  }
  console.log(profile, { renderer: gpu ? 'webgpu' : 'webgl2', tick, score, sounds });
}

const temp = mkdtempSync(join(tmpdir(), 'riffglass-zephyr-player-'));
try {
  const root = createZephyr(join(temp, 'game'));
  const project = loadProject(root);
  const built = build(project, project.target('Zephyr'));
  const { commands } = json(join(root, 'flight.json'));
  assert.equal(validateCommands(commands), 224);
  console.log('Zephyr', { bytes: statSync(join(root, built.output)).size, fingerprint: built.fingerprint });
  for (const profile of mode ? [mode] : ['keyboard', 'touch']) {
    const browser = await chromium.launch({
      executablePath: chrome ?? process.env.RIFFGLASS_CHROME, headless: true,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(profile === 'webgpu'
        ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'] : [])],
    });
    let timer;
    try {
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out checking ' + profile)), 6 * 60_000);
      });
      await Promise.race([play(browser, profile, root, built, commands), deadline]);
    } finally {
      clearTimeout(timer);
      await browser.close();
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
