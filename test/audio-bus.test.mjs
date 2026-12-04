import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createAudioMeter, describeAudioMeter, hearLoudness } from '../src/artifacts.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-audio-bus-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const project = loadProject(root);
  function pcm(value) {
    const samples = 96_000;
    const payload = Buffer.alloc(samples * 4);
    for (let offset = 0; offset < payload.length; offset += 2) payload.writeInt16LE(value, offset);
    const info = { format: 'riffglass.media/1', source: hash(payload), kind: 'audio', frames: 0, samples, width: 0, height: 0 };
    const bytes = Buffer.concat([Buffer.from(JSON.stringify(info) + '\n'), payload]);
    const path = `media/objects/${hash(bytes)}.rgmedia`;
    project.write(path, bytes);
    return path;
  }
  writeFileSync(join(root, 'main.rg'), `
input voice: Media = mediaFile("${pcm(10000)}")
input score: Media = mediaFile("${pcm(4000)}")
input impact: Media = mediaFile("${pcm(6000)}")
const dialogue = audioBus("dialogue", gain = 0.5)
const music = audioBus("music", pan = 1)
const effects = audioBus("effects", pan = -1)

video Mixed {
    let picture = card("RIFF", "MIX", 2s)
    let voiced = picture.narrate(voice, at = 250ms, bus = dialogue).audioAutomation([
        audioKey(250ms, gain = 0, pan = -1),
        audioKey(1250ms, pan = 1)
    ])
    let bed = voiced.narrate(score, at = 0s, bus = music).narrate(voice, at = 1450ms, gain = 0.01)
    let effect = card("RIFF", "FX", 500ms).narrate(impact, at = 0s).withAudioBus(effects)
    let composite = bed.overlay(effect, at = 1s, opacity = 0, sound = true)
    sequence [composite.trim(250ms, 1500ms).retime(5, 4)]
}
video Overloaded {
    let bus = audioBus("boost", gain = 4)
    sequence [card("RIFF", "PEAK", 250ms).narrate(voice, at = 0s, gain = 4, bus = bus)]
}
video Conflict {
    let picture = card("RIFF", "CONFLICT", 1s)
    sequence [picture.narrate(voice, at = 0s, bus = dialogue).narrate(score, at = 0s, bus = audioBus("dialogue", gain = 2))]
}
video ReversedKeys {
    let picture = card("RIFF", "KEYS", 1s)
    sequence [picture.audioAutomation([audioKey(750ms), audioKey(250ms)])]
}
export Mixed to "film/mixed.mp4" at rate(30000, 1001)
export Overloaded to "film/overloaded.mp4" at 24fps
export Conflict to "film/conflict.mp4" at 24fps
export ReversedKeys to "film/reversed.mp4" at 24fps
`);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', root, '--json'], { encoding: 'utf8' }));
  return { root, run };
}

const stereo = (data, index) => [data.readInt16LE(index * 4), data.readInt16LE(index * 4 + 2)];
const names = ['dialogue', 'direct', 'effects', 'music'];

test('routes audio and automation through a retimed trim and rejoins every stem on the fractional frame clock', t => {
  const { root, run } = fixture(t);
  const args = ['render', 'Mixed', '--audio-only', '--stems'];
  const whole = run(...args);
  assert.deepEqual(whole.sampleRange, [0, 48_000]);
  assert.deepEqual(Object.keys(whole.stems), names);
  assert.deepEqual(whole.mix.buses, [
    { name: 'dialogue', gain: 0.5, pan: 0 }, { name: 'direct', gain: 1, pan: 0 },
    { name: 'effects', gain: 1, pan: -1 }, { name: 'music', gain: 1, pan: 1 },
  ]);
  const wav = file => readFileSync(join(root, file));
  const pcm = file => wav(file).subarray(44);
  const dialogue = pcm(whole.stems.dialogue);
  assert.deepEqual(stereo(dialogue, 0), [0, 0]);
  assert.deepEqual(stereo(dialogue, 19_200), [2500, 2500]);
  assert.deepEqual(stereo(dialogue, 38_400), [0, 5000]);
  assert.deepEqual(stereo(pcm(whole.stems.effects), 28_799), [0, 0]);
  assert.deepEqual(stereo(pcm(whole.stems.effects), 28_800), [6000, 0]);
  assert.deepEqual(stereo(pcm(whole.stems.music), 0), [0, 4000]);
  assert.deepEqual(stereo(pcm(whole.output), 38_400), [6000, 9000]);
  assert.deepEqual(stereo(pcm(whole.stems.direct), 46_080), [100, 100]);
  const tail = run(...args, '--range', '13:30');
  const head = run(...args, '--range', '0:13');
  assert.deepEqual([head.sampleRange, tail.sampleRange], [[0, 20_820], [20_820, 48_000]]);
  assert.deepEqual(Buffer.concat([pcm(head.output), pcm(tail.output)]), pcm(whole.output));
  for (const name of names) {
    assert.deepEqual(Buffer.concat([pcm(head.stems[name]), pcm(tail.stems[name])]), pcm(whole.stems[name]));
  }
  assert.deepEqual(whole.meters.stems.effects.peakDbfs, [Number((20 * Math.log10(6000 / 32767)).toFixed(6)), null]);
  assert.deepEqual(whole.meters.master.clippedSamples, [0, 0]);
  assert.equal(typeof whole.meters.master.loudnessLufs, 'number');
  const manifest = JSON.parse(wav(whole.manifest));
  assert.deepEqual(manifest.profile.meters, whole.meters);
  const warm = run(...args);
  assert.equal(warm.reusedDelivery, true);
  assert.deepEqual(warm.meters, whole.meters);
  writeFileSync(join(root, whole.stems.effects), 'damaged');
  assert.equal(run(...args).reusedDelivery, false);
  assert.equal(hash(wav(whole.stems.effects)), manifest.outputs[whole.stems.effects.slice(6)].sha256);
});

