import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reading } from './reading.mjs';

const sample = name => readFileSync(new URL('./lines/' + name + '.rg', import.meta.url), 'utf8');
const recipe = (fields = '') => 'use "presenter.rg"\nconst Shot = Reading(Presenter.Ines(), "One. More?"' + fields + ')';

test('the pinned module supplies the two typed directions and all defaults', () => {
  assert.deepEqual(reading(recipe()), {
    performer: 'ines', line: 'One. More?', camera: 'phone', handheld: true, delivery: 'casual',
    attitude: 'presenting', emphasis: null, pause_after: null, captions: true,
  });
  assert.deepEqual(reading(sample('mira')), {
    performer: 'mira', line: "Hi, I'm Mira. Even this smile was made with code.",
    camera: 'phone', handheld: true, delivery: 'candid', attitude: 'presenting', emphasis: 'smile', pause_after: 'Mira=100', captions: true,
  });
  assert.equal(reading(sample('ines')).pause_after, 'take=120');
  const fixed = reading(recipe(', camera = Framing.Phone(), captions = false, delivery = Delivery.Measured()'));
  assert.deepEqual([fixed.camera, fixed.handheld, fixed.captions, fixed.delivery], ['phone', false, false, 'measured']);
  assert.equal(reading(recipe(', camera = Framing.Studio()')).camera, 'studio');
});

test('attitude has a distinct type, can combine with all fields and does not alter the line', () => {
  for (const name of ['Presenting', 'Curious', 'Reflective', 'Warm']) {
    const shot = reading(recipe(', camera = Framing.Handheld(), delivery = Delivery.Candid(), emphasis = "One", '
      + 'pauseAfter = "One", extraPause = 150ms, captions = false, attitude = Attitude.' + name + '()'));
    assert.equal(shot.attitude, name.toLowerCase());
    assert.equal(shot.delivery, 'candid');
    assert.equal(shot.captions, false);
  }
  const original = reading(sample('ines'));
  assert.deepEqual(reading(sample('question')), { ...original, attitude: 'curious' });
  for (const bad of ['"Curious"', 'Delivery.Candid()', 'Attitude.Excited()', 'Attitude.Warm(1)']) {
    assert.throws(() => reading(recipe(', attitude = ' + bad)));
  }
});

test('time is exact and cannot silently round or lose a requested pause', () => {
  for (const [s, n] of [['1ms', 1], ['0.12s', 120], ['0.400s', 400]]) {
    assert.equal(reading(recipe(', pauseAfter = "1", extraPause = ' + s)).pause_after, '1=' + n);
  }
  for (const s of ['0ms', '401ms', '0.4000000000000001s', '0.0015s', '1px', '100', '-2ms']) {
    assert.throws(() => reading(recipe(', pauseAfter = "One", extraPause = ' + s)));
  }
  assert.throws(() => reading(recipe(', extraPause = 100ms')), /Pair pauseAfter/);
  assert.throws(() => reading(recipe(', pauseAfter = "One"')), /Pair pauseAfter/);
});

test('reject imports, aliases, nonliteral expressions, wrong types, duplicates and extra declarations', () => {
  const line = recipe();
  const cases = [
    line.replace('presenter.rg', '../presenter.rg'), line.replace('presenter.rg', 'shadow.rg'),
    line.replace('const', 'pub const'), line.replace('Shot', 'Shot: Reading'), line.replace('Shot', 'Other'),
    'use "side.rg"\n' + line, line + '\nconst More = 1', line + '\nfilm More = 2',
    line.replace('Ines()', 'Other()'), line.replace('Presenter.Ines()', '"mira"'),
    line.replace('"One. More?"', 'mediaFile("no.rgmedia")'), line.replace('Reading(', 'Other('),
    recipe(', camera = Delivery.Candid()'), recipe(', captions = 1'), recipe(', captions = true, captions = true'),
    recipe(', path = "unsafe"'), recipe(', extraPause = 200ms - 200ms'), recipe(', delivery = Framing.Phone()'),
    line + '// ' + 'ç'.repeat(4096),
  ];
  for (const source of cases) assert.throws(() => reading(source), /./, source.slice(0, 180));
});
