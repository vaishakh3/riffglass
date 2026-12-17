// Exercise the race between the media clock, animation frames and the
// queued HTMLMediaElement ended event without a real-time timer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

async function fixture(captions, labels = {}, moments = []) {
  const elements = new Map();
  function get(id) {
    if (!elements.has(id)) elements.set(id, {
      setAttribute(key, value) { this[key] = value; }, addEventListener() {},
      after(node) { elements.set(node.id, node); },
    });
    return elements.get(id);
  }
  const video = get('video'), button = get('toggle');
  const track = { cues: [], addCue(cue) { this.cues.push(cue); } };
  video.addTextTrack = kind => { track.kind = kind; return track; };
  Object.assign(get('smile'), { valueAsNumber: 100 });
  let scheduled = null, pauses = 0;
  Object.assign(video, {
    canPlayType: () => 'probably', currentTime: 0, duration: 5, ended: false,
    play() { this.ended = false; },
    pause() { pauses++; },
  });
  Object.defineProperty(video, 'src', { set() { this.onloadeddata(); } });
  const player = vm.runInNewContext(readFileSync(new URL('./play.mjs', import.meta.url), 'utf8'), {
    performance: { mark() {} },
    VTTCue: class {
      constructor(start, end, text) { Object.assign(this, { start, end, text }); }
    },
    fetch: async () => ({ ok: true, json: () => ({ count: 120, fps: 24, proxy: 'native.mp4', captions, line: 'One two.', ...labels }) }),
    requestAnimationFrame(f) { scheduled = f; return 1; },
    cancelAnimationFrame() { scheduled = null; },
    document: { getElementById: get, querySelector: get, addEventListener() {},
      querySelectorAll: selector => selector === '[data-cue]' ? moments : [],
      documentElement: { lang: 'en' }, createElement: tag => get(tag) },
  });
  await player;
  assert.equal(button.textContent, 'Play');
  return { video, button, get, track, pauses: () => pauses, async start() {
    button.onclick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(button.textContent, 'Pause');
  }, tick() {
    const f = scheduled;
    scheduled = null;
    assert.equal(typeof f, 'function');
    f();
  } };
}

test('a portrait without a display label keeps its own name on the live and movie controls', async () => {
  for (const [labels, expected] of [
    [{ performer: 'mira', portraitId: 'nari-2' }, 'Nari-2'],
    [{ performer: 'mira', portraitId: 'mara', displayName: 'Mara Hill' }, 'Mara Hill'],
    [{ performer: 'ines' }, 'Inés'], [{ portraitId: '<b>' }, 'Mira'], [{}, 'Mira'],
  ]) {
    const { get, video } = await fixture(undefined, labels);
    assert.equal(get('name').textContent, expected);
    assert.equal(get('stage')['aria-label'], expected + ' speaking to camera');
    assert.equal(video['aria-label'], expected + ' speaking to camera, rendered video');
  }
});

test('a final media timestamp cannot pause the video before its ended event', async () => {
  const app = await fixture();
  const { button, video, get } = app;
  await app.start();
  const before = app.pauses();
  video.currentTime = 5;
  app.tick();
  assert.equal(get('clock').textContent, '5.00 s');
  assert.equal(get('current').textContent, 'Frame 119');
  assert.equal(app.pauses(), before);
  assert.equal(button.textContent, 'Pause');
  video.ended = true;
  video.onended();
  assert.equal(button.textContent, 'Replay');
  await app.start();
  assert.ok(video.currentTime < 1 / 24);
  video.onended();
  assert.equal(button.textContent, 'Pause');
  video.currentTime = .5;
  app.tick();
  assert.equal(get('current').textContent, 'Frame 012');
  button.onclick();
  assert.equal(button.textContent, 'Play');
});

test('ended completes the final frame even before the next animation frame', async () => {
  const app = await fixture();
  await app.start();
  app.video.currentTime = app.video.duration = 4.999;
  app.video.ended = true;
  app.video.onended();
  assert.equal(app.button.textContent, 'Replay');
  assert.equal(app.get('clock').textContent, '5.00 s');
  assert.equal(app.get('current').textContent, 'Frame 119');
});

test('captions follow half-open intervals between frames, mute, seeking and replay', async () => {
  const { video, get, track, ...app } = await fixture([
    { start: 500, end: 511, text: 'One' }, { start: 512, end: 1000, text: 'two.' },
  ]);
  const cc = get('cc'), cue = get('cue'), seek = get('frame');
  assert.equal(cc['aria-label'], 'Captions');
  assert.equal(cc['aria-controls'], cue.id);
  assert.equal(cue.role, 'status');
  assert.equal(get('stage')['aria-describedby'], 'line');
  assert.equal(video['aria-describedby'], 'line');
  assert.equal(track.kind, 'captions');
  assert.equal(track.mode, 'hidden');
  assert.deepEqual(track.cues.map(c => [c.start, c.end, c.text]), [[.5, .511, 'One'], [.512, 1, 'two.']]);
  seek.valueAsNumber = 12;
  seek.oninput();
  assert.equal(cue.textContent, 'One');
  cc.onclick();
  assert.equal(cc['aria-pressed'], 'false');
  assert.equal(track.mode, 'disabled');
  assert.equal(cue.textContent, '');
  cc.onclick();
  get('sound').onclick();
  assert.equal(cue.textContent, 'One');
  await app.start();
  video.currentTime = .512;
  track.oncuechange();
  assert.equal(cue.textContent, 'two.');
  for (const guard of ['hidden', 'paused', 'seeking']) {
    video[guard] = true;
    video.currentTime = .5;
    track.oncuechange();
    assert.equal(cue.textContent, 'two.');
    video[guard] = false;
  }
  for (const [time, text] of [[.511, ''], [.512, 'two.'], [1, ''], [5, '']]) {
    video.currentTime = time;
    app.tick();
    assert.equal(cue.textContent, text);
  }
  video.ended = true;
  video.onended();
  await app.start();
  assert.equal(cue.textContent, '');
  video.currentTime = .5;
  app.tick();
  assert.equal(cue.textContent, 'One');
});

test('reviewing a labelled frame always pauses and releases the scrub latch', async () => {
  const cue = { dataset: { cue: '21' }, setAttribute(k, v) { this[k] = v; } };
  const { video, get, button, start } = await fixture(undefined, {}, [cue]);
  assert.equal(cue['aria-pressed'], 'false');
  await start();
  cue.onclick();
  assert.equal(button.textContent, 'Play');
  assert.equal(cue['aria-pressed'], 'true');
  assert.equal(get('frame').value, 21);
  assert.ok(Math.abs(video.currentTime - 21 / 24) < .001);
  get('forward').onclick();
  assert.equal(cue['aria-pressed'], 'false');
  await start();
  get('frame').valueAsNumber = 72;
  get('frame').oninput();
  cue.onclick();
  get('frame').onchange();
  assert.equal(button.textContent, 'Play');
  assert.equal(get('frame').value, 21);
});
