import { Diagnostic } from './diagnostic.mjs';

export const mediaFormat = 'riffglass.media/1';
export const mediaRate = 30;
export const audioRate = 48_000;
export const mediaLimit = 128 * 1024 * 1024;
export const mediaPath = /^media\/objects\/([a-f0-9]{64})\.rgmedia$/;
const maxPixels = 1920 * 1080;
const dimension = value => Number.isSafeInteger(value) && value > 0 && value <= 4096;

export function decodeMedia(bytes, location) {
  const reject = () => { throw new Diagnostic('RG409', 'Invalid or unsupported materialized media. Import the original again with riffglass ingest.', location); };
  const headerSize = bytes.indexOf(10);
  if (headerSize < 1 || headerSize > 2048) reject();
  let info;
  try {
    info = JSON.parse(bytes.toString('utf8', 0, headerSize));
  } catch {
    reject();
  }
  if (info?.format !== mediaFormat || !['video', 'image', 'audio'].includes(info.kind) ||
      typeof info.source !== 'string' || !/^[a-f0-9]{64}$/.test(info.source) ||
      !Number.isSafeInteger(info.frames) || info.frames < 0 || info.frames > mediaRate * 120 ||
      !Number.isSafeInteger(info.samples) || info.samples < 0 || info.samples > audioRate * 120) reject();
  if (info.kind === 'audio') {
    if (info.frames !== 0 || info.width !== 0 || info.height !== 0 || !info.samples) reject();
  } else if (!dimension(info.width) || !dimension(info.height) || info.width * info.height > maxPixels || !info.frames ||
      (info.kind === 'image' && (info.frames !== 1 || info.samples !== 0))) reject();
  const base = headerSize + 1;
  const frameSize = info.width * info.height * 4;
  const audioStart = base + frameSize * info.frames;
  if (bytes.length !== audioStart + info.samples * 4 || bytes.length > mediaLimit) reject();
  return {
    kind: info.kind, width: info.width, height: info.height,
    frames: info.frames, frameRate: mediaRate, samples: info.samples, sampleRate: audioRate,
    picture(index) {
      const start = base + index * frameSize;
      return { width: info.width, height: info.height, pixels: bytes.subarray(start, start + frameSize) };
    },
    audio(index, channel) {
      return index < 0 || index >= info.samples ? 0 : bytes.readInt16LE(audioStart + index * 4 + channel * 2) / 32767;
    },
    pcm16: () => bytes.subarray(audioStart),
  };
}
