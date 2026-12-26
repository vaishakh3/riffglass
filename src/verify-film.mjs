// Verify an archived delivery as it stands. No project loading, evaluation,
// rendering or writes. A comparison streams one checked PNG at a time.
import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { fileInside, hash, maxVideoFrames, parseJson } from './project.mjs';
import { fileMetadata } from './file-metadata.mjs';
import { createAudioMeter, describeAudioMeter, hearBetween, hearLoudness } from './artifacts.mjs';
import { audioRate } from './media-format.mjs';
import { encodeColorFilter } from './jobs.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { pinJobFilmManifest } from './mcp/job-plan.mjs';

function requireThat(ok, message, notes = []) {
  if (!ok) throw new Diagnostic('RG445', message, undefined, notes);
}

const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const round = v => Number(v.toFixed(6));
function read(root, path, limit) {
  const file = fileInside(root, path);
  const stat = statSync(file);
  requireThat(stat.isFile() && stat.size > 0 && stat.size <= limit, `Unexpected file or size for ${path}.`);
  return readFileSync(file);
}

async function processMedia(name, args, signal, onChunk, input) {
  signal?.throwIfAborted();
  const child = spawn(name, args, { windowsHide: true, signal, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  let log = '', launchError;
  child.stderr.on('data', bytes => { if (log.length < 4096) log += bytes.toString().slice(0, 4096 - log.length); });
  const ended = new Promise(resolve => {
    child.on('error', error => { launchError = error; });
    child.once('close', resolve);
  });
  // A bad image must end the decoder too. A decoder error can also
  // close the pipe first, in which case its own diagnostic is more useful.
  let writeError;
  const sent = input && pipeline(input, child.stdin).catch(error => {
    writeError = error;
    if (error.code !== 'EPIPE') child.kill();
  });
  try {
    for await (const chunk of child.stdout) onChunk(chunk);
  } finally {
    if (!child.stdout.readableEnded) child.kill();
    await sent;
    await ended;
  }
  signal?.throwIfAborted();
  if (writeError instanceof Diagnostic) throw writeError;
  if (launchError?.code === 'ENOENT') throw new Diagnostic('RG407', `Film verification needs ${name} on PATH.`);
  requireThat(await ended === 0 && !launchError && !writeError && !log.trim(),
    `${name} could not read the delivered film.`, [log.trim() || launchError?.message || writeError?.message || 'The decoder stopped early.']);
}

function ratio(value) {
  requireThat(typeof value === 'string' && /^\d+(?:\.\d+|\/\d+)?$/.test(value), 'Invalid rate in the delivery.');
  const [a, b = 1] = value.split('/').map(Number);
  requireThat(a > 0 && b > 0 && Number.isFinite(a / b), 'Invalid rate in the delivery.');
  return a / b;
}

function inspect(root, manifest, signal) {
  const suffix = '.video.manifest.json';
  requireThat(typeof manifest === 'string' && manifest.startsWith('build/') && manifest.endsWith(suffix),
    'Give a project-relative build/...video.manifest.json path from an MP4 delivery.');
  const manifestBytes = read(root, manifest, 1024 * 1024);
  pinJobFilmManifest(manifestBytes);
  const data = parseJson(manifestBytes, manifest);
  const { profile, outputs } = data ?? {};
  requireThat(data?.format === 'riffglass.artifacts/1' && profile?.video?.codec === 'h264' &&
    profile.mix?.videoAudioCodec === 'aac-lc' && outputs && typeof outputs === 'object',
    'Expected the video manifest for an H.264 and AAC delivery.');
  const basename = manifest.slice(6, -suffix.length);
  const movie = basename + '.mp4', sound = basename + '.wav';
  requireThat(Object.hasOwn(outputs, movie) && Object.hasOwn(outputs, sound), 'The manifest needs its own movie and WAV master.');
  const files = new Map();
  for (const [name, entry] of Object.entries(outputs)) {
    signal?.throwIfAborted();
    const path = 'build/' + name;
    const file = fileInside(root, path);
    requireThat(Number.isSafeInteger(entry?.size) && entry.size >= 0 && digest(entry.sha256) &&
      fileMetadata(file, entry.size)?.sha256 === entry.sha256, `Size or SHA-256 mismatch for ${path}.`);
    files.set(name, file);
  }
  const { frames, width, height, range = [0, frames], mix, rate } = profile;
  requireThat(Number.isInteger(frames) && frames > 0 && frames <= maxVideoFrames && Array.isArray(range) && range.length === 2 &&
    range.every(Number.isInteger) && range[0] >= 0 && range[0] < range[1] && range[1] <= frames &&
    [width, height].every(n => Number.isInteger(n) && n >= 64 && n <= 3840 && n % 2 === 0) &&
    Array.isArray(mix.sampleRange) && mix.sampleRange.length === 2 && mix.sampleRange.every(Number.isSafeInteger) &&
    mix.sampleRange[0] >= 0 && mix.sampleRange[1] > mix.sampleRange[0] && mix.sampleRate === audioRate && mix.channels === 2,
    'Invalid picture or sound range in the video manifest.');
  const [first, last] = range;
  const fps = ratio(rate);
  const samples = mix.sampleRange[1] - mix.sampleRange[0];
  // The last picture may be partial. Its sound ends at the authored duration.
  const delta = (last - first) * audioRate / fps - samples;
  requireThat(delta >= -1.001 && delta < audioRate / fps + 1.001, 'The picture range and master duration disagree.');
  return { profile, fps, first, last, samples, root, width, height, files: files.size, movie: files.get(movie), sound: files.get(sound),
    output: 'build/' + movie, sha256: outputs[movie].sha256 };
}

const movieArgs = ['-protocol_whitelist', 'file', '-f', 'mov'];
async function probe({ movie, first, last, width, height, fps, samples }, signal) {
  const fields = 'codec_type,codec_name,profile,width,height,avg_frame_rate,time_base,start_pts,duration_ts,nb_frames,' +
    'pix_fmt,color_range,color_space,color_transfer,color_primaries,channels,sample_rate';
  let output = '';
  await processMedia('ffprobe', ['-v', 'error', ...movieArgs, '-show_entries', 'stream=' + fields, '-of', 'json', movie], signal, chunk => {
    output += chunk;
    requireThat(output.length <= 65536, 'Too many streams in the movie.');
  });
  const streams = parseJson(output, 'ffprobe')?.streams;
  requireThat(streams?.length === 2, 'Expected one picture stream and one audio stream.');
  const [v, a] = streams;
  requireThat(v.codec_type === 'video' && v.codec_name === 'h264' && v.width === width && v.height === height &&
    v.pix_fmt === 'yuv420p' && v.color_space === 'bt709' && v.color_transfer === 'bt709' &&
    v.color_primaries === 'bt709' && v.color_range === 'tv', 'The H.264 dimensions, pixel format or BT.709 tags do not match.');
  requireThat(+v.nb_frames === last - first && Math.abs(ratio(v.avg_frame_rate) - fps) < 1e-7 &&
    +v.start_pts === 0 && Math.abs(v.duration_ts * ratio(v.time_base) - (last - first) / fps) < 1 / audioRate,
    'The H.264 frame count, rate, start or duration does not match.');
  requireThat(a.codec_type === 'audio' && a.codec_name === 'aac' && a.profile === 'LC' && a.channels === 2 &&
    +a.sample_rate === audioRate && +a.start_pts === 0, 'Expected AAC-LC stereo at 48 kHz from time zero.');
  const span = Math.round(a.duration_ts * ratio(a.time_base) * audioRate);
  // Older MOV muxers round the edit list to milliseconds.
  requireThat(Math.abs(span - samples) <= 48, 'The AAC track and WAV master differ in duration by more than 1 ms.');
  return span;
}

function pngStream({ root, profile, first, last, width, height }, signal, onDigest) {
  requireThat(/^build\/_frames\/[a-f0-9]{24}$/.test(profile.sequence), 'Missing the PNG sequence path.');
  return async function* () {
    const ordered = createHash('sha256');
    for (let i = first; i < last; i++) {
      signal?.throwIfAborted();
      const path = `${profile.sequence}/frame-${String(i).padStart(6, '0')}.png`;
      const png = read(root, path, 64 * 1024 * 1024);
      const sha = hash(png);
      requireThat(sha === read(root, path + '.sha256', 128).toString() &&
        png.length >= 33 && png.readUInt32BE(16) === width && png.readUInt32BE(20) === height,
        `The cached PNG for frame ${i} changed. Render it again before comparing.`);
      ordered.update(sha);
      yield png;
    }
    const actual = ordered.digest('hex');
    if (profile.frameDigest !== undefined) requireThat(actual === profile.frameDigest, 'Ordered PNG digest differs from the video manifest.');
    onDigest(actual);
  };
}

const decoder = ['-nostdin', '-v', 'error', '-xerror', '-threads', '2', '-copyts', ...movieArgs];
async function pictures(delivery, compare, signal) {
  const { movie, profile, fps, first, last } = delivery;
  const args = [...decoder, '-i', movie, '-filter_complex_threads', '2'];
  let input, frameDigest;
  let filters = '[0:v:0]';
  if (compare) {
    const alpha = profile.video.premultiply ?? (profile.renderer?.backend === 'custom');
    args.push('-framerate', profile.rate, '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', '-i', 'pipe:0');
    // Compare on the actual encoder input grid. Comparing decoded YUV
    // directly to sRGB PNG codes would count the transfer function as loss.
    filters = `[1:v:0]${encodeColorFilter(alpha)},split=2[ss][ps];[0:v:0][ss]ssim=shortest=1[s];[s][ps]psnr=shortest=1,`;
    input = pngStream(delivery, signal, value => { frameDigest = value; });
  }
  filters += 'settb=expr=1/48000,metadata=mode=add:key=rg:value=count,metadata=mode=print:file=-';
  args.push('-filter_complex', filters, '-an', '-f', 'null', '-');
  let rest = '', frames = 0, seen = 0, ssimSum = 0, errorSum = 0;
  let minSSIM = Infinity, maxMSE = -Infinity, worstSSIM, worstPSNR;
  let ssim, mse;
  function finish() {
    if (!frames || !compare) return;
    requireThat(Number.isFinite(ssim) && ssim >= -1 && ssim <= 1 && Number.isFinite(mse) && mse >= 0,
      'FFmpeg returned incomplete frame statistics.');
    ssimSum += ssim;
    errorSum += mse;
    if (ssim < minSSIM) { minSSIM = ssim; worstSSIM = first + frames - 1; }
    if (mse > maxMSE) { maxMSE = mse; worstPSNR = first + frames - 1; }
    ssim = mse = undefined;
    seen++;
  }
  function line(text) {
    if (text.startsWith('frame:')) {
      finish();
      const match = /^frame:\s*(\d+)\s+pts:\s*(-?\d+)/.exec(text);
      requireThat(match && +match[1] === frames && Math.abs(+match[2] - frames * audioRate / fps) <= 1,
        `Unexpected presentation time at frame ${first + frames}.`);
      frames++;
      requireThat(frames <= last - first, 'Movie has extra pictures.');
    }
    if (text.startsWith('lavfi.ssim.All=')) ssim = Number(text.split('=')[1]);
    if (text.startsWith('lavfi.psnr.mse_avg=')) mse = Number(text.split('=')[1]);
  }
  await processMedia('ffmpeg', args, signal, bytes => {
    const rows = (rest + bytes).split(/\r?\n/);
    rest = rows.pop();
    requireThat(rest.length < 8192, 'Oversized decoder metadata.');
    for (const row of rows) line(row);
  }, input);
  if (rest) line(rest);
  finish();
  requireThat(frames === last - first, `Only ${frames} of ${last - first} pictures decoded.`);
  if (!compare) return;
  requireThat(frameDigest && seen === frames, 'Incomplete picture comparison.');
  const psnr = error => error === 0 ? null : round(10 * Math.log10(255 * 255 / error));
  return { frameDigest, digestInManifest: profile.frameDigest !== undefined,
    meanSSIM: round(ssimSum / frames), minSSIM, worstSSIM, psnrDb: psnr(errorSum / frames), minPsnrDb: psnr(maxMSE), worstPSNR };
}

function addSamples(meter, left, right) {
  for (const [i, channel] of [left, right].entries()) {
    for (const sample of channel) {
      const size = Math.abs(sample);
      if (size > meter.samplePeak[i]) meter.samplePeak[i] = size;
      if (size > 1) meter.clippedSamples[i]++;
    }
  }
  hearBetween(meter, left, right, left.length, false);
  hearLoudness(meter, audioRate, left, right, left.length, false);
}

async function soundtrack({ movie, sound, samples }, span, signal) {
  const file = openSync(sound, 'r');
  const master = createAudioMeter(), decoded = createAudioMeter();
  let pending = Buffer.alloc(0), received = 0, used = 0, noise = 0, power = 0;
  try {
    const h = Buffer.alloc(44);
    requireThat(readSync(file, h) === h.length && h.toString('ascii', 0, 4) === 'RIFF' &&
      h.toString('ascii', 8, 16) === 'WAVEfmt ' && h.readUInt16LE(20) === 1 && h.readUInt16LE(22) === 2 &&
      h.readUInt32LE(24) === audioRate && h.readUInt16LE(34) === 16 && h.toString('ascii', 36, 40) === 'data' &&
      h.readUInt32LE(40) === samples * 4, 'The WAV master does not match the sample range or PCM format.');
    await processMedia('ffmpeg', [...decoder, '-i', movie, '-map', '0:a:0', '-vn', '-c:a', 'pcm_f32le', '-f', 'f32le', '-'], signal, chunk => {
      const bytes = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      const count = Math.floor(bytes.length / 8);
      pending = Buffer.from(bytes.subarray(count * 8));
      received += count;
      requireThat(received <= samples + 1024, 'Unexpected padding in decoded AAC.');
      const take = Math.min(samples - used, count);
      if (take <= 0) return;
      const wav = Buffer.allocUnsafe(take * 4);
      requireThat(readSync(file, wav) === wav.length, 'Short PCM data in the WAV master.');
      const original = [new Float32Array(take), new Float32Array(take)];
      const heard = [new Float32Array(take), new Float32Array(take)];
      for (let i = 0; i < take; i++) for (let c = 0; c < 2; c++) {
        const ref = wav.readInt16LE(4 * i + 2 * c) / 32768;
        const sample = bytes.readFloatLE(8 * i + 4 * c);
        if (!Number.isFinite(sample)) throw new Diagnostic('RG445', 'Non-finite AAC sample.');
        original[c][i] = ref;
        heard[c][i] = sample;
        power += ref * ref;
        noise += (sample - ref) ** 2;
      }
      addSamples(master, ...original);
      addSamples(decoded, ...heard);
      used += take;
    });
    requireThat(pending.length === 0 && samples - used <= 48, 'AAC ended before the WAV master.');
  } finally {
    closeSync(file);
  }
  // Flush the inter-sample filter without extending the programme loudness.
  const zero = new Float32Array(12);
  for (const meter of [master, decoded]) hearBetween(meter, zero, zero);
  return { rate: audioRate, channels: 2, samples, containerSamples: span, decodedSamples: received, comparedSamples: used,
    master: describeAudioMeter(master), decoded: describeAudioMeter(decoded), snrDb: power > 0 && noise > 0 ? round(10 * Math.log10(power / noise)) : null };
}

export async function verifyFilm(directory, manifest, { compare = false, signal } = {}) {
  signal?.throwIfAborted();
  requireThat(typeof compare === 'boolean', 'Choose a boolean value for compare.');
  const delivery = inspect(realpathSync(directory), manifest, signal);
  const { profile, first, last, output, sha256, files, width, height } = delivery;
  const span = await probe(delivery, signal);
  const comparison = await pictures(delivery, compare, signal);
  const audio = await soundtrack(delivery, span, signal);
  const warnings = [];
  if (comparison && !comparison.digestInManifest) warnings.push('This older manifest has no PNG digest. Only individual frame checksums were available.');
  if (comparison && profile.video.premultiply === undefined && profile.renderer?.backend !== 'custom') {
    warnings.push('This older manifest does not record its alpha conversion. The comparison assumes opaque frames.');
  }
  if (audio.decoded.truePeak.some(level => level > 1)) warnings.push('Decoded AAC exceeds 0 dBTP. Allow more headroom in the source mix.');
  if (audio.decoded.loudnessLufs !== null && audio.master.loudnessLufs !== null &&
      Math.abs(audio.decoded.loudnessLufs - audio.master.loudnessLufs) > 0.5) warnings.push('AAC and master loudness differ by more than 0.5 LU.');
  if (audio.comparedSamples < audio.samples) warnings.push('The decoder stopped within a millisecond of the end. Meters cover the common samples.');
  if (audio.snrDb !== null && audio.snrDb < 10) warnings.push('The decoded signal differs substantially from the master. Check the mix and timing.');
  return { target: profile.target, manifest, output, sha256, files,
    video: { frames: last - first, range: [first, last], width, height, rate: profile.rate, codec: 'h264', pixelFormat: 'yuv420p', color: 'bt709', rangeMode: 'limited' },
    ...(comparison && { comparison }), audio, warnings };
}

export function verificationText({ output, files, video, comparison, audio, warnings }) {
  const peak = Math.max(...audio.decoded.truePeak);
  return [
    `Verified ${files} files for ${output}`,
    `${video.frames} frames at ${video.rate} fps, ${video.width}×${video.height}, H.264, BT.709 limited range`,
    `AAC stereo, ${audio.rate} Hz, ${audio.comparedSamples} samples per channel, ${audio.decoded.loudnessLufs ?? 'unmeasured'} LUFS, ${peak ? (20 * Math.log10(peak)).toFixed(2) : 'silent'} dBTP`,
    ...(comparison ? [
      `Mean SSIM ${comparison.meanSSIM}, minimum ${comparison.minSSIM} at frame ${comparison.worstSSIM}`,
      `PSNR ${comparison.psnrDb ?? 'infinite'} dB, minimum ${comparison.minPsnrDb ?? 'infinite'} dB at frame ${comparison.worstPSNR}`,
    ] : []),
    ...warnings.map(note => 'Warning — ' + note),
  ].join('\n');
}
