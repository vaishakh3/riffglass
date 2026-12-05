import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createAudioMeter, describeAudioMeter, hearBetween, hearLoudness } from '../src/artifacts.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-audio-bus-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const project = loadProject(root);
  function pcm(value, hertz) {
    const samples = 96_000;
    const payload = Buffer.alloc(samples * 4);
    for (let offset = 0; offset < payload.length; offset += 2) {
      payload.writeInt16LE(hertz ? Math.round(value * Math.sin(2 * Math.PI * hertz * Math.floor(offset / 4) / 48_000)) : value, offset);
    }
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
input hum: Media = mediaFile("${pcm(3000, 440)}")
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
video Sung {
    sequence [card("RIFF", "HUM", 2s).narrate(hum, at = 0s)]
}
video Peaky {
    let loud = audioBus("loud", gain = 4)
    sequence [card("RIFF", "PEAK", 2s).narrate(hum, at = 0s), card("RIFF", "LOUD", 100ms).narrate(hum, at = 0s, gain = 2, bus = loud), card("RIFF", "TAIL", 2s).narrate(hum, at = 0s)]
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
export Sung to "film/sung.mp4" at 24fps
export Peaky to "film/peaky.mp4" at 24fps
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

test('brings a film to a loudness target with one gain for master, stems and ranges, and limits peaks at -1 dBFS', t => {
  const { root, run } = fixture(t);
  const heard = file => {
    const data = readFileSync(join(root, file)).subarray(44);
    const side = channel => Float64Array.from({ length: data.length / 4 }, (_, index) => data.readInt16LE(index * 4 + channel * 2) / 32767);
    const meter = createAudioMeter();
    hearLoudness(meter, 48_000, side(0), side(1));
    return describeAudioMeter(meter).loudnessLufs;
  };
  const plain = run('render', 'Sung', '--audio-only');
  assert.equal(plain.meters.loudness, undefined);
  assert.ok(Math.abs(heard(plain.output) - plain.meters.master.loudnessLufs) <= 0.05, 'The report is the loudness of the file.');
  const set = run('render', 'Sung', '--audio-only', '--stems', '--loudness', '-16');
  assert.equal(set.reusedDelivery, false, 'A target is a different delivery.');
  assert.deepEqual(set.meters.loudness, { targetLufs: -16, measuredLufs: plain.meters.master.loudnessLufs,
    gainDb: Number((-16 - plain.meters.master.loudnessLufs).toFixed(2)), limiterDb: 0, limited: false });
  assert.ok(Math.abs(heard(set.output) + 16) <= 0.05, `The file reads ${heard(set.output)} LUFS.`);
  assert.ok(Math.abs(set.meters.master.loudnessLufs + 16) <= 0.05);
  assert.deepEqual(readFileSync(join(root, set.stems.direct)), readFileSync(join(root, set.output)), 'The only bus has the same gain.');
  assert.equal(run('render', 'Sung', '--audio-only', '--stems', '--loudness', '-16').reusedDelivery, true);
  // A range takes the gain of the whole film, so two ranges still join into it.
  const whole = readFileSync(join(root, set.output)).subarray(44);
  const parts = [[0, 20], [20, 48]].map(range => run('render', 'Sung', '--audio-only', '--loudness', '-16', '--range', range.join(':')));
  assert.deepEqual(Buffer.concat(parts.map(part => readFileSync(join(root, part.output)).subarray(44))), whole);
  assert.deepEqual(parts.map(part => part.meters.loudness.gainDb), [set.meters.loudness.gainDb, set.meters.loudness.gainDb]);
  // Held levels are all peak and little loudness: the gain stops where the peak reaches -1 dBFS.
  const held = run('render', 'Mixed', '--audio-only', '--loudness', '-14');
  assert.equal(held.meters.loudness.limited, true);
  assert.ok(Math.abs(Math.max(...held.meters.master.peakDbfs) + 1) <= 0.01, `The peak is ${held.meters.master.peakDbfs}.`);
  assert.deepEqual(held.meters.master.clippedSamples, [0, 0]);
  assert.ok(Math.max(...held.meters.master.truePeakDbtp) <= -0.95, `Between samples the sound reaches ${held.meters.master.truePeakDbtp} dBTP.`);
  assert.ok(held.meters.master.loudnessLufs < -14);
  // One short loud passage: a limiter turns it down so that the rest can reach the target.
  const before = run('render', 'Peaky', '--audio-only');
  const peaky = run('render', 'Peaky', '--audio-only', '--stems', '--loudness', '-14');
  assert.ok(-14 - before.meters.master.loudnessLufs > -1 - Math.max(...before.meters.master.peakDbfs), 'One gain alone would not reach it.');
  assert.equal(peaky.meters.loudness.limited, false);
  assert.ok(peaky.meters.loudness.limiterDb > 2 && peaky.meters.loudness.limiterDb <= 6, `The limiter took ${peaky.meters.loudness.limiterDb} dB.`);
  assert.ok(Math.abs(heard(peaky.output) + 14) <= 0.15, `The file reads ${heard(peaky.output)} LUFS.`);
  assert.ok(Math.max(...peaky.meters.master.peakDbfs) <= -0.99, `The peak is ${peaky.meters.master.peakDbfs}.`);
  assert.ok(Math.max(...peaky.meters.master.truePeakDbtp) <= -0.95, `Between samples the sound reaches ${peaky.meters.master.truePeakDbtp} dBTP.`);
  const sound = file => readFileSync(join(root, file)).subarray(44);
  const limitedWhole = sound(peaky.output);
  const [direct, loud] = [sound(peaky.stems.direct), sound(peaky.stems.loud)];
  let apart = 0;
  for (let at = 0; at < limitedWhole.length; at += 2) {
    apart = Math.max(apart, Math.abs(direct.readInt16LE(at) + loud.readInt16LE(at) - limitedWhole.readInt16LE(at)));
  }
  assert.ok(apart <= 1, `The stems are turned down with the master: they sum to it within ${apart} of 32767.`);
  const pieces = [[0, 49], [49, peaky.frames]].map(range => run('render', 'Peaky', '--audio-only', '--loudness', '-14', '--range', range.join(':')));
  assert.deepEqual(Buffer.concat(pieces.map(piece => sound(piece.output))), limitedWhole, 'A cut inside the limited passage does not show.');
  const pushed = run('render', 'Peaky', '--audio-only', '--loudness', '-8');
  assert.equal(pushed.meters.loudness.limiterDb, 6, 'The limiter takes at most 6 dB.');
  assert.equal(pushed.meters.loudness.limited, true);
  assert.deepEqual(pushed.meters.master.clippedSamples, [0, 0]);
  for (const level of ['-4', '-41', '14', 'loud']) {
    const refused = spawnSync(process.execPath, [cli, 'render', 'Sung', '--audio-only', '--loudness', level, '--project', root], { encoding: 'utf8' });
    assert.match(refused.stderr, /--loudness takes a level from -40 to -5 LUFS/, level);
  }
});

test('true peak finds the level a sound reaches between its samples', () => {
  const rate = 48_000;
  const tone = (frequency, phase, level, seconds = 0.5) => Float64Array.from({ length: rate * seconds }, (_, at) => Math.min(1, at / 480) * level * Math.sin(2 * Math.PI * frequency * at / rate + phase));
  // Each tone eases in over 10 ms: a tone that starts with a jump really does overshoot between samples.
  const measure = (left, right = left, block = left.length) => {
    const meter = createAudioMeter();
    for (let at = 0; at < left.length; at += block) hearBetween(meter, left.subarray(at, at + block), right.subarray(at, at + block));
    return describeAudioMeter(meter).truePeakDbtp;
  };
  const near = (value, expected, message) => assert.ok(Math.abs(value - expected) <= 0.25, `${message}: ${value} vs ${expected}`);
  // EBU Tech 3341 case 17: a tone at a quarter of the sample rate, 45 degrees off, at half scale. Every sample lies
  // 3 dB under the crests, so a sample peak reads -9.03 where the sound reaches -6.02.
  const hidden = tone(rate / 4, Math.PI / 4, 0.5);
  near(20 * Math.log10(Math.max(...hidden)), -9.03, 'The samples themselves');
  near(measure(hidden)[0], -6.02, 'A tone whose crests fall between samples');
  near(measure(tone(1000, 0, 0.5))[0], -6.02, 'A low tone reads its sample peak');
  near(measure(tone(997, 0.1, 0.25))[0], -12.04, 'A quieter tone');
  near(measure(tone(rate / 4, Math.PI / 4, 0.5), tone(1000, 0, 0.1))[1], -20, 'Each channel is read alone');
  assert.deepEqual(measure(hidden, hidden, 37), measure(hidden), 'The reading does not depend on how the sound is cut into blocks.');
  assert.deepEqual(measure(new Float64Array(4800)), [null, null]);
  // What is written is what is read: samples past full scale are held there first.
  assert.ok(measure(tone(1000, 0, 2))[0] >= 0);
  for (const frequency of [3000, 8000, 15_000]) {
    const peaks = [0, 0.4, 1.1].map(phase => measure(tone(frequency, phase, 0.5))[0]);
    for (const peak of peaks) near(peak, -6.02, `${frequency} Hz`);
  }
});
