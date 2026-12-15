import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { measureCut } from '../benchmarks/aphelion-cut.mjs';
import { stageCut } from '../docs/examples/aphelion/create-cut.mjs';
import { graphics } from '../src/artifacts.mjs';
import { replay } from '../src/jobs.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

function fixture(t, options) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-periapsis-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return stageCut(join(dir, 'test'), options);
}

const marks = [
  [12, 'Knock'], [24, 'Tip'], [42, 'Knock'], [60, 'Click'], [72, 'Tip'],
  [96, 'Click'], [108, 'Tip'], [126, 'Knock'], [150, 'Knock'], [180, 'Click'],
];
const films = ['Periapsis', 'PeriapsisPortrait'];

function checkEdit(staged, rails) {
  const [one, two, three] = rails;
  const reports = films.map(name => measureCut(staged, name));
  for (const { frames, contacts, shots, motion, audio } of reports) {
    assert.equal(frames, 192);
    assert.deepEqual(shots.map(([, f]) => f), [0, 24, 36, 48, 72, 84, 108, 120, 132, 144, 156, 168]);
    assert.deepEqual(contacts.map(c => c.slice(0, 3)), [
      [12, 3, three], [42, 2, one], [60, 2, 'sun'], [96, 1, 'sun'],
      [126, 3, two], [150, 3, three], [180, 3, 'sun'],
    ]);
    assert.equal(contacts[0][3], contacts[5][3], 'The first shot must replay the same bank');
    assert.equal(motion.samples, 396);
    assert.ok(motion.minimumMargin > 0.02);
    assert.equal(motion.speeds[0], 0.052);
    assert.equal(motion.speeds[11], 0.072);
    assert.ok(Math.max(...motion.speeds) > 1);
    assert.equal(audio.samples, 384000);
    assert.deepEqual(audio.anchors, marks);
    assert.deepEqual(audio.clippedSamples, [0, 0]);
    assert.ok(audio.truePeakDbtp.every(db => db > -14 && db < -1));
    assert.ok(audio.maxCutStep < 6);
  }
  assert.deepEqual(reports[0].contacts, reports[1].contacts);
  assert.equal(reports[0].motion.moonMetres, reports[1].motion.moonMetres);
  // The portrait camera needs its own framing even with the very same take.
  assert.notEqual(reports[0].motion.minimumMargin, reports[1].motion.minimumMargin);
}

test('one immutable orbit drives Eclipse and the horizontal and vertical teaser', t => {
  const staged = fixture(t);
  const { recording, project } = staged;
  assert.equal(recording.ticks, 252);
  assert.match(staged.channelsSha256, /^[0-9a-f]{64}$/);
  assert.equal(hash(readFileSync(join(project.root, recording.object))), recording.content);
  assert.equal(replay(project, 'Aphelion', recording.replay).ticks, 252);
  const original = project.plan(project.target('Eclipse'));
  assert.equal(original.inputs['takes/orbit.take'], recording.content);
  const eclipse = core.timeline(original.value);
  assert.equal(core.asNumber(eclipse.duration), 13);
  assert.equal(eclipse.shots.length, 14);
  checkEdit(staged, ['north', 'south', 'north']);
  assert.equal(hash(readFileSync(join(project.root, recording.output))), recording.content);
  assert.throws(() => stageCut(project.root), { code: 'EEXIST' });
});

test('a missed opening, a glancing strike and a new rail order change the source but keep the beat', t => {
  const root = new URL('../docs/examples/aphelion/', import.meta.url);
  const { value, evaluator } = loadProject(root).game('Aphelion');
  const { view } = core.makeAuthoredGame(value, evaluator).snapshot().scene;
  const basis = graphics.cameraBasis(view);
  const commands = [];
  // Glancing shots from the angle sweep gave the tightest portrait framing.
  // Reproduce those shots via the game's pointer projection.
  for (const [rack, degrees] of [[0, 3], [0, -14.375], [1, 155], [2, 24.25]]) {
    const { x, y, z } = evaluator.layout('main.rg#start', rack);
    const angle = degrees * Math.PI / 180;
    const point = [x + 0.56 * Math.cos(angle), y, z + 0.56 * Math.sin(angle)];
    const offset = axis => axis.reduce((sum, d, i) => sum + d * (point[i] - view.eye[i]), 0) / view.size;
    const pointer = { x: 0.5 + offset(basis.right) * 9 / 16, y: 0.5 - offset(basis.up), phase: 'press' };
    commands.push({ ticks: 1, keys: ['action'], pointer }, { ticks: 72, keys: [] });
  }
  const staged = fixture(t, { commands });
  const { project } = staged;
  const film = core.timeline(project.plan(project.target('Periapsis')).value);
  const events = film.segments[0].clip.take.events;
  assert.equal(events.at(-1).fields.mistakes, 1);
  assert.ok(film.segments.every(({ clip }) => core.compare(clip.start, core.tickTime(73, 24)) >= 0));
  checkEdit(staged, ['south', 'south', 'east']);
});

test('published proxies match their manifests and share the recorded performance', () => {
  const demos = new URL('../docs/benchmarks/demos/aphelion/', import.meta.url);
  const reports = films.map((name, i) => {
    const proof = JSON.parse(readFileSync(new URL(name + '.json', demos)));
    const { video, audio, comparison, measurements } = proof;
    assert.equal(proof.target, name);
    assert.equal(hash(readFileSync(new URL(name + '.mp4', demos))), proof.sha256);
    assert.deepEqual([video.width, video.height], i ? [270, 480] : [480, 270]);
    assert.deepEqual([video.frames, video.rate, video.codec], [192, '24', 'h264']);
    assert.equal(comparison.digestInManifest, true);
    assert.match(comparison.frameDigest, /^[0-9a-f]{64}$/);
    assert.ok(comparison.meanSSIM > 0.98);
    assert.deepEqual([audio.rate, audio.channels, audio.comparedSamples], [48000, 2, 384000]);
    assert.deepEqual(audio.decoded.clippedSamples, [0, 0]);
    assert.ok(Math.abs(audio.decoded.loudnessLufs + 16) < 0.6);
    assert.deepEqual(proof.warnings, []);
    assert.equal(measurements.target, name);
    assert.deepEqual(measurements.audio.anchors, marks);
    return measurements;
  });
  for (const key of ['take', 'channelsSha256', 'eclipse', 'game']) {
    assert.match(reports[0][key], /^[0-9a-f]{64}$/);
    assert.equal(reports[0][key], reports[1][key]);
  }
  assert.notEqual(reports[0].fingerprint, reports[1].fingerprint);
});
