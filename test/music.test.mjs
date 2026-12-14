import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mixWav } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { bakeGameSounds, capturedGameAudio, decodeGameAudio } from '../src/game-audio.mjs';
import { core, loadProject } from '../src/project.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

const game = (music, extra = '') => `
sound Bass = tune(120, [note("C2"), note("G2")])
sound Lead = tune(240, [note("E4"), rest(), note("G4", 2), rest(0.5), note("Bb4", 1.5, gain = 0.5)], wave = "square")
sound Blip = tone(660, 60ms)
${extra}
record State(t: Int)
system step(s: State, keys: GridInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> List<Tile> { return [tile(s.t % 4, 0, "#caff69")] }
fn score(s: State) -> List<MusicLayer> {
${music}
}
game Jukebox { width = 4 height = 2 tickRate = 10 initial = State(0) step = step draw = draw music = score }
export Jukebox to "play/jukebox.html"
`;
const adaptive = `
    var layers = [musicLayer(Bass, gain = 0.5)]
    if s.t >= 7 && s.t < 22 {
        var gain = 1.0
        if s.t >= 15 { gain = 0.25 }
        layers = layers.append(musicLayer(Lead, gain = gain, start = 7))
    }
    return layers`;

function project(t, source) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-music-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', root, '--json']));
  run('init', '--template', 'game');
  writeFileSync(join(root, 'main.rg'), source);
  return { root, run };
}

function world(t, music, extra) {
  const { root } = project(t, game(music, extra));
  const plan = loadProject(root).game('Jukebox');
  return { plan, world: core.makeAuthoredGame(plan.value, plan.evaluator) };
}

// The strength of one frequency in a stretch of samples, relative to the stretch's own energy.
function share(samples, hz) {
  let [re, im, energy] = [0, 0, 0];
  samples.forEach((value, index) => {
    re += value * Math.cos(2 * Math.PI * hz * index / 48_000);
    im += value * Math.sin(2 * Math.PI * hz * index / 48_000);
    energy += value * value;
  });
  return 2 * (re * re + im * im) / (samples.length * energy);
}

test('bakes a tune at its pitches and lengths, silent at every note boundary', t => {
  const { plan } = world(t, adaptive);
  const sounds = new Map(plan.sounds);
  const pcm = id => {
    const { samples, pcm } = sounds.get(`main.rg#${id}`);
    const bytes = Buffer.from(pcm, 'base64');
    return Array.from({ length: samples }, (_, index) => {
      assert.equal(bytes.readInt16LE(index * 4), bytes.readInt16LE(index * 4 + 2));
      return bytes.readInt16LE(index * 4);
    });
  };
  const bass = pcm('Bass');
  assert.equal(bass.length, 48_000, 'two beats at 120 a minute');
  // C2 is 65.41 Hz and G2 is 98.00 Hz in equal temperament from A4 = 440 Hz.
  assert.ok(share(bass.slice(2_000, 22_000), 65.406) > 0.7);
  assert.ok(share(bass.slice(2_000, 22_000), 97.999) < 0.05);
  assert.ok(share(bass.slice(26_000, 46_000), 97.999) > 0.7);
  for (const edge of [0, 23_999, 24_000, 47_999]) assert.ok(Math.abs(bass[edge]) < 200, `sample ${edge} is near silence`);
  const lead = pcm('Lead');
  assert.equal(lead.length, 72_000, 'six beats at 240 a minute');
  assert.ok(lead.slice(12_000, 24_000).every(value => value === 0), 'a rest is silent');
  assert.ok(lead.slice(48_000, 54_000).every(value => value === 0));
  assert.ok(share(lead.slice(25_000, 47_000), 391.995) > 0.5, 'G4');
  assert.ok(share(lead.slice(55_000, 71_000), 466.164) > 0.5, 'B flat 4');
  const peak = samples => Math.max(...samples.map(Math.abs));
  assert.ok(Math.abs(peak(lead.slice(54_000)) / peak(lead.slice(24_000, 48_000)) - 0.5) < 0.05, 'note gain scales the note');

  const fails = (source, message) => assert.throws(() => {
    const { declarations } = compile('main.rg', () => `sound Output = ${source}`);
    core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Output');
  }, { code: 'RG425', message }, source);
  fails('tune(120, [note("H2")])', /pitch such as/);
  fails('tune(120, [note("C4", 0)])', /1\/16 to 64 beats/);
  fails('tune(120, [note("C4", gain = 2)])', /gain from 0 to 1/);
  fails('tune(120, [rest(100)])', /A rest lasts/);
  fails('tune(10, [note("C4")])', /20–400 beats a minute/);
  fails('tune(120, [note("C4", 0.25)])', /0\.25 to 16 seconds/);
  fails('tune(60, [note("C4", 17)])', /0\.25 to 16 seconds/);
  fails('tune(120, [note("C4")], wave = "organ")', /sine, triangle, square or saw/);
  fails('tune(120, [])', /1–512 notes/);
});

