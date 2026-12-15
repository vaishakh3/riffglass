// Synthesized mono samples play on both sides. The command bakes them for
// films and takes; a packaged game carries only the recipe and makes them in the page the first time one plays.
export function synthesizeSound(made, samples) {
  const rate = 48000;
  const output = new Int16Array(samples);
  if (made.kind === 'tone') {
    const sweep = (made.endHz - made.hz) / made.duration;
    for (let index = 0; index < samples; index++) {
      const t = index / rate;
      const phase = 2 * Math.PI * (made.hz + sweep * t / 2) * t;
      const envelope = Math.min(1, t / 0.004) * Math.max(0, 1 - t / made.duration) ** 2;
      output[index] = Math.round(Math.sin(phase) * envelope * 18000);
    }
    return output;
  }
  if (made.kind === 'resonance') {
    // Each mode is a damped sinusoid. Sum before quantizing. The recurrence
    // takes two multiplies per sample and needs no per-sample trig functions.
    const mix = new Float64Array(samples);
    let gain = 0;
    for (const mode of made.modes) {
      const phase = 2 * Math.PI * made.hz * mode.ratio / rate;
      const decay = 2 ** (-1 / (mode.halfLife * rate));
      const turn = 2 * Math.cos(phase) * decay, loss = decay * decay;
      gain += mode.gain;
      let previous = 0, current = Math.sin(phase) * mode.gain * decay;
      for (let i = 1; i < samples; i++) {
        mix[i] += current;
        const next = current * turn - previous * loss;
        previous = current;
        current = next;
      }
    }
    const rise = Math.max(1, made.attack * rate), fall = Math.max(1, made.release * rate);
    const scale = 24576 / Math.max(1, gain);
    for (let i = 1; i < samples - 1; i++) {
      const t = Math.min(1, i / rise, (samples - 1 - i) / fall);
      output[i] = Math.round(mix[i] * scale * t * t * (3 - 2 * t));
    }
    return output;
  }
  if (made.kind === 'noiseBand') {
    // A state-variable filter with trapezoidal integrators stays stable during
    // rapid sweeps. Move its centre by equal octaves per second.
    const damping = 1 / made.q;
    const rise = Math.max(1, made.attack * rate), fall = Math.max(1, made.release * rate);
    const sweep = Math.log(made.endHz / made.hz) / (samples - 1);
    let seed = made.seed, bandState = 0, lowState = 0;
    for (let index = 0; index < samples; index++) {
      // Mulberry32, including the zero seed. A voice never shares random state.
      seed = (seed + 0x6d2b79f5) | 0;
      let bits = Math.imul(seed ^ (seed >>> 15), seed | 1);
      bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
      const white = ((bits ^ (bits >>> 14)) >>> 0) / 2147483648 - 1;
      const g = Math.tan(Math.PI / rate * made.hz * Math.exp(sweep * index));
      const h = 1 / (1 + g * (damping + g));
      const band = (bandState + g * (white - lowState)) * h;
      bandState = 2 * band - bandState;
      lowState += 2 * g * band;
      // Compensate for the shrinking passband at low frequencies. Apply the
      // envelope after filtering so even a resonant tail reaches zero exactly.
      const gain = 8400 * Math.sqrt(damping / (g * h));
      const envelope = Math.min(1, index / rise, (samples - 1 - index) / fall);
      output[index] = Math.round(Math.max(-32767, Math.min(32767, band * gain)) * envelope);
    }
    return output;
  }
  const beat = 60 / made.tempo * rate;
  let beats = 0;
  for (const note of made.notes) {
    const first = Math.round(beats * beat);
    const length = Math.round((beats += note.beats) * beat) - first;
    if (!note.gain) continue;
    // Every note starts and ends at silence, so the tune loops without a click.
    const release = Math.min(length / 4, 0.03 * rate);
    for (let index = 0; index < length; index++) {
      const turn = note.hz * index / rate % 1;
      const wave = made.wave === 'sine' ? Math.sin(2 * Math.PI * turn) :
        made.wave === 'triangle' ? 1 - 4 * Math.abs(turn - 0.5) :
        made.wave === 'square' ? (turn < 0.5 ? 0.6 : -0.6) : 0.6 * (2 * turn - 1);
      const envelope = Math.min(1, index / (0.005 * rate), (length - index) / release) * (1 - 0.4 * index / length);
      output[first + index] = Math.round(wave * envelope * note.gain * 14000);
    }
  }
  return output;
}

