// Serialized into the standalone package. The browser and film use the same baked stereo PCM.
export function createGameAudio(sounds, reportUnavailable) {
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
      const { samples, pcm } = sounds.get(id);
      const bytes = Uint8Array.from(atob(pcm), char => char.charCodeAt(0));
      const data = new DataView(bytes.buffer);
      const made = context.createBuffer(2, samples, 48000);
      for (let channel = 0; channel < 2; channel++) {
        const channelData = made.getChannelData(channel);
        for (let sample = 0; sample < samples; sample++) channelData[sample] = data.getInt16(sample * 4 + channel * 2, true) / 32768;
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
      const tick = cues[0].tick;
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
          node.start(when + (cue.tick - tick) / rate);
          active.add(node);
        }
      } catch { unavailable(); }
    },
  };
}
