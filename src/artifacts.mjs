import { deflateSync } from 'node:zlib';
import { createGraphics } from './graphics.mjs';
import { createAnisotropy } from './anisotropy.mjs';
import { thinFilm } from './thin-film.mjs';
import { panelTools } from './panels.mjs';
import { createUnderwater } from './underwater.mjs';
import { createMist } from './mist.mjs';
import { traceFilm } from './path-workers.mjs';
import { filmText } from './typography.mjs';
import { core, json, version } from './project.mjs';
import { rotationTracks, weights } from './skeleton.mjs';
import { createGlb } from './glb.mjs';

export const graphics = createGraphics(filmText, undefined, traceFilm, core.fieldTools, createUnderwater(), panelTools, thinFilm, createMist(), createAnisotropy());
export const { png, meshBuffers, linearColor, encodeGlb, encodeGlbScene } = createGlb({ Buffer, deflate: deflateSync, graphics, core, weights, rotationTracks, version });

export function describeAsset(mesh, bounds = graphics.bounds(mesh)) {
  const parts = new Map();
  const textures = new Map();
  for (const { key, color, colors, texture, normalMap, surfaceMap, glowMap, shadeMap } of mesh) {
    for (const map of [texture, normalMap, surfaceMap, glowMap, shadeMap]) if (map) textures.set(map.id, { id: map.id, width: map.width, height: map.height });
    if (!key) continue;
    if (!parts.has(key)) parts.set(key, { key, pieces: 0, colors: new Set() });
    const part = parts.get(key);
    part.pieces++;
    part.colors.add(color);
    if (colors) part.vertexColors = true;
    for (const map of [texture, normalMap, surfaceMap, glowMap, shadeMap]) if (map) (part.textures ??= new Set()).add(map.id);
  }
  return {
    units: 'meters', coordinates: 'right-handed-y-up', bounds, pieces: mesh.length,
    ...(mesh.some(part => part.colors) && { vertexColors: true }),
    triangles: mesh.reduce((sum, part) => sum + graphics.faces(part).reduce((count, face) => count + face.points.length - 2, 0), 0),
    parts: [...parts.values()].map(part => ({ ...part, colors: [...part.colors], ...(part.textures && { textures: [...part.textures] }) })),
    ...(textures.size && { textures: [...textures.values()] }),
  };
}

export function assetFiles(mesh, name, copyright) {
  const buffers = meshBuffers(mesh);
  const bounds = buffers.min.map((min, axis) => [min, buffers.max[axis]]);
  const { sheet, frames, scale } = graphics.atlas(mesh);
  return {
    mesh: encodeGlb(buffers, name, copyright),
    collision: json({ format: 'riffglass.collision/1', units: 'meters', bounds, shapes: mesh.map(part => ({
      type: 'box', center: part.center, size: part.size, ...(part.key && { part: part.key }),
    })) }),
    atlas: png(sheet),
    sprites: json({ format: 'riffglass.atlas/1', width: sheet.width, height: sheet.height, pixelsPerMeter: scale, frames }),
    description: { ...describeAsset(mesh, bounds), ...(buffers.quantization && { quantization: buffers.quantization }) },
  };
}

export function provenance(plan, outputs, profile, asset) {
  return json({
    format: 'riffglass.artifacts/1', toolchain: version, target: plan.item.id, fingerprint: plan.fingerprint,
    inputs: plan.inputs, ...(plan.packages?.length ? { packages: plan.packages } : {}), profile,
    ...(asset && { asset, parameters: plan.parameters }),
    ...(plan.localeDigest && { locales: plan.localeDigest }),
    ...(plan.legal && { legal: plan.legal }),
    outputs: Object.fromEntries(outputs),
  });
}

export function framePng(scene, width, height) {
  const surface = graphics.raster(width, height);
  graphics.draw(surface, scene);
  return png(surface);
}

export function describeMask(mask) {
  if (mask.kind !== 'image') return mask;
  const { kind, media, channel, invert } = mask;
  return { kind, channel, invert, source: media.path, size: [media.width, media.height] };
}

export function sampleBoundary(time, sampleRate = 48_000) {
  return time.n * BigInt(sampleRate) / time.d;
}