// Serialized into the standalone package. The browser and film use the same stereo PCM, baked or made from the same recipe.
export function createGameAudio(sounds, reportUnavailable, synthesize) {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  const buffers = new Map();
  const active = new Set();
  let context;
  let anchor;
  let muted = false;
  let levels = { master: 1, effects: 1, music: 1, voice: 1 };
  let faders;
  let failed = !Context;
  if (failed) reportUnavailable();

  const looping = new Map();

  function buffer(id) {
    if (!buffers.has(id)) {
      const { samples, pcm, made: recipe } = sounds.get(id);
      const made = context.createBuffer(2, samples, 48000);
      if (recipe) {
        const mono = synthesize(recipe, samples);
        for (let channel = 0; channel < 2; channel++) {
          const channelData = made.getChannelData(channel);
          for (let sample = 0; sample < samples; sample++) channelData[sample] = mono[sample] / 32768;
        }
      } else {
        const bytes = Uint8Array.from(atob(pcm), char => char.charCodeAt(0));
        const data = new DataView(bytes.buffer);
        for (let channel = 0; channel < 2; channel++) {
          const channelData = made.getChannelData(channel);
          for (let sample = 0; sample < samples; sample++) channelData[sample] = data.getInt16(sample * 4 + channel * 2, true) / 32768;
        }
      }
      buffers.set(id, made);
    }
    return buffers.get(id);
  }

  function connectFaders() {
    if (faders) return;
    faders = Object.fromEntries(Object.keys(levels).map(name => [name, context.createGain()]));
    for (const [name, node] of Object.entries(faders)) {
      node.gain.value = levels[name];
      node.connect(name === 'master' ? context.destination : faders.master);
    }
  }

  function stop() {
    for (const { node, gain } of looping.values()) {
      node.stop();
      node.disconnect();
      gain.disconnect();
    }
    looping.clear();
    anchor = undefined;
    for (const node of active) node.stop();
    active.clear();
  }

  function unavailable() {
    failed = true;
    stop();
    reportUnavailable();
  }

  return {
    enable() {
      if (failed || muted) return;
      try {
        context ??= new Context();
        if (context.state !== 'running') void context.resume().catch(unavailable);
      } catch { unavailable(); }
    },
    setLevels(value) {
      levels = { ...levels, ...value };
      if (!faders) return;
      for (const [name, node] of Object.entries(faders)) node.gain.value = levels[name];
    },
    setMuted(value) {
      muted = value;
      if (value) stop();
    },
    stop,
    // Makes the looping layers match the game: each loops in the phase its start tick gives it at this tick.
    music(layers, tick, rate) {
      if (failed || muted || context?.state !== 'running') return;
      try {
        connectFaders();
        const wanted = new Map(layers.map(layer => [`${layer.id}@${layer.start}`, layer]));
        for (const [key, { node, gain }] of looping) {
          if (wanted.has(key)) continue;
          looping.delete(key);
          gain.gain.setTargetAtTime(0, context.currentTime, 0.02);
          node.stop(context.currentTime + 0.15);
          node.onended = () => { node.disconnect(); gain.disconnect(); };
        }
        for (const [key, layer] of wanted) {
          const playing = looping.get(key);
          if (playing) {
            if (playing.level !== layer.gain) playing.gain.gain.setTargetAtTime(playing.level = layer.gain, context.currentTime, 0.02);
            continue;
          }
          const node = context.createBufferSource();
          node.buffer = buffer(layer.id);
          node.loop = true;
          const gain = context.createGain();
          gain.gain.value = layer.gain;
          node.connect(gain);
          gain.connect(faders.music);
          node.start(context.currentTime, (tick - layer.start) / rate % node.buffer.duration);
          looping.set(key, { node, gain, level: layer.gain });
        }
      } catch { unavailable(); }
    },
    play(cues, rate) {
      if (failed || muted || !cues.length || context?.state !== 'running') return;
      // We learn about a collision after the simulation step. Start
      // the first cue as soon as possible and preserve the spacing.
      const instant = cue => cue.fraction === undefined ? cue.tick : cue.tick - 1 + cue.fraction;
      const tick = instant(cues[0]);
      const earliest = context.currentTime + 0.008;
      const when = Math.max(earliest, anchor ? anchor.when + (tick - anchor.tick) / rate : 0);
      anchor = { tick, when };
      try {
        connectFaders();
        for (const cue of cues) {
          if (!cue.gain) continue;
          if (active.size === 32) {
            const oldest = active.values().next().value;
            active.delete(oldest);
            oldest.stop();
          }
          const node = context.createBufferSource();
          node.buffer = buffer(cue.id);
          const split = context.createChannelSplitter(2);
          const output = context.createChannelMerger(2);
          const left = context.createGain();
          const right = context.createGain();
          left.gain.value = cue.gain * (1 - Math.max(0, cue.pan));
          right.gain.value = cue.gain * (1 + Math.min(0, cue.pan));
          node.connect(split);
          split.connect(left, 0);
          split.connect(right, 1);
          left.connect(output, 0, 0);
          right.connect(output, 0, 1);
          output.connect(faders[cue.channel ?? 'effects']);
          node.onended = () => {
            active.delete(node);
            for (const part of [node, split, left, right, output]) part.disconnect();
          };
          node.start(when + (instant(cue) - tick) / rate);
          active.add(node);
        }
      } catch { unavailable(); }
    },
  };
}
