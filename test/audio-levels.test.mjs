import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mixWav } from '../src/artifacts.mjs';
import { audioLevels } from '../src/audio-mix.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function setup(t, extra) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-levels-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const exports = [...extra.matchAll(/^video (\w+)/gm)].map(([, name]) => `export ${name} to "${name}.mp4" at 24fps`);
  appendFileSync(join(root, 'main.rg'), '\n' + extra + '\n' + exports.join('\n') + '\n');
  const project = loadProject(root);
  return name => core.timeline(project.plan(project.target(name)).value);
}

const basis = `
const rest = point3(0m, 0m, 0m)
const front = perspective(point3(0m, 0m, 5m), rest, 30deg)
const indicator = object3d("meter", box(0.1m, 0.1m, 0.1m), rest)
const bed = card("", "", 2s)
`;
const close = (a, b, tolerance = 0.00002) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`);
function rms(wav, end) {
  let total = 0;
  for (let i = end - 480; i < end; i++) {
    if (i < 0) continue;
    total += (wav.readInt16LE(44 + 4 * i) / 32767) ** 2 + (wav.readInt16LE(46 + 4 * i) / 32767) ** 2;
  }
  return Math.sqrt(total / 960);
}

test('duration fitting maps a precise source span onto captions, sound and the final beat', t => {
  const film = setup(t, basis + `
const span = 1000003ms / 1000
const sourcePart = bed.trim(0s, span)
const captions = subtitles([subtitleCue(span / 4, span / 2, "DOWNBEAT")])
const scored = sourcePart.score(tone(330, 50ms), span / 4).withSubtitles(captions, burn = true)
video Exact {
    let timed = scored.fitDuration(seconds(24, rate(24000, 1001)))
    let meter = audioLevels(timed)
    let tail = card("", "", meter.duration() - timed.duration() / 2)
    sequence [timed.shot("first"), tail.shot("last")]
}
video Inside {
    let intro = scored.trim(0s, span / 4)
    sequence [compose([intro, scored]).fitDuration(2s)]
}
video Zero { sequence [scored.fitDuration(0s)] }
video Negative { sequence [scored.fitDuration(-1ms)] }
video TooSlow { sequence [bed.retime(1, 2).fitDuration(40001ms)] }
video TooFast { sequence [bed.fitDuration(99ms)] }
video Limit { sequence [bed.fitDuration(100ms).fitDuration(40s)] }
`);
  const edit = film('Exact');
  assert.equal(core.show(edit.duration), '3003/2000');
  assert.equal(core.show(edit.shots[0].end), '1001/1000');
  assert.equal(core.show(edit.audio[0].start), '1001/4000');
  assert.equal(core.show(edit.audio[0].speed), '1000003/1001000');
  assert.deepEqual(edit.subtitles.map(s => [core.show(s.start), core.show(s.end)]), [['1001/4000', '1001/2000']]);
  const first = core.fraction(1001n, 4000n);
  assert.equal(edit.sample(first).timedSubtitle.text, 'DOWNBEAT');
  assert.equal(edit.sample(core.mul(first, core.fraction(2n))).timedSubtitle, undefined);
  const pcm = mixWav(edit).subarray(44);
  assert.equal(pcm.length, 72072 * 4);
  assert.ok(pcm.subarray(0, 12012 * 4).every(x => !x));
  assert.ok(pcm.subarray(12012 * 4, 12060 * 4).some(Boolean));
  const inside = film('Inside');
  assert.equal(core.show(inside.duration), '2');
  assert.equal(core.show(inside.audio[0].start), '4/5');
  assert.equal(core.show(inside.subtitles[0].start), '4/5');
  for (const name of ['Negative', 'Zero', 'TooSlow', 'TooFast']) assert.throws(() => film(name), { code: 'RG307' });
  assert.equal(core.show(film('Limit').duration), '40');
});

test('audio-driven motion follows the delivered stereo mix and stem through edits and random seeks', t => {
  const source = `
const drums = audioBus("drums", gain = 0.9, pan = -0.2)
const track = bed.score(tone(180, 2s), 150ms, 0.62, 0.3, drums)
    .audioAutomation([audioKey(0s, 0.12, -0.2), audioKey(2s, 0.98, 0.8)])
    .trim(100ms, 1850ms).retime(3, 4).audioGain(0.81, 250ms, 220ms)
    .score(tone(1337, 1s), 430ms, 0.21, -0.6)