function gainWindows(envelopes, rate) {
  const fades = [];
  const curves = [];
  for (const window of envelopes ?? []) {
    if (window.keys) {
      curves.push(window.keys.map(({ time, gain, pan }) => ({ sample: core.asNumber(time) * rate, gain, pan })));
    } else {
      const { start, end, fadeIn, fadeOut, gain } = window;
      fades.push({
        start: core.asNumber(start) * rate, end: core.asNumber(end) * rate,
        inSamples: core.asNumber(fadeIn) * rate, outSamples: core.asNumber(fadeOut) * rate, gain,
      });
    }
  }
  return { fades, curves };
}

function levelsAt(index, { fades, curves }, levels) {
  let volume = 1;
  for (const { start, end, inSamples, outSamples, gain } of fades) {
    const entry = inSamples ? Math.max(0, Math.min(1, (index - start) / inSamples)) : 1;
    const exit = outSamples ? Math.max(0, Math.min(1, (end - index) / outSamples)) : 1;
    volume *= gain * entry * exit;
  }
  let left = volume;
  let right = volume;
  for (const keys of curves) {
    let low = 0;
    let high = keys.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (keys[middle].sample <= index) low = middle + 1;
      else high = middle;
    }
    const start = keys[Math.max(0, low - 1)];
    const end = keys[Math.min(keys.length - 1, low)];
    const phase = start === end ? 0 : (index - start.sample) / (end.sample - start.sample);
    const gain = start.gain + (end.gain - start.gain) * phase;
    const pan = start.pan + (end.pan - start.pan) * phase;
    left *= gain * (1 - Math.max(0, pan));
    right *= gain * (1 + Math.min(0, pan));
  }
  levels[0] = left;
  levels[1] = right;
}

export const createAudioMeter = () => ({ samplePeak: [0, 0], clippedSamples: [0, 0], loudness: null, between: null });

// Weights that rebuild the sound a quarter, a half and three quarters of the way between two samples from the twelve
// samples around it, as ITU-R BS.1770-4 Annex 2 asks of a true-peak meter (four times the sample rate).
const betweenTaps = [1, 2, 3].map(quarter => {
  const taps = Array.from({ length: 12 }, (_, back) => {
    const away = 6 - back - quarter / 4;
    return Math.sin(Math.PI * away) / (Math.PI * away) * (0.5 + 0.5 * Math.cos(Math.PI * away / 6));
  });
  const sum = taps.reduce((total, tap) => total + tap, 0);
  return taps.map(tap => tap / sum);
});
const betweenReach = Math.max(...betweenTaps.map(taps => taps.reduce((total, tap) => total + Math.abs(tap), 0)));

// Adds written samples to the meter's true peak: the highest level the sound reaches on or between its samples.
export function hearBetween(meter, left, right, count = left.length, clamp = true) {
  meter.between ??= { past: [new Float64Array(12), new Float64Array(12)], at: 0, near: [0, 0], peak: [0, 0] };
  const { past, near, peak } = meter.between;
  let { at } = meter.between;
  for (let i = 0; i < count; i++) {
    for (let channel = 0; channel < 2; channel++) {
      const sample = channel ? right[i] : left[i];
      const value = clamp ? Math.max(-1, Math.min(1, sample)) : sample;
      const size = Math.abs(value);
      past[channel][at] = value;
      if (size > peak[channel]) peak[channel] = size;
      // Only twelve samples that hold one loud enough can rebuild a level above the highest so far.
      if (size * betweenReach > peak[channel]) near[channel] = 12;
      if (near[channel] > 0) {
        near[channel]--;
        for (const taps of betweenTaps) {
          let level = 0;
          for (let back = 0; back < 12; back++) level += taps[back] * past[channel][(at - back + 12) % 12];
          if (level < 0) level = -level;
          if (level > peak[channel]) peak[channel] = level;
        }
      }
    }
    at = (at + 1) % 12;
  }
  meter.between.at = at;
}

// The two filters of ITU-R BS.1770 that weigh sound as hearing does: a high shelf, then a high-pass.
function hearingFilters(sampleRate) {
  const stage = (frequency, quality, gain) => {
    const k = Math.tan(Math.PI * frequency / sampleRate);
    const high = 10 ** (gain / 20);
    const band = high ** 0.4996667741545416;
    const a0 = 1 + k / quality + k * k;
    const b = gain ? [(high + band * k / quality + k * k) / a0, 2 * (k * k - high) / a0, (high - band * k / quality + k * k) / a0] : [1, -2, 1];
    return [...b, 2 * (k * k - 1) / a0, (1 - k / quality + k * k) / a0];
  };
  return [stage(1681.974450955533, 0.7071752369554196, 3.999843853973347), stage(38.13547087602444, 0.5003270373238773, 0)];
}

