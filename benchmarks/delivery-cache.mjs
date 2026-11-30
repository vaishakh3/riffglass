import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { capture, renderWebGL } from '../src/jobs.mjs';
import { hash, json } from '../src/project.mjs';
import { withRoverProject } from './workflow.mjs';

const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, size: { type: 'string' }, output: { type: 'string' },
} });
const size = values.size ?? '1920x1080';
const repetitions = 3;
const runs = [];
let renderer;
let streamInfo;
for (let trial = 0; trial < repetitions; trial++) {
  const result = await withRoverProject(async (directory, project) => {
    capture(project, 'TimeTrial3D', 'takes/final.take');
    const item = project.target('CheckpointShot');
    const options = { chrome: values.chrome, size };
    const timings = [];
    let first;
    for (const expectedWarm of [false, true]) {
      const start = performance.now();
      const delivery = await renderWebGL(project, item, options);
      const elapsedMs = performance.now() - start;
      assert.equal(delivery.browserStarted, !expectedWarm);
      assert.equal(delivery.reusedDelivery, expectedWarm);
      assert.equal(delivery.reusedFrames, expectedWarm ? 90 : 0);
      const movie = project.read(delivery.output, 128 * 1024 * 1024);
      const digest = hash(movie);
      first ??= digest;
      assert.equal(digest, first);
      timings.push({ elapsedMs, browserStarted: delivery.browserStarted, reusedFrames: delivery.reusedFrames,
        reusedDelivery: delivery.reusedDelivery, movieBytes: movie.length, movieSHA256: digest });
      renderer ??= delivery.renderer;
    }
    const [video, audio] = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-count_frames', '-show_streams', '-of', 'json', resolve(directory, 'build/film/checkpoint.webgl.mp4'),
    ], { encoding: 'utf8' })).streams;
    assert.deepEqual([video.codec_name, video.nb_read_frames, video.duration], ['h264', '90', '3.000000']);
    assert.deepEqual([video.pix_fmt, video.color_space, video.color_primaries, video.color_transfer, video.color_range],
      ['yuv420p', 'bt709', 'bt709', 'bt709', 'tv']);
    assert.deepEqual([audio.codec_name, audio.channels, audio.sample_rate, audio.duration], ['aac', 2, '48000', '3.000000']);
    streamInfo ??= { width: video.width, height: video.height, frames: Number(video.nb_read_frames),
      duration: Number(video.duration), video: video.codec_name, pixelFormat: video.pix_fmt,
      matrix: video.color_space, primaries: video.color_primaries, transfer: video.color_transfer, range: video.color_range,
      audio: audio.codec_name, channels: audio.channels };
    return { cold: timings[0], warm: timings[1] };
  });
  runs.push(result);
}
const med = name => runs.map(run => run[name].elapsedMs).toSorted((a, b) => a - b)[Math.floor(repetitions / 2)];
const report = {
  host: { platform: platform(), arch: arch(), release: release(), cpu: cpus()[0]?.model },
  node: process.versions.node, ffmpeg: execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0],
  renderer, streamInfo, repetitions,
  medianMs: { cold: med('cold'), warm: med('warm') }, runs,
};
if (values.output) writeFileSync(values.output, json(report));
console.log(json(report));
