import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mixWav } from '../src/artifacts.mjs';
import { capture, prepareRender, renderPrepared, softwareFrame } from '../src/jobs.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { frameExposure } from '../src/render-quality.mjs';
import { initializeProject } from '../src/templates.mjs';

const game = `
const home = point3(0m, 0m, 0m)
const eye = perspective(point3(2m, 2m, 5m), home, 41deg)
const hull = box(1.4m, 0.7m, 0.5m).paint("#df7f43")
const rig = rigidRig("mast", [socket3d("top", point3(0m, 1m, 0m))])
record Clock(n: Int)
system tick(state: Clock, input: WorldInput) -> Clock {
    if input.up { return Clock(state.n + 2) }
    return Clock(state.n + 1)
}
fn draw(state: Clock) -> Scene3D {
    let boat = object3d("boat", hull, point3(0m, 0m, state.n * 0.03m), yaw = state.n * 8deg).withRig(rig)
    let mark = object3d("mark", hull, point3(-1.5m, 0.3m, 0m))
    return scene3d([boat, mark], eye, "#052134").lit(point3(2m, 5m, 1m)).withShadowMaps(256, 1)
}
game Bank {
    initial = Clock(0)
    step = tick
    draw = draw
    tickRate = 12
}
export Bank to "game.html"
input run = takeFile("takes/run.take")
`;
const film = `
const turn: Angle = control(3deg, min = -12deg, max = 12deg, step = 1deg)
const bridge = "#ff773a"
const quay = "#65a9ff"
fn track(at: Time, color: String) -> Clip {
    return run.window(at, at + 1s).interpolated()
        .moveView(eye, eye.rolled(-8deg), "linear").travelingWith("boat")
        .withShadows(0.4).withBloom(0.1, 1.05).withLamp(point3(1m, 2m, 1m), color, 6, 5m)
        .audioGain(1, fadeIn = 24ms, fadeOut = 31ms)
}
video Film {
    let close = run.window(0.25s, 0.5s).fitDuration(1s).interpolated().withView(eye.rolled(turn))
    let cut = compose([close.audioGain(0).shot("wheel"), track(0s, "#ffeeaa").shot("buoy"),
        track(0.5s, bridge).shot("arch"), track(1s, quay).shot("quay")])
    sequence [cut.score(tone(540, 0.1s), 100ms).audioGain(1)]
}
export Film to "film/test.mp4" at 4fps
`;

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-stage-cache-'));
  const workers = process.env.RIFFGLASS_RENDER_WORKERS;
  process.env.RIFFGLASS_RENDER_WORKERS = '1';
  t.after(() => {
    if (workers === undefined) delete process.env.RIFFGLASS_RENDER_WORKERS;
    else process.env.RIFFGLASS_RENDER_WORKERS = workers;
    rmSync(root, { recursive: true, force: true });
  });
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), game);
  const original = loadProject(root);
  function record(keys) {
    original.write('moves.json', JSON.stringify({ commands: [{ keys, ticks: 24 }] }));
    return capture(original, 'Bank', 'takes/run.take', undefined, 'moves.json', { compact: true });
  }
  const recording = record([]);
  function render(source, options = {}) {
    original.write('main.rg', game + source);
    const project = loadProject(root);
    const prepared = prepareRender(project, project.target('Film'), { size: '64x64', pngOnly: true, ...options });
    const { timeline, fps, details } = prepared;
    const drawn = new Set();
    const sample = at => {
      const frame = core.mul(at, fps);
      drawn.add(Number(frame.n / frame.d));
      return timeline.sample(at);
    };
    const result = renderPrepared(project, { ...prepared, timeline: { ...timeline, sample } }, prepared.options);
    const exposure = frameExposure(timeline, fps, details.quality);
    // Draw directly from this revision without consulting either cache.
    const png = Array.from({ length: result.frames }, (_, i) => {
      const file = result.sequence + '/frame-' + String(i).padStart(6, '0') + '.png';
      const bytes = project.read(file);
      assert.ok(bytes.equals(softwareFrame(prepared, exposure, i)), file);
      return hash(bytes);
    });
    assert.equal(result.frameDigest, hash(png.join('')));
    assert.equal(result.reusedFrames, png.length - drawn.size);
    const sound = hash(project.read(result.audio));
    assert.equal(sound, hash(mixWav(timeline)));
    return { ...result, drawn: [...drawn], png, sound };
  }
  return { original, record, recording, render };
}

test('cumulative lighting and roll edits redraw only their own recorded cut while sound is remixed', t => {
  const { render } = setup(t);
  const bridge = film.replace('#ff773a', '#24e4d2');
  const roll = bridge.replace('control(3deg', 'control(-6deg');
  const quay = roll.replace('#65a9ff', '#ff9657');
  let previous = render(film);
  assert.equal(previous.reusedFrames, 0);
  for (const [source, expected] of [[bridge, [8, 9, 10, 11]], [roll, [0, 1, 2, 3]], [quay, [12, 13, 14, 15]]]) {
    const next = render(source);
    assert.deepEqual(next.drawn, expected);
    assert.equal(next.reusedFromRevision, 12);
    assert.equal(next.reusedDelivery, false);
    assert.equal(previous.sound, next.sound);
    assert.deepEqual(previous.png.flatMap((h, i) => h !== next.png[i] ? [i] : []), expected);
    previous = next;
  }
  const score = quay.replace('tone(540', 'tone(420');
  const remix = render(score);
  assert.equal(remix.reusedFromRevision, 16);
  assert.notEqual(remix.sound, previous.sound);
  const retry = render(score);
  assert.deepEqual([retry.reusedFrames, retry.reusedFromRevision, retry.reusedDelivery], [16, undefined, true]);
  const shared = render(score.replace('moveView(eye,', 'moveView(eye.rolled(11deg),'));
  assert.equal(shared.reusedFromRevision, 4);
  assert.ok(shared.drawn.every(i => i >= 4));
});

