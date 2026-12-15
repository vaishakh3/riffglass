import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDirection } from '../src/control-direction.mjs';

const control = (name, label, type, value, unit = '') => ({
  id: 'mix.rg#' + name, name, label, type, value, unit, kind: typeof value,
});
const mixer = [
  control('pan', 'Monitor offset', 'Angle', 0, 'deg'),
  control('tone', 'Test tone duration', 'Time', 100, 'ms'),
  control('level', 'Output level', 'Float', 0.8),
  control('delay', 'Repeat channel', 'Time', 80, 'ms'),
  control('traces', 'Show waveforms', 'Bool', true),
  control('intro', 'Opening marker', 'String', 'Start'),
  control('outro', 'Closing marker', 'String', 'End'),
  { ...control('led', 'Peak indicator', 'String', '#339944'),
    choices: [{ label: 'Violet', value: '#7711cc' }] },
];
const ask = (text, extra = [], type = 'Video') => resolveDirection([...mixer, ...extra], text,
  id => id.endsWith('#led') ? ['Concert', 'Recap'] : ['Concert'], 'Concert', ['Concert', 'Recap'], type);

test('a complete named quantity or a value before the property still uses authored units', () => {
  for (const [text, name, value] of [
    ['A monitor offset of −.5°', 'pan', -0.5],
    ['Would you mind trying a monitor offset of -6deg?', 'pan', -6],
    ['Set an output level of -0.25', 'level', -0.25],
    ['Try a 0.4 second test tone duration', 'tone', 400],
    ['Use a 23deg monitor offset', 'pan', 23],
    ['Use .24s as the delay for the repeat channel', 'delay', 240],
    ['Please run the test tone for .15s', 'tone', 150],
    ['Give the monitor an offset of 12 degrees', 'pan', 12],
    ['Give our output a level of .35 and keep the test tone duration as is', 'level', 0.35],
    ['Would you mind choosing Violet for our peak indicator?', 'led', '#7711cc'],
    ['Going with #330099 on the peak indicator', 'led', '#330099'],
    ['See how Violet looks on the peak indicator.', 'led', '#7711cc'],
    ['Hide waveforms', 'traces', false],
    ['Open with the marker "  Guitar, then Bass  "', 'intro', '  Guitar, then Bass  '],
    ['Close with marker “Coda”', 'outro', 'Coda'],
  ]) {
    const result = ask(text);
    assert.deepEqual([result.control?.name, result.value], [name, value], text);
  }
});

test('a suggestion cannot turn a displacement, partial label or second instruction into one edit', () => {
  for (const text of [
    'Move the monitor offset of -6 degrees', 'Slide monitor offset −.5°', 'An offset of -6 degrees',
    'A monitor offset of -3', 'For monitor offset, -2°', 'Shift monitor offset by -3°',
    'Use a +2deg monitor offset', 'A monitor offset of -3 degrees or -4 degrees',
    'Use 5ms as the delay for the second channel', 'Use 5ms as the delay for the monitor offset',
    'Try 16° as the delay for the repeat channel', 'Use 5ms as the delay for the repeat',
    'Run test tone for 5px', 'Run test for 2s', 'Try a 4 second monitor offset',
    'See how Violet looks on the indicator', 'See how Violet looks on the peak indicator in Recap',
    'Mind trying Violet for peak indicator and muting the drums?',
    'Going with Violet for peak indicator, leave Recap alone',
    'See how Violet looks on peak indicator only in Concert',
    'Give the output a level of .5 and turn off waveforms', 'Give the monitor an offset of 5s',
    'Give the monitor an offset of 5° without touching pan', 'Give the monitor an offset of 12° or 15°',
    'Try a 2 the output level', 'Use a 2 only output level',
    'Use a 2 degree the monitor offset', 'Use a 16deg monitor offset and raise output level', 'Hide waveforms and turn off the limiter',
    'Open with the marker Part A', 'Open with a marker "A" and close with a marker "B"',
    'Close with marker "Coda" and remove reverb', 'Run the test tone for 2s if the stage is empty',
  ]) assert.equal(ask(text).control, undefined, text);
  assert.equal(ask('Open with marker "Quiet"', [], 'Mesh').control, undefined);
});

test('new word orders cannot redirect an ambiguous name to the only type-compatible control', () => {
  for (const [text, other] of [
    ['Use a 2 second test tone duration', control('alternate', 'Second test tone duration', 'Int', 7)],
    ['Use a 2 second output level', control('alternate', 'Second output level', 'Int', 7)],
    ['Use .4s as the delay for the repeat channel', control('rate', 'Repeat channel', 'Float', 0.5)],
    ['Use .4s as the delay for the repeat channel', control('phase', 'Delay for the repeat channel', 'Int', 4)],
    ['Try a 13deg monitor offset', control('phase', 'Monitor offset', 'Float', 0.2)],
    ['A monitor offset of -4deg', control('phase', 'Monitor offset', 'Time', 3, 's')],
    ['Hide waveforms', control('waveforms', 'Waveforms', 'Bool', true)],
    ['Hide the waveforms', control('history', 'Hide waveforms', 'Bool', false)],
    ['Hide waveforms', control('history', 'Hide waveforms', 'Bool', false)],
    ['Run test tone for 6s', control('track', 'Test tone', 'String', 'Piano')],
    ['Run the test tone for 6s', control('play', 'Run test tone', 'Bool', false)],
    ['Give the monitor an offset of 3deg', control('phase', 'Offset', 'Int', 3)],
    ['Give the monitor an offset of 3deg', control('side', 'The monitor', 'Float', 0.5)],
    ['Hide the option to waveforms', control('option', 'The option to waveforms', 'Bool', true)],
    ['Close with marker "A"', control('local', 'Close with marker', 'Bool', true)],
    ['Open with the marker "A"', control('local', 'Open with the marker', 'Angle', 30, 'deg')],
    ['Open with led "#334455"', control('accent', 'Opening led', 'String', '#123123')],
    ['Open with the marker "A"', control('title', 'Opening the marker', 'String', 'B')],
    ['Mind trying Violet for peak indicator', control('pixel', 'Peak indicator', 'Pixels', 6, 'px')],
  ]) assert.equal(ask(text, [other]).control, undefined, text);
});
