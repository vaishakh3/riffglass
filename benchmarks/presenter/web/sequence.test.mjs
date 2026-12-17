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

function ending(early = true, frame = 320, availableFrames = 120) {
  const p = fixture();
  if (!early) {
    p.edit = null;
    p.cuts = [];
    p.picture[0].endFrame = p.picture[1].startFrame = 120;
    for (const row of p.frames.slice(70, 240)) {
      if (row.frame < 120) Object.assign(row, { shot: 'hook', localFrame: row.frame,
        cameraCue: 'hook.camera', gestureCue: 'hook.gesture', target: 'lens' });
      else row.localFrame = row.frame - 120;
    }
  }
  p.schema = 'presenter.sequence/2';
  p.endSha256 = early ? 'a1'.repeat(32) : null;
  p.endEdit = { id: 'finish-product', kind: 'visualCut', from: 'close', to: 'card',
    anchor: { word: 'difference', occurrence: 1, edge: 'start' }, offsetSamples: -3840 };
  const sample = frame * 2000;
  p.cuts.push({ id: p.endEdit.id, frame, resolvedSample: sample, wordIndex: 6,
    anchorSample: sample + 3840, requestedSample: sample, errorSamples: 0 });
  const sourceStartFrame = availableFrames - (360 - frame);
  p.picture[2].endFrame = frame;
  p.picture.push({ shot: 'card', startFrame: frame, endFrame: 360, availableFrames, sourceStartFrame });
  p.tracks.push({ id: 'card.camera', kind: 'camera', camera: 'product' });
  const cue = { id: 'close.caption.6', shot: 'close', text: 'the difference.', startSample: 635001, endSample: 661999 };
  p.captions.push(cue);
  for (const row of p.frames.slice(240)) {
    if (row.frame >= frame) Object.assign(row, { shot: 'card', localFrame: sourceStartFrame + row.frame - frame,
      cameraCue: 'card.camera', gestureCue: null, target: null });
    if (row.frame >= 318 && row.frame < 331) Object.assign(row, { caption: cue.text, captionId: cue.id });
  }
  return p;
}

test('the card plays the product tail while closing speech and captions continue through shuffled seeks', () => {
  for (const early of [true, false]) {
    const p = ending(early), view = sequence(p);
    for (let n = 0; n < 360; n++) {
      const i = n * 137 % 360;
      assert.deepEqual(view.frameAt(i), p.frames[i]);
    }
    assert.equal(view.frameAt(70).shot, early ? 'detail' : 'hook');
    assert.equal(view.frameAt(319).shot, 'close');
    assert.equal(view.frameAt(320).localFrame, 80);
    assert.equal(view.frameAt(359).localFrame, 119);
    for (const i of [320, 319, 330, 320]) {
      assert.equal(view.frameAt(i).speaker, 'close');
      assert.equal(view.frameAt(i).caption, 'the difference.');
    }
    p.frames[320].localFrame = 0;
    p.captions[1].text = 'edited';
    assert.equal(view.frameAt(320).localFrame, 80);
    for (const t of [635001, 640000, 661998]) assert.equal(view.captionAt(t).text, 'the difference.');
    for (const t of [635000, 661999]) assert.equal(view.captionAt(t), null);
  }
});

test('closing cut uses global samples, later ties and exact source coverage', () => {
  const p = ending(false, 320, 40);
  const cut = p.cuts[0];
  for (const sample of [639000, 641000]) {
    p.endEdit.offsetSamples = sample - cut.anchorSample;
    cut.requestedSample = sample;
    cut.errorSamples = 640000 - sample;
    if (sample === 639000) assert.equal(sequence(p).frameAt(320).localFrame, 0);
    else assert.throws(() => sequence(p));
  }
  assert.equal(sequence(ending(false, 241)).frameAt(241).localFrame, 1);
  const final = ending(false, 359, 1);
  final.endEdit.offsetSamples = -2000;
  final.cuts[0].anchorSample = 720000;
  assert.equal(sequence(final).frameAt(359).localFrame, 0);
  for (const bad of [ending(true, 240), ending(true, 360), ending(true, 320, 39)]) {
    assert.throws(() => sequence(bad));
  }
});

test('reject mixed schemas, reordered cuts, stale timing and a retimed or silent card', () => {
  for (const extra of [{ endEdit: null }, { endSha256: null }, { card: {} }, { cache: { layers: { card: null } } }]) {
    assert.throws(() => sequence({ ...fixture(), ...extra }));
  }
  for (const change of [
    p => p.schema = 'presenter.sequence/1',
    p => delete p.endEdit,
    p => delete p.endSha256,
    p => p.endSha256 = 'A'.repeat(64),
    p => p.endSha256 = 'a'.repeat(63),
    p => p.endEdit.from = 'hook',
    p => p.endEdit.to = 'detail',
    p => p.endEdit.anchor.occurrence = 8,
    p => p.endEdit.anchor.edge = 'middle',
    p => p.endEdit.id = 'show-glass',
    p => p.cuts.reverse(),
    p => p.cuts.pop(),
    p => p.cuts[1].wordIndex = 24,
    p => { p.cuts[1].anchorSample -= 480000; p.endEdit.offsetSamples += 480000; },
    p => p.cuts[1].resolvedSample = 160000,
    p => p.cuts[1].frame = 319,
    p => p.picture[2].availableFrames = 80,
    p => p.picture[3].startFrame++,
    p => p.picture[3].availableFrames = 120.5,
    p => p.picture[3].sourceStartFrame--,
    p => delete p.picture[3].sourceStartFrame,
    p => p.tracks.at(-1).camera = 'phone',
    p => p.tracks.at(-1).kind = 'gesture',
    p => p.audio[1].endSample = 640000,
    p => p.frames[320].localFrame = 0,
    p => p.frames[320].cameraCue = 'detail.camera',
    p => p.frames[320].caption = null,
    p => p.frames[320].target = 'lens',
    p => p.frames[320].gestureCue = 'close.gesture',
    p => p.frames[359].speaker = null
  ]) {
    const p = ending();
    change(p);
    assert.throws(() => sequence(p), String(change));
  }
});