test('reports the layers a state asks for and refuses layers it cannot play', t => {
  const { world: jukebox } = world(t, adaptive);
  const bass = { id: 'main.rg#Bass', gain: 0.5, start: 0 };
  assert.deepEqual(jukebox.snapshot().music, [bass]);
  const seen = [];
  for (let tick = 1; tick <= 24; tick++) seen[tick] = jukebox.step({}).music;
  assert.deepEqual(seen[6], [bass]);
  assert.deepEqual(seen[7], [bass, { id: 'main.rg#Lead', gain: 1, start: 7 }]);
  assert.deepEqual(seen[15], [bass, { id: 'main.rg#Lead', gain: 0.25, start: 7 }]);
  assert.deepEqual(seen[22], [bass]);

  const refuses = (music, message, extra) => assert.throws(() => world(t, music, extra), { code: 'RG425', message }, music);
  refuses('return [musicLayer(Bass), musicLayer(Bass, gain = 0.5)]', /each a different sound/);
  refuses('return [musicLayer(Bass), musicLayer(Lead), musicLayer(A), musicLayer(B), musicLayer(C)]', /up to 4 layers/,
    'sound A = tone(220, 1s)\nsound B = tone(230, 1s)\nsound C = tone(240, 1s)');
  refuses('return [musicLayer(Blip)]', /at least 0\.25 seconds/);
  refuses('return [musicLayer(Bass, start = 3)]', /cannot start after the current tick/);
  refuses('return [musicLayer(Bass, gain = 5)]', /gain from 0 to 4/);
  refuses('return [musicLayer(tone(220, 1s))]', /named sound declaration/);
  assert.throws(() => world(t, 'return []').plan && compile('main.rg', () => game('return []').replace('-> List<MusicLayer>', '-> List<Tile>')),
    { code: 'RG203', message: /Game music needs a function from State to List<MusicLayer>/ });
});

