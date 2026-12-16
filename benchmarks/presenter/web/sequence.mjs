// The Python resolver owns cut rounding and word alignment. Preview and export
// consume its frame table directly. No playback cursor or previous-frame state.
const frames = 360, step = 2000, size = frames * step;
const check = (ok, message) => { if (!ok) throw Error(message); };

function timing(plan) {
  check(plan?.schema === 'presenter.sequence/1' && plan.fps === 24 && plan.sampleRate === 48000 &&
    plan.width === 1080 && plan.height === 1920 && plan.samplesPerFrame === step &&
    plan.frameCount === frames && plan.samples === size && plan.ties === 'later' &&
    Array.isArray(plan.frames) && plan.frames.length === frames, 'Unsupported sequence or time base.');
}

export function frameAt(plan, index) {
  timing(plan);
  check(Number.isInteger(index) && index >= 0 && index < frames, 'Frame outside sequence.');
  const row = plan.frames[index];
  check(row?.frame === index && row.sample === index * step, 'Stale frame table.');
  return { ...row };
}

export function captionAt(plan, sample) {
  timing(plan);
  check(Number.isInteger(sample) && sample >= 0 && sample < size, 'Sample outside sequence.');
  const cue = plan.captions.find(c => c.startSample <= sample && sample < c.endSample);
  return cue ? { ...cue } : null;
}

function cutTiming(edit, cuts, first) {
  if (!cuts.length) {
    check(edit === null && first === 120, 'Missing picture cut.');
    return;
  }
  const [cut] = cuts;
  const anchor = edit?.anchor;
  check(edit?.kind === 'visualCut' && edit.id === cut.id && edit.from === 'hook' && edit.to === 'detail' &&
    Number.isSafeInteger(edit.offsetSamples) && typeof anchor?.word === 'string' &&
    /^\p{L}+(?:['’]\p{L}+)*$/u.test(anchor.word) && ['start', 'end'].includes(anchor.edge) &&
    Number.isInteger(anchor.occurrence) && anchor.occurrence >= 1 && anchor.occurrence <= 24,
  'Invalid visual cut.');
  // Cross-check the stored arithmetic. Only the source resolver can confirm
  // the actual word, occurrence and alignment against speech.json.
  const { requestedSample, anchorSample, wordIndex, resolvedSample, errorSamples } = cut;
  check(Number.isInteger(wordIndex) && wordIndex >= anchor.occurrence - 1 && wordIndex < 24 &&
    Number.isInteger(anchorSample) && anchorSample >= 0 && anchorSample <= 240000 &&
    requestedSample === anchorSample + edit.offsetSamples && requestedSample >= 0 && requestedSample <= 240000 &&
    cut.frame === first && resolvedSample === first * step && errorSamples === resolvedSample - requestedSample &&
    errorSamples > -step / 2 && errorSamples <= step / 2, 'Stale picture cut.');
}

export function sequence(plan) {
  // Validate the complete receipt once when loading the preview. Offline
  // verify() rechecks the actual source files and renderer before export.
  timing(plan);
  const { picture, tracks, captions, cuts } = plan;
  check(Array.isArray(picture) && picture.length === 3 && Array.isArray(tracks) &&
    Array.isArray(captions) && Array.isArray(cuts) && cuts.length <= 1, 'Incomplete sequence.');
  const ids = new Set();
  for (const cue of [...tracks, ...captions, ...cuts]) {
    check(typeof cue?.id === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(cue.id) && !ids.has(cue.id), 'Duplicate or invalid cue ID.');
    ids.add(cue.id);
  }
  const kinds = new Map(tracks.map(c => [c.id, c.kind]));
  check(kinds.size === 5, 'Expected the five camera and gesture cues.');
  let end = 0;
  for (const cue of captions) {
    check(Number.isInteger(cue.startSample) && Number.isInteger(cue.endSample) &&
      cue.startSample >= end && cue.endSample > cue.startSample &&
      ((cue.shot === 'hook' && cue.endSample <= 240000) ||
       (cue.shot === 'close' && cue.startSample >= 480000 && cue.endSample <= size)) &&
      Math.ceil(cue.startSample / step) * step < cue.endSample &&
      typeof cue.text === 'string' && cue.text.trim() && [...cue.text].length <= 120 &&
      !/[\p{C}\p{Zl}\p{Zp}]/u.test(cue.text), 'Invalid caption interval.');
    end = cue.endSample;
  }
  check(plan.audio?.length === 2 && plan.silence?.length === 1 &&
    plan.silence[0].startSample === 240000 && plan.silence[0].endSample === 480000 &&
    plan.audio.every((clip, i) => clip.shot === ['hook', 'close'][i] && clip.sourceStartSample === 0 &&
      clip.startSample === 480000 * i && clip.endSample === clip.startSample + 240000),
  'Invalid narration coverage.');
  const first = picture[0].endFrame;
  check(Number.isInteger(first) && first > 0 && first <= 120, 'Stale picture cut.');
  cutTiming(plan.edit, cuts, first);
  const rows = [];
  for (const [i, span] of picture.entries()) {
    const { shot, startFrame, endFrame, availableFrames } = span;
    check(shot === ['hook', 'detail', 'close'][i] && startFrame === rows.length &&
      endFrame === [first, 240, frames][i] && Number.isSafeInteger(availableFrames) &&
      (shot === 'detail' ? endFrame - startFrame <= availableFrames : availableFrames === 120), 'Incomplete picture coverage.');
    for (let index = startFrame; index < endFrame; index++) {
      const row = frameAt(plan, index);
      const cue = captionAt(plan, row.sample);
      const speaker = index < 120 ? 'hook' : index < 240 ? null : 'close';
      check(row.shot === shot && row.localFrame === index - startFrame && row.speaker === speaker &&
        row.captionId === (cue?.id ?? null) && row.caption === (cue?.text ?? null) &&
        row.cameraCue === shot + '.camera' && kinds.get(row.cameraCue) === 'camera' &&
        (shot === 'detail' ? row.gestureCue === null && row.target === null :
          row.gestureCue === shot + '.gesture' && kinds.get(row.gestureCue) === 'gesture' &&
          ['screen', 'lens', 'glance'].includes(row.target)), 'Inconsistent frame state at ' + index);
      rows.push(Object.freeze(row));
    }
  }
  // Snapshot the primitive records. Further edits to the input do not alter an
  // already loaded preview. Half-open caption lookup accepts subframe samples.
  const snapshot = { ...plan, frames: rows, captions: captions.map(c => ({ ...c })) };
  return {
    frameAt: index => frameAt(snapshot, index),
    captionAt: sample => captionAt(snapshot, sample)
  };
}