fn record(mix: AudioLevels, kit: AudioLevels, t: Time) -> PoseKey {
    return poseKey(t, point3(1m * mix.at(t), 1m * kit.at(t), 1m * mix.db(t)))
}
video SoundCheck { sequence [track] }
video Indicator {
    let mix = audioLevels(track, attack = 0s, release = 0s)
    let kit = audioLevels(track, "drums", 0s, 0s)
    let arm = indicator.motion([record(mix, kit, 0s), record(mix, kit, 67ms),
        record(mix, kit, 907ms), record(mix, kit, 1s), record(mix, kit, 1001ms),
        record(mix, kit, 1.777s), record(mix, kit, 2.21s)])
    sequence [sceneShot(scene3d([arm], front), 2.3s)]
}
`;
  const edit = setup(t, basis + source);
  const movie = edit('Indicator');
  const master = mixWav(edit('SoundCheck'));
  const stem = mixWav(edit('SoundCheck'), 48000, undefined, undefined, { bus: 'drums' });
  for (const ms of [1001, 0, 67, 907, 2210, 1000, 1777, 907]) {
    const [all, kit, db] = movie.sample(core.tickTime(ms, 1000)).objects[0].position;
    close(all, rms(master, ms * 48));
    close(kit, rms(stem, ms * 48));
    close(db, 20 * Math.log10(Math.max(all, 1e-6)), 1e-6);
    if (ms === 907) assert.ok(all > kit);
  }
  assert.deepEqual(master, mixWav(edit('SoundCheck')));
});

test('bass and treble bands separate simultaneous notes and keep state across one-second chunks', t => {
  const edit = setup(t, basis + `
video Bands {
    let clip = bed.score(tone(100, 2s)).score(tone(6000, 2s), pan = 1)
    let low = audioLevels(clip, lowHz = 24, highHz = 350)
    let high = audioLevels(clip, lowHz = 3000)
    let reject = audioLevels(bed.score(tone(6000, 2s)), highHz = 350)
    let stop = audioLevels(bed.score(tone(100, 2s)), lowHz = 3000)
    let read = point3(1m * low.at(1s), 1m * high.at(1s), 1m * reject.at(1s))
    let next = point3(1m * low.at(1001ms), 1m * high.at(1001ms), 1m * stop.at(1001ms))
    sequence [sceneShot(scene3d([indicator.motion([poseKey(0s, read), poseKey(1s, next)])], front), 2s)]
}
`)('Bands');
  const [bass, treble, rejected] = edit.sample(core.zero).objects[0].position;
  const [bassAfter, trebleAfter, stopped] = edit.sample(core.one).objects[0].position;
  assert.ok(bass > 0.02 && treble > 0.02);
  assert.ok(rejected < treble * 0.01 && stopped < bass * 0.01);
  close(bassAfter, bass, 0.0003);
  close(trebleAfter, treble, 0.0003);
});

test('the detector measures stereo energy without cancellation, including silence and a partial last millisecond', () => {
  const samples = 48_023, duration = core.tickTime(samples, 48_000);
  const media = { samples, sampleRate: 48_000, audio(i, channel) {
    return i < 480 || i >= 1440 ? 0 : channel ? -0.5 : 0.5;
  } };
  const clip = { kind: 'footage', duration, media, sound: true };
  const measure = (rise, fall) => audioLevels(core, [clip, 'master', rise, fall, 0, 24000], null, () => {}).levels;
  const quick = measure(0, 0), slow = measure(0.01, 0.02);
  assert.equal(quick[10], 0);
  close(quick[11], Math.sqrt(0.25 / 10));
  close(quick[20], 0.5);
  assert.equal(quick[40], 0);
  close(slow[11], quick[11] * (1 - Math.exp(-0.1)));
  assert.ok(slow[29] > 0.3 && slow[29] < quick[29]);
  close(slow[60], slow[40] / Math.E);
  assert.equal(quick.length, 1002);
  media.audio = i => i >= 48000 ? 0.75 : 0;
  close(measure(0, 0).at(-1), 0.75 * Math.sqrt(23 / 480));
});

test('level analysis is film-only and checks time, band, route, size and work bounds', t => {
  assert.throws(() => setup(t, basis + 'const invalid = audioLevels(bed)'), { code: 'RG208' });
  const failures = [
    ['audioLevels(bed, "missing").at(1s)', /No audio bus/],
    ['audioLevels(bed, attack = -1ms).db(1s)', /attack/],
    ['audioLevels(bed, release = 5.1s).db(1s)', /release/],
    ['audioLevels(bed, lowHz = 400, highHz = 350).at(1s)', /band/],
    ['audioLevels(bed, highHz = 25000).at(1s)', /band/],
    ['audioLevels(bed).at(-1ms)', /0s through/],
    ['audioLevels(bed).db(2001ms)', /0s through/],
    ['audioLevels(card("", "", 301s)).at(1s)', /five minutes/],
  ];
  const body = read => `video Read { sequence [bed.audioGain(${read})] }`;
  for (const [expression, message] of failures) {
    assert.throws(() => setup(t, basis + body(expression))('Read'), { code: 'RG440', message });
  }
  const heavy = 'audioLevels(card("", "", 290s)).at(0s)';
  assert.throws(() => setup(t, basis + body(heavy + ' + ' + heavy))('Read'), { code: 'RG303' });
});