test('keeps music in a take and mixes each looping layer into a film at its recorded phase and gain', t => {
  const { root, run } = project(t, `${game(adaptive)}
input tape = takeFile("takes/final.take")
video Whole { sequence [tape.window(0s, 3s)] }
video Middle { sequence [tape.window(1300ms, 2500ms)] }
export Whole to "whole.mp4" at 30fps
export Middle to "middle.mp4" at 30fps
`);
  writeFileSync(join(root, 'route.json'), JSON.stringify({ commands: [{ ticks: 30, keys: [] }] }));
  const capture = run('capture', 'Jukebox', '--input', 'route.json');
  const takeFile = join(root, capture.output);
  const take = JSON.parse(readFileSync(takeFile, 'utf8'));
  const [bass, lead] = [{ id: 'main.rg#Bass', gain: 0.5, start: 0 }, { id: 'main.rg#Lead', gain: 1, start: 7 }];
  assert.deepEqual(take.audio.music, [
    { tick: 0, layers: [bass] },
    { tick: 7, layers: [bass, lead] },
    { tick: 15, layers: [bass, { ...lead, gain: 0.25 }] },
    { tick: 22, layers: [bass] },
  ]);
  assert.deepEqual(take.audio.cues, []);
  assert.deepEqual(JSON.parse(readFileSync(join(root, run('capture', 'Jukebox', '--input', 'route.json').output), 'utf8')).audio, take.audio);

  // The expected mix, computed from the stored sounds alone: every layer loops from its start tick.
  const sounds = new Map(take.audio.sounds.map(([id, { samples, pcm }]) => [id, { samples, pcm: Buffer.from(pcm, 'base64') }]));
  const expected = index => {
    const tick = Math.floor(index / 4_800);
    const { layers } = take.audio.music.findLast(change => change.tick <= tick);
    return layers.reduce((sum, { id, gain, start }) => {
      const { samples, pcm } = sounds.get(id);
      return sum + gain * pcm.readInt16LE((index - start * 4_800) % samples * 4);
    }, 0);
  };
  const plans = loadProject(root);
  for (const [target, from, length] of [['Whole', 0, 144_000], ['Middle', 62_400, 57_600]]) {
    const pcm = mixWav(core.timeline(plans.plan(plans.target(target)).value)).subarray(44);
    assert.equal(pcm.length, length * 4);
    let worst = 0;
    for (let index = 0; index < length; index++) worst = Math.max(worst, Math.abs(pcm.readInt16LE(index * 4) - expected(from + index)));
    assert.ok(worst <= 2, `${target} differs from the looped layers by ${worst}`);
  }

  const damaged = change => {
    const copy = structuredClone(take);
    change(copy.audio);
    writeFileSync(takeFile, JSON.stringify(copy));
    assert.throws(() => { const loaded = loadProject(root); loaded.plan(loaded.target('Whole')); }, { code: 'RG305', message: /invalid game music/ });
  };
  damaged(audio => { audio.music[1].tick = 0; });
  damaged(audio => { audio.music[1].layers[1].start = 9; });
  damaged(audio => { audio.music[1].layers[1].id = 'main.rg#Missing'; });
  damaged(audio => { audio.music[1].layers[1].id = 'main.rg#Blip'; });
  damaged(audio => { audio.music[1].layers[0].gain = 9; });
  damaged(audio => { audio.music[3].tick = 31; });
  damaged(audio => { audio.music = {}; });
});

