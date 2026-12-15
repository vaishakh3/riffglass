import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeColorFilter } from '../../../src/jobs.mjs';
import { hash } from './inspect.mjs';

const raw = ['-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', '320x180',
  '-framerate', '24', '-threads', '1', '-i', 'pipe:0'];
const flags = ['-v', 'error', '-nostdin', '-xerror', '-filter_threads', '1', '-filter_complex_threads', '1'];
const source = ['-protocol_whitelist', 'file', '-f', 'mov', '-threads', '1'];

function run(program, args, input) {
  const result = spawnSync(program, args, { input, timeout: 90_000, maxBuffer: 8 * 1024 * 1024, killSignal: 'SIGKILL',
    stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(program + ' ' + result.stderr.toString().slice(-600));
  return result.output;
}

export function encode(root, rgb) {
  assert.equal(rgb.length, 48 * 320 * 180 * 3);
  run('ffmpeg', [...flags, '-n', ...raw, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=2',
    '-vf', encodeColorFilter(false), '-c:v', 'libx264', '-threads:v', '1', '-preset', 'fast', '-crf', '15',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-threads:a', '1', '-b:a', '160k', '-movflags', '+faststart', join(root, 'film.mp4')], rgb);
}

export function verifyTimes({ streams, frames }) {
  assert.equal(streams.length, 2, 'Expected exactly video and audio streams');
  const [v, a] = streams;
  assert(v.codec_name === 'h264' && v.width === 320 && v.height === 180 && v.pix_fmt === 'yuv420p' &&
    v.color_range === 'tv' && v.color_space === 'bt709' && v.color_transfer === 'bt709' &&
    v.color_primaries === 'bt709' && v.avg_frame_rate === '24/1' && +v.nb_frames === 48, 'Video profile');
  assert(a.codec_name === 'aac' && +a.sample_rate === 48000 && a.channels === 2, 'Audio profile');
  for (const stream of streams) {
    const [n, d] = stream.time_base.split('/').map(Number);
    assert(n > 0 && d > 0 && stream.start_pts === 0 && stream.duration_ts * n === 2 * d, 'Start or duration');
    if (stream === a) continue;
    const pictures = frames.filter(f => f.media_type === 'video');
    assert.equal(pictures.length, 48, 'Decoded picture count');
    pictures.forEach((frame, i) => assert(frame.pts * n * 24 === i * d, 'Frame timestamp ' + i));
  }
}

export function decode(root, rgb) {
  const path = join(root, 'film.mp4');
  const [, metadata] = run('ffprobe', ['-v', 'error', ...source, '-show_streams', '-show_frames',
    '-show_entries', 'frame=media_type,pts', '-of', 'json', path]);
  verifyTimes(JSON.parse(metadata));
  // Compare to the actual encoder grid. Keep uncompressed decoded planes
  // on separate pipes for an independent picture hash and silence check.
  const [, stats, , yuv, pcm] = run('ffmpeg', [...flags, ...source, '-i', path, ...raw, '-filter_complex',
    '[1:v]' + encodeColorFilter(false) + '[ref];[0:v][ref]ssim=shortest=1:stats_file=-[out]',
    '-map', '[out]', '-fps_mode', 'passthrough', '-c:v', 'rawvideo', '-threads:v', '1', '-f', 'rawvideo', 'pipe:3',
    '-map', '0:a:0', '-c:a', 'pcm_s16le', '-threads:a', '1', '-f', 's16le', 'pipe:4'], rgb);
  assert.equal(yuv.length, 320 * 180 * 1.5 * 48, 'Decoded plane count');
  const samples = pcm.length / 4;
  assert(samples >= 96_000 && samples <= 97_024 && pcm.every(v => v === 0), 'Decoded audio');
  const similarity = Array.from(stats.toString().matchAll(/n:(\d+)\s+.*?All:([\d.]+)/g), ([, index, value], i) => {
    assert.equal(+index, i + 1, 'SSIM frame index');
    return +value;
  });
  assert.equal(similarity.length, 48, 'SSIM frame count');
  const minSSIM = Math.min(...similarity), meanSSIM = similarity.reduce((s, n) => n + s) / 48;
  assert(minSSIM >= 0.94 && meanSSIM >= 0.97, 'Encoded frame mismatch');
  const bytes = readFileSync(path);
  return { bytes: bytes.length, sha256: hash(bytes), decoded: hash(yuv), frames: similarity.length,
    rate: 24, seconds: 2, width: 320, height: 180, samples, minSSIM, meanSSIM: +meanSSIM.toFixed(7) };
}
