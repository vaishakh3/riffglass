import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { graphics, mixWav } from '../src/artifacts.mjs';
import { capture } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function fixture(t, videos, record = false) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-spatial-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const source = `
sound Glide = tone(439, 2s, 577)
const listener = perspective(point3(0m, 0m, 0m), point3(0m, 0m, -1m), 45deg)
const sweep = group3d("sweep", point3(0m, 0m, 0m)).motion([
    poseKey(0s, point3(-6m, 0m, 0m)), poseKey(2s, point3(6m, 0m, 0m))])
const chime = object3d("chime", box(0.1m, 0.1m, 0.1m), point3(0m, 0m, -4m), parent = "sweep")
const passing = sceneShot(scene3d([sweep, chime], listener), 2s)
const flight = audioBus("flight")
${videos}`;
  const exports = [...source.matchAll(/^video (\w+)/gm)].map(([, name]) => `export ${name} to "${name}.mp4" at 24fps`);
  appendFileSync(join(root, 'main.rg'), source + '\n' + exports.join('\n') + '\n');
  if (record) capture(loadProject(root), 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const project = loadProject(root);
  return name => core.timeline(project.plan(project.target(name)).value);
}

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} vs ${b}`);
const keysOf = (edit, name = 'flight') => edit.audio.find(track => track.bus?.name === name).envelopes.at(-1).keys;
const sampleAt = (keys, seconds) => keys.find(key => Math.abs(core.asNumber(key.time) - seconds) < 1e-8);

test('moving sources follow world-space parents, including hidden models, roll and distance falloff', t => {
  const edit = fixture(t, `
video Pass { sequence [passing.scoreAt(Glide, "chime", 6m, gain = 0.82, bus = flight)] }
video Hidden { sequence [passing.withoutObjects(["chime"]).scoreAt(Glide, "chime", 6m, gain = 0.82)] }
video Roll { sequence [passing.withView(listener.rolled(90deg)).scoreAt(Glide, "chime", 6m, bus = flight)] }
video Follow { sequence [passing.aimedAt("chime").scoreAt(Glide, "chime", 10m, bus = flight)] }
`);
  const pass = edit('Pass');
  const keys = keysOf(pass);
  assert.equal(keys.length, 241);
  for (const [second, gain, pan] of [[0, 0, -6 / Math.sqrt(52)], [0.5, 1 / 6, -0.6], [1, 1 / 3, 0], [1.5, 1 / 6, 0.6]]) {
    const key = sampleAt(keys, second);
    close(key.gain, gain);
    close(key.pan, pan);
  }
  assert.deepEqual(mixWav(pass), mixWav(edit('Hidden')));
  for (const name of ['Roll', 'Follow']) for (const key of keysOf(edit(name))) close(key.pan, 0);
  const data = mixWav(pass).subarray(44);
  assert.ok(!data.subarray(0, 4 * 9600).some(Boolean));
  for (const i of [24000, 48000, 72000]) {
    const level = sampleAt(keys, i / 48000);
    const mono = pass.audio[0].media.audio(i, 0) * 32768 * 0.82 * level.gain;
    assert.ok(Math.abs(data.readInt16LE(4 * i) - mono * (1 - Math.max(0, level.pan))) <= 1);
    assert.ok(Math.abs(data.readInt16LE(4 * i + 2) - mono * (1 + Math.min(0, level.pan))) <= 1);
  }
});

test('continuous cues cross cuts without anticipating them and fall silent on title cards', t => {
  const edit = fixture(t, `
