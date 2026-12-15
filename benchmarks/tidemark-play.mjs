// A functional test of the exported player. The browser clock is controlled, so
// the result says nothing about throughput, frame pacing or input latency.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

const { values } = parseArgs({ options: {
  aphelion: { type: 'boolean' }, carillon: { type: 'boolean' }, input: { type: 'string' },
  out: { type: 'string' }, pelagic: { type: 'boolean' }, rimepost: { type: 'boolean' }, tidelands: { type: 'boolean' },
  mesa: { type: 'boolean' }, chrome: { type: 'string' }, gpu: { type: 'boolean' }, webgpu: { type: 'boolean' }, pictures: { type: 'boolean' },
} });
if ([values.aphelion, values.pelagic, values.rimepost, values.carillon, values.tidelands].filter(Boolean).length > 1) throw new Error('Choose one game to verify.');
if (values.mesa && (values.gpu || values.webgpu)) throw new Error('Choose one graphics profile.');
const methods = values.aphelion ? ['touch', 'mouse'] : values.carillon
  ? ['mouse', 'touch', 'buttons', 'digits', 'keyboard', 'gamepad'] : ['keyboard'];
const input = values.input ?? methods[0];
if (!methods.includes(input)) throw new Error('Choose --input from ' + methods.join(', ') + '.');
const touches = input === 'touch' || input === 'buttons';
const pointing = touches || input === 'mouse' || input === 'digits';
const { game, script, sources, pictures, award, clock, sounds, rate = 30 } = values.aphelion ? {
  game: 'Aphelion', script: 'route.json', rate: 24, pictures: [18, 40, 95, 112, 175, 190, 207, 224],
  sources: ['table.rg'], award: 'Perfect orbit', clock: '3000 pts', sounds: 6,
} : values.carillon ? {
  game: 'Carillon', script: pointing ? 'melody.json' : 'keys.json', rate: 24,
  pictures: [28, 44, 63, 72, 180, 302, 360, 379],
  sources: ['bells.rg', 'harbour.rg', 'tower.rg', 'village.rg'],
  award: 'Perfect echo', clock: '1200 pts', sounds: 7,
} : values.tidelands ? {
  game: 'Tidelands', script: 'route.json', pictures: [28, 55, 101, 129, 162, 198, 240, 284],
  sources: ['ferry.rg', 'headland.rg', 'inlet.rg', 'score.rg', 'signals.rg', 'wharf.rg'],
  award: 'Evening express', clock: '9.47 s', sounds: 10,
} : values.rimepost ? {
  game: 'Rimepost', script: 'route.json', pictures: [40, 54, 117, 126, 169, 299, 385, 417],
  sources: ['alpine.rg', 'hare.rg', 'route.rg', 'village.rg', 'ropeway.rg', 'weather.rg'],
  award: 'Golden wings', clock: '13.88 s', sounds: 9,
} : values.pelagic ? {
  game: 'Pelagic', script: 'call.json', pictures: [7, 56, 140, 203, 280, 385],
  sources: ['coral.rg', 'reef.rg', 'manta.rg', 'song.rg', 'fusilier.rg'],
  award: 'Song of the deep', clock: '12.63 s', sounds: 10,
} : {
  game: 'Tidemark', script: 'trial.json', pictures: [42, 91, 117, 390],
  sources: ['boats.rg', 'course.rg'], award: 'Gold', clock: '12.98 s', sounds: 8,
};
const out = resolve(values.out ?? 'build/' + game.toLowerCase());
const root = mkdtempSync(join(tmpdir(), 'riffglass-play-route-'));
const read = path => readFileSync(join(root, path));
const fixture = join(import.meta.dirname, '..', 'docs', 'examples', game.toLowerCase());
const keyNames = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', action: 'Space' };

