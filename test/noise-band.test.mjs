import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { bakeGameSounds } from '../src/game-audio.mjs';
import { core } from '../src/project.mjs';
import { synthesizeSound } from '../src/web-audio.mjs';

function render(argumentsText) {
  const { declarations } = compile('main.rg', () => `sound Spray = noiseBand(${argumentsText})`);
  const evaluator = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])));
  const { made, samples } = core.soundRecipe(evaluator.evaluate('main.rg#Spray'));
  return synthesizeSound(made, samples);
}

const rms = pcm => Math.sqrt(pcm.reduce((sum, n) => sum + n * n, 0) / pcm.length);

// Integrate several Fourier bins around a centre to avoid judging a random signal by one bin.
function band(pcm, hz) {
  let power = 0;
  for (let i = -12; i <= 12; i++) {
    const step = 2 * Math.PI * (hz / 48_000 + i / pcm.length);
    let re = 0, im = 0;
    for (let j = 0; j < pcm.length; j++) {
      re += pcm[j] * Math.cos(step * j);
      im += pcm[j] * Math.sin(step * j);
    }
    power += re * re + im * im;
  }
  return power;
}

test('a stable band follows a sweep and keeps energy across the pitch range', () => {
  const steady = render('1000, 1s, q = 8');
  const middle = steady.subarray(12_000, 24_000);
  assert.ok(band(middle, 1000) > 80 * band(middle, 2000));
  assert.ok(band(middle, 1000) > 80 * band(middle, 500));
  const rising = render('500, 1s, 8000, q = 5, seed = 53');
  const low = rising.subarray(4_800, 7_200), high = rising.subarray(40_800, 43_200);
  assert.ok(band(low, 700) > 80 * band(low, 5600));
  assert.ok(band(high, 5600) > 80 * band(high, 700));
  for (const recipe of ['20, 1s, 16000, 20', '16000, 1s, 20, 0.25', '45, 1s', '15000, 1s']) {
    const pcm = render(recipe);
    assert.ok(rms(pcm) > 3300 && rms(pcm) < 6000, recipe);
    assert.ok(pcm.every(sample => Math.abs(sample) < 32767));
  }
});

test('seed, attack, release and fractional-sample lengths survive a round trip through the game recipe', () => {
  const args = '4600, 800.01ms, 300, seed = 4294967295, attack = 160ms, release = 200ms';
  const pcm = render(args);
  assert.equal(pcm.length, 38401);
  assert.equal(pcm[0], 0);
  assert.equal(pcm.at(-1), 0);
  assert.ok(rms(pcm.subarray(0, 1000)) < 0.15 * rms(pcm));
  assert.ok(rms(pcm.subarray(-1000)) < 0.15 * rms(pcm));
  assert.deepEqual(render(args), pcm);
  assert.notDeepEqual(render(args.replace('4294967295', '0')), pcm);
  assert.deepEqual(render('100, 5ms'), render('100, 5ms, endHz = 100, q = 0.85, seed = 0, attack = 4ms, release = 35ms'));
  const { declarations } = compile('main.rg', () => `sound Spray = noiseBand(${args})`);
  const items = JSON.parse(JSON.stringify([...declarations]));
  const recipes = new Map();
  const [[id, sound]] = bakeGameSounds(items, core.createEvaluator(items), core, recipes);
  const recipe = JSON.parse(JSON.stringify(recipes.get(id)));
  assert.ok(JSON.stringify(recipe).length < 240);
  assert.deepEqual(synthesizeSound(recipe.made, recipe.samples), pcm);
  const bytes = Buffer.from(sound.pcm, 'base64');
  for (let i = 0; i < pcm.length; i++) {
    assert.equal(bytes.readInt16LE(4 * i), pcm[i]);
    assert.equal(bytes.readInt16LE(4 * i + 2), pcm[i]);
  }
});

test('rejects invalid noise bands before synthesis', () => {
  for (const recipe of ['19, 1s', '100, 1s, 16001', '100, 4.999ms', '100, 5.01s', '100, 1s, q = 0.24', '100, 1s, q = 21',
    '100, 1s, seed = -1', '100, 1s, seed = 4294967296', '100, 1s, attack = -1ms', '100, 1s, release = 5.1s']) {
    assert.throws(() => render(recipe), { code: 'RG425', message: /noise band/ }, recipe);
  }
  assert.throws(() => render('500, 1m'), { code: 'RG204' });
});
