import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { composeModel, openProject } from 'riffglass';
import { hash } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function source({ fps = 8, duration = 0.25, yaw = -70, color = '#126856', angle } = {}) {
  const text = composeModel({ fps,
    parts: [{ id: 'shell', shape: 'box', size: [0.6, 0.4, 0.1], at: [0, 0, 0], color }],
    shots: [
      { id: 'wide', duration: 0.25, start: -55, yaw: 70 },
      { id: 'detail', duration, start: 18, yaw },
      { id: 'exit', duration: 0.5, start: 28, yaw: 135 },
    ],
  });
  return angle === undefined ? text : text.replace('.shot("exit")',
    `.withShutterTrack([shutterKey(0s, ${angle}deg), shutterKey(0.5s, 360deg)]).shot("exit")`);
}

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-shot-time-'));
  const previous = process.env.RIFFGLASS_RENDER_WORKERS;
  t.after(() => {
    if (previous === undefined) delete process.env.RIFFGLASS_RENDER_WORKERS;
    else process.env.RIFFGLASS_RENDER_WORKERS = previous;
    rmSync(root, { recursive: true, force: true });
  });
  initializeProject(root, 'asset');
  return (changes, quality = {}, workers = 1) => {
    process.env.RIFFGLASS_RENDER_WORKERS = String(workers);
    writeFileSync(join(root, 'main.rg'), source(changes));
    const film = openProject(root).film('Film');
    const result = film.deliver({ size: '64x64', pngOnly: true, ...quality });
    // The SDK's direct sampler bypasses both caches, even for the new revision.
    const frames = Array.from({ length: film.frames }, (_, index) => {
      const file = `frame-${String(index).padStart(6, '0')}.png`;
      const digest = hash(readFileSync(join(root, result.sequence, file)));
      assert.equal(digest, hash(film.framePng(index, 64, 64, quality)), file);
      return digest;
    });
    assert.equal(result.frameDigest, hash(frames.join('')));
    return { frames, reused: [result.reusedFrames, result.reusedFromRevision] };
  };
}

test('shifted shots require the same exact local time, including a nonzero phase and clipped exposure', t => {
  const render = setup(t);
  const cut = duration => render({ duration, angle: 30 }, { temporal: 2, shutter: 360 });
  const first = cut(0.25);
  const aligned = cut(0.5);
  // The exit starts at frame 6 in both edits, first 0 s then 0.08 s into that shot.
  const earlier = cut(0.42);
  // 0.75 - (0.25 + 0.42) and 1 - (0.25 + 0.67) differ in binary64, both exactly 2/25 s.
  const later = cut(0.67);
  // A one-microsecond change cannot be rounded away even when the pixels happen to match.
  const tiny = cut(0.670001);
  assert.deepEqual(first.frames.slice(4), aligned.frames.slice(6));
  assert.notDeepEqual(aligned.frames.slice(6), earlier.frames.slice(6));
  assert.deepEqual(earlier.frames.slice(6), later.frames.slice(8));
  assert.equal(later.frames.length, tiny.frames.length);
  assert.deepEqual([first.reused, aligned.reused, earlier.reused, later.reused, tiny.reused],
    [[0, undefined], [6, 6], [2, 2], [6, 6], [2, 2]]);
});

test('a shot control invalidates its clip while a shared model control or frame rate invalidates all clips', t => {
  const render = setup(t);
  const first = render({});
  const local = render({ yaw: 90 });
  const shared = render({ yaw: 90, color: '#ee5630' });
  const rate = render({ yaw: 90, color: '#ee5630', fps: 7 });
  assert.deepEqual(local.frames.map((frame, i) => frame !== first.frames[i]),
    [false, false, false, true, false, false, false, false]);
  assert.ok(shared.frames.every((frame, i) => frame !== local.frames[i]));
  assert.deepEqual([first.reused, local.reused, shared.reused, rate.reused],
    [[0, undefined], [6, 6], [0, undefined], [0, undefined]]);
});

test('authored shutter keys invalidate the moving shot and delivery shutter changes invalidate the profile', t => {
  const render = setup(t);
  const quality = { temporal: 2 };
  const first = render({ angle: 0 }, quality);
  const keyed = render({ angle: 270 }, quality);
  const fallback = render({ angle: 270 }, { temporal: 2, shutter: 45 });
  assert.notEqual(first.frames[4], keyed.frames[4]);
  assert.notEqual(keyed.frames[0], fallback.frames[0]);
  assert.deepEqual([first.reused, keyed.reused, fallback.reused], [[0, undefined], [4, 4], [0, undefined]]);
});

test('frames stay ordered when two workers fill a changed shot between two reused shots', t => {
  const render = setup(t);
  const first = render({ duration: 0.75 });
  // The caller draws one of the six misses and dispatches the remaining five.
  const edited = render({ duration: 0.75, yaw: 110 }, {}, 2);
  const warm = render({ duration: 0.75, yaw: 110 });
  assert.notDeepEqual(first.frames.slice(2, 8), edited.frames.slice(2, 8));
  assert.deepEqual(edited.frames, warm.frames);
  assert.deepEqual([first.reused, edited.reused, warm.reused], [[0, undefined], [6, 6], [12, undefined]]);
});
