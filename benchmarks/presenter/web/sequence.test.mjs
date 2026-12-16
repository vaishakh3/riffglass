import assert from 'node:assert/strict';
import test from 'node:test';
import { sequence } from './sequence.mjs';

function fixture() {
  const captions = [{ id: 'hook.caption.7', shot: 'hook', text: 'glass.', startSample: 144001, endSample: 157999 }];
  const picture = [
    { shot: 'hook', startFrame: 0, endFrame: 70, availableFrames: 120 },
    { shot: 'detail', startFrame: 70, endFrame: 240, availableFrames: 170 },
    { shot: 'close', startFrame: 240, endFrame: 360, availableFrames: 120 }
  ];
  const frames = picture.flatMap(({ shot, startFrame, endFrame }) =>
    Array.from({ length: endFrame - startFrame }, (_, localFrame) => {
      const frame = startFrame + localFrame, sample = frame * 2000;
      const caption = frame >= 73 && frame < 79 ? captions[0] : null;
      return { frame, sample, shot, localFrame, caption: caption?.text ?? null, captionId: caption?.id ?? null,
        cameraCue: shot + '.camera', gestureCue: shot === 'detail' ? null : shot + '.gesture',
        speaker: frame < 120 ? 'hook' : frame < 240 ? null : 'close', target: shot === 'detail' ? null : 'lens' };
    }));
  return {
    schema: 'presenter.sequence/1', width: 1080, height: 1920, fps: 24, sampleRate: 48000,
    samplesPerFrame: 2000, frameCount: 360, samples: 720000, ties: 'later', frames, picture, captions,
    edit: { id: 'show-glass', kind: 'visualCut', from: 'hook', to: 'detail',
      anchor: { word: 'glass', occurrence: 1, edge: 'start' }, offsetSamples: -3840 },
    cuts: [{ id: 'show-glass', frame: 70, resolvedSample: 140000, wordIndex: 6,
      anchorSample: 144001, requestedSample: 140161, errorSamples: -161 }],
    tracks: picture.flatMap(({ shot }) => (shot === 'detail' ? ['camera'] : ['camera', 'gesture'])
      .map(kind => ({ id: shot + '.' + kind, kind }))),
    audio: ['hook', 'close'].map((shot, i) => ({ shot, sourceStartSample: 0, startSample: 480000 * i,
      endSample: 480000 * i + 240000 })),
    silence: [{ startSample: 240000, endSample: 480000 }]
  };
}

test('seek order cannot alter the caption, speaker, camera, gesture or local frame', () => {
  const source = fixture(), view = sequence(source);
  // 137 is coprime to 360, so this visits every frame exactly once.
  for (let n = 0; n < 360; n++) {
    const i = n * 137 % 360;
    assert.deepEqual(view.frameAt(i), source.frames[i]);
  }
  assert.equal(view.frameAt(73).speaker, 'hook');
  assert.equal(view.frameAt(239).localFrame, 169);
  assert.equal(view.frameAt(72).caption, null);
  for (const sample of [144001, 157998]) assert.equal(view.captionAt(sample).text, 'glass.');
  for (const sample of [0, 144000, 157999, 719999]) assert.equal(view.captionAt(sample), null);
  source.frames[73].caption = 'edited';
  source.captions[0].text = 'edited';
  view.frameAt(73).caption = 'edited';
  assert.equal(view.frameAt(73).caption, 'glass.');
  assert.equal(view.captionAt(144001).text, 'glass.');
  for (const i of [-1, 360, 0.5, '2', true, NaN]) assert.throws(() => view.frameAt(i));
  for (const t of [-1, 720000, 1.5]) assert.throws(() => view.captionAt(t));
});

test('exact half-frame ties must resolve to the later picture', () => {
  const p = fixture();
  for (const sample of [139000, 141000]) {
    p.edit.offsetSamples = sample - p.cuts[0].anchorSample;
    p.cuts[0].requestedSample = sample;
    p.cuts[0].errorSamples = 140000 - sample;
    if (sample === 139000) assert.equal(sequence(p).frameAt(70).localFrame, 0);
    else assert.throws(() => sequence(p));
  }
});

test('reject a malformed or partially updated receipt', () => {
  for (const change of [
    p => p.fps = 30,
    p => p.frames.pop(),
    p => p.picture[1].availableFrames = 120,
    p => p.audio[0].endSample = 140000,
    p => p.frames[70].localFrame = 1,
    p => p.frames[70].speaker = null,
    p => p.frames[73].caption = null,
    p => p.captions[0].id = 'show-glass',
    p => p.captions[0].endSample = 150000.5,
    p => p.picture[0].availableFrames = 70,
    p => p.picture[2].availableFrames = 121,
    p => p.edit = null,
    p => p.edit.offsetSamples = -1000,
    p => p.edit.anchor.occurrence = 1.5,
    p => p.edit.anchor.edge = 'unknown',
    p => p.cuts[0].wordIndex = 24,
    p => p.cuts[0].id = 'other-cut',
    p => p.cuts[0].errorSamples = 161,
    p => p.cuts[0].anchorSample = 144000,
    p => p.cuts[0].frame = 72,
    p => p.frames[200].target = 'lens'
  ]) {
    const p = fixture();
    change(p);
    assert.throws(() => sequence(p));
  }
});
