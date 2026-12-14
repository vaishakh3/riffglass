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
import { loadProject } from '../src/project.mjs';

const { values } = parseArgs({ options: {
  out: { type: 'string' }, pelagic: { type: 'boolean' }, rimepost: { type: 'boolean' },
  chrome: { type: 'string' }, gpu: { type: 'boolean' }, webgpu: { type: 'boolean' }, pictures: { type: 'boolean' },
} });
if (values.pelagic && values.rimepost) throw new Error('Choose one game to verify.');
const { game, script, sources, pictures, award, clock, sounds } = values.rimepost ? {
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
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
  const held = new Set();
  let tick = 0;
  const milliseconds = t => t ? Math.ceil(1000 * t / 30 + 0.2) : 0;
  for (const { ticks, keys } of route) {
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
    const until = tick + ticks;
    while (tick < until) {
      const next = Math.min(until, tick + 7);
      await page.clock.fastForward(milliseconds(next) - milliseconds(tick));
      tick = next;
    }
    if (pictures.includes(tick)) await picture('tick-' + tick);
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
  assert.deepEqual(recorded.commands, route);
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
    args: values.gpu ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      ...(values.webgpu ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'] : [])],
  });
  let result;
  try {
    result = await drive(browser, built);
  } finally {
    await browser.close();
  }
  const info = capture(loadProject(root), game, 'takes/test.take', undefined, 'recorded.json');
  const verified = replay(loadProject(root), game, info.replay);
  assert.equal(verified.ticks, result.tick);
  const { samples, ...played } = result;
  const take = JSON.parse(read(info.output));
  const { audio } = take;
  let recording;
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
  for (const { layers } of audio.music) for (const { id, gain } of layers) if (gain) cues.add(id);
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
  writeFileSync(join(out, 'route.json'), json);
  process.stdout.write(json);
} finally {
  rmSync(root, { recursive: true, force: true });
}