// Adds mixed samples to the meter's loudness: weighted energy summed over both channels in tenths of a second.
export function hearLoudness(meter, sampleRate, left, right, count = left.length, clamp = true) {
  meter.loudness ??= { filters: hearingFilters(sampleRate), memory: new Float64Array(8), tenth: Math.round(sampleRate / 10), filled: 0, energy: 0, tenths: [] };
  const { filters, memory, tenth, tenths } = meter.loudness;
  let { filled, energy } = meter.loudness;
  for (let i = 0; i < count; i++) {
    for (let channel = 0; channel < 2; channel++) {
      // PCM writes stop at full scale. Decoded AAC may exceed it.
      const sample = channel ? right[i] : left[i];
      let value = clamp ? Math.max(-1, Math.min(1, sample)) : sample;
      for (let stage = 0; stage < 2; stage++) {
        const [b0, b1, b2, a1, a2] = filters[stage];
        const at = channel * 4 + stage * 2;
        const out = b0 * value + memory[at];
        memory[at] = b1 * value - a1 * out + memory[at + 1];
        memory[at + 1] = b2 * value - a2 * out;
        value = out;
      }
      energy += value * value;
    }
    if (++filled === tenth) {
      tenths.push(energy / tenth);
      filled = 0;
      energy = 0;
    }
  }
  meter.loudness.filled = filled;
  meter.loudness.energy = energy;
}

// Programme loudness in LUFS as ITU-R BS.1770-4 gates it: 0.4 s blocks every 0.1 s, without those under -70 LUFS,
// then without those more than 10 LU under the mean of the rest. Null when nothing is left, or under 0.4 s was heard.
function programmeLoudness(tenths) {
  const blocks = [];
  for (let at = 0; at + 4 <= tenths.length; at++) blocks.push((tenths[at] + tenths[at + 1] + tenths[at + 2] + tenths[at + 3]) / 4);
  const lufs = energy => -0.691 + 10 * Math.log10(energy);
  const mean = list => list.reduce((sum, value) => sum + value, 0) / list.length;
  const heard = blocks.filter(energy => energy > 0 && lufs(energy) > -70);
  if (!heard.length) return null;
  const floor = lufs(mean(heard)) - 10;
  return lufs(mean(heard.filter(energy => lufs(energy) > floor)));
}

export function describeAudioMeter({ samplePeak, clippedSamples, loudness, between }) {
  const programme = loudness ? programmeLoudness(loudness.tenths) : null;
  return {
    samplePeak: samplePeak.map(value => Number(value.toFixed(9))),
    peakDbfs: samplePeak.map(value => value > 0 ? Number((20 * Math.log10(value)).toFixed(6)) : null),
    clippedSamples,
    truePeak: (between?.peak ?? [0, 0]).map(value => Number(value.toFixed(9))),
    truePeakDbtp: (between?.peak ?? [0, 0]).map(value => value > 0 ? Number((20 * Math.log10(value)).toFixed(2)) : null),
    loudnessLufs: programme === null ? null : Number(programme.toFixed(2)),
  };
}

function wavHeader(count, sampleRate) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + count * 4, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(count * 4, 40);
  return header;
}

// Samples each side of a peak over which the limiter eases its gain down and back: twice 10 ms.
const limiterReach = 960;
const limiterCeiling = 10 ** (-1 / 20);

