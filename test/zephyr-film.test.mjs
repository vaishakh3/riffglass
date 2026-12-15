import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createZephyr } from '../docs/examples/zephyr/create.mjs';
import { createAudioMeter, describeAudioMeter, graphics, mixWav } from '../src/artifacts.mjs';
import { inspectCamera } from '../src/framing.mjs';
import { capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { positionRays } from '../src/ray-poses.mjs';

function record(t, commands) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-post-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = createZephyr(join(dir, 'project'));
  if (commands) writeFileSync(join(root, 'flight.json'), JSON.stringify({ commands }));
  const info = capture(loadProject(root), 'Zephyr', 'takes/post.take', undefined, 'flight.json', { compact: true });
  const p = loadProject(root);
  return { p, info, cut: () => core.timeline(p.plan(p.target('FirstClass')).value) };
}

const notes = [48, 108, 168, 204];
function checkFlight(t, film, demo) {
  assert.deepEqual(film.duration, core.fraction(10n));
  assert.deepEqual(film.shots.map(s => [s.name, core.asNumber(s.start) * 24]), [
    ['slipstream', 0], ['first', 36], ['bank', 60], ['second', 96],
    ['updraft', 120], ['third', 156], ['outbox', 180], ['touchdown', 204],
  ]);
  const { events } = film.segments[0].clip.take;
  const launch = events.findLast(e => e.id === 'main.rg#Launch');
  const crossings = events.filter(e => e.id === 'main.rg#Chime' && e.tick > launch.tick);
  assert.deepEqual(crossings.map(e => e.fields.index), [1, 2, 3]);
  const rays = positionRays(graphics.faces);
  let minimum = 1, visible = 1;
  for (let i = 0; i < 240; i++) {
    const time = core.fraction(BigInt(i), 24n);
    const scene = film.sample(time);
    const { subject } = inspectCamera(scene, 'letter', 0.05, [57, 31], 320, 180, rays, 0.04);
    const { rect: [l, top, r, b], outside } = subject.extent;
    assert.deepEqual(outside, [], 'frame ' + i);
    minimum = Math.min(minimum, l, top, 1 - r, 1 - b);
    assert.ok(subject.visible, 'glider missing at ' + i);
    visible = Math.min(visible, subject.visibility);
    const letter = scene.objects.find(o => o.id === 'letter');
    const note = notes.indexOf(i);
    if (note < 0) continue;
    if (note < 3) {
      const bell = scene.objects.find(o => o.id === 'bell' + note);
      assert.ok(Math.abs(letter.position[0] - bell.position[0]) < 1e-8);
      assert.ok(Math.abs(letter.position[1] - bell.position[1] - crossings[note].fields.offset) < 1e-8);
    } else if (!demo) assert.ok(letter.position[1] > 0.42);
    const sound = 'main.rg#' + ['First', 'Second', 'Third', 'Fourth'][note];
    for (const bus of ['flight', 'bells']) {
      assert.ok(film.audio.some(c => c.bus.name === bus && (bus === 'bells' || c.media.id === sound) &&
        core.compare(c.start, time) === 0 && core.compare(c.sourceStart, core.zero) === 0), bus + ' at frame ' + i);
    }
  }
  t.diagnostic('Minimum edge margin ' + minimum + ', visible fraction ' + visible);
  if (demo) {
    assert.ok(minimum > 0.11);
    assert.equal(visible, 1);
  }
  return events;
}

test('a 30 Hz flight lands three fractional crossings and the delivery on four exact beats at 24 fps', t => {
  const { p, info, cut } = record(t);
  assert.deepEqual([info.ticks, info.events, info.audioCues], [224, 5, 5]);
  assert.equal(replay(p, 'Zephyr', info.replay).ticks, 224);
  const film = cut();
  assert.deepEqual(checkFlight(t, film, true).at(-1).fields, { score: 1484, attempts: 1 });
  assert.deepEqual(film.audioBuses.map(b => b.name), ['bells', 'flight', 'harp', 'paper', 'reeds', 'room']);
  const meter = createAudioMeter();
  const audio = mixWav(film, 48000, core.zero, film.duration, { meter });
  assert.equal(audio.length, 44 + 480000 * 4);
  assert.equal(audio.readInt32LE(44), 0);
  assert.equal(audio.readInt32LE(audio.length - 4), 0);
  const levels = describeAudioMeter(meter);
  assert.deepEqual(levels.clippedSamples, [0, 0]);
  for (const peak of levels.truePeakDbtp) assert.ok(peak > -9 && peak < -3);
  const take = mixWav(film, 48000, core.zero, film.duration, { bus: 'flight' });
  for (const { start, name } of film.shots.slice(1)) {
    const sample = Math.round(core.asNumber(start) * 48000);
    for (const pos of [44 + 4 * sample, 46 + 4 * sample]) {
      assert.ok(Math.abs(take.readInt16LE(pos) - take.readInt16LE(pos - 4)) < 5, name);
    }
  }
});

const runs = (...lengths) => lengths.map((ticks, i) => ({ ticks, keys: i % 2 ? [] : ['action'] }));
test('a retry drops a previous chime and keeps a high delivery in shot', t => {
  const { cut } = record(t, runs(28, 11, 26, 36, 22, 48, 50, 29, 33, 27));
  const events = checkFlight(t, cut(), false);
  assert.equal(events.filter(e => e.id === 'main.rg#Chime').length, 4);
  assert.deepEqual(events.at(-1).fields, { score: 1382, attempts: 2 });
});

test('an unfinished flight cannot be cut as a successful delivery', t => {
  const { cut } = record(t, runs(21, 49));
  assert.throws(cut, /exactly one/i);
});