test('a packaged game carries how to make a tone or tune, not its samples', t => {
  const { root, run } = project(t, game(adaptive.replace('s.t >= 7', 'layers.length() > 0 && s.t >= 7')));
  const page = readFileSync(run('play', 'Jukebox').file, 'utf8');
  const { sounds, soundRecipes } = loadProject(root).game('Jukebox');
  assert.equal(sounds.length, 2);
  for (const [id, sound] of sounds) {
    assert.ok(!page.includes(sound.pcm.slice(0, 4096)), `${id} is stored as samples`);
    assert.equal(soundRecipes.get(id).samples, sound.samples);
  }
  assert.ok(page.includes('"wave":"square"'));
  assert.doesNotMatch(page, /function (?:createLighting|createGraphics|createStageRenderer|createShapeMotion|skyReflectance|loftGeometry|waveMesh|bakePattern|createCollision3d|createTimeline|timeline)\(/);
  assert.doesNotMatch(page, /function (?:openImages|openGameAssets|assetBytes|createClipEditor|editShot|rebindTake)\(/);
  t.diagnostic(`Jukebox uses ${page.length} characters`);
  assert.ok(page.length < 330_000, `the page is ${page.length} characters`);
});

test('a dormant clip edit is available in the packaged player when the branch first runs', async t => {
  const source = game(adaptive).replace('return State(s.t + 1)', `
    if s.t == 2 {
        let cut = card("Act II", "", 2s).trim(1s, 2s).retime(2)
    }
    return State(s.t + 1)`);
  const { run } = project(t, source);
  const built = run('play', 'Jukebox');
  assert.match(readFileSync(built.file, 'utf8'), /function createClipEditor\(/);
  if (!process.env.RIFFGLASS_CHROME) return;
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(built.file).href);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => Number(document.querySelector('#ticks').textContent.replace(/\D/g, '')) >= 4);
  assert.deepEqual(errors, []);
});

test('loops each layer in the browser at the phase its start tick gives, and resumes it after a pause', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 90_000,
}, async t => {
  const { root, run } = project(t, game(adaptive));
  const built = run('play', 'Jukebox');
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(30_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Each started source reports its length, whether it loops, the offset it starts from and the tick shown then.
    await page.addInitScript(() => {
      const start = AudioBufferSourceNode.prototype.start;
      const stop = AudioBufferSourceNode.prototype.stop;
      window.started = [];
      window.stopped = [];
      AudioBufferSourceNode.prototype.start = function (when, offset = 0) {
        window.started.push({ samples: this.buffer.length, loop: this.loop, offset });
        return start.call(this, when, offset);
      };
      AudioBufferSourceNode.prototype.stop = function (...args) {
        window.stopped.push(this.buffer.length);
        return stop.apply(this, args);
      };
    });
    await page.goto(pathToFileURL(built.file).href);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => window.stopped.includes(72_000));
    const started = await page.evaluate(() => window.started);
    assert.equal(started.length, 2, 'a gain change does not restart a layer');
    assert.ok(started.every(source => source.loop));
    // The bass begins with play, within the first ticks of its one-second loop. The lead starts at tick 7 from its top,
    // or a few ticks in when a slow host draws several ticks in one frame.
    assert.equal(started[0].samples, 48_000);
    assert.ok(started[0].offset < 0.35, `bass offset ${started[0].offset}`);
    assert.equal(started[1].samples, 72_000);
    assert.ok(started[1].offset < 0.35, `lead offset ${started[1].offset}`);

    await page.locator('canvas').first().focus();
    await page.keyboard.press('Escape');
    await page.getByRole('group', { name: 'Game menu' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.stopped.slice(1)), [48_000], 'pausing stops the music');
    const tick = Number((await page.locator('#ticks').textContent()).replace(/\D/g, ''));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.started.length === 3);
    const resumed = (await page.evaluate(() => window.started))[2];
    assert.equal(resumed.samples, 48_000);
    // The bass loops once a second at 10 ticks a second, so its phase is the tick's last digit.
    const phase = resumed.offset * 10;
    assert.ok([0, 1, 2].some(late => Math.abs((tick + late) % 10 - phase) < 1e-6), `resumed at ${resumed.offset}s on tick ${tick}`);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('a four-part 16-second score fits alongside effects without raising the imported PCM limit', () => {
  const score = { samples: 16 * 48_000, made: { kind: 'test' } };
  const effect = { samples: 5 * 48_000 };
  function bake(...sounds) {
    const recipes = new Map();
    const declarations = sounds.map((_, id) => [String(id), { kind: 'sound' }]);
    const evaluator = { evaluate: id => sounds[id] };
    const packed = bakeGameSounds(declarations, evaluator, { soundRecipe: value => value }, recipes);
    return { packed, recipes };
  }
  const layers = Array(4).fill(score);
  const imported = Array(4).fill(effect);
  const { packed, recipes } = bake(...layers, ...imported);
  assert.equal(recipes.size, 4);
  assert.equal(packed.length, 8);
  assert.throws(() => bake(...imported, effect), { code: 'RG425', message: /4 MiB/ });
  assert.throws(() => bake(...layers, score, score), { code: 'RG425', message: /16 MiB/ });
  const sound = { samples: score.samples, pcm: Buffer.alloc(score.samples * 4).toString('base64') };
  const audio = capturedGameAudio(layers.map((_, id) => [String(id), sound]), [], []);
  const invalid = message => { throw new Error(message); };
  assert.equal(decodeGameAudio(audio, 1, invalid).sounds.size, 4);
  audio.sounds.push(['4', sound], ['5', sound]);
  assert.throws(() => decodeGameAudio(audio, 1, invalid), /sound size/);
});