async function drive(browser, built) {
  const page = await browser.newPage(touches
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 720 } });
  if (input === 'gamepad') await page.addInitScript(() => {
    window.buttons = [];
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{
      index: 0, connected: true, mapping: 'standard', axes: [0, 0],
      buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: window.buttons.includes(i) })),
    }] });
  });
  const errors = [];
  page.setDefaultTimeout(120_000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (/^https?:/.test(request.url())) errors.push(request.url());
  });
  await page.context().setOffline(true);
  // Observe the PCM passed to Web Audio, including both channels. Leave playback intact.
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    window.proofs = new Map();
    AudioBufferSourceNode.prototype.start = function (...args) {
      const { buffer } = this;
      if (!window.proofs.has(buffer)) {
        const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
        const pcm = new DataView(new ArrayBuffer(buffer.length * 4));
        for (let i = 0; i < buffer.length; i++) {
          pcm.setInt16(i * 4, left[i] * 32768, true);
          pcm.setInt16(i * 4 + 2, right[i] * 32768, true);
        }
        window.proofs.set(buffer, crypto.subtle.digest('SHA-256', pcm).then(data =>
          Array.from(new Uint8Array(data), value => value.toString(16).padStart(2, '0')).join('')));
      }
      return start.apply(this, args);
    };
  });
  const epoch = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: epoch });
  const url = pathToFileURL(join(root, built.output));
  if (values.webgpu) url.searchParams.set('renderer', 'webgpu');
  await page.goto(url.href);
  await page.waitForFunction(() => document.querySelector('#view')?.dataset.mode === 'title', null, { polling: 250 });
  if (values.webgpu) {
    await page.waitForFunction(() => document.querySelector('canvas[data-renderer="webgpu"], canvas[data-renderer-fallback]'), null, { polling: 250 });
  }
  await page.clock.pauseAt(new Date(epoch.getTime() + 180_000));
  const byId = id => page.locator('#' + id);
  const click = id => byId(id).evaluate(element => element.click());
  const picture = async name => {
    if (values.pictures) await page.screenshot({ path: join(out, name + '.png') });
  };
  const renderer = values.webgpu ? 'webgpu' : 'webgl2';
  const checkStage = async () => {
    const dataset = await page.locator('canvas[data-renderer]').first().evaluate(canvas => ({ ...canvas.dataset }));
    assert.equal(dataset.renderer, renderer, dataset.rendererFallback);
  };
  await checkStage();
  await picture('title');
  await click('menu-settings');
  await byId('game-resolution').selectOption('640');
  await click('settings-close');
  await click('menu-play');
  const route = JSON.parse(read(script)).commands;
  if (values.aphelion && touches) {
    // Use the game's Strike button instead of Space for each launch.
    for (const step of route) if (step.keys.includes('action')) {
      step.keys = [];
      step.pointer = { phase: 'press', x: 0.5, y: 0 };
    }
  }
  const held = new Set();
  const rect = await page.locator('canvas[data-renderer]').first().boundingBox();
  const width = Math.min(rect.width, rect.height * 16 / 9);
  const height = width * 9 / 16;
  const buttons = { action: 0, up: 12, down: 13, left: 14, right: 15 };
  let tick = 0;
  const sampleShots = values.carillon || values.aphelion || values.tidelands;
  const milliseconds = t => t ? Math.ceil(1000 * t / rate + 0.2) : 0;
  for (const step of route) {
    const { ticks, keys, pointer } = step;
    if (pointer) {
      assert.equal(pointer.phase, 'press');
      const x = rect.x + rect.width / 2 + (pointer.x - 0.5) * width;
      const y = rect.y + rect.height / 2 + (pointer.y - 0.5) * height;
      if (values.aphelion && pointer.y === 0) {
        const strike = page.getByRole('button', { name: 'Strike', exact: true });
        const box = await strike.boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44);
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      } else if (input === 'buttons' || input === 'digits') {
        const i = [0.116, 0.305, 0.5, 0.694, 0.883].indexOf(pointer.x);
        assert.ok(i >= 0);
        const button = page.locator('#game-taps button').nth(i);
        assert.equal(await button.getAttribute('aria-keyshortcuts'), String(i + 1));
        if (input === 'digits') await page.keyboard.press('Digit' + (i + 1));
        else {
          const target = await button.boundingBox();
          assert.ok(target.width >= 44 && target.height >= 44);
          await page.touchscreen.tap(target.x + target.width / 2, target.y + target.height / 2);
        }
      } else if (touches) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
    }
    if (input === 'gamepad') {
      await page.evaluate(indices => { window.buttons = indices; }, keys.map(key => buttons[key]));
    } else {
      for (const key of held) {
        if (!keys.includes(key)) {
          await page.keyboard.up(keyNames[key]);
          held.delete(key);
        }
      }
      for (const key of keys) {
        if (!held.has(key)) {
          await page.keyboard.down(keyNames[key]);
          held.add(key);
        }
      }
    }
    const until = tick + ticks;
    while (tick < until) {
      // Leave room for rounding up to a whole millisecond below the player's 250 ms cap.
      const next = Math.min(until, tick + Math.floor(rate * 0.249),
        ...(sampleShots && values.pictures ? pictures.filter(t => t > tick) : []));
      await page.clock.fastForward(milliseconds(next) - milliseconds(tick));
      tick = next;
      if (pictures.includes(tick) && (sampleShots || tick === until)) await picture('tick-' + tick);
      // The last idle span also covers slower glancing shots. Playback
      // stops on the results screen, which can be a few ticks earlier.
      if (values.aphelion && step === route.at(-1) && await byId('view').getAttribute('data-mode') === 'result') {
        const finalTick = Number((await byId('ticks').textContent()).replace(/\D/g, ''));
        assert.ok(finalTick <= tick && finalTick >= until - 12);
        step.ticks -= until - finalTick;
        tick = finalTick;
        break;
      }
    }
    await checkStage();
    const shown = Number((await byId('ticks').textContent()).replace(/\D/g, ''));
    assert.equal(shown, tick, 'tick after the current command');
  }
  await picture('finish');
  assert.equal(await byId('view').getAttribute('data-mode'), 'result');
  const title = await byId('game-heading').textContent();
  const score = await byId('menu-state').textContent();
  assert.equal(title, award);
  assert.equal(score, clock);
  await click('game-session');
  const download = page.waitForEvent('download');
  await click('download-inputs');
  await (await download).saveAs(join(root, 'recorded.json'));
  const recorded = JSON.parse(read('recorded.json'));
  assert.equal(recorded.version, built.fingerprint);
  if (pointing) {
    // Browsers quantize screen coordinates. Compare each press to within
    // a CSS pixel and allow hover samples between mouse clicks.
    const timeline = commands => commands.flatMap(c => Array(c.ticks).fill(c.pointer));
    const seen = timeline(recorded.commands);
    const expected = timeline(route);
    assert.equal(seen.length, expected.length);
    for (const [i, point] of expected.entries()) {
      if (point) {
        assert.equal(seen[i]?.phase, 'press');
        assert.ok(Math.abs(seen[i].x - point.x) * width < 1.01);
        assert.ok(Math.abs(seen[i].y - point.y) * height < 1.01);
      } else assert.ok(!seen[i] || seen[i].phase === 'hover');
    }
  } else assert.deepEqual(recorded.commands, route);
  const samples = await page.evaluate(() => Promise.all([...window.proofs.values()]));
  assert.deepEqual(errors, []);
  return { renderer, title, score, tick, samples, commands: route.length };
}

