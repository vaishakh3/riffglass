// One pre-master stereo mix for film delivery, stems and audio-driven animation.
// This file runs in both Node and the playground worker.
export function sampleBoundary(time, sampleRate = 48_000) {
  return time.n * BigInt(sampleRate) / time.d;
}

function gainWindows(core, envelopes, rate) {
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

export function mixSamples(core, timeline, sampleRate, first, last, selected, spend) {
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
    const windows = gainWindows(core, envelopes, sampleRate);
    const leftGain = bus ? bus.gain * (1 - Math.max(0, bus.pan)) : 1;
    const rightGain = bus ? bus.gain * (1 + Math.min(0, bus.pan)) : 1;
    spend?.(clip.take.events.length);
    for (const event of clip.take.events) {
      const time = core.tickTime(event.tick, clip.take.tickRate);
      if (core.compare(time, clip.start) < 0 || core.compare(time, clip.end) >= 0) continue;
      const relative = core.div(core.sub(time, clip.start), clip.speed ?? core.one);
      const cue = sampleBoundary(core.add(start, relative), sampleRate);
      const audible = Number((clipEnd < last ? clipEnd : last) - cue);
      const begin = Math.max(0, Number(first - cue));
      const length = Math.min(Math.round(sampleRate * 0.22), audible);
      if (begin >= length) continue;
      spend?.(Math.ceil((length - begin) * (1 + windows.fades.length + windows.curves.length) / 96));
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
    const windows = gainWindows(core, envelopes, sampleRate);
    spend?.(Math.ceil((finish - begin) * (1 + windows.fades.length + windows.curves.length) / 96));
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

const rate = 48_000;
const stride = rate / 1000;

// A second-order Butterworth section in transposed direct form II. Keep
// separate stereo histories across chunks, including silence between cues.
function bandEdge(hz, highPass) {
  const k = Math.tan(Math.PI * hz / rate);
  const norm = 1 / (1 + Math.SQRT2 * k + k * k);
  const b0 = highPass ? norm : k * k * norm;
  const b1 = highPass ? -2 * b0 : 2 * b0;
  const a1 = 2 * (k * k - 1) * norm;
  const a2 = (1 - Math.SQRT2 * k + k * k) * norm;
  let z1 = 0, z2 = 0;
  return samples => {
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i], y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b0 * x - a2 * y;
      samples[i] = y;
    }
  };
}

// Meter a clip once, at composition time. Samples are linear and
// unclipped, after bus faders and before any delivery normalization.
// The pose for a given time is independent of seek order or frame rate.
export function audioLevels(core, [clip, bus, attack, release, low, high], loc, spend) {
  const seconds = t => typeof t === 'number' ? t : core.asNumber(t);
  const rise = seconds(attack), fall = seconds(release);
  const fail = message => core.fault('RG440', message, loc);
  if (!(rise >= 0 && rise <= 5 && fall >= 0 && fall <= 5)) {
    fail('Audio level attack and release must each be between 0s and 5s.');
  }
  if (!(low >= 0 && high <= 24000 && (low === 0 || low >= 1) &&
      (high === 24000 || high <= 23999) && high - low >= 1)) {
    fail('Choose audio band edges from 0 through 24000 Hz, at least 1 Hz apart. Keep active filters between 1 and 23999 Hz.');
  }
  const count = Number(sampleBoundary(clip.duration, rate));
  if (!(count >= 1 && count <= 300 * rate)) fail('Measure between one audio sample and five minutes. Trim a longer clip first.');
  const ticks = Math.ceil(count / stride);
  spend(ticks);
  const edit = core.timeline([clip], { spend });
  if (bus !== 'master' && !edit.audioBuses.some(entry => entry.name === bus)) {
    fail(`No audio bus named ${bus} in this clip. Choose master or an audible route.`);
  }
  const levels = new Float32Array(ticks + 1);
  const filters = [[], []];
  for (const channel of filters) {
    if (low > 0) channel.push(bandEdge(low, true));
    if (high < rate / 2) channel.push(bandEdge(high, false));
  }

  // Causal 10 ms stereo RMS, with silence before the first sample. Re-sum
  // ten bins to avoid a permanent residual after a loud transient. Keep the
  // individual samples of the oldest bin for a fractional final millisecond.
  const bins = new Float64Array(10), history = new Float64Array(10 * stride);
  let tick = 0, value = 0;
  for (let first = 0; first < count; first += rate) {
    const last = Math.min(count, first + rate);
    spend(edit.audio.length + edit.cueSegments.length);
    const mix = mixSamples(core, edit, rate, BigInt(first), BigInt(last), bus, spend);
    const left = mix?.left ?? new Float64Array(last - first);
    const right = mix?.right ?? new Float64Array(last - first);
    for (const filter of filters[0]) filter(left);
    for (const filter of filters[1]) filter(right);
    for (let start = 0; start < left.length; start += stride) {
      const n = Math.min(left.length - start, stride);
      const bin = tick % bins.length;
      let energy = 0;
      for (let i = 0; i < stride; i++) {
        const index = bin * stride + i;
        if (i < n) history[index] = left[start + i] ** 2 + right[start + i] ** 2;
        energy += history[index];
      }
      bins[bin] = energy;
      let sum = 0;
      for (const part of bins) sum += part;
      const target = Math.sqrt(sum / (2 * history.length));
      const lag = target > value ? rise : fall;
      value = lag ? value + (target - value) * -Math.expm1(-n / (rate * lag)) : target;
      if (!Number.isFinite(value) || value > 3.4e38) fail('Audio level overflow. Reduce the combined clip gain.');
      levels[++tick] = value;
    }
  }
  return { levels, duration: clip.duration };
}
