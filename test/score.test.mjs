import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mixWav } from '../src/artifacts.mjs';
import { bakeGameSounds } from '../src/game-audio.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-score-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const stereo = Buffer.alloc(48_000 * 4);
  for (let i = 0; i < 48_000; i++) {
    stereo.writeInt16LE(i % 10000, i * 4);
    stereo.writeInt16LE(-i % 10000, i * 4 + 2);
  }
  const info = { format: 'riffglass.media/1', source: hash(stereo), kind: 'audio', frames: 0, samples: 48_000, width: 0, height: 0 };
  const wav = Buffer.concat([Buffer.from(JSON.stringify(info) + '\n'), stereo]);
  const path = `media/objects/${hash(wav)}.rgmedia`;
  loadProject(root).write(path, wav);
  const source = `
sound Chime = tone(440, 500ms, 880)
sound Music = tune(120, [note("A2", 0.5), rest(0.25), note("C4", 0.25)], "sine")
sound Gust = noiseBand(2200, 340ms, 200, seed = 41, attack = 110ms)
sound Click = soundFile("${path}")
const base = card("A", "B", 1s)
const bells = audioBus("bells")
video Both {
    sequence [base.score(Chime, bus = bells).score(Music, 500ms, 0.5, -1).score(Gust, 400ms, 0.34, -1)]
}
video Drums {
    var track = card("Sequence", "Click", 8s).score(Click, at = 1s, bus = bells).retime(2)
    for i in range(160) {
        track = track.score(Gust, 25ms * i, 0.012)
    }
    sequence [track.retime(2).trim(250ms, 1s)]
}
video ClipImport { sequence [base.score(Click).trim(250ms, 750ms).retime(2)] }
video Inline { sequence [base.score(tone(440, 500ms, 880))] }
video Late { sequence [base.score(Chime, 1s)] }
video Loud { sequence [base.score(Chime, gain = 5)] }
video Right { sequence [base.score(Music, pan = 1.1)] }
`;
  const exports = [...source.matchAll(/^video (\w+)/gm)].map(([, name]) => `export ${name} to "${name}.mp4" at 24fps`);
  writeFileSync(join(root, 'main.rg'), source + exports.join('\n') + '\n');
  const project = loadProject(root);
  const plan = name => project.plan(project.target(name));
  return { plan, edit: name => core.timeline(plan(name).value), stereo };
}

test('film score and game cues share samples, including a note transition, a rest, a trim and a seek', t => {
  const { plan, edit } = fixture(t);
  const { evaluator, language } = plan('Both');
  const sounds = new Map(bakeGameSounds(JSON.parse(language), evaluator, core));
  const clip = edit('Both');
  for (const { media } of clip.audio) {
    const baked = sounds.get(media.id);
    assert.equal(baked.samples, media.samples);
    const pcm = Buffer.from(baked.pcm, 'base64');
    for (let i = 0; i < media.samples; i++) {
      assert.equal(media.audio(i, 0), pcm.readInt16LE(i * 4) / 32768);
      assert.equal(media.audio(i, 1), pcm.readInt16LE(i * 4 + 2) / 32768);
    }
    assert.equal(media.audio(media.samples, 0), 0);
  }
  const partial = core.fraction(587n, 1000n);
  const end = mixWav(clip, 48_000, partial).subarray(44);
  const begin = mixWav(clip, 48_000, core.zero, partial).subarray(44);
  const mix = mixWav(clip).subarray(44);
  assert.deepEqual(Buffer.concat([begin, end]), mix);
  const stem = mixWav(clip, 48_000, core.zero, core.one, { bus: 'bells' });
  assert.deepEqual(stem, mixWav(edit('Inline')));
  assert.ok(mix.subarray(96_000).some(Boolean));
  for (let i = 24_000; i < 48_000; i++) assert.equal(mix.readInt16LE(i * 4 + 2), 0);
});

test('soundFile retains separate channels at exact source positions when scoring a retimed cut', t => {
  const { edit, stereo } = fixture(t);
  const track = edit('ClipImport');
  const mixed = mixWav(track).subarray(44);
  assert.equal(mixed.length, 12_000 * 4);
  for (let i = 0; i < 12_000; i++) {
    const index = 12_000 + 2 * i;
    assert.equal(mixed.readInt16LE(i * 4), stereo.readInt16LE(index * 4));
    assert.equal(mixed.readInt16LE(i * 4 + 2), stereo.readInt16LE(index * 4 + 2));
  }
});

test('a loop can score hundreds of beats on one shot across retimes and a trim', t => {
  const track = fixture(t).edit('Drums');
  const clicks = track.audio.filter(cue => cue.bus?.name === 'bells');
  assert.equal(clicks.length, 1);
  assert.deepEqual(clicks[0].start, core.zero);
  assert.deepEqual(clicks[0].speed, core.fraction(4n));
  const beats = track.audio.filter(cue => cue.media.id.endsWith('#Gust'));
  assert.equal(beats.length, 73); // Beat 7 rings across the in point and beat 80 starts at the out point.
  assert.deepEqual(beats[0].start, core.fraction(59n, 80n));
  assert.deepEqual(beats.at(-1).sourceStart, core.fraction(13n, 40n));
  assert.deepEqual(beats.at(-1).speed, core.fraction(2n));
  assert.equal(mixWav(track).length, 44 + 36_000 * 4);
});

test('score validates start, pan and gain', t => {
  const { edit } = fixture(t);
  for (const name of ['Late', 'Loud', 'Right']) assert.throws(() => edit(name), { code: 'RG307', message: /Score/ });
});
