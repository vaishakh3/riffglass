import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { hash } from '../src/project.mjs';

const folder = new URL('../docs/benchmarks/films/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, folder)));
const titles = read('index.json');
assert.ok(titles.length);
for (const { name, frames, path, revision, renderer, temporal, shutter } of titles) {
  const url = new URL(name + '.mp4', folder);
  const proof = read(name + '.json');
  test(name + ' matches the verified 1080p master and its comparison record', () => {
    assert.match(revision, /^[a-f0-9]{40}$/);
    const page = name === 'Solstice' ? '../../path-tracing.md' : '../../examples/' + path + '/README.md';
    assert.ok(readFileSync(new URL(page, folder), 'utf8').includes(name + '.mp4'));
    assert.equal(proof.target, name);
    assert.equal(proof.sha256, hash(readFileSync(url)));
    assert.equal(proof.video.width, 1920);
    assert.equal(proof.video.height, 1080);
    assert.equal(proof.video.frames, frames);
    assert.equal(proof.video.rate, '24');
    assert.deepEqual(proof.video.range, [0, frames]);
    assert.ok(proof.output.includes('.aa1.t' + temporal + '-s' + shutter));
    if (renderer === 'webgl') assert.ok(proof.output.endsWith('.webgl.mp4'));
    if (name === 'Solstice') {
      // This print predates the ordered digest. Keep both warnings visible and
      // verify the independent frame list against the unchanged manifest.
      const original = readFileSync(new URL('Solstice-manifest.json', folder));
      const { profile, outputs } = JSON.parse(original);
      const record = read('Solstice-frames.json');
      assert.equal(record.manifestSha256, hash(original));
      assert.equal(record.movieSha256, proof.sha256);
      assert.equal(outputs[proof.output.slice('build/'.length)].sha256, proof.sha256);
      assert.deepEqual([profile.target, profile.frames, profile.renderer.backend, profile.quality.temporal, profile.quality.shutterDegrees],
        [name, frames, renderer, temporal, shutter]);
      assert.deepEqual([record.width, record.height, record.opaquePixels], [1920, 1080, frames * 1920 * 1080]);
      assert.equal(record.framesSha256.length, frames);
      for (const digest of record.framesSha256) assert.match(digest, /^[a-f0-9]{64}$/);
      assert.equal(record.frameDigest, hash(record.framesSha256.join('')));
      assert.equal(record.frameDigest, proof.comparison.frameDigest);
      assert.equal(profile.frameDigest, undefined);
      assert.equal(profile.video.premultiply, undefined);
      assert.equal(proof.comparison.digestInManifest, false);
      assert.deepEqual(proof.warnings, [
        'This older manifest has no PNG digest. Only individual frame checksums were available.',
        'This older manifest does not record its alpha conversion. The comparison assumes opaque frames.',
      ]);
    } else {
      assert.equal(proof.comparison.digestInManifest, true);
      assert.deepEqual(proof.warnings, []);
    }
    assert.match(proof.comparison.frameDigest, /^[0-9a-f]{64}$/);
    assert.ok(proof.comparison.meanSSIM >= 0.98);
    assert.equal(proof.audio.rate, 48_000);
    assert.equal(proof.audio.channels, 2);
    assert.equal(proof.audio.samples, frames * 2000);
    assert.equal(proof.audio.comparedSamples, frames * 2000);
    assert.ok(Math.abs(proof.audio.decoded.loudnessLufs + 16) <= 0.6);
    assert.deepEqual(proof.audio.decoded.clippedSamples, [0, 0]);
  });

  test(name + ' decodes both streams at the published rate and duration', { skip: !process.env.RIFFGLASS_MEDIA_TEST }, () => {
    const { streams } = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-threads', '1', '-count_frames', '-show_streams', '-of', 'json', fileURLToPath(url),
    ]));
    const [video, audio] = streams;
    assert.equal(streams.length, 2);
    assert.deepEqual([video.codec_name, video.width, video.height, video.r_frame_rate, video.avg_frame_rate,
      Number(video.nb_read_frames), video.color_space, video.color_range], ['h264', 1920, 1080, '24/1', '24/1', frames, 'bt709', 'tv']);
    assert.deepEqual([audio.codec_name, audio.channels, audio.sample_rate, audio.time_base, audio.duration_ts],
      ['aac', 2, '48000', '1/48000', frames * 2000]);
    assert.ok(Number(audio.nb_read_frames) > 0);
  });
}
