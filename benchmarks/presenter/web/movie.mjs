// Shared by the native web proxy and the offline presenter comparison.
// Stage a new delivery, stream exactly one PNG per frame, then decode it.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setImmediate } from 'node:timers/promises';
import { verifyFilm, version } from '../../../src/api.mjs';
import { fileMetadata } from '../../../src/file-metadata.mjs';
import { encodeColorFilter } from '../../../src/jobs.mjs';

const rate = 48000;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const ordinal = i => String(i).padStart(4, '0');
const json = data => JSON.stringify(data, null, 2) + '\n';
const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function check(ok, message) {
  if (!ok) throw Error(message);
}

function waveHeader(samples) {
  const h = Buffer.alloc(44);
  h.write('RIFF');
  h.writeUInt32LE(36 + samples * 4, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(samples * 4, 40);
  return h;
}

export function soundWav(film) {
  // Film.sound() returns the already mixed and quantized stereo master.
  // The SDK divides signed PCM by 32768. Invert that exact operation.
  const { sampleRate, left, right } = film.sound(rate);
  check(sampleRate === rate && left.length === right.length && left.length === film.frames * rate / film.fps,
    'Expected a full-length 48 kHz stereo SDK mix.');
  const wav = Buffer.allocUnsafe(44 + left.length * 4);
  waveHeader(left.length).copy(wav);
  for (let i = 0; i < left.length; i++) {
    const a = left[i] * 32768, b = right[i] * 32768;
    check(Number.isInteger(a) && Number.isInteger(b) && Math.min(a, b) >= -32768 && Math.max(a, b) <= 32767,
      'The soundtrack contains an invalid PCM sample.');
    wav.writeInt16LE(a, 44 + 4 * i);
    wav.writeInt16LE(b, 46 + 4 * i);
  }
  return wav;
}

function tools() {
  for (const [binary, arg] of [['ffprobe', '-version'], ['ffmpeg', '-encoders']]) {
    const r = spawnSync(binary, ['-hide_banner', arg], { encoding: 'utf8', windowsHide: true });
    check(r.status === 0, 'Need ' + binary + ' on PATH. ' + (r.error?.message ?? r.stderr));
    if (binary === 'ffmpeg') check(/\blibx264\s/.test(r.stdout) && /\baac\s/.test(r.stdout),
      'FFmpeg needs both libx264 and AAC encoders.');
  }
}

async function encode(args, pictures, signal) {
  signal?.throwIfAborted();
  const child = spawn('ffmpeg', args, { signal, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let log = '', hashes = '', launch, failed;
  child.stderr.on('data', chunk => { log = (log + chunk).slice(-8192); });
  child.stdout.on('data', chunk => {
    hashes += chunk;
    if (hashes.length > 262144) child.kill();
  });
  child.on('error', error => { launch = error; });
  const ended = new Promise(done => child.once('close', done));
  try {
    await pipeline(pictures(), child.stdin, { signal });
  } catch (error) {
    failed = error;
    if (error.code !== 'EPIPE') child.kill();
  }
  const status = await ended;
  signal?.throwIfAborted();
  if (launch) throw launch;
  if (failed && !['EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(failed.code)) throw failed;
  check(status === 0 && !log.trim() && !failed, 'FFmpeg failed. ' + (log.trim() || failed?.message || 'Exit ' + status));
  // The second FFmpeg output hashes the incoming PNG packets before encoding.
  return [...hashes.matchAll(/^\s*0,.*?,\s*([0-9a-f]{64})\b/gm)].map(m => m[1]);
}

function paths(directory, name) {
  check(typeof name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(name), 'Invalid output stem.');
  const base = join(directory, 'build', name);
  return { directory, output: base + '.mp4', audio: base + '.wav', manifest: base + '.video.manifest.json',
    report: join(directory, 'report.json') };
}

export async function verifyMovie(directory, name = 'native', { signal } = {}) {
  const files = paths(resolve(directory), name);
  const { profile } = JSON.parse(readFileSync(files.manifest, 'utf8'));
  const { frames, packets, frameDigest } = profile;
  check(Array.isArray(packets) && packets.length === frames &&
    packets.every((p, i) => p.frame === i && /^[0-9a-f]{64}$/.test(p.sha256)) &&
    digest(packets.map(p => p.sha256).join('')) === frameDigest, 'Invalid ordered PNG checksums.');
  for (const p of packets) {
    if (p.poster) {
      const file = join(files.directory, 'posters', ordinal(p.frame) + '.png');
      check(fileMetadata(file, p.bytes)?.sha256 === p.sha256, 'Poster checksum mismatch at frame ' + p.frame);
    }
  }
  const verification = await verifyFilm(files.directory, 'build/' + name + '.video.manifest.json', { signal });
  const { audio } = verification;
  const expected = frames * rate / 24;
  check(audio.comparedSamples === expected && Math.abs(audio.containerSamples - expected) <= 48,
    'The decoded soundtrack does not cover all of the source samples.');
  for (const levels of [audio.master, audio.decoded]) {
    check(levels.samplePeak.every(Number.isFinite) && Math.max(...levels.samplePeak) > 0,
      'The presenter soundtrack is silent or invalid.');
  }
  check(audio.snrDb === null || (Number.isFinite(audio.snrDb) && audio.snrDb >= 10),
    'The AAC signal differs substantially from the reference mix. Check its timing.');
  return { ...files, frameDigest, verification };
}

export async function encodeMovie({ directory, name, target, width, height, frames, fps, png, wav,
  premultiply = false, renderer, posters = [], onFrame, signal }) {
  signal?.throwIfAborted();
  const dest = paths(resolve(directory), name);
  check(!existsSync(dest.directory), 'Choose a new output directory.');
  check([width, height].every(n => Number.isInteger(n) && n % 2 === 0 && n >= 64 && n <= 3840),
    'Provide even image dimensions between 64 and 3840.');
  check(Number.isInteger(frames) && frames > 0 && frames <= 120 && fps === 24, 'Expected up to 120 frames at 24 fps.');
  check(Array.isArray(posters) && posters.every(n => Number.isInteger(n) && n >= 0 && n < frames) &&
    new Set(posters).size === posters.length, 'Invalid or repeated poster frame.');
  const samples = frames * rate / fps;
  check(wav instanceof Uint8Array && wav.length === 44 + samples * 4 && waveHeader(samples).equals(wav.subarray(0, 44)),
    'The WAV must contain exactly the expected 48 kHz stereo PCM16 samples.');
  check(wav.subarray(44).some(Boolean), 'The presenter soundtrack is silent.');
  tools();
  const stage = mkdtempSync(join(dirname(dest.directory), '.presenter-'));
  const files = paths(stage, name);
  const packets = [];
  try {
    mkdirSync(join(stage, 'build'));
    if (posters.length) mkdirSync(join(stage, 'posters'));
    writeFileSync(files.audio, wav);
    const args = [
      '-hide_banner', '-v', 'error', '-nostdin', '-xerror', '-n', '-filter_threads', '1',
      '-threads', '1', '-framerate', String(fps), '-c:v', 'png', '-f', 'image2pipe', '-i', 'pipe:0',
      '-threads', '1', '-f', 'wav', '-i', files.audio,
      '-map', '0:v:0', '-map', '1:a:0', '-vf', encodeColorFilter(premultiply),
      '-c:v', 'libx264', '-threads:v', '1', '-preset', 'slow', '-crf', '15', '-pix_fmt', 'yuv420p',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-c:a', 'aac', '-threads:a', '1', '-profile:a', 'aac_low', '-b:a', '192k', '-movflags', '+faststart', files.output,
      '-map', '0:v:0', '-c:v', 'copy', '-f', 'framehash', '-hash', 'sha256', 'pipe:1',
    ];
    async function* pictures() {
      for (let frame = 0; frame < frames; frame++) {
        // Let encoder failures and cancellation run between synchronous SDK draws.
        await setImmediate();
        signal?.throwIfAborted();
        const start = performance.now();
        const bytes = await png(frame);
        check(bytes instanceof Uint8Array, 'Missing PNG at frame ' + frame);
        const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        check(b.length >= 45 && b.length <= 67108864 && pngHeader.equals(b.subarray(0, 16)) &&
          b.readUInt32BE(16) === width && b.readUInt32BE(20) === height, 'Invalid PNG dimensions or header at frame ' + frame);
        const poster = posters.includes(frame);
        const row = { frame, bytes: b.length, sha256: digest(b), ...(poster && { poster }) };
        packets.push(row);
        if (poster) writeFileSync(join(stage, 'posters', ordinal(frame) + '.png'), b);
        yield b;
        await onFrame?.({ ...row, elapsedMs: Math.round(performance.now() - start),
          rssMiB: Math.round(process.memoryUsage.rss() / 1048576) });
      }
    }
    const hashes = await encode(args, pictures, signal);
    check(hashes.length === frames && packets.length === frames, 'FFmpeg did not read every source picture.');
    for (const [i, hash] of hashes.entries()) check(hash === packets[i].sha256, 'FFmpeg input mismatch at frame ' + i);
    const profile = {
      kind: 'presenter-stream', target, renderer, frames, width, height, rate: String(fps), range: [0, frames],
      frameDigest: digest(hashes.join('')), packets,
      video: { codec: 'h264', pixelFormat: 'yuv420p', primaries: 'bt709', transfer: 'bt709', matrix: 'bt709',
        range: 'limited', premultiply, preset: 'slow', crf: 15 },
      mix: { kind: 'wave-pcm-s16le', videoAudioCodec: 'aac-lc', sampleRate: rate, channels: 2, sampleRange: [0, samples] },
    };
    const outputs = { [name + '.mp4']: fileMetadata(files.output), [name + '.wav']: fileMetadata(files.audio) };
    writeFileSync(files.manifest, json({ format: 'riffglass.artifacts/1', toolchain: version, target, profile, outputs }));
    const { frameDigest, verification } = await verifyMovie(stage, name, { signal });
    writeFileSync(files.report, json({ renderer, frameDigest, packets, verification }));
    signal?.throwIfAborted();
    check(!existsSync(dest.directory), 'The destination appeared during encoding.');
    renameSync(stage, dest.directory);
    return { ...dest, frameDigest, verification };
  } finally {
    if (existsSync(stage)) rmSync(stage, { force: true, recursive: true });
  }
}
