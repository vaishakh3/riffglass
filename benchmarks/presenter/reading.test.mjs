import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reading } from './reading.mjs';

const sample = name => readFileSync(new URL('./lines/' + name + '.rg', import.meta.url), 'utf8');
const recipe = (fields = '') => 'use "presenter.rg"\nconst Shot = Reading(Presenter.Ines(), "One. More?"' + fields + ')';

test('a portrait is an ID in the pinned schema and never a path', () => {
  for (const take of ['a', 'b', 'hook', 'close']) {
    const value = reading(sample('mara-' + take));
    assert.equal(value.identity, 'mara');
    assert.equal(value.performer, 'portrait');
    assert.equal(value.camera, 'phone');
    assert.equal(value.handheld, true);
  }
  const script = id => recipe().replace('Ines()', 'Portrait(' + JSON.stringify(id) + ')');
  assert.equal(reading(script('adult-01')).identity, 'adult-01');
  for (const id of ['', '.','1a', 'MarA','<img>','./actor', 'mara/foo', 'a'.repeat(33)]) {
    assert.throws(() => reading(script(id)), /portrait ID/);
  }
  assert.throws(() => reading(script(32)));
  assert.throws(() => reading(recipe().replace('Ines()', 'Portrait("mar" + "a")')));
});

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

test('typed vowel directions compose with attitude and stock timing', () => {
  assert.deepEqual(reading(sample('lift')), {
    ...reading(sample('question')),
    pitch: [
      { shape: 'turn', word: 'keep', vowel: 1, semitones: 0.6 },
      { shape: 'turn', word: 'take', vowel: 1, semitones: -0.8 },
      { shape: 'accent', word: 'try', vowel: 1, semitones: 1.45 },
      { shape: 'turn', word: 'more', vowel: 1, semitones: 1.1 },
    ],
  });
  assert.deepEqual(reading(recipe(', pitch = []')), reading(recipe()));
  const p = reading(recipe(', pitch = [Pitch.Accent(vowel = 2, semitones = -2.2, word = "1"), '
    + 'Pitch.Turn("More", 1, 1)]'));
  assert.deepEqual(p.pitch, [
    { shape: 'accent', word: '1', vowel: 2, semitones: -2.2 },
    { shape: 'turn', word: 'More', vowel: 1, semitones: 1 },
  ]);
});

test('pitch accepts a bounded list of literal constructors only', () => {
  for (const value of [
    '"More=0.3"', 'Pitch.Turn("One", 1, 1)', '[Delivery.Candid()]', '[Pitch.Drop("One", 1, 1)]',
    '[Pitch.Turn(1, 1, 1)]', '[Pitch.Accent("One", 1.0, 1)]', '[Pitch.Turn("One", 1, "1")]',
    '[Pitch.Turn("", 1, 1)]', '[Pitch.Accent("One", 0, 1)]', '[Pitch.Turn("One", 100, 1)]',
    '[Pitch.Accent("One", 1, 2.21)]', '[Pitch.Turn("One", 1, -1.21)]', '[Pitch.Turn("One", 1, 0.09)]',
    '[Pitch.Turn("One", 1, 0.100)]', '[Pitch.Turn("One", 1, 1ms)]', '[Pitch.Turn("One", 1, -(-1))]',
    '[Pitch.Turn("One", 1, 1 / 2)]', '[Pitch.Turn("One", 1, effect())]', '[Pitch.Turn<Int>("One", 1, 1)]',
    '[Pitch.Turn("One", 1, 1)].map(x => x)', '[[Pitch.Turn("One", 1, 1)]]',
    '[' + Array(25).fill('Pitch.Turn("One", 1, 1)').join(',') + ']',
  ]) assert.throws(() => reading(recipe(', pitch = ' + value)), /./, value);
});

test('state duration is a bounded integer and defaults to the original take', () => {
  assert.deepEqual(reading(recipe(', durationPercent = 100')), reading(recipe()));
  for (const [line, percent] of [['reveal', 125], ['finish', 129]]) {
    const shot = reading(sample('mara-' + line));
    assert.equal(shot.duration_percent, percent);
    assert.equal(shot.identity, 'mara');
    assert.equal(shot.pitch.length, 2);
  }
  for (const value of [85, 99, 125, 145]) {
    assert.deepEqual(reading(recipe(', durationPercent = ' + value)), {
      ...reading(recipe()), duration_percent: value,
    });
  }
  for (const value of ['84', '146', '100ms', '113.5', '100 + 1', '"125"', 'true', '-80']) {
    assert.throws(() => reading(recipe(', durationPercent = ' + value)), /./, value);
  }
});
