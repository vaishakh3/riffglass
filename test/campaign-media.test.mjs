import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compile } from '../src/compiler.mjs';
import { applyControlPatch, controlPatch } from '../src/control-value.mjs';
import { hash } from '../src/project.mjs';

const folder = new URL('../docs/benchmarks/demos/solstice-campaign/', import.meta.url);
const example = new URL('../docs/examples/solstice-campaign/', import.meta.url);
const read = (name, base = folder) => JSON.parse(readFileSync(new URL(name, base)));
const proof = read('proof.json', example);
const comparison = read('revisions.json');
const environment = read('environment.json');
const master = read('golden-hour-720p.json');
const films = [
  ['golden-hour-720p', 1280, 720, 120, master.sha256],
  ['neroli', 640, 360, 120, proof.editions[0].original.sha256],
  ['iris-bleu', 360, 640, 96, proof.editions[1].original.sha256],
  ['ambre', 480, 480, 144, proof.editions[2].original.sha256],
  ['revisions', 1312, 416, 120, comparison.sha256],
];

test('Les Heures batch evidence matches the spec and both sides of the recorded edit', () => {
  const spec = read('variants.json', example);
  assert.deepEqual(proof.editions.map(({ id, dimensions, frames, samples }) => [id, dimensions, frames, samples]),
    spec.variants.map(({ id, expect }) => [id, expect.dimensions, expect.frames, expect.audioSamples]));
  assert.deepEqual(proof.editions.map(item => item.reused), [0, 96, 144]);
  assert.deepEqual([proof.total, proof.rendered, proof.reused], [360, 120, 240]);
  const { original, revised } = proof.editions[0];
  assert.notEqual(original.sha256, revised.sha256);
  assert.notEqual(original.frameDigest, revised.frameDigest);
  assert.deepEqual(comparison.sides.map(side => side.source), [original.sha256, revised.sha256]);
  for (const side of comparison.sides) {
    assert.equal(side.frames, 120);
    assert.ok(side.minSSIM > 0.99);
  }
  for (const film of [...proof.editions.map(item => item.original), revised]) {
    assert.match(film.frameDigest, /^[a-f0-9]{64}$/);
    assert.ok(film.minSSIM > 0.98 && film.meanSSIM >= 0.99);
    assert.ok(Math.abs(film.decodedLufs + 17) < 1);
  }
});

test('published stills match the recorded JPEG checksums', () => {
  assert.equal(hash(readFileSync(new URL('editions.jpg', example))), environment.editionsJpg);
  assert.equal(hash(readFileSync(new URL('key-art.jpg', example))), environment.still.jpg);
  assert.equal(environment.films[0].targetFingerprint, proof.revisions[0].args.fingerprint);
  assert.equal(environment.films[3].brief, read('mcp.json').runs[0].revisions.at(-1));
  const pngs = environment.films.flatMap(film => Object.values(film.png));
  assert.equal(new Set([...pngs, environment.still.png]).size, environment.replay.matchedPngs);
  assert.equal(environment.films[0].replayFingerprint, environment.still.replayFingerprint);
  const final = environment.films.at(-1);
  assert.equal(final.replayFingerprint, final.targetFingerprint);
});

test('Les Heures movies match the SHA-256 digests recorded after decoding', () => {
  for (const [name, , , , checksum] of films) {
    assert.equal(hash(readFileSync(new URL(name + '.mp4', folder))), checksum, name);
  }
});

test('every campaign movie decodes in sync and the comparison preserves AAC packets', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, () => {
  for (const [name, width, height, frames] of films) {
    const file = fileURLToPath(new URL(name + '.mp4', folder));
    const { streams } = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-threads', '1', '-count_frames', '-show_streams', '-of', 'json', file,
    ]));
    assert.equal(streams.length, 2, name);
    const [video, audio] = streams;
    assert.deepEqual([video.codec_name, video.width, video.height, video.r_frame_rate, video.avg_frame_rate,
      Number(video.nb_read_frames), video.color_space, video.color_range, video.color_transfer, video.color_primaries],
      ['h264', width, height, '24/1', '24/1', frames, 'bt709', 'tv', 'bt709', 'bt709'], name);
    assert.deepEqual([audio.codec_name, audio.channels, audio.sample_rate, audio.time_base, audio.duration_ts],
      ['aac', 2, '48000', '1/48000', frames * 2000], name);
    assert.ok(Number(audio.nb_read_frames) > 0, name);
    if (name === 'neroli' || name === 'revisions') {
      const packets = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file,
        '-map', '0:a:0', '-c:a', 'copy', '-f', 'hash', '-hash', 'sha256', '-'], { encoding: 'utf8' });
      assert.equal(packets.trim(), comparison.aac);
    }
  }
});