test('measures peak and clipping before PCM saturation and rejects ambiguous routing or keys', t => {
  const { root, run } = fixture(t);
  const result = run('render', 'Overloaded', '--audio-only', '--stems');
  assert.deepEqual(result.meters.master.clippedSamples, [12_000, 12_000]);
  assert.ok(result.meters.master.peakDbfs.every(peak => peak > 0));
  assert.deepEqual(result.meters.stems.boost, result.meters.master);
  const pcm = readFileSync(join(root, result.output)).subarray(44);
  assert.deepEqual(stereo(pcm, 0), [32767, 32767]);
  const project = loadProject(root);
  assert.throws(() => core.timeline(project.plan(project.target('Conflict')).value),
    { code: 'RG440', message: /conflicting fader/ });
  assert.throws(() => project.plan(project.target('ReversedKeys')), { code: 'RG440', message: /increasing keys/ });
});

test('delivers PCM stems with an MP4 while keeping AAC priming outside the timeline clock', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, t => {
  const { root, run } = fixture(t);
  const delivery = run('render', 'Mixed', '--size', '128x72', '--stems');
  assert.equal(delivery.mix.videoAudioCodec, 'aac-lc');
  assert.deepEqual(delivery.mix.sampleRange, [0, 48_000]);
  for (const path of [delivery.audio, ...Object.values(delivery.stems)]) {
    const { streams: [stream] } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', join(root, path)]));
    assert.deepEqual([stream.codec_name, stream.sample_rate, stream.channels, Number(stream.duration_ts)], ['pcm_s16le', '48000', 2, 48000]);
  }
  const { streams: [stream], packets: [first] } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0', '-show_streams', '-show_packets', '-read_intervals', '%+#1',
    '-of', 'json', join(root, delivery.output),
  ]));
  assert.deepEqual([stream.codec_name, stream.profile, stream.sample_rate, stream.channels, Number(stream.start_time), Number(stream.duration)],
    ['aac', 'LC', '48000', 2, 0, 1]);
  assert.ok(Number(first.pts) < 0);
  assert.equal(first.side_data_list.find(entry => entry.side_data_type === 'Skip Samples').skip_samples, -Number(first.pts));
  const spec = { format: 'riffglass.batch/1', id: 'audio', variants: [
    { id: 'stems', target: 'Mixed', size: '128x72', stems: true, expect: { audioBuses: names } },
    { id: 'wrong', target: 'Mixed', size: '128x72', expect: { audioBuses: ['missing'] } },
  ] };
  writeFileSync(join(root, 'variants.json'), JSON.stringify(spec));
  const job = spawnSync(process.execPath, [cli, 'render-batch', 'variants.json', '--project', root, '--json'], { encoding: 'utf8' });
  assert.ifError(job.error);
  assert.equal(job.status, 1, job.stderr);
  const batch = JSON.parse(job.stdout);
  assert.deepEqual(batch.variants.map(({ status }) => status), ['succeeded', 'invalid']);
  assert.ok(existsSync(join(root, batch.variants[0].delivery.stems.dialogue)));
});

test('measures programme loudness as BS.1770 gates it, however the sound arrives in blocks', () => {
  const rate = 48_000;
  const tone = (seconds, hertz, decibels) => Float64Array.from({ length: Math.round(rate * seconds) },
    (_, index) => 10 ** (decibels / 20) * Math.sin(2 * Math.PI * hertz * index / rate));
  const joined = (...parts) => {
    const whole = new Float64Array(parts.reduce((sum, part) => sum + part.length, 0));
    parts.reduce((at, part) => (whole.set(part, at), at + part.length), 0);
    return whole;
  };
  const measure = (left, right = left, block = left.length) => {
    const meter = createAudioMeter();
    for (let at = 0; at < left.length; at += block) hearLoudness(meter, rate, left.subarray(at, at + block), right.subarray(at, at + block));
    return describeAudioMeter(meter).loudnessLufs;
  };
  const near = (value, expected, message) => assert.ok(Math.abs(value - expected) <= 0.1, `${message}: ${value} vs ${expected}`);
  // EBU Tech 3341: a 1 kHz tone at -23 dBFS in both channels reads -23 LUFS; in one channel alone it is 3 LU less.
  const reference = tone(20, 1000, -23);
  near(measure(reference), -23, 'a stereo tone');
  near(measure(reference, new Float64Array(reference.length)), -26.01, 'one channel');
  assert.equal(measure(reference, reference, 7001), measure(reference), 'uneven blocks change nothing');
  // Tech 3341 case 3: quieter stretches before and after fall under the relative gate.
  near(measure(joined(tone(10, 1000, -36), tone(60, 1000, -23), tone(10, 1000, -36))), -23, 'the relative gate');
  // Silence between two tones is left out, so the pause does not lower the reading.
  near(measure(joined(reference, new Float64Array(rate * 20), reference)), -23, 'the absolute gate');
  // Low notes count for less than their level, as BS.1770 weighs them.
  assert.ok(measure(tone(10, 40, -23)) < -28, 'a 40 Hz tone reads well under its level');
  // Samples beyond full scale are measured as written.
  near(measure(tone(10, 1000, 20)), measure(Float64Array.from(tone(10, 1000, 20), value => Math.max(-1, Math.min(1, value)))), 'clipping');
  assert.equal(measure(tone(0.3, 1000, -23)), null);
  assert.equal(measure(new Float64Array(rate)), null);
});
