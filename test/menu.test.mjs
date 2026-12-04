import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { build, capture, render, replay } from '../src/jobs.mjs';
import { decodeGameAudio } from '../src/game-audio.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = channel => `
sound Theme = tone(220, 400ms)
sound Step = tone(660, 60ms)
sound Line = tone(330, 200ms)
record State(x: Int)
system step(s: State, keys: GridInput) -> State {
    if keys.tick == 1 { playSound(Theme, gain = 0.5, channel = "${channel}") }
    if keys.tick == 2 { playSound(Step) }
    if keys.tick == 3 { playSound(Line, channel = "voice") }
    return State(s.x + 1)
}
fn draw(s: State) -> List<Tile> { return [tile(s.x % 4, 0, "#caff69")] }
game Jukebox { width = 4 height = 2 tickRate = 10 initial = State(0) step = step draw = draw }
export Jukebox to "play/jukebox.html"
`;

function project(t, text) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-menu-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  writeFileSync(join(root, 'main.rg'), text);
  return { root, project: loadProject(root) };
}

test('records the channel of each cue and refuses an unknown one', t => {
  const plan = project(t, source('music')).project.game('Jukebox');
  const world = core.makeAuthoredGame(plan.value, plan.evaluator);
  const cues = [1, 2, 3].flatMap(() => world.step({}).cues);
  assert.deepEqual(cues, [
    { id: 'main.rg#Theme', tick: 1, gain: 0.5, pan: 0, channel: 'music' },
    { id: 'main.rg#Step', tick: 2, gain: 1, pan: 0 },
    { id: 'main.rg#Line', tick: 3, gain: 1, pan: 0, channel: 'voice' },
  ]);
  const bad = project(t, source('drums')).project.game('Jukebox');
  assert.throws(() => core.makeAuthoredGame(bad.value, bad.evaluator).step({}), { code: 'RG425', message: /effects, music or voice/ });
  const sound = { samples: 1, pcm: Buffer.alloc(4).toString('base64') };
  const audio = channel => ({ format: 'riffglass.game-audio/1', sounds: [['a', sound]], cues: [{ id: 'a', tick: 1, gain: 1, pan: 0, channel }] });
  const invalid = message => { throw new Error(message); };
  assert.equal(decodeGameAudio(audio('music'), 5, invalid).cues[0].channel, 'music');
  assert.throws(() => decodeGameAudio(audio('drums'), 5, invalid), /invalid game sound cue/);
  assert.throws(() => decodeGameAudio(audio('effects'), 5, invalid), /invalid game sound cue/, 'effects is stored by leaving the channel out');
});

test('offers a menu over the view, keeps volume settings, and routes each channel through its fader', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 90_000,
}, async t => {
  const { root, project: loaded } = project(t, source('music'));
  const game = build(loaded, loaded.target('Jukebox'));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(30_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Each started sound reports the gain of every node between it and the speakers.
    await page.addInitScript(() => {
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (target, ...rest) {
        (this.outputs ??= []).push(target);
        return connect.call(this, target, ...rest);
      };
      const start = AudioBufferSourceNode.prototype.start;
      window.started = [];
      AudioBufferSourceNode.prototype.start = function (...args) {
        const chain = [];
        for (let node = this; node && !(node instanceof AudioDestinationNode); node = node.outputs?.[0]) {
          if (node instanceof GainNode) chain.push(Math.round(node.gain.value * 10000) / 10000);
        }
        window.started.push({ samples: this.buffer.length, chain });
        return start.apply(this, args);
      };
    });
    const url = pathToFileURL(join(root, game.output)).href;
    await page.goto(url);
    const menu = page.getByRole('group', { name: 'Game menu' });
    await menu.waitFor();
    assert.equal(await page.locator('#menu-title').textContent(), 'Jukebox');
    assert.equal(await page.getByRole('button', { name: 'Restart', exact: true }).count(), 0, 'nothing to restart before play');

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const slider = name => page.getByRole('slider', { name, exact: true });
    assert.deepEqual(await Promise.all(['Volume', 'Effects', 'Music', 'Voice'].map(name => slider(name).inputValue())), ['100', '100', '100', '100']);
    await slider('Music').fill('50');
    await slider('Volume').fill('80');
    assert.equal(await slider('Music').getAttribute('aria-valuetext'), '50%');
    await page.getByRole('button', { name: 'Done', exact: true }).click();

    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await menu.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => window.started.length === 3);
    // Per-cue left gain, then the channel fader, then the master fader. A slider at p% gives a gain of (p/100)².
    assert.deepEqual(await page.evaluate(() => window.started), [
      { samples: 19_200, chain: [0.5, 0.25, 0.64] },
      { samples: 2_880, chain: [1, 1, 0.64] },
      { samples: 9_600, chain: [1, 1, 0.64] },
    ]);

    await page.locator('canvas').first().focus();
    await page.keyboard.press('Escape');
    await menu.waitFor();
    assert.equal(await page.locator('#menu-state').textContent(), 'Paused');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'menu-play', 'the keyboard lands on Continue');
    const paused = await page.locator('#ticks').textContent();
    await page.keyboard.press('Enter');
    await menu.waitFor({ state: 'hidden' });
    await page.waitForFunction(old => document.querySelector('#ticks').textContent !== old, paused);

    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Restart', exact: true }).click();
    await menu.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => window.started.length === 6, undefined, { timeout: 10_000 });

    await page.reload();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    assert.deepEqual(await Promise.all(['Volume', 'Effects', 'Music', 'Voice'].map(name => slider(name).inputValue())), ['80', '100', '50', '100']);
    await page.getByRole('button', { name: 'Controls', exact: true }).last().click();
    await page.getByRole('heading', { name: 'Controls' }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
