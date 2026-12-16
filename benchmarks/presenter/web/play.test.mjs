// Exercise the race between the media clock, animation frames and the
// queued HTMLMediaElement ended event without a real-time timer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

async function fixture() {
  const elements = new Map();
  function get(id) {
    if (!elements.has(id)) elements.set(id, { setAttribute() {}, addEventListener() {} });
    return elements.get(id);
  }
  const video = get('video'), button = get('toggle');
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
    fetch: async () => ({ ok: true, json: () => ({ count: 120, fps: 24, proxy: 'native.mp4' }) }),
    requestAnimationFrame(f) { scheduled = f; return 1; },
    cancelAnimationFrame() { scheduled = null; },
    document: { getElementById: get, querySelector: get, addEventListener() {} },
  });
  await player;
  assert.equal(button.textContent, 'Play');
  return { video, button, get, pauses: () => pauses, async start() {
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