try {
  mkdirSync(out, { recursive: true });
  for (const file of ['main.rg', ...sources, 'riffglass.json', 'riffglass.lock.json', script]) {
    cpSync(join(fixture, file), join(root, file));
  }
  const project = loadProject(root);
  const built = build(project, project.target(game));
  const browser = await chromium.launch({
    headless: true, executablePath: values.chrome ?? process.env.RIFFGLASS_CHROME,
    args: values.gpu ? [] : values.mesa ? ['--enable-gpu', '--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      ...(values.webgpu ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'] : [])],
  });
  let result;
  try {
    result = await drive(browser, built);
  } finally {
    await browser.close();
  }
  const path = values.aphelion ? 'takes/orbit.take' : values.tidelands ? 'takes/evening.take' : 'takes/test.take';
  const info = capture(loadProject(root), game, path, undefined, 'recorded.json', { compact: !!(values.aphelion || values.tidelands) });
  const verified = replay(loadProject(root), game, info.replay);
  assert.equal(verified.ticks, result.tick);
  const { samples, ...played } = result;
  const take = JSON.parse(read(info.output));
  const { audio } = take;
  let recording;
  if (values.aphelion) {
    const contacts = take.events.filter(e => e.id.endsWith('#Touch'));
    const banks = take.events.filter(e => e.id.endsWith('#Bank'));
    assert.deepEqual(contacts.map(e => e.fields.rails), [0, 1, 2]);
    assert.ok(contacts.every(e => e.fields.won));
    const rails = banks.map(e => e.fields.rail);
    assert.deepEqual(rails, ['north', 'south', 'north']);
    const end = take.events.at(-1);
    assert.ok(end.id.endsWith('#Finish'));
    assert.equal(end.fields.points, 3000);
    assert.equal(end.tick + 22, verified.ticks);
    const film = loadProject(root);
    const edit = core.timeline(film.plan(film.target('Eclipse')).value);
    assert.equal(edit.shots.length, 14);
    assert.equal(core.asNumber(edit.duration), 13);
    recording = {
      input, format: take.format, bytes: read(info.output).length, sha256: info.content,
      rails, hits: contacts.map(e => e.tick), points: end.fields.points, shots: edit.shots.length,
    };
  }
  if (values.carillon) {
    const strikes = take.events.filter(event => event.id === 'main.rg#Strike');
    const reply = strikes.filter(e => e.fields.source === 'echo');
    assert.equal(strikes.length, 29);
    assert.ok(strikes.every(event => event.fields.correct));
    assert.deepEqual(reply.map(e => e.tick), [72, 84, 96, 180, 192, 204, 216, 312, 324, 336, 348, 360]);
    const end = take.events.find(e => e.id === 'main.rg#Finished');
    assert.equal(end.tick, 360);
    assert.equal(end.fields.points, 1200);
    recording = {
      input, format: take.format, bytes: read(info.output).length, sha256: info.content,
      notes: reply.map(e => e.fields.key), points: end.fields.points,
    };
  }
  if (values.tidelands) {
    const bells = take.events.filter(e => e.id === 'main.rg#Toll').map(e => e.tick);
    assert.deepEqual(bells, [55, 129, 198]);
    const arrival = take.events.at(-1);
    assert.equal(arrival.id, 'main.rg#Arrived');
    assert.equal(arrival.tick, 284);
    const film = loadProject(root);
    const edit = core.timeline(film.plan(film.target('EveningService')).value);
    const landing = edit.audio.find(cue => cue.media.id === 'score.rg#Landing');
    assert.deepEqual(landing.start, core.tickTime(arrival.tick, take.tickRate));
    assert.equal(edit.shots.length, 6);
    assert.equal(core.asNumber(edit.duration), verified.ticks / take.tickRate);
    recording = {
      format: take.format, bytes: read(info.output).length, sha256: info.content,
      bells, arrival: arrival.tick, shots: edit.shots.length, seconds: core.asNumber(edit.duration),
    };
  }
  if (values.pelagic) {
    assert.equal(take.format, 'riffglass.stage-take/2');
    const joined = take.events.filter(event => event.id === 'song.rg#Joined');
    assert.deepEqual(joined.map(event => [event.tick, event.fields.ray]), [[60, 0], [158, 1], [284, 2]]);
    assert.equal(take.events.at(-1).id, 'song.rg#Home');
    assert.equal(take.events.at(-1).tick, 379);
    recording = {
      format: take.format, bytes: read(info.output).length, sha256: info.content,
      poses: take.samples.reduce((sum, frame) => sum + frame[2].length, 0),
      stored: take.samples.reduce((sum, frame) => sum + frame[2].filter(Boolean).length, 0),
      joined: joined.map(event => event.tick), home: take.events.at(-1).tick,
    };
  }
  if (values.rimepost) {
    assert.equal(take.format, 'riffglass.stage-take/3');
    const gates = take.events.slice(0, -1);
    assert.deepEqual(gates.map(gate => gate.tick), [40, 83, 126, 169, 213, 256, 299, 342, 385]);
    assert.ok(gates.every(({ fields }) => fields.delivered));
    const jumps = gates.filter(({ fields }) => fields.jump);
    assert.deepEqual(jumps.map(({ fields }) => fields.number), [3, 6, 9]);
    assert.equal(take.events.at(-1).tick, 417);
    const rows = take.samples.flatMap(frame => frame[2]);
    recording = {
      format: take.format, bytes: read(info.output).length, sha256: info.content,
      poses: rows.length, stored: rows.filter(Array.isArray).length,
      reordered: rows.filter(Number.isInteger).length, jumps: jumps.map(({ fields }) => fields.gap),
      letters: take.events.at(-1).fields.letters, seconds: take.events.at(-1).fields.seconds,
    };
  }
  const cues = new Set(audio.cues.map(cue => cue.id));
  for (const { layers } of audio.music ?? []) for (const { id, gain } of layers) if (gain) cues.add(id);
  const expected = audio.sounds.filter(([id]) => cues.has(id));
  const buffers = Object.fromEntries(expected.map(([id, { pcm }]) =>
    [id, createHash('sha256').update(Buffer.from(pcm, 'base64')).digest('hex')]));
  assert.equal(Object.keys(buffers).length, sounds);
  assert.deepEqual(samples.sort(), Object.values(buffers).sort());
  const report = {
    game, clock: 'simulated', offline: true, browser: browser.version(), ...played,
    bytes: read(built.output).length, build: built.fingerprint, replay: verified.digest, recording, buffers,
  };
  const json = JSON.stringify(report, null, 2) + '\n';
  if (values.tidelands) writeFileSync(join(out, 'session.inputs.json'), read('recorded.json'));
  writeFileSync(join(out, 'route.json'), json);
  process.stdout.write(json);
} finally {
  rmSync(root, { recursive: true, force: true });
}