test('all three MCP methods produced the same source after each request', () => {
  const { runs } = read('mcp.json');
  const [control, replace, file] = runs;
  assert.deepEqual(runs.map(run => run.mode), ['control', 'replace', 'file']);
  assert.deepEqual(control.revisions, replace.revisions);
  assert.deepEqual(control.revisions, file.revisions);
  assert.equal(control.revisions.length, 3);
  let source = readFileSync(new URL('brief.rg', example), 'utf8').replaceAll('\r\n', '\n');
  for (const [index, { args, sizes }] of proof.revisions.entries()) {
    const { declarations } = compile('brief.rg', () => source);
    assert.equal(hash(source), args.expectedSha256);
    assert.equal(Buffer.byteLength(JSON.stringify(args)), sizes.control.bytes);
    source = applyControlPatch(source, controlPatch(source, declarations.get(args.id), args.value));
    assert.equal(hash(source), control.revisions[index]);
  }
  assert.deepEqual(control.probes.map(entry => entry.diagnostic), ['RG426', 'RG411', 'RG429']);
  assert.deepEqual(runs.map(run => run.calls.length), [7, 7, 8]);
  for (const run of runs) {
    for (const side of ['request', 'reply']) {
      for (const key of ['bytes', 'tokens']) {
        assert.equal(run[side][key], run.calls.reduce((total, entry) => total + entry[side][key], 0));
      }
    }
  }
});

test('Golden Hour matches the verified 720p comparison record', () => {
  const initial = read('initial-720p.json');
  for (const [name, pass] of [['720p first pass', initial], ['golden-hour-720p.mp4', master]]) {
    const { png } = environment.films.find(film => film.name === name);
    const { temporal, shutterDegrees } = pass.quality;
    const { samples } = read('shutter.json');
    const pair = samples.filter(row => row.temporal === temporal && row.shutterDegrees === shutterDegrees);
    assert.deepEqual(Object.fromEntries(pair.map(row => [row.frame, row.sha256])), png);
  }
  assert.deepEqual([initial.quality.temporal, initial.quality.shutterDegrees], [2, 144]);
  assert.deepEqual([master.quality.temporal, master.quality.shutterDegrees], [4, 80]);
  assert.notEqual(initial.comparison.frameDigest, master.comparison.frameDigest);
  assert.equal(master.target, 'Campaign');
  assert.equal(master.video.rate, '24');
  assert.equal(master.renderer.backend, 'webgl2');
  assert.equal(master.comparison.digestInManifest, true);
  assert.equal(master.audio.comparedSamples, 240000);
  assert.ok(master.comparison.meanSSIM > 0.99);
  assert.ok(Math.abs(master.audio.decoded.loudnessLufs + 16) <= 0.6);
  assert.deepEqual(master.audio.decoded.clippedSamples, [0, 0]);
  assert.deepEqual(master.warnings, []);
});

test('frame-92 previews follow the source revisions, one control at a time', () => {
  const { samples, frame, width, height, sha256 } = read('steps.json');
  assert.equal(hash(readFileSync(new URL('steps.jpg', folder))), sha256);
  assert.deepEqual([frame, width, height], [92, 640, 360]);
  const [control] = read('mcp.json').runs;
  assert.deepEqual(samples.map(row => row.brief), [proof.revisions[0].args.expectedSha256, ...control.revisions]);
  assert.deepEqual(samples.slice(1).map(row => row.id), proof.revisions.map(row => row.args.id));
  assert.equal(new Set(samples.map(row => row.png)).size, 4);
  assert.equal(environment.films[0].png[frame], samples[0].png);
  assert.equal(environment.films[3].png[frame], samples.at(-1).png);
  for (const row of samples.slice(1)) assert.ok(row.unchangedPixels > 0 && row.unchangedPixels < width * height);
});

test('shutter comparison preserves a separate 8-sample reference for each exposure', () => {
  const { frames, samples, chart } = read('shutter.json');
  assert.equal(hash(readFileSync(new URL('shutter.png', folder))), chart);
  assert.equal(samples.length, 12);
  for (const { frame } of frames) {
    for (const shutterDegrees of [144, 80]) {
      const exposures = samples.filter(row => row.frame === frame && row.shutterDegrees === shutterDegrees);
      assert.deepEqual(exposures.map(row => row.temporal), [2, 4, 8]);
      const [pair, four, reference] = exposures;
      assert.equal(reference.rmse, undefined);
      assert.ok(four.rmse > 0 && pair.rmse > four.rmse);
    }
  }
});