video Pair {
    let reel = compose([passing.trim(0s, 0.5s), passing.trim(1.5s, 2s), card("Hush", "", 250ms), passing.trim(0s, 750ms)])
    sequence [reel.scoreAt(Glide, "chime", 10m, bus = flight)]
}
`)('Pair');
  const keys = keysOf(edit);
  close(sampleAt(keys, 0.5).pan, -0.6);
  assert.ok(sampleAt(keys, 0.5 + 1 / 120).pan > 0.6);
  close(sampleAt(keys, 1.25).gain, 0);
  const buffer = mixWav(edit).subarray(44);
  assert.ok(!buffer.subarray(4 * 48400, 4 * 60000).some(Boolean));
  assert.ok(buffer.subarray(4 * 62000).some(Boolean));
});

test('retimed overlays track their own camera and clock while preserving fades, stem isolation and random seeks', t => {
  const edit = fixture(t, `
video Layered {
    let move = passing.scoreAt(Glide, "chime", 10m, 250ms, 0.51, flight)
        .retime(2).trim(250ms, 900ms).audioGain(0.8, 10ms, 20ms)
    let plate = card("Room", "", 1s).score(tone(110, 1s), bus = audioBus("bed"))
    sequence [plate.overlay(move, 125ms, opacity = 0, sound = true)]
}
video Solo {
    sequence [passing.scoreAt(Glide, "chime", 10m, 250ms, 0.51)
        .retime(2).trim(250ms, 900ms).audioGain(0.8, 10ms, 20ms)]
}
`);
  const mixed = edit('Layered');
  const keys = keysOf(mixed);
  close(core.asNumber(keys[0].time), 0.125);
  close(core.asNumber(keys.at(-1).time), 0.775);
  close(keys[0].pan, -0.6);
  close(sampleAt(keys, 0.375).pan, 0);
  const solo = mixWav(edit('Solo'));
  const stem = mixWav(mixed, 48000, core.decimal(0.125), core.decimal(0.775), { bus: 'flight' });
  assert.deepEqual(stem, solo);
  const cut = core.fraction(19n, 47n);
  const tail = mixWav(mixed, 48000, cut).subarray(44);
  const head = mixWav(mixed, 48000, core.zero, cut).subarray(44);
  assert.deepEqual(Buffer.concat([head, tail]), mixWav(mixed).subarray(44));
});

test('a recorded source uses the same interpolated world positions and listener as the captured picture', t => {
  const edit = fixture(t, `
video Recorded {
    let run = docking.window(250ms, 1250ms).interpolated().aimedAt("cargo", lift = 0.25m, lag = 75ms)
    sequence [run.scoreAt(Glide, "cargo", 23m, bus = flight)]
}
`, true)('Recorded');
  const keys = keysOf(edit);
  for (const { time, gain, pan } of keys.slice(0, -1)) {
    const { view, objects } = edit.sample(time);
    const position = objects.find(item => item.id === 'cargo').position;
    const delta = position.map((v, i) => v - view.eye[i]);
    const distance = Math.hypot(...delta);
    const { right } = graphics.cameraBasis(view);
    close(gain, Math.max(0, 1 - distance / 23));
    close(pan, delta.reduce((sum, v, i) => sum + v * right[i], 0) / distance);
  }
});

test('reports missing and invalid sources, radius, cue timing, level and a bounded tracking budget', t => {
  const edit = fixture(t, `
video Missing { sequence [passing.scoreAt(Glide, "nope", 5m)] }
video Blank { sequence [passing.scoreAt(Glide, "", 5m)] }
video Small { sequence [passing.scoreAt(Glide, "chime", 0.001m)] }
video Far { sequence [passing.scoreAt(Glide, "chime", 20001m)] }
video Wrong { sequence [passing.scoreAt(Glide, "chime", 5m, at = 2s)] }
video Loud { sequence [passing.scoreAt(Glide, "chime", 5m, gain = 4.1)] }
video Heavy { sequence [passing.scoreAt(Glide, "chime", 5m).retime(1, 20).audioGain(1).retime(1, 20).audioGain(1).retime(1, 2)] }
`);
  for (const name of ['Missing', 'Blank', 'Small', 'Far', 'Wrong', 'Loud', 'Heavy']) {
    assert.throws(() => edit(name), { code: 'RG440' }, name);
  }
});
