import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { compile } from '../src/compiler.mjs';
import { bakeGameSounds } from '../src/game-audio.mjs';
import { core, hash } from '../src/project.mjs';
import { synthesizeSound } from '../src/web-audio.mjs';

const strike = '"A3", 1234.01ms, [overtone(1, 0.8, 500ms), overtone(2.57, 0.23, 115ms), overtone(6.21, 0.12, 54ms)], 34ms, 80ms';
function fixture(parameters = strike) {
  const source = `
sound Bell = resonate(${parameters})
video Ring { sequence [card("Stone", "Bell", 2s).score(Bell)] }
`;
  const { declarations } = compile('main.rg', () => source);
  const evaluator = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])));
  const value = evaluator.evaluate('main.rg#Bell');
  const { made, samples } = core.soundRecipe(value);
  return { made, samples, evaluator, declarations };
}

test('a struck chord matches the sum of independently decaying sines before PCM quantization', () => {
  for (const args of [strike, '"A4", 5s, [overtone(0.05, 1, 30s), overtone(45, 0.2, 2s)]',
    '"Bb3", 5ms, [overtone(1, 1, 1ms)], 0s, 0s']) {
    const { made, samples } = fixture(args);
    const pcm = synthesizeSound(made, samples);
    assert.equal(pcm.length, samples);
    if (args === strike) assert.equal(samples, 59233);
    assert.equal(pcm[0], 0);
    assert.equal(pcm.at(-1), 0);
    const gain = Math.max(1, made.modes.reduce((sum, mode) => sum + mode.gain, 0));
    let worst = 0;
    for (let i = 1; i < samples - 1; i++) {
      const t = i / 48000;
      const phase = Math.min(1, t / made.attack, (samples - 1 - i) / 48000 / made.release);
      const envelope = phase ** 2 * (3 - 2 * phase);
      let expected = 0;
      for (const mode of made.modes) {
        expected += Math.sin(2 * Math.PI * made.hz * mode.ratio * t) * mode.gain * 2 ** (-t / mode.halfLife);
      }
      worst = Math.max(worst, Math.abs(pcm[i] - Math.round(expected * envelope * 24576 / gain)));
    }
    assert.ok(worst <= 1, String(worst));
  }
});

test('modal synthesis refuses out-of-band or excessive work and invalid time envelopes', () => {
  const mode = 'overtone(1, 1, 250ms)';
  for (const args of [
    `"A12", 1s, [${mode}]`, `"A3", 6s, [${mode}]`, `"A3", 1s, [${mode}], -1s`,
    `"A3", 1s, [${mode}], 960ms, 41ms`, `"A3", 1s, [${Array(17).fill(mode)}]`,
    ...['0, 1, 1s', '1, 0, 1s', '1, 1, 31s', '1, 1, 0ms', '1, 5, 1s', '0.01, 1, 1s', '94, 1, 1s']
      .map(values => `"A3", 1s, [overtone(${values})]`),
  ]) assert.throws(() => fixture(args), { code: 'RG425' }, args);
  assert.throws(() => fixture('"A3", 1s, [overtone(1, 1, 3m)]'), /Time/);
});

function gameAndFilm() {
  const { evaluator, declarations } = fixture();
  const recipes = new Map();
  const [[, baked]] = bakeGameSounds(declarations, evaluator, core, recipes);
  const track = core.timeline(evaluator.evaluate('main.rg#Ring')).audio[0].media;
  const channel = Buffer.alloc(baked.samples * 2);
  const bytes = Buffer.from(baked.pcm, 'base64');
  for (let i = 0; i < baked.samples; i++) {
    const left = bytes.readInt16LE(4 * i), right = bytes.readInt16LE(4 * i + 2);
    assert.equal(left, right);
    assert.equal(track.audio(i, 0), left / 32768);
    channel.writeInt16LE(left, i * 2);
  }
  return { recipe: recipes.get('main.rg#Bell'), channel };
}

test('a game and a film carry exactly the same ringing stroke', () => {
  const { recipe, channel } = gameAndFilm();
  assert.equal(channel.length, 2 * recipe.samples);
  assert.ok(channel.some(n => n !== 0));
  assert.ok(JSON.stringify(recipe).length < 320);
});

test('the browser recipe matches every sample of the film score',
  { skip: !process.env.RIFFGLASS_CHROME }, async t => {
    const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.addScriptTag({ content: `window.synthesize = ${synthesizeSound};` });
    const { channel, recipe } = gameAndFilm();
    const bytes = await page.evaluate(({ made, samples }) =>
      new Uint8Array(window.synthesize(made, samples).buffer).toBase64(), recipe);
    assert.equal(hash(Buffer.from(bytes, 'base64')), hash(channel));
  });

