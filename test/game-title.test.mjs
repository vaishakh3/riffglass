import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { openProject } from '../src/api.mjs';
import { compile } from '../src/compiler.mjs';
import { core, loadProject } from '../src/project.mjs';
import { build } from '../src/jobs.mjs';
import { initializeProject } from '../src/templates.mjs';

const cover = `const cover = scene3d([
    object3d("prop", box(2m, 2m, 2m).paint("#bf6045"), point3(0m, 0m, 0m))
], perspective(point3(4m, 4m, 4m), point3(0m, 0m, 0m)), "#1e3742")`;
const scene = `${cover}
record Step(n: Int, moves: Int)
system steer(s: Step, input: WorldInput) -> Step {
    if input.action { return Step(s.n + 1, s.moves + 1) }
    return Step(s.n + 1, s.moves)
}
fn ending(s: Step) -> Option<GameResult> {
    if s.moves < 1 { return Option.None() }
    return Option.Some(gameResult("Complete", "Light the beacon", s.n / 10, "s", 2, lower = true))
}
fn draw(s: Step) -> Scene3D {
    return scene3d([object3d("cube", box(1m, 1m, 1m), point3(0m, 1m, 0m))],
        perspective(point3(2m, 1m, 4m), point3(0m, 0m, 0m)), "#173630")
}
fn hud(s: Step) -> List<HudItem> { return [hudText(text(s.n), 0.05, 0.1)] }
game Lantern {
    initial = Step(0, 0) step = steer draw = draw hud = hud
    presentation = titleScreen("Lantern", "Coastal path", "#fd7436", cover, "Begin", "Light")
    result = ending tickRate = 10 saveVersion = 1
    instructions = "Light the beacon to finish."
}
export Lantern to "play/lantern.html"`;

const plan = source => {
  const { declarations } = compile('main.rg', () => source);
  const evaluator = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])));
  const game = evaluator.evaluate('main.rg#Lantern');
  return { game, world: core.makeAuthoredGame(game, evaluator) };
};
test('a title camera never changes the live or recorded view, and results follow the game state', () => {
  const { game, world } = plan(scene);
  assert.equal(game.presentation.cover.background, '#1e3742');
  assert.equal(world.snapshot().scene.background, '#173630');
  assert.equal(world.step({}).result, undefined);
  const snapshot = world.step({ action: true });
  assert.deepEqual(snapshot.result, {
    title: 'Complete', detail: 'Light the beacon', score: 0.2, unit: 's', digits: 2, lower: true,
  });
  assert.equal(snapshot.scene.background, '#173630');
  assert.equal(snapshot.hud[0].text, '2');
  const basic = scene.replace('s.n / 10, "s", 2, lower = true', '0');
  assert.equal(plan(basic).world.step({ action: true }).result.score, 0);
  assert.equal(plan(basic.replace(', "Light the beacon", 0', '')).world.step({ action: true }).result.score, null);
});

test('presentation and result fields enforce types, display limits and game dimensions', () => {
  for (const [change, pattern] of [
    [scene.replace('result = ending', 'result = hud'), /Option<GameResult>/],
    [scene.replace('presentation = titleScreen(', 'presentation = gameResult('), /Float/],
    [scene.replace('titleScreen("Lantern"', 'titleScreen(""'), /nonempty/],
    [scene.replace('#fd7436', 'red'), /six-digit/],
    [scene.replace('"s", 2', '"s", 10'), /digits/],
    [scene.replace('result = ending', 'result = cover'), /Option<GameResult>/],
  ]) assert.throws(() => plan(change).world.step({ action: true }), pattern);
  const grid = scene.replace('WorldInput', 'GridInput').replace('game Lantern {',
    'fn tiles(s: Step) -> List<Tile> { return [] } game Lantern { width = 4 height = 2').replace('draw = draw', 'draw = tiles');
  assert.throws(() => plan(grid), /3D title cover/);
  assert.equal(plan(grid.replace(', cover, "Begin", "Light"', '')).game.presentation.cover, null);
});

function buildGame(t, source) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-title-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  return join(root, build(project, project.target('Lantern')).output);
}

