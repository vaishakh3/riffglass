// Compare the same captured performance under three camera and edit plans.
// node benchmarks/aphelion-cut.mjs [--project NEW_DIRECTORY] [--take orbit.take]
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createAudioMeter, describeAudioMeter, graphics, mixWav } from '../src/artifacts.mjs';
import { stageCut } from '../docs/examples/aphelion/create-cut.mjs';
import { core } from '../src/project.mjs';

const takePath = 'takes/orbit.take';
const ms = since => Math.round(performance.now() - since);
const time = frame => core.tickTime(frame, 24);
const editionNames = ['Periapsis', 'PeriapsisPortrait'];

const delta = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const ball = (scene, id) => scene.objects.find(o => o.id === id).position;

// Tangents to the actual sphere at the authored vertical field of view.
function margin(view, point, aspect) {
  const basis = graphics.cameraBasis(view);
  const ray = delta(point, view.eye);
  const depth = dot(basis.forward, ray);
  const radius = 0.145;
  assert.ok(depth > radius);
  const d = depth ** 2 - radius ** 2;
  const extent = p => (Math.abs(p) * depth + radius * Math.sqrt(d + p ** 2)) / d;
  const height = 2 * Math.tan(view.size * Math.PI / 360);
  return 0.5 - Math.max(extent(dot(basis.right, ray)) / aspect, extent(dot(basis.up, ray))) / height;
}

function motion(film, aspect) {
  const began = performance.now();
  let samples = 0, minimum = 1, distance = 0;
  const speeds = [];
  for (const { name, start, end } of film.shots) {
    const { clip } = film.segments.find(s => core.compare(s.start, start) === 0);
    speeds.push(+core.asNumber(clip.speed).toFixed(5));
    const pair = ['answer', 'draw', 'flare', 'periapsis'].includes(name);
    const frames = core.asNumber(core.sub(end, start)) * 24;
    let previous;
    for (let half = 0; half <= frames * 2; half++) {
      const at = half === frames * 2 ? core.sub(end, core.tickTime(1, 240000)) : core.add(start, core.tickTime(half, 48));
      const scene = film.sample(at);
      const moon = ball(scene, 'moon');
      if (previous) distance += Math.hypot(...delta(moon, previous));
      previous = moon;
      minimum = Math.min(minimum, margin(scene.view, moon, aspect));
      if (pair) minimum = Math.min(minimum, margin(scene.view, ball(scene, 'sun'), aspect));
      samples++;
    }
    assert.ok(minimum > 0.02, name + ' framing margin ' + minimum);
  }
  return { ms: ms(began), samples, minimumMargin: +minimum.toFixed(5), moonMetres: +distance.toFixed(4), speeds };
}

function sound(film) {
  const began = performance.now();
  const meter = createAudioMeter();
  const master = mixWav(film, 48000, core.zero, film.duration, { meter });
  const { clippedSamples, loudnessLufs, truePeakDbtp } = describeAudioMeter(meter);
  const masterMs = ms(began);
  const take = mixWav(film, 48000, core.zero, film.duration, { bus: 'take' });
  const attack = mixWav(film, 48000, core.zero, film.duration, { bus: 'attack' });
  let maxCutStep = 0;
  for (const { start } of film.shots.slice(1)) {
    const i = 44 + 4 * Math.round(core.asNumber(start) * 48000);
    for (const p of [i, i + 2]) maxCutStep = Math.max(maxCutStep, Math.abs(take.readInt16LE(p) - take.readInt16LE(p - 4)));
  }
  const anchors = [];
  for (const cue of film.audio) {
    if (cue.bus.name !== 'attack' || !cue.media.id) continue;
    const sample = Math.round(core.asNumber(cue.start) * 48000);
    const recorded = film.audio.find(c => c.bus.name === 'take' && c.media.id === cue.media.id &&
      core.compare(c.start, cue.start) === 0 && core.compare(c.sourceStart, core.zero) === 0);
    assert.ok(recorded, cue.media.id + ' missing recorded attack at ' + sample);
    const { clip } = film.segments.findLast(s => core.compare(s.start, cue.start) <= 0);
    assert.equal(core.compare(recorded.speed, clip.speed), 0);
    assert.equal(core.compare(cue.speed, core.one), 0);
    // Confirm the electrical onset in the first 5 ms of the isolated attack.
    const p = 44 + 4 * sample;
    assert.ok(attack.subarray(p, p + 4 * 240).some(x => x !== 0));
    anchors.push([sample / 2000, cue.media.id.split('#')[1]]);
  }
  anchors.sort(([a], [b]) => a - b);
  return { masterMs, stemsMs: ms(began) - masterMs, samples: (master.length - 44) / 4,
    clippedSamples, loudnessLufs, truePeakDbtp, maxCutStep, anchors };
}

// Track the edit back through the retimed source clock, independently
// of the sound. A perfectly synchronized double could still hit the wrong rail.
function contacts(film) {
  const events = film.segments[0].clip.take.events;
  const at = e => core.timeAt(e.tick, 24, e.fields.fraction);
  const rows = [];
  for (const frame of [12, 42, 60, 96, 126, 150, 180]) {
    const t = time(frame);
    const { start, clip } = film.segments.findLast(s => core.compare(s.start, t) <= 0);
    const sourceTime = core.add(clip.start, core.mul(core.sub(t, start), clip.speed));
    const hit = events.find(e => /#(Bank|Touch)$/.test(e.id) && core.compare(at(e), sourceTime) === 0);
    assert.ok(hit, 'No impact at frame ' + frame);
    const { x, z, rack, rail, won } = hit.fields;
    const scene = film.sample(t);
    const moon = ball(scene, 'moon'), sun = ball(scene, 'sun');
    if (rail) assert.ok(Math.abs(Math.hypot(moon[0] - x, moon[2] - z) - 0.145) < 1e-6);
    else {
      assert.ok(won);
      assert.ok(Math.abs(Math.hypot(...delta(moon, sun)) - 0.29) < 1e-6);
      assert.ok(Math.hypot((moon[0] + sun[0]) / 2 - x, (moon[2] + sun[2]) / 2 - z) < 1e-6);
    }
    assert.equal(film.shutterAt(t), 18);
    rows.push([frame, rack, rail || 'sun', hit.tick]);
  }
  return rows;
}

export function measureCut({ project, recording, channelsSha256, game, eclipse }, name) {
  assert.ok(editionNames.includes(name));
  const began = performance.now();
  const cut = project.plan(project.target(name));
  assert.equal(cut.inputs[takePath], recording.content);
  assert.equal(core.asNumber(cut.fps), 24);
  const film = core.timeline(cut.value);
  assert.equal(film.segments[0].clip.take.version, game);
  const planMs = ms(began);
  return { target: name, take: recording.content, channelsSha256, game, eclipse, fingerprint: cut.fingerprint,
    planMs, frames: core.asNumber(film.duration) * 24,
    shots: film.shots.map(s => [s.name, core.asNumber(s.start) * 24]), contacts: contacts(film),
    motion: motion(film, name === 'Periapsis' ? 16 / 9 : 9 / 16), audio: sound(film) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { project: { type: 'string' }, take: { type: 'string' } } });
  const temp = values.project ? undefined : mkdtempSync(join(tmpdir(), 'riffglass-periapsis-'));
  try {
    const staged = stageCut(temp ? join(temp, 'project') : values.project, values);
    const editions = editionNames.map(name => measureCut(staged, name));
    console.log(JSON.stringify({ project: values.project, editions }, null, 2));
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}
