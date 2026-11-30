import { Diagnostic } from './diagnostic.mjs';

export const mediaFormat = 'riffglass.media/1';
export const mediaRate = 30;
export const audioRate = 48_000;
export const mediaLimit = 128 * 1024 * 1024;
export const mediaSeconds = 120;
export const maxSequenceRate = 120;
export const maxSequenceFrames = maxSequenceRate * mediaSeconds;
export const sequencePattern = /^([^%]*)(%(?:0[1-9])?d)([^%]*\.(?:png|jpe?g))$/i;
export const mediaPath = /^media\/objects\/([a-f0-9]{64})\.rgmedia$/;
const maxPixels = 1920 * 1080;
const dimension = value => Number.isSafeInteger(value) && value > 0 && value <= 4096;

export function sequenceRate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,5}(?:\/[1-9]\d{0,5})?$/.test(value)) return;
  const [n, d = 1] = value.split('/').map(Number);
  if (n > maxSequenceRate * d) return;
  let gcd = n;
  let rest = d;
  while (rest) [gcd, rest] = [rest, gcd % rest];
  return { numerator: n / gcd, denominator: d / gcd, text: d === gcd ? String(n / gcd) : `${n / gcd}/${d / gcd}` };
}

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
  if (info?.format !== mediaFormat || !['video', 'image', 'audio', 'sequence'].includes(info.kind) ||
      typeof info.source !== 'string' || !/^[a-f0-9]{64}$/.test(info.source) ||
      !Number.isSafeInteger(info.frames) || info.frames < 0 || info.frames > maxSequenceFrames ||
      !Number.isSafeInteger(info.samples) || info.samples < 0 || info.samples > audioRate * mediaSeconds) reject();
  const rate = info.kind === 'sequence' ? sequenceRate(info.rate) : undefined;
  if (info.kind === 'sequence') {
    if (!rate || rate.text !== info.rate || info.samples !== 0 ||
        !Number.isSafeInteger(info.first) || info.first < 0 || info.first + info.frames > 1_000_000_000 ||
        info.frames * rate.denominator > mediaSeconds * rate.numerator) reject();
  } else if (info.frames > mediaRate * mediaSeconds) reject();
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
    frames: info.frames, frameRate: rate?.numerator ?? mediaRate, samples: info.samples, sampleRate: audioRate,
    ...(rate ? { rateDenominator: rate.denominator, first: info.first } : {}),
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
