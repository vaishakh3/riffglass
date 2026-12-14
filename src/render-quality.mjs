import { graphics, png } from './artifacts.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { core } from './project.mjs';

export const picturePresets = Object.freeze({ proxy: '480x270', '1080p': '1920x1080', '4k': '3840x2160' });
export const maxTemporalSamples = 32;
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

export function pictureQuality({ spatial = 1, temporal = 1, shutter }, width, height) {
  if (![1, 2].includes(spatial) || !Number.isInteger(temporal) || temporal < 1 || temporal > maxTemporalSamples ||
      (shutter !== undefined && (temporal === 1 || !Number.isInteger(shutter) || shutter < 1 || shutter > 360))) {
    throw new Diagnostic('RG405', `Choose spatial 1 or 2, temporal 1–${maxTemporalSamples}, and an optional 1–360 degree shutter with multiple temporal samples.`);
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
  const perDegree = core.div(core.frameTime(1, fps), core.fraction(360n));
  const fallback = core.mul(perDegree, core.fraction(BigInt(shutterDegrees)));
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
    const angle = timeline.hasShutter ? timeline.shutterAt(start) : undefined;
    const span = angle === undefined ? fallback : core.mul(perDegree, core.decimal(angle));
    const untilCut = core.sub(boundaries[low] ?? timeline.duration, start);
    const length = core.compare(span, untilCut) < 0 ? span : untilCut;
    return strata.map(phase => core.add(start, core.mul(length, phase)));
  };
}

// A joint shutter visits the same equal-area pupil as a static frame.
// Interleave its points between poses, alternating the two halves so
// that adjacent times do not always follow the same direction of travel.
// Each pose must carry equal weight, even when the counts are coprime.
export function viewsPerPose(lens, temporal) {
  return lens.joint ? Math.ceil(lens.samples / temporal) : lens.samples;
}

export function shutterPose(scene, index, temporal) {
  if (temporal === 1) return scene;
  if (scene.kind === 'layered') return { ...scene, base: shutterPose(scene.base, index, temporal),
    layers: scene.layers.map(layer => ({ ...layer, scene: shutterPose(layer.scene, index, temporal) })) };
  if (scene.kind !== 'scene3d' || scene.tracing || !(scene.view.lens?.joint || scene.light?.mist)) return scene;
  const view = { ...scene.view };
  const slot = index % temporal;
  const count = view.lens ? viewsPerPose(view.lens, temporal) : 1;
  // Index actual camera samples inside one exposure. The mist pattern
  // repeats across frames, including a seek or a new offline batch.
  if (scene.light?.mist) view.mistSample = slot * count;
  if (view.lens?.joint) {
    const phase = (slot >> 1) + (slot & 1) * Math.ceil(temporal / 2);
    view.lens = { ...view.lens, samples: count * temporal, phase, phases: temporal };
  }
  return { ...scene, view };
}

// When the display transform stays fixed, expose all paths together before
// denoising, grading, bloom or captions. A moving lamp or environment is
// fine. Layers and changing display transforms use the composited shutter.
export function sharedExposure(scenes) {
  if (!scenes.length || scenes.some(scene => scene.kind !== 'scene3d' || !scene.tracing)) return false;
  const profile = ({ tracing, background, light }) => JSON.stringify([
    tracing, background, light.exposure, light.tone, light.bloom,
    light.fog?.space === 'display' ? light.fog : null,
  ]);
  const first = profile(scenes[0]);
  return scenes.every(scene => profile(scene) === first);
}

export function sampledPng(...args) {
  return png(sampledFrame(...args));
}

export function sampledFrame(timeline, times, width, height, { spatial, rasterSize }) {
  const [rasterWidth, rasterHeight] = rasterSize;
  const first = timeline.sample(times[0]);
  let scenes;
  if (times.length > 1 && first.kind === 'scene3d' && first.tracing) {
    scenes = [first, ...times.slice(1).map(time => timeline.sample(time))];
    if (sharedExposure(scenes)) {
      const surface = graphics.raster(rasterWidth, rasterHeight);
      graphics.draw(surface, { ...first, shutter: scenes });
      if (spatial === 1) return { width, height, pixels: surface.pixels };
      const frame = graphics.exposure(width, height, spatial);
      frame.add(surface.pixels);
      return { width, height, pixels: frame.resolve() };
    }
  }
  const frame = graphics.exposure(width, height, spatial);
  for (let i = 0; i < times.length; i++) {
    const surface = graphics.raster(rasterWidth, rasterHeight);
    const pose = i ? scenes?.[i] ?? timeline.sample(times[i]) : first;
    graphics.draw(surface, shutterPose(pose, i, times.length));
    frame.add(surface.pixels);
  }
  return { width, height, pixels: frame.resolve() };
}

// The oldest FFmpeg the media tests pass on; 4.3 lacks the linear-light transfer a film with footage or see-through pictures is encoded through.
export const ffmpegMinimum = [4, 4];
// A release build says "ffmpeg version 4.4.2-…"; a build from git says "N-…", which names no release and is taken as new enough.
export const ffmpegRelease = banner => /^ff\w+ version n?(\d+\.\d+)/.exec(banner)?.[1];
export const ffmpegTooOld = banner => {
  const [major, minor] = (ffmpegRelease(banner) ?? '').split('.').map(Number);
  return major < ffmpegMinimum[0] || (major === ffmpegMinimum[0] && minor < ffmpegMinimum[1]);
};
