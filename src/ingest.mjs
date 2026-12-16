import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { sourceLimit, sourcePixels, stillHeader, stillPixels } from './image-input.mjs';
import { pngPixels } from './png-input.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { audioRate, decodeMedia, maxSequenceFrames, mediaFormat, mediaLimit, mediaRate, mediaSeconds, sequencePattern, sequenceRate } from './media-format.mjs';
import { hash, readProjectFile, fileInside, atomic } from './project.mjs';

const formats = {
  '.mp4': { kind: 'video', demuxer: 'mov', codec: 'h264' },
  '.wav': { kind: 'audio', demuxer: 'wav' },
  '.png': { kind: 'image', demuxer: 'png_pipe', codec: 'png' },
  '.jpg': { kind: 'image', demuxer: 'jpeg_pipe', codec: 'mjpeg' },
  '.jpeg': { kind: 'image', demuxer: 'jpeg_pipe', codec: 'mjpeg' },
};

function publish(root, info, pixels, samples = Buffer.alloc(0)) {
  const header = Buffer.from(JSON.stringify(info) + '\n');
  if (header.length + pixels.length + samples.length > mediaLimit) {
    throw new Diagnostic('RG409', 'The decoded media exceeds 128 MiB. Try a shorter source or pre-scale it.');
  }
  const bytes = Buffer.concat([header, pixels, samples]);
  decodeMedia(bytes);
  const sha256 = hash(bytes);
  const output = `media/objects/${sha256}.rgmedia`;
  atomic(fileInside(root, output, { write: true }), bytes);
  return { ...info, output, sha256, bytes: bytes.length };
}

function ff(command, args, maxBuffer, cwd) {
  const result = spawnSync(command, ['-hide_banner', '-loglevel', 'error', ...args], {
    maxBuffer, timeout: 60_000, windowsHide: true, cwd,
  });
  if (result.error?.code === 'ENOENT') {
    throw new Diagnostic('RG409', 'Media import requires ffmpeg and ffprobe on PATH.');
  }
  if (result.error?.code === 'ENOBUFS') {
    throw new Diagnostic('RG409', 'The decoded media exceeds 128 MiB. Try a shorter source or pre-scale it.');
  }
  if (result.error || result.status !== 0) {
    const note = result.stderr?.toString().trim() || result.error?.message || 'The decoder exited early.';
    throw new Diagnostic('RG409', 'Could not import the selected media.', undefined, [note.slice(0, 400)]);
  }
  return result.stdout;
}

function checkImage(bytes, codec) {
  const image = stillHeader(bytes);
  if (!image || image.codec !== codec || image.width > 4096 || image.height > 4096 || image.width * image.height > 1920 * 1080) {
    throw new Diagnostic('RG409', 'Could not import image. Use a PNG or JPEG with matching extension and up to 2,073,600 pixels, 4096 per side.');
  }
}

// Decodes PNG or JPEG bytes to RGBA, scaled down to fit `limit` pixels a side. Returns nothing for another format.
export function decodeStill(bytes, limit, legacy = false) {
  const image = stillHeader(bytes, legacy);
  if (!image || !Number.isSafeInteger(limit) || limit < 1) return undefined;
  const shrink = Math.min(1, limit / Math.max(image.width, image.height));
  const [width, height] = [image.width, image.height].map(value => Math.max(1, Math.round(value * shrink)));
  const isPng = image.codec === 'png';
  if (isPng && shrink === 1) {
    const pixels = pngPixels(bytes, width, height);
    if (pixels) return { width, height, pixels };
    if (pixels === null) return undefined;
  }
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror', '-filter_threads', '1',
    '-threads', '1', '-noautorotate', '-protocol_whitelist', 'pipe', '-max_pixels', String(sourcePixels(legacy)),
    '-f', isPng ? 'png_pipe' : 'jpeg_pipe', '-i', 'pipe:0',
    '-frames:v', '1', '-vf', `scale=${width}:${height}:flags=area`, '-pix_fmt', 'rgba', '-threads:v', '1', '-f', 'rawvideo', 'pipe:1'],
  { input: bytes, maxBuffer: width * height * 4 + 1024, timeout: 60_000, windowsHide: true });
  if (result.error?.code === 'ENOENT') throw new Diagnostic('RG409', 'Reading the textures of a model requires ffmpeg on PATH.');
  if (result.error || result.signal) throw new Diagnostic('RG409', 'The model texture decoder did not finish.', undefined,
    [result.error?.message ?? `ffmpeg stopped (${result.signal}).`]);
  if (result.status !== 0 || result.stdout.length !== width * height * 4) return undefined;
  return { width, height, pixels: result.stdout };
}