test('the extra title is opt-in and authored labels are carried as text', t => {
  const plain = buildGame(t, scene.replace(/    presentation = .*\n    result = ending /, ''));
  assert.doesNotMatch(readFileSync(plain, 'utf8'), /mountGameTitle|game-subtitle/);
  const built = buildGame(t, scene.replace('Coastal path', '</script><i>Coastal</i>'));
  const html = readFileSync(built, 'utf8');
  assert.match(html, /mountGameTitle/);
  assert.match(html, /game-subtitle/);
  assert.equal(html.split('</script>').length, 2);
  assert.doesNotMatch(html, /<i>Coastal/);
});


test('a JavaScript host sees and can copy the result without changing the game', t => {
  const folder = dirname(dirname(dirname(buildGame(t, scene))));
  const run = openProject(folder).game('Lantern').start();
  assert.equal(run.snapshot().result, undefined);
  const end = run.step(['action']);
  assert.equal(end.result.score, 0.1);
  end.result.title = 'Changed';
  assert.equal(run.snapshot().result.title, 'Complete');
});

test('offline menus support play, pause, resolution, local best, rematch and recording on touch and keyboard', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 180_000,
}, async t => {
  const { chromium } = await import('playwright');
  const path = buildGame(t, scene);
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => { if (req.url().startsWith('http')) errors.push(req.url()); });
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(path).href);
  const mode = state => page.waitForSelector('#view[data-mode="' + state + '"]');
  const text = id => page.locator('#' + id).textContent();
  await mode('title');
  assert.equal(await text('game-heading'), 'Lantern');
  assert.equal(await text('menu-play'), 'Begin');
  assert.equal(await page.locator('#game-sound').isVisible(), false);
  assert.equal(await page.locator('canvas').first().getAttribute('width'), '1280');
  await page.click('#menu-settings');
  await page.selectOption('#game-resolution', '640');
  await page.click('#settings-close');
  await page.click('#menu-play');
  await mode('playing');
  await page.waitForFunction(() => document.querySelector('#ticks').value !== 'Tick 0');
  assert.equal(await page.locator('canvas').first().getAttribute('width'), '640');
  assert.equal(await page.locator('#hud').getAttribute('width'), '1440');
  await page.keyboard.press('Escape');
  await mode('paused');
  assert.equal(await text('menu-play'), 'Continue');
  await page.click('#game-session');
  await page.click('#saves summary');
  await page.click('#save-browser');
  assert.match(await text('save-status'), /^Saved progress/);
  await page.keyboard.press('Escape');
  await page.click('#menu-play');
  await page.keyboard.press('Space');
  await mode('result');
  assert.equal(await text('game-heading'), 'Complete');
  assert.match(await text('menu-state'), /^\d+\.\d\d s$/);
  assert.equal(await text('menu-play'), 'Restart');
  const best = await text('game-best');
  assert.match(best, /^New personal best/);
  await page.click('#game-session');
  const download = page.waitForEvent('download');
  await page.click('#download-inputs');
  const script = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  assert.equal(script.commands.at(-1).keys.includes('action'), true);
  await page.keyboard.press('Escape');
  await page.click('#menu-play');
  await mode('playing');
  await page.waitForFunction(() => document.querySelector('#ticks').value !== 'Tick 0');
  await page.tap('#game-pause');
  await mode('paused');
  await page.reload();
  await mode('title');
  assert.equal(await text('game-best'), best.replace('New personal', 'Personal'));
  for (const [width, height] of [[390, 844], [844, 390], [360, 640]]) {
    await page.setViewportSize({ width, height });
    for (const name of ['menu-play', 'menu-settings', 'game-session', 'game-keys', 'game-heading']) {
      const box = await page.locator('#' + name).boundingBox();
      assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1, name);
    }
  }
  await page.tap('#menu-play');
  await mode('playing');
  await page.tap('[data-input=action]');
  await mode('result');
  assert.equal(await page.locator('#hud').isVisible(), false);
  await page.tap('#game-session');
  await page.tap('#saves summary');
  await page.tap('#load-browser');
  await mode('paused');
  await page.keyboard.press('Escape');
  await page.tap('#menu-play');
  await page.tap('[data-input=action]');
  await mode('result');
  assert.doesNotMatch(await text('game-best'), /^New /, 'a restored save does not set records');
  assert.deepEqual(errors, []);
});

const only = scene.replace('"Begin", "Light")', '"Begin", "Light").withActionOnly()');

