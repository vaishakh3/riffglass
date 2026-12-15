import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { hash } from '../src/project.mjs';

const media = new URL('../docs/benchmarks/demos/workshop/', import.meta.url);
const source = new URL('../docs/examples/workshop/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('verification.json', media)));
const movie = new URL('AfterHours.mp4', media);

test('Workshop stills and the film match the verified deliveries', () => {
  const check = (path, record) => {
    const bytes = readFileSync(path);
    assert.equal(bytes.length, record.bytes);
    assert.equal(hash(bytes), record.sha256);
  };
  const { daylight, night, previews } = report;
  check(new URL('workshop.jpg', source), daylight.jpg);
  check(movie, night);
  for (const [file, record] of Object.entries(previews)) {
    check(new URL(file, file === 'after-hours.jpg' ? source : media), record);
  }
  const { audio, comparison, video, warnings, sha256 } = night.verification;
  assert.equal(sha256, night.sha256);
  assert.equal(video.frames, 96);
  assert.ok(comparison.digestInManifest);
  assert.ok(comparison.meanSSIM > 0.99 && comparison.minSSIM > 0.98);
  assert.equal(audio.comparedSamples, 192000);
  assert.deepEqual(audio.decoded.clippedSamples, [0, 0]);
  assert.ok(Math.abs(audio.decoded.loudnessLufs - audio.master.loudnessLufs) < 0.5);
  assert.deepEqual(warnings, []);
});

test('AfterHours decodes to exactly four seconds with matching video and stereo timelines', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, () => {
  const { streams } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-threads', '1', '-count_frames', '-show_streams', '-of', 'json', fileURLToPath(movie),
  ]));
  assert.equal(streams.length, 2);
  const [video, audio] = streams;
  for (const track of streams) {
    assert.equal(Number(track.start_time), 0);
    assert.equal(Number(track.duration), 4);
  }
  assert.deepEqual([video.codec_name, video.width, video.height, video.avg_frame_rate, Number(video.nb_read_frames)],
    ['h264', 768, 432, '24/1', 96]);
  assert.deepEqual([video.pix_fmt, video.color_space, video.color_primaries, video.color_transfer, video.color_range],
    ['yuv420p', 'bt709', 'bt709', 'bt709', 'tv']);
  assert.deepEqual([audio.codec_name, audio.channels, audio.sample_rate, audio.time_base, audio.duration_ts],
    ['aac', 2, '48000', '1/48000', 192000]);
  assert.ok(Number(audio.nb_read_frames) > 0);
});

test('recorded edit results match the stated reuse counts and the shipped recipe sources', () => {
  const metrics = JSON.parse(readFileSync(new URL('metrics.json', media)));
  assert.ok(metrics.engineUnchanged);
  for (const [file, checksum] of Object.entries(metrics.sources)) {
    assert.equal(hash(readFileSync(new URL(file, source))), checksum, file);
  }
  assert.deepEqual(metrics.profiles.map(p => p.totals.triangles), [22728, 8656]);
  assert.deepEqual(metrics.profiles.map(p => p.totals.primitives), [86, 50]);
  for (const { models, totals, blender } of metrics.profiles) {
    assert.equal(models.length, 5);
    for (const model of models) {
      assert.deepEqual(model.validator, { errors: 0, warnings: 0, infos: 0 });
      const imported = blender.models.find(m => m.target === model.target);
      assert.equal(imported.triangles, model.triangles);
      assert.equal(imported.namedParts, model.namedParts);
      assert.ok(imported.blenderErrorMeters < 1e-6 && model.threeErrorMeters < 1e-6);
    }
    for (const [key, total] of Object.entries(totals)) {
      assert.equal(models.reduce((sum, m) => sum + m[key], 0), total);
    }
  }
  const { initial, history } = metrics.edits;
  assert.equal(Object.keys(initial.hashes).length, 8);
  assert.equal(initial.hashes.Gallery, metrics.gallery.htmlSha256);
  assert.deepEqual(history.map(o => o.rebuilt), [['Lamp', 'Workshop'], ['Cup', 'Workshop'], ['Workshop']]);
  let previous = initial.hashes;
  for (const { rebuilt, hashes } of history) {
    assert.deepEqual(Object.keys(previous).filter(id => previous[id] !== hashes[id]).sort(), rebuilt);
    previous = hashes;
  }
});
