// Both renderers deliver through the published Riffglass API. Each pass
// has a new project so no cached frames, mixes or MP4s can be reused.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';
import { pictureDifference } from './picture-difference.mjs';
import { order, paired, percentile } from './paired-samples.mjs';

function probe(path, width, height, fps) {
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', path]));
  const [v, a] = streams;
  assert.equal(streams.length, 2);
  assert.deepEqual([v.codec_name, v.width, v.height, v.pix_fmt, v.color_space, v.color_primaries, v.color_transfer, v.color_range],
    ['h264', width, height, 'yuv420p', 'bt709', 'bt709', 'bt709', 'tv']);
  assert.deepEqual([v.r_frame_rate, +v.nb_read_frames, +v.duration], [fps + '/1', fps * 8, 8]);
  assert.deepEqual([a.codec_name, +a.sample_rate, a.channels, a.duration_ts, +a.duration], ['aac', 48000, 2, 384000, 8]);
  return { frames: +v.nb_read_frames, fps, width, height, seconds: +v.duration,
    color: v.color_transfer, format: v.pix_fmt, audio: a.codec_name, channels: a.channels, samples: a.duration_ts, rate: +a.sample_rate };
}

// Stack two decoded frames vertically and retain just one pair in memory.
async function compare(paths, width, height, count) {
  const child = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', ...paths.flatMap(path => ['-threads', '1', '-i', path]),
    '-filter_complex', '[0:v][1:v]vstack=inputs=2', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', code => resolve(code));
  });
  const size = width * height * 4;
  const two = Buffer.allocUnsafe(size * 2);
  const rows = [];
  let written = 0;
  for await (const chunk of child.stdout) {
    for (let at = 0; at < chunk.length;) {
      const copied = chunk.copy(two, written, at);
      at += copied;
      written += copied;
      if (written === two.length) {
        const { meanRGB, p95MaxRGB, shareOver8 } = pictureDifference(two.subarray(0, size), two.subarray(size));
        rows.push([meanRGB, p95MaxRGB, shareOver8]);
        written = 0;
      }
    }
  }
  assert.equal(await ended, 0);
  assert.equal(written, 0);
  assert.equal(rows.length, count);
  const means = rows.map(row => row[0]);
  return { columns: ['meanRGB', 'p95MaxRGB', 'shareOver8'], rows, mean: means.reduce((a, b) => a + b, 0) / count,
    worst: Math.max(...means), worstIndex: means.indexOf(Math.max(...means)) };
}

export function filmBenchmark(report, source, out, shuffled, hash) {
  const { width, height, smoke } = report;
  const fps = smoke ? 3 : 30;
  const frames = Array.from({ length: 8 * fps }, (_, i) => i);
  if (shuffled) {
    let seed = 9073;
    for (let i = frames.length - 1; i > 0; i--) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const j = Math.floor(seed / 2 ** 32 * (i + 1));
      [frames[i], frames[j]] = [frames[j], frames[i]];
    }
  }
  const original = {};
  const count = frames.length;
  report.film = { fps, frames, shuffled, score: 'SaffronCourt', ffmpeg: execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0],
    columns: ['absoluteFrame', 'captureMs', 'pngBytes'], delivery: 'film.deliverWith', order, original };
  report.indices = frames.map(i => i * (30 / fps));
  delete report.columns;
  const delivered = {};
  const geometry = {};
  const makeProject = root => {
    initializeProject(root, 'stage');
    writeFileSync(join(root, 'main.rg'), source);
  };
  async function run(page, name, root) {
    const samples = [];
    const draws = new Array(count);
    const start = performance.now();
    const film = openProject(root).film('SaffronCourt');
    assert.deepEqual([film.frames, film.seconds, film.fps], [count, 8, fps]);
    const begin = performance.now();
    let last;
    const result = await film.deliverWith({
      key: 'court-' + name + '-' + report.fixtureSHA256, size: width + 'x' + height,
      order: frames,
      async frame({ index }) {
        const at = performance.now();
        const packet = await page.evaluate(([name, index]) => window.court.picture(name, index), [name, index * (30 / fps)]);
        const bytes = Buffer.from(packet.png, 'base64');
        samples.push([index, +(performance.now() - at).toFixed(3), bytes.length]);
        const { triangles, visibleInstances, shadowCalls = 0 } = packet.stats;
        assert.equal(shadowCalls, 0);
        draws[index] = [triangles, visibleInstances];
        return bytes;
      },
      progress({ completed }) {
        if (completed === count) last = performance.now();
      },
    });
    const end = performance.now();
    assert.equal(result.reusedFrames, 0);
    assert.equal(result.reusedDelivery, false);
    assert.equal(samples.length, count);
    assert.deepEqual(samples.map(row => row[0]), frames);
    if (geometry.all) assert.deepEqual(draws, geometry.all);
    else geometry.all = draws;
    const path = join(root, result.output);
    const mp4 = readFileSync(path);
    const sound = readFileSync(join(root, result.audio));
    assert.equal(sound.length, 44 + 384000 * 4);
    const identity = { frameDigest: result.frameDigest, audioSHA256: hash(sound), drawSHA256: hash(JSON.stringify(draws)) };
    if (!original[name]) {
      original[name] = identity;
      delivered[name] = { path, audio: join(root, result.audio), images: join(root, result.sequence, 'frame-%06d.png') };
    } else assert.deepEqual(identity, original[name]);
    return { name, prepareMs: begin - start, picturesMs: last - begin, mixAndEncodeMs: end - last,
      totalMs: end - start, bytes: mp4.length, sha256: hash(mp4), samples };
  }
  async function block(page, index) {
    const roots = [];
    try {
      const rows = [];
      console.log('Starting deliveries', index + 1);
      for (const name of order) {
        const root = mkdtempSync(join(tmpdir(), 'court-film-'));
        roots.push(root);
        makeProject(root);
        const row = await run(page, name, root);
        rows.push(row);
        console.log('Delivery', index + 1, name, (row.totalMs / 1000).toFixed(3), 's');
      }
      console.log('Finished deliveries', index + 1);
      assert.equal(original.three.audioSHA256, original.riffglass.audioSHA256);
      if (!index) {
        const names = ['riffglass', 'three'];
        const reports = names.map(name => probe(delivered[name].path, width, height, fps));
        assert.deepEqual(reports[0], reports[1]);
        report.film.decoded = reports[0];
        report.film.pictures = await compare(names.map(name => delivered[name].images), width, height, count);
        report.film.movies = await compare(names.map(name => delivered[name].path), width, height, count);
        for (const name of names) copyFileSync(delivered[name].path, join(out, name + '.mp4'));
        copyFileSync(delivered.riffglass.audio, join(out, 'court.wav'));
        const { pictures, movies } = report.film;
        console.log('Worst picture and decoded movie mean RGB', pictures.worst, movies.worst);
        if (pictures.worst > 4 || movies.worst > 4) report.passed = false;
        assert.ok(report.passed, 'Per-frame error above 4. Timing withheld.');
      }
      return rows;
    } finally {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    }
  }
  function summary(blocks) {
    const results = {};
    for (const field of ['totalMs', 'prepareMs', 'picturesMs', 'mixAndEncodeMs']) {
      results[field] = paired(blocks, row => row[field]);
    }
    for (const p of [50, 95, 99]) {
      results['captureP' + p] = paired(blocks, row => percentile(row.samples.map(sample => sample[1]), p / 100));
    }
    return results;
  }
  return { block, summary };
}