test('a subframe focus pull, a grade and a new focus target redraw only their own stage shots', t => {
  const { render } = setup(t);
  // At 4 fps the two shutter samples are 62.5 and 187.5 ms after
  // frame start. The rack returns to 6 m before the next frame.
  const optics = film
    .replace('.withShadows(0.4)', '.withLens(0.65m, samples = 4, blades = 6, sampling = "joint").focusedOn("boat").withShadows(0.4)')
    .replace('.shot("arch")', '.withFocus([focusKey(0s, 6m), focusKey(62.5ms, 2m), focusKey(250ms, 6m)]).shot("arch")')
    .replace('.shot("buoy")', '.graded(0.8, "aces").shot("buoy")');
  // Moving the lens declaration in the source does not change any pixels.
  const focus = optics.replace('fn track', '\nfn track').replace('62.5ms, 2m', '62.5ms, 5.15m');
  const grade = focus.replace('0.8, "aces"', '1.25, "neutral"');
  const subject = grade.replace('.shot("quay")', '.focusedOn("mark", 0.25m).shot("quay")');
  const deliver = source => render(source, { temporal: 2, shutter: 360 });
  let previous = deliver(optics);
  for (const [source, first, changed] of [[focus, 8, [8]], [grade, 4, [4, 5, 6, 7]], [subject, 12, [12, 13, 14, 15]]]) {
    const next = deliver(source);
    assert.equal(next.reusedFromRevision, 12);
    assert.deepEqual(next.drawn, [first, first + 1, first + 2, first + 3]);
    assert.equal(next.sound, previous.sound);
    assert.deepEqual(previous.png.flatMap((h, i) => h !== next.png[i] ? [i] : []), changed);
    previous = next;
  }
});

test('a changed take at the same path invalidates every cut, and donor damage stays local', t => {
  const { render, original, recording, record } = setup(t);
  const first = render(film);
  original.write(first.sequence + '/frame-000005.png', 'broken');
  const tint = film.replace('#ff773a', '#24e4d2');
  const edited = render(tint);
  assert.deepEqual(edited.drawn, [5, 8, 9, 10, 11]);
  assert.equal(edited.reusedFromRevision, 11);
  const replacement = record(['up']);
  assert.notEqual(recording.content, replacement.content);
  const changed = render(tint);
  assert.equal(changed.reusedFrames, 0);
  assert.notDeepEqual(changed.png, edited.png);
});

test('timing, source window, shutter and object sets are part of a recorded shot', t => {
  const { render } = setup(t);
  const timed = (duration, source = film) => render(source.replace('fitDuration(1s)', 'fitDuration(' + duration + 's)'),
    { temporal: 2, shutter: 180 });
  timed('1');
  assert.equal(timed('1.25').reusedFromRevision, 12);
  assert.equal(timed('1.24').reusedFrames, 0);
  assert.equal(timed('1.49').reusedFromRevision, 12);
  assert.equal(timed('1.490001').reusedFrames, 0);
  const shifted = film.replace('track(0.5s', 'track(0.6s');
  // The extended opening now occupies six slots. Only four of 18 change.
  assert.equal(timed('1.490001', shifted).reusedFromRevision, 14);
  const shutter = shifted.replace('.shot("arch")', '.withShutter(30deg).shot("arch")');
  assert.equal(timed('1.490001', shutter).reusedFromRevision, 14);
  const selected = shutter.replace('.shot("arch")', '.onlyObjects(["mark"]).shot("arch")');
  assert.equal(timed('1.490001', selected).reusedFromRevision, 14);
  assert.equal(timed('1.490001', selected.replace('["mark"]', '["boat"]')).reusedFromRevision, 14);
});

test('an ambiguous read, replacement mesh, caption or unsupported rig disables the optional index', t => {
  const { render, original } = setup(t);
  for (const source of [
    'input other = takeFile("takes/run.take")\n' + film.replace('close = run.', 'close = other.'),
    film.replace('close = run.', 'close = run.rebind(run.object("boat"), hull.paint("#0044cc"), rig).'),
    film.replace('.shot("wheel")', '.withCaption("Intro").shot("wheel")'),
    film.replace('.shot("wheel")', '.mountedOn("boat").shot("wheel")'),
    film.replace('.shot("wheel")', '.withLens(0.1m, samples = 4).graded(0.8).withFog("#456789", 1m, 8m).shot("wheel")'),
  ]) {
    assert.equal(render(source).reusedFrames, 0);
    const edited = source.replace('#ff773a', '#24e4d2');
    assert.equal(render(edited).reusedFrames, 0);
    assert.equal(render(edited).reusedFrames, 16);
  }
  assert.ok(!readdirSync(join(original.root, 'build/_frames')).some(name => name.endsWith('.shots.json')));
});
