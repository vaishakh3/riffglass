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

  function stop() {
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
    play(cues, rate) {
      if (failed || muted || !cues.length || context?.state !== 'running') return;
      const tick = cues[0].tick;
      const earliest = context.currentTime + 0.008;
      const when = Math.max(earliest, anchor ? anchor.when + (tick - anchor.tick) / rate : 0);
      anchor = { tick, when };
      try {
        if (!faders) {
          faders = Object.fromEntries(Object.keys(levels).map(name => [name, context.createGain()]));
          for (const [name, node] of Object.entries(faders)) {
            node.gain.value = levels[name];
            node.connect(name === 'master' ? context.destination : faders.master);
          }
        }
        for (const cue of cues) {
          if (!cue.gain) continue;
          if (!buffers.has(cue.id)) {
            const { samples, pcm } = sounds.get(cue.id);
            const bytes = Uint8Array.from(atob(pcm), char => char.charCodeAt(0));
            const data = new DataView(bytes.buffer);
            const buffer = context.createBuffer(2, samples, 48000);
            for (let channel = 0; channel < 2; channel++) {
              const channelData = buffer.getChannelData(channel);
              for (let sample = 0; sample < samples; sample++) channelData[sample] = data.getInt16(sample * 4 + channel * 2, true) / 32768;
            }
            buffers.set(cue.id, buffer);
          }
          if (active.size === 32) {
            const oldest = active.values().next().value;
            active.delete(oldest);
            oldest.stop();
          }
          const node = context.createBufferSource();
          node.buffer = buffers.get(cue.id);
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