export function ingest(root, path) {
  root = realpathSync(root);
  const suffix = extname(path).toLowerCase();
  const config = formats[suffix];
  if (!config) throw new Diagnostic('RG409', 'Import accepts H.264 MP4, PCM WAV, PNG, and JPEG.');
  const source = readProjectFile(root, path, sourceLimit);
  if (config.kind === 'image') checkImage(source, config.codec);
  const temporary = mkdtempSync(join(tmpdir(), 'riffglass-ingest-'));
  try {
    // Probe and decode the same immutable source bytes.
    const filename = join(temporary, 'source' + suffix);
    writeFileSync(filename, source);
    const input = ['-protocol_whitelist', 'file,pipe',
      ...(config.kind === 'image' ? ['-max_pixels', String(stillPixels)] : []), '-f', config.demuxer,
      ...(config.kind === 'video' ? ['-enable_drefs', '0', '-use_absolute_path', '0'] : []), '-i', filename];
    const report = JSON.parse(ff('ffprobe', [...input, '-show_streams', '-show_format', '-of', 'json'], 64_000));
    const video = report.streams?.filter(stream => stream.codec_type === 'video') ?? [];
    const audio = report.streams?.filter(stream => stream.codec_type === 'audio') ?? [];
    const picture = video[0];
    const sound = audio[0];
    if ((config.kind === 'audio' ? video.length !== 0 || audio.length !== 1 : video.length !== 1 || picture.codec_name !== config.codec) ||
        audio.length > 1 || (config.kind === 'video' && sound && sound.codec_name !== 'aac') ||
        (config.kind === 'audio' && !/^pcm_(?:s16le|s24le|s32le|f32le)$/.test(sound.codec_name)) ||
        (config.kind === 'image' && sound)) {
      throw new Diagnostic('RG409', 'Media does not match the supported stream profile.', undefined,
        ['Use one H.264 video with optional AAC, one PCM WAV stream, or one PNG or JPEG image.']);
    }
    if (picture && (picture.width > 4096 || picture.height > 4096 || picture.width * picture.height > 1920 * 1080 ||
        picture.width < 1 || picture.height < 1 || !['1:1', 'N/A', undefined].includes(picture.sample_aspect_ratio) ||
        picture.side_data_list?.some(entry => entry.rotation) ||
        (config.kind === 'video' && (!['yuv420p', 'yuvj420p'].includes(picture.pix_fmt) ||
          ['smpte2084', 'arib-std-b67'].includes(picture.color_transfer))))) {
      throw new Diagnostic('RG409', 'Import needs square-pixel SDR frames up to 2,073,600 pixels with display rotation baked in.');
    }
    const duration = Number(report.format?.duration);
    if (config.kind !== 'image' && (!Number.isFinite(duration) || duration <= 0 || duration > mediaSeconds)) {
      throw new Diagnostic('RG409', 'Import needs a known duration between zero and 120 seconds.');
    }
    const decode = ['-nostdin', '-xerror', '-filter_threads', '1', '-threads', '1', '-noautorotate', ...input];
    const pixels = picture ? ff('ffmpeg', [
      ...decode, '-map', '0:v:0', '-an', '-sn', '-dn',
      ...(config.kind === 'video' ? ['-vf', `fps=fps=${mediaRate}:start_time=0`] : ['-frames:v', '1']),
      '-pix_fmt', 'rgba', '-threads:v', '1', '-f', 'rawvideo', 'pipe:1',
    ], mediaLimit) : Buffer.alloc(0);
    const samples = sound ? ff('ffmpeg', [
      ...decode, '-map', '0:a:0', '-vn', '-sn', '-dn', '-af', `aresample=${audioRate}:async=1:first_pts=0`,
      '-ac', '2', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1',
    ], mediaLimit - pixels.length) : Buffer.alloc(0);
    const width = picture?.width ?? 0;
    const height = picture?.height ?? 0;
    const frames = picture ? pixels.length / (width * height * 4) : 0;
    const info = { format: mediaFormat, kind: config.kind, source: hash(source), width, height, frames, samples: samples.length / 4 };
    return publish(root, info, pixels, samples);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

export function ingestSequence(root, pattern, { first = 0, count, rate: rateText } = {}) {
  root = realpathSync(root);
  const numbered = sequencePattern.exec(pattern);
  if (!numbered) throw new Diagnostic('RG409', 'Use one numbered PNG or JPEG pattern such as frames/picture-%04d.png.');
  const rate = sequenceRate(rateText);
  if (!rate) throw new Diagnostic('RG409', 'Provide a positive sequence frame rate up to 120 fps, such as 24 or 30000/1001.');
  if (!Number.isSafeInteger(first) || first < 0 || !Number.isSafeInteger(count) || count < 1 ||
      count > maxSequenceFrames || first + count > 1_000_000_000) {
    throw new Diagnostic('RG409', 'Specify a valid first image number and a positive sequence frame count.');
  }
  if (count * rate.denominator > mediaSeconds * rate.numerator) {
    throw new Diagnostic('RG409', 'The image sequence exceeds 120 seconds at its source frame rate.');
  }
  const [, prefix, placeholder, suffix] = numbered;
  const widthDigits = placeholder.length === 4 ? Number(placeholder[2]) : 0;
  const extension = extname(suffix).toLowerCase() || suffix.toLowerCase();
  const name = number => prefix + String(number).padStart(widthDigits, '0') + suffix;
  const temporary = mkdtempSync(join(tmpdir(), 'riffglass-sequence-'));
  try {
    const digest = createHash('sha256');
    let remaining = sourceLimit;
    for (let index = 0; index < count; index++) {
      const frame = name(first + index);
      let source;
      try {
        source = readProjectFile(root, frame, remaining);
      } catch (error) {
        if (!/^RG40[12]$/.test(error.code ?? '')) throw error;
        throw new Diagnostic(error.code, `Cannot read sequence frame ${frame}.`, undefined, [error.message]);
      }
      if (!source.length || source.length > remaining) {
        throw new Diagnostic('RG409', `Sequence frame ${frame} is empty or exceeds the remaining 64 MiB source budget.`);
      }
      checkImage(source, formats[extension].codec);
      remaining -= source.length;
      digest.update(hash(source), 'hex');
      writeFileSync(join(temporary, `image-${String(index).padStart(6, '0')}${extension}`), source);
    }
    // FFmpeg only sees the staged frames. The authored pattern is never passed to the decoder.
    const input = ['-protocol_whitelist', 'file,pipe', '-max_pixels', String(stillPixels), '-err_detect', 'explode',
      '-f', 'image2', '-pattern_type', 'sequence', '-start_number', '0', '-start_number_range', '1',
      '-framerate', rate.text, '-i', 'image-%06d' + extension];
    const probe = sideData => JSON.parse(ff('ffprobe', [...input, '-select_streams', 'v:0', '-show_streams', '-show_frames',
      '-show_entries', `stream=codec_name:frame=width,height,sample_aspect_ratio:${sideData}`,
      '-of', 'json'], 5 * 1024 * 1024, temporary));
    let report;
    try {
      report = probe('stream_side_data=rotation:frame_side_data=rotation');
    } catch (error) {
      // FFmpeg 4 names these sections by their lists.
      if (!error.notes?.some(note => note.includes('No match for section'))) throw error;
      report = probe('stream_side_data_list:frame_side_data_list');
    }
    const frames = report.frames ?? [];
    const picture = frames[0];
    if (report.streams?.length !== 1 || report.streams[0].codec_name !== formats[extension].codec || frames.length !== count) {
      throw new Diagnostic('RG409', `Expected one readable ${extension.slice(1).toUpperCase()} image per frame. Decoder read ${frames.length} of ${count} frames.`);
    }
    const { width, height } = picture;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
        width > 4096 || height > 4096 || width * height > 1920 * 1080 || report.streams[0].side_data_list?.some(data => data.rotation)) {
      throw new Diagnostic('RG409', 'Use square-pixel sequence frames up to 2,073,600 pixels with display rotation baked in.');
    }
    for (const [index, frame] of frames.entries()) {
      if (frame.width !== width || frame.height !== height || !['1:1', 'N/A', undefined].includes(frame.sample_aspect_ratio) ||
          frame.side_data_list?.some(data => data.rotation)) {
        throw new Diagnostic('RG409', `Sequence frame ${name(first + index)} must use the same ${width} × ${height} square-pixel dimensions and baked orientation.`);
      }
    }
    if (width * height * 4 * count + 2048 > mediaLimit) {
      throw new Diagnostic('RG409', 'The decoded image sequence exceeds 128 MiB. Import a shorter range or use smaller frames.');
    }
    const decode = timing => ff('ffmpeg', ['-nostdin', '-xerror', '-filter_threads', '1', '-threads', '1', '-noautorotate', ...input,
      '-map', '0:v:0', '-an', '-sn', '-dn', timing, 'passthrough', '-pix_fmt', 'rgba',
      '-threads:v', '1', '-f', 'rawvideo', 'pipe:1'], mediaLimit, temporary);
    let pixels;
    try {
      pixels = decode('-fps_mode');
    } catch (error) {
      // FFmpeg before 5.1 spells frame passthrough as -vsync.
      if (!error.notes?.some(note => note.includes("Unrecognized option 'fps_mode'"))) throw error;
      pixels = decode('-vsync');
    }
    if (pixels.length !== width * height * count * 4) throw new Diagnostic('RG409', 'The decoded sequence does not contain the requested number of pictures.');
    return publish(root, { format: mediaFormat, kind: 'sequence', source: digest.digest('hex'), width, height,
      frames: count, samples: 0, first, rate: rate.text }, pixels);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
