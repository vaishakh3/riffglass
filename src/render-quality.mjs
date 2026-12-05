import { graphics, png } from './artifacts.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { core } from './project.mjs';

export const picturePresets = Object.freeze({ proxy: '480x270', '1080p': '1920x1080', '4k': '3840x2160' });
const maxRasterPixels = 9_000_000;

export function pictureSize({ size, preset, portrait }) {
  if (preset !== undefined) {
    if (!Object.hasOwn(picturePresets, preset) || size !== undefined) {
      throw new Diagnostic('RG405', 'Choose one of --preset proxy, 1080p or 4k, or set a custom --size.');
    }
    const resolution = picturePresets[preset];
    return portrait ? resolution.split('x').reverse().join('x') : resolution;
  }
  return size ?? (portrait ? '360x640' : '640x360');
}

export function pictureQuality({ spatial = 1, temporal = 1, shutter, renderer }, width, height) {
  if (![1, 2].includes(spatial) || !Number.isInteger(temporal) || temporal < 1 || temporal > 8 ||
      (shutter !== undefined && (temporal === 1 || !Number.isInteger(shutter) || shutter < 1 || shutter > 360))) {
    throw new Diagnostic('RG405', 'Choose spatial 1 or 2, temporal 1–8, and an optional 1–360 degree shutter with multiple temporal samples.');
  }
  if (renderer === 'webgl' && (spatial > 1 || temporal > 1)) {
    throw new Diagnostic('RG405', 'Use the software renderer for explicit spatial or temporal sampling. WebGL uses the browser’s MSAA profile.');
  }
  const rasterSize = [width * spatial, height * spatial];
  if ((spatial > 1 || temporal > 1) && rasterSize[0] * rasterSize[1] > maxRasterPixels) {
    throw new Diagnostic('RG405', 'The sample grid exceeds 9 million raster pixels. Lower the resolution or spatial factor.');
  }
  return { spatial, temporal, shutterDegrees: temporal > 1 ? shutter ?? 180 : 0, rasterSize };
}

// Build a single sorted cut list, including hard edits inside visible insets.
export function frameExposure(timeline, fps, { temporal, shutterDegrees }) {
  if (temporal === 1) return index => [core.frameTime(index, fps)];
  const cuts = new Map();
  const cut = time => cuts.set(core.show(time), time);
  function visit(track, origin) {
    for (const { end } of track.segments) cut(core.add(origin, end));
    for (const { start, end, opacity, track: inset } of track.overlays) {
      if (!opacity) continue;
      cut(core.add(origin, start));
      cut(core.add(origin, end));
      visit(inset, core.add(origin, start));
    }
  }
  visit(timeline, core.zero);
  for (const { start, end, burn } of timeline.subtitles) {
    if (burn) { cut(start); cut(end); }
  }
  const boundaries = [...cuts.values()].sort(core.compare);
  const span = core.mul(core.frameTime(1, fps), core.fraction(BigInt(shutterDegrees), 360n));
  const strata = Array.from({ length: temporal }, (_, i) => core.fraction(BigInt(2 * i + 1), BigInt(2 * temporal)));
  return index => {
    const start = core.frameTime(index, fps);
    let low = 0;
    let high = boundaries.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (core.compare(boundaries[mid], start) <= 0) low = mid + 1;
      else high = mid;
    }
    const untilCut = core.sub(boundaries[low] ?? timeline.duration, start);
    const length = core.compare(span, untilCut) < 0 ? span : untilCut;
    return strata.map(phase => core.add(start, core.mul(length, phase)));
  };
}

export function sampledPng(timeline, times, width, height, { spatial, rasterSize }) {
  const [rasterWidth, rasterHeight] = rasterSize;
  const sums = new Float32Array(width * height * 4);
  for (const time of times) {
    const surface = graphics.raster(rasterWidth, rasterHeight);
    graphics.draw(surface, timeline.sample(time));
    const { pixels } = surface;
    for (let y = 0; y < rasterHeight; y++) {
      const row = Math.floor(y / spatial) * width;
      for (let x = 0; x < rasterWidth; x++) {
        const input = (y * rasterWidth + x) * 4;
        const output = (row + Math.floor(x / spatial)) * 4;
        const alpha = pixels[input + 3];
        sums[output] += graphics.linear[pixels[input]] * alpha;
        sums[output + 1] += graphics.linear[pixels[input + 1]] * alpha;
        sums[output + 2] += graphics.linear[pixels[input + 2]] * alpha;
        sums[output + 3] += alpha;
      }
    }
  }
  const pixels = new Uint8ClampedArray(sums.length);
  const count = spatial * spatial * times.length;
  for (let at = 0; at < sums.length; at += 4) {
    const alpha = sums[at + 3];
    if (!alpha) continue;
    pixels[at] = graphics.srgb(sums[at] / alpha);
    pixels[at + 1] = graphics.srgb(sums[at + 1] / alpha);
    pixels[at + 2] = graphics.srgb(sums[at + 2] / alpha);
    pixels[at + 3] = alpha / count;
  }
  return png({ width, height, pixels });
}

// The oldest FFmpeg the media tests pass on; 4.3 lacks the linear-light transfer a film with footage or see-through pictures is encoded through.
export const ffmpegMinimum = [4, 4];
// A release build says "ffmpeg version 4.4.2-…"; a build from git says "N-…", which names no release and is taken as new enough.
export const ffmpegRelease = banner => /^ff\w+ version n?(\d+\.\d+)/.exec(banner)?.[1];
export const ffmpegTooOld = banner => {
  const [major, minor] = (ffmpegRelease(banner) ?? '').split('.').map(Number);
  return major < ffmpegMinimum[0] || (major === ffmpegMinimum[0] && minor < ffmpegMinimum[1]);
};
