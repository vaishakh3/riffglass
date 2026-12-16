// Assemble the finished Cycles take without rendering or changing the project.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderRecord } from './take.mjs';
import { openProject } from '../../../src/api.mjs';
import { audioRate, decodeMedia } from '../../../src/media-format.mjs';
import { checkedFramePng } from '../../../src/png-input.mjs';
import { encodeMovie, soundWav, verifyMovie } from '../web/movie.mjs';

const target = 'Mira', frames = 120, fps = 24, samples = frames * audioRate / fps;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const filename = i => String(i).padStart(4, '0') + '.png';

// Freeze the exact sequence before opening the SDK project. Keep only hashes,
// then reject any changed frame when streaming it to the encoder.
export function sequence(folder, width = 540) {
  if (!Number.isInteger(width) || width < 72 || width > 2160 || width % 18) {
    throw Error('Choose a 9:16 width divisible by 18, from 72 through 2160.');
  }
  const height = width / 9 * 16;
  const names = new Set(readdirSync(folder).filter(name => /^\d+\.png$/i.test(name)));
  for (let i = 0; i < frames; i++) {
    if (!names.delete(filename(i))) throw Error('Missing frame ' + filename(i));
  }
  if (names.size) throw Error('Unexpected numbered frame ' + names.values().next().value);
  function read(i) {
    const file = join(folder, filename(i));
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size < 57 || stat.size > 64 * 1024 * 1024) {
      throw Error('Expected a regular PNG file for ' + filename(i));
    }
    return readFileSync(file);
  }
  const checksums = [], packets = [];
  for (let i = 0; i < frames; i++) {
    const bytes = read(i);
    const packet = bytes[25] === 2 && checkedFramePng(bytes, width, height);
    if (!packet) {
      throw Error('Expected a complete ' + width + '×' + height + ' non-interlaced RGB8 PNG for ' + filename(i));
    }
    checksums.push(hash(bytes));
    packets.push(hash(packet));
  }
  return {
    width, height, checksums: Object.freeze(checksums), sourceFrameDigest: hash(checksums.join('')), frameDigest: hash(packets.join('')),
    png(i) {
      const bytes = read(i);
      if (hash(bytes) !== checksums[i]) throw Error('Frame changed after preflight: ' + filename(i));
      // Strip ancillary chunks, e.g. EXIF rotation. Keep the original IDATs.
      return checkedFramePng(bytes, width, height);
    },
  };
}

// The presenter check requires the mixed film to match its aligned stereo
// narration exactly. A clip with a different duration or mix needs a new take.
export function soundtrack(root) {
  const bytes = name => readFileSync(join(root, name));
  const source = bytes('main.rg');
  const performance = bytes('performance.json');
  const recorded = JSON.parse(performance);
  const speech = bytes('speech.json');
  const timing = JSON.parse(speech);
  const mediaHash = /input voice: Media = mediaFile\("media\/objects\/([a-f0-9]{64})\.rgmedia"\)/.exec(source.toString())?.[1];
  if (!mediaHash) throw Error('Missing the presenter voice input in main.rg.');
  const media = bytes('media/objects/' + mediaHash + '.rgmedia');
  const voice = decodeMedia(media);
  const info = JSON.parse(media.subarray(0, media.indexOf(10)));
  if (hash(media) !== mediaHash || voice.kind !== 'audio' || voice.samples !== samples ||
      info.source !== timing.sha256 || timing.sampleRate !== audioRate || timing.samples !== samples ||
      recorded.audio !== timing.sha256 || recorded.frames !== frames || recorded.fps !== fps) {
    throw Error('Voice, alignment and performance records must describe the same five-second take.');
  }
  const film = openProject(resolve(root)).film(target);
  if (film.frames !== frames || film.fps !== fps || film.seconds !== frames / fps) {
    throw Error('Expected 120 frames at 24 fps for exactly five seconds.');
  }
  const wav = soundWav(film);
  const pcm = voice.pcm16();
  if (!wav.subarray(44).equals(pcm) || !pcm.some(byte => byte !== 0)) {
    throw Error('SDK mix must match the non-silent aligned narration sample for sample.');
  }
  return { wav, source: { mainSha256: hash(source), performanceSha256: hash(performance),
    speechSha256: hash(speech), mediaHash, stereoPcm16: hash(pcm) } };
}

function prepare(project, folder, width) {
  const pictures = sequence(folder, width);
  const record = renderRecord(project, folder, pictures);
  const { wav, source } = soundtrack(project);
  globalThis.gc?.();
  const renderer = { backend: 'cycles', ...source, ...record, sourceFrameDigest: pictures.sourceFrameDigest };
  return { pictures, renderer, wav };
}

export async function encodeCycles(project, folder, directory, width = 540) {
  if (existsSync(directory)) throw Error('Use a new output directory.');
  const { pictures, renderer, wav } = prepare(project, folder, width);
  return encodeMovie({ directory: resolve(directory), name: 'cycles', target, width, height: pictures.height,
    frames, fps, png: pictures.png, wav, renderer });
}

// Decode an archived delivery again and bind it to these inputs. This checks
// the original bytes and the exact packets FFmpeg read, in presentation order.
export async function verifyCycles(project, folder, directory, width = 540) {
  const { pictures, renderer, wav } = prepare(project, folder, width);
  const result = await verifyMovie(directory, 'cycles');
  const { profile } = JSON.parse(readFileSync(result.manifest));
  const { video, audio } = result.verification;
  if (profile.target !== target || video.frames !== frames || video.range[0] !== 0 ||
      video.rate !== String(fps) || video.width !== width || video.height !== pictures.height ||
      audio.samples !== samples || profile.video.premultiply !== false) {
    throw Error('Delivery does not match the requested presenter format.');
  }
  if (pictures.frameDigest !== result.frameDigest || !wav.equals(readFileSync(result.audio)) ||
      Object.keys(renderer).some(key => renderer[key] !== profile.renderer?.[key])) {
    throw Error('Delivery does not match this project, image sequence or SDK mix.');
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const verify = args[0] === '--verify';
  if (verify) args.shift();
  const [project, folder, directory, width] = args;
  if (!project || !folder || !directory || args.length > 4) {
    throw Error('Use node benchmarks/presenter/cycles/encode.mjs [--verify] PROJECT FRAMES DIRECTORY [WIDTH]');
  }
  const run = verify ? verifyCycles : encodeCycles;
  const result = await run(project, folder, directory, width === undefined ? 540 : Number(width));
  console.log(JSON.stringify({ output: result.output, master: result.audio, report: result.report,
    frames: result.verification.video.frames, samples: result.verification.audio.comparedSamples,
    sha256: result.verification.sha256, warnings: result.verification.warnings }, null, 2));
}