// How far the limiter turns each sample of first..last down so that the master, after `gain`, stays under -1 dBTP, on and between its samples.
// It depends only on the master within 20 ms of a sample, so a range gets the gains the whole film gets.
function limiterGains(timeline, sampleRate, first, last, gain) {
  const half = limiterReach / 2;
  const from = first - BigInt(limiterReach) < 0n ? 0n : first - BigInt(limiterReach);
  const lead = Number(first - from);
  const count = Number(last - first);
  const size = lead + count + limiterReach;
  // Six samples more each side, to rebuild the sound between the first and last samples as the true-peak meter does.
  const before = Number(from < 6n ? from : 6n);
  const master = mixSamples(timeline, sampleRate, from - BigInt(before), from + BigInt(size + 6));
  if (!master) return null;
  const needed = new Float64Array(size).fill(1);
  let any = false;
  const hold = (i, level) => {
    if (i >= 0 && i < size && gain * level > limiterCeiling && limiterCeiling / (gain * level) < needed[i]) { needed[i] = limiterCeiling / (gain * level); any = true; }
  };
  for (const side of [master.left, master.right]) {
    let near = 0;
    for (let newest = 0; newest < side.length; newest++) {
      const loud = Math.abs(side[newest]);
      hold(newest - before, loud);
      if (gain * loud * betweenReach > limiterCeiling) near = 12;
      if (near === 0) continue;
      near--;
      // A level between two samples is held by turning down both.
      for (const taps of betweenTaps) {
        let level = 0;
        for (let back = 0; back < 12 && back <= newest; back++) level += taps[back] * side[newest - back];
        hold(newest - 6 - before, Math.abs(level));
        hold(newest - 5 - before, Math.abs(level));
      }
    }
  }
  if (!any) return null;
  // The lowest gain needed within 10 ms of each sample, then its average over 10 ms each side.
  const lowest = new Float64Array(size);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  for (let i = 0, at = 0; at < size; at++) {
    for (; i < size && i <= at + half; i++) {
      while (tail > head && needed[queue[tail - 1]] >= needed[i]) tail--;
      queue[tail++] = i;
    }
    while (queue[head] < at - half) head++;
    lowest[at] = needed[queue[head]];
  }
  const sums = new Float64Array(size + 1);
  for (let i = 0; i < size; i++) sums[i + 1] = sums[i] + lowest[i];
  const gains = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const at = lead + i;
    const low = at - half;
    const high = at + half + 1;
    // Past either end of the film there is silence, which needs no turning down.
    gains[i] = (sums[Math.min(size, high)] - sums[Math.max(0, low)] + Math.max(0, -low) + Math.max(0, high - size)) / (limiterReach + 1);
  }
  return gains;
}

function mixPcm(timeline, sampleRate, first, last, { bus, meter, gain = 1, limit = false } = {}) {
  const count = Number(last - first);
  const mixed = mixSamples(timeline, sampleRate, first, last, bus);
  const left = mixed?.left;
  const right = mixed?.right;
  if (left && gain !== 1) {
    for (let i = 0; i < count; i++) {
      left[i] *= gain;
      right[i] *= gain;
    }
  }
  const gains = left && limit ? limiterGains(timeline, sampleRate, first, last, gain) : null;
  if (gains) {
    for (let i = 0; i < count; i++) {
      left[i] *= gains[i];
      right[i] *= gains[i];
    }
  }
  const pcm = Buffer.alloc(count * 4);
  if (meter) {
    const silence = left ? null : new Float64Array(count);
    hearLoudness(meter, sampleRate, left ?? silence, right ?? silence, count);
    hearBetween(meter, left ?? silence, right ?? silence, count);
  }
  if (!left) return pcm;
  for (let i = 0; i < count; i++) {
    if (meter) {
      const l = Math.abs(left[i]);
      const r = Math.abs(right[i]);
      meter.samplePeak[0] = Math.max(meter.samplePeak[0], l);
      meter.samplePeak[1] = Math.max(meter.samplePeak[1], r);
      meter.clippedSamples[0] += Number(l > 1);
      meter.clippedSamples[1] += Number(r > 1);
    }
    pcm.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, left[i]))), i * 4);
    pcm.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, right[i]))), 2 + i * 4);
  }
  return pcm;
}