test('the action-only layout leaves simulation inputs intact and excludes tap rows in either order', () => {
  assert.equal(plan(scene).game.presentation.actionOnly, undefined);
  assert.equal(plan(only).game.presentation.actionOnly, true);
  const regular = plan(scene).world, single = plan(only).world;
  for (const input of [{ up: true }, { action: true }, {}]) assert.deepEqual(single.step(input), regular.step(input));
  const taps = '.withTapButtons([tapButton("Bell", 0.5, 0.5)])';
  for (const call of ['.withActionOnly()' + taps, taps + '.withActionOnly()']) {
    assert.throws(() => plan(only.replace('.withActionOnly()', call)), { code: 'RG302', message: /withActionOnly.*withTapButtons/ });
  }
});

test('the action button records taps and holds, honors remapping, and releases on pause', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 120_000,
}, async t => {
  const source = only.replace('s.moves < 1', 's.moves < 30').replace('text(s.n)', 'text(s.moves)');
  const file = buildGame(t, source);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.context().setOffline(true);
  const epoch = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: epoch });
  await page.goto(pathToFileURL(file).href);
  await page.waitForSelector('#view[data-mode=title]');
  await page.clock.pauseAt(new Date(+epoch + 180_000));
  const click = selector => page.locator(selector).evaluate(button => button.click());
  const hints = page.locator('#game-hints');
  assert.equal(await hints.textContent(), 'SpaceLightEscPause');
  await click('#game-keys');
  await click('button[aria-label^="Action key 1"]');
  await page.keyboard.press('KeyI');
  await page.evaluate(() => new Promise(resolve => {
    document.querySelector('#input-dialog').addEventListener('close', resolve, { once: true });
    document.querySelector('.input-apply').click();
  }));
  assert.equal(await hints.textContent(), 'ILightEscPause');
  await click('#menu-play');
  const button = page.getByRole('button', { name: 'Light', exact: true });
  const advance = async () => page.clock.fastForward(101);
  await page.keyboard.down('KeyI');
  await advance();
  await page.keyboard.up('KeyI');
  await advance();
  assert.equal(await page.locator('.controls button:visible').count(), 1);
  for (const [width, height] of [[844, 390], [320, 570], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const b = await button.boundingBox();
    assert.ok(b.width >= 44 && b.height >= 44 && b.x >= 0 && b.x + b.width <= width && b.y + b.height <= height);
  }
  const readout = page.locator('#game-readout');
  assert.equal(await readout.textContent(), '1');
  const box = await button.boundingBox();
  const words = await readout.boundingBox();
  assert.ok(words.height > 44 && words.y + words.height <= box.y);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.touchscreen.tap(x, y);
  await advance();
  await advance();
  assert.equal(await readout.textContent(), '2');
  const client = await page.context().newCDPSession(page);
  const touch = down => client.send('Input.dispatchTouchEvent', {
    type: down ? 'touchStart' : 'touchEnd', touchPoints: down ? [{ x, y }] : [],
  });
  await touch(true);
  for (let n = 0; n < 3; n++) await advance();
  await touch(false);
  await advance();
  assert.equal(await readout.textContent(), '5');
  await button.focus();
  await page.keyboard.press('Enter');
  await advance();
  await advance();
  assert.equal(await readout.textContent(), '6');
  await touch(true);
  await advance();
  await page.keyboard.press('Escape');
  await touch(false);
  await click('#game-session');
  await click('#saves summary');
  await click('#save-browser');
  assert.match(await page.locator('#save-status').textContent(), /Saved progress at tick 11/);
  await page.keyboard.press('Escape');
  await click('#menu-play');
  await advance();
  assert.equal(await readout.textContent(), '7');
  await click('#game-pause');
  await click('#game-session');
  const pending = page.waitForEvent('download');
  await click('#download-inputs');
  const { commands } = JSON.parse(readFileSync(await (await pending).path(), 'utf8'));
  assert.deepEqual(commands.flatMap(c => Array(c.ticks).fill(c.keys.join(''))),
    ['action', '', 'action', '', 'action', 'action', 'action', '', 'action', '', 'action', '']);
  await click('#load-browser');
  assert.equal(await page.locator('#ticks').textContent(), 'Tick 11');
  assert.deepEqual(errors, []);
});