function mixSamples(timeline, sampleRate, first, last, selected) {
  const count = Number(last - first);
  let left;
  let right;
  const firstIndex = Number(first);
  const levels = [1, 1];
  const includes = bus => !selected || selected === 'master' || selected === (bus?.name ?? 'direct');
  for (const { clip, start, envelopes, bus } of timeline.cueSegments ?? timeline.segments) {
    if (clip.kind !== 'take' || !includes(bus)) continue;
    if (sampleBoundary(start, sampleRate) >= last) continue;
    const clipEnd = sampleBoundary(core.add(start, clip.duration), sampleRate);
    if (clipEnd <= first) continue;
    const windows = gainWindows(envelopes, sampleRate);
    const leftGain = bus ? bus.gain * (1 - Math.max(0, bus.pan)) : 1;
    const rightGain = bus ? bus.gain * (1 + Math.min(0, bus.pan)) : 1;
    for (const event of clip.take.events) {
      const time = core.tickTime(event.tick, clip.take.tickRate);
      if (core.compare(time, clip.start) < 0 || core.compare(time, clip.end) >= 0) continue;
      const relative = core.div(core.sub(time, clip.start), clip.speed ?? core.one);
      const cue = sampleBoundary(core.add(start, relative), sampleRate);
      const audible = Number((clipEnd < last ? clipEnd : last) - cue);
      const begin = Math.max(0, Number(first - cue));
      const length = Math.min(Math.round(sampleRate * 0.22), audible);
      if (begin >= length) continue;
      left ??= new Float64Array(count);
      right ??= new Float64Array(count);
      for (let i = begin; i < length; i++) {
        const t = i / sampleRate;
        const envelope = Math.min(1, t * 700) * Math.max(0, 1 - t / 0.22) ** 2;
        levelsAt(Number(cue) + i, windows, levels);
        const tone = Math.sin(t * Math.PI * 2 * 540) * 0.25 + Math.sin(t * Math.PI * 2 * 810) * 0.08;
        const index = Number(cue - first) + i;
        left[index] += levels[0] * leftGain * envelope * tone;
        right[index] += levels[1] * rightGain * envelope * tone;
      }
    }
  }
  for (const { media, start, end, sourceStart, speed, gain, pan, envelopes, bus } of timeline.audio ?? []) {
    if (!includes(bus)) continue;
    const cue = sampleBoundary(start, sampleRate);
    const stop = sampleBoundary(end, sampleRate);
    const begin = Math.max(0, Number(cue - first));
    const finish = Math.min(count, Number(stop - first));
    if (begin >= finish) continue;
    left ??= new Float64Array(count);
    right ??= new Float64Array(count);
    const initial = core.asNumber(sourceStart) * media.sampleRate;
    const step = core.asNumber(speed) * media.sampleRate / sampleRate;
    const leftGain = gain * (1 - Math.max(0, pan)) * (bus ? bus.gain * (1 - Math.max(0, bus.pan)) : 1);
    const rightGain = gain * (1 + Math.min(0, pan)) * (bus ? bus.gain * (1 + Math.min(0, bus.pan)) : 1);
    const offset = Number(first - cue);
    const windows = gainWindows(envelopes, sampleRate);
    for (let i = begin; i < finish; i++) {
      const position = initial + (i + offset) * step;
      const sample = Math.floor(position);
      const interpolation = position - sample;
      const leftSample = media.audio(sample, 0);
      const rightSample = media.audio(sample, 1);
      levelsAt(firstIndex + i, windows, levels);
      left[i] += levels[0] * leftGain * (leftSample + (media.audio(sample + 1, 0) - leftSample) * interpolation);
      right[i] += levels[1] * rightGain * (rightSample + (media.audio(sample + 1, 1) - rightSample) * interpolation);
    }
  }
  return left ? { left, right } : null;
}

export function mixWav(timeline, sampleRate = 48_000, from = core.zero, until = timeline.duration, options) {
  const first = sampleBoundary(from, sampleRate);
  const last = sampleBoundary(until, sampleRate);
  return Buffer.concat([wavHeader(Number(last - first), sampleRate), mixPcm(timeline, sampleRate, first, last, options)]);
}

export function* wavBlocks(timeline, sampleRate, first, last, options) {
  yield wavHeader(Number(last - first), sampleRate);
  const block = 262_144n;
  for (let start = first; start < last; start += block) {
    const end = start + block < last ? start + block : last;
    yield mixPcm(timeline, sampleRate, start, end, options);
  }
}

export function waveformPeaks(timeline, until, bins, sampleRate = 48_000, bus) {
  const data = mixWav(timeline, sampleRate, core.zero, until, { bus });
  const frames = (data.length - 44) / 4;
  return Array.from({ length: bins }, (_, bin) => {
    let left = 0;
    let right = 0;
    const start = Math.floor(frames * bin / bins);
    const end = Math.floor(frames * (bin + 1) / bins);
    for (let i = start; i < end; i++) {
      left = Math.max(left, Math.abs(data.readInt16LE(44 + 4 * i)));
      right = Math.max(right, Math.abs(data.readInt16LE(46 + 4 * i)));
    }
    return [left / 32767, right / 32767];
  });
}
