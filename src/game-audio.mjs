import { audioRate } from './media-format.mjs';
import { Diagnostic } from './diagnostic.mjs';

const profile = 'riffglass.game-audio/1';
const soundBytes = 4 * 1024 * 1024;
const maxSounds = 64;
export const maxRecordedCues = 4096;

export function bakeGameSounds(declarations, evaluator, core) {
  const sounds = [];
  let bytes = 0;
  for (const [id, declaration] of declarations) {
    if (declaration.kind !== 'sound') continue;
    const sound = evaluator.evaluate(id);
    const samples = sound.kind === 'tone' ? Number(core.ceil(core.mul(sound.duration, core.fraction(BigInt(audioRate))))) : sound.samples;
    if (sounds.length >= maxSounds || (bytes += samples * 4) > soundBytes) {
      throw new Diagnostic('RG425', 'A game can package up to 64 sounds and 4 MiB of stereo PCM.', declaration.loc);
    }
    let pcm = sound.pcm;
    if (sound.kind === 'tone') {
      pcm = Buffer.alloc(samples * 4);
      const duration = core.asNumber(sound.duration);
      const sweep = (sound.endHz - sound.hz) / duration;
      for (let index = 0; index < samples; index++) {
        const t = index / audioRate;
        const phase = 2 * Math.PI * (sound.hz + sweep * t / 2) * t;
        const envelope = Math.min(1, t / 0.004) * Math.max(0, 1 - t / duration) ** 2;
        const sample = Math.round(Math.sin(phase) * envelope * 18000);
        pcm.writeInt16LE(sample, index * 4);
        pcm.writeInt16LE(sample, index * 4 + 2);
      }
    }
    if (sound.kind === 'tune') {
      pcm = Buffer.alloc(samples * 4);
      const beat = 60 / sound.tempo * audioRate;
      let beats = 0;
      for (const note of sound.notes) {
        const first = Math.round(beats * beat);
        const length = Math.round((beats += note.beats) * beat) - first;
        if (!note.gain) continue;
        // Every note starts and ends at silence, so the tune loops without a click.
        const release = Math.min(length / 4, 0.03 * audioRate);
        for (let index = 0; index < length; index++) {
          const turn = note.hz * index / audioRate % 1;
          const wave = sound.wave === 'sine' ? Math.sin(2 * Math.PI * turn) :
            sound.wave === 'triangle' ? 1 - 4 * Math.abs(turn - 0.5) :
            sound.wave === 'square' ? (turn < 0.5 ? 0.6 : -0.6) : 0.6 * (2 * turn - 1);
          const envelope = Math.min(1, index / (0.005 * audioRate), (length - index) / release) * (1 - 0.4 * index / length);
          const sample = Math.round(wave * envelope * note.gain * 14000);
          pcm.writeInt16LE(sample, (first + index) * 4);
          pcm.writeInt16LE(sample, (first + index) * 4 + 2);
        }
      }
    }
    sounds.push([id, { samples, pcm: pcm.toString('base64') }]);
  }
  return sounds;
}

export function capturedGameAudio(sounds, cues, music) {
  return { format: profile, sounds, cues, ...(music.length && { music }) };
}

export function decodeGameAudio(audio, endTick, invalid) {
  if (!audio || audio.format !== profile || !Array.isArray(audio.sounds) || !audio.sounds.length ||
      audio.sounds.length > maxSounds || !Array.isArray(audio.cues) || audio.cues.length > maxRecordedCues) {
    invalid('invalid game audio tracks.');
  }
  const sounds = new Map();
  let bytes = 0;
  let longest = 0;
  for (const entry of audio.sounds) {
    if (!Array.isArray(entry) || entry.length !== 2) invalid('invalid game sound.');
    const [id, sound] = entry;
    if (typeof id !== 'string' || !id.length || id.length > 1024 || sounds.has(id) ||
        !Number.isSafeInteger(sound?.samples) || sound.samples < 1 || sound.samples > 16 * audioRate ||
        typeof sound.pcm !== 'string') invalid('invalid game sound.');
    const length = sound.samples * 4;
    if ((bytes += length) > soundBytes || sound.pcm.length !== Math.ceil(length / 3) * 4) invalid('invalid game sound size.');
    const pcm = Buffer.from(sound.pcm, 'base64');
    if (pcm.length !== length || pcm.toString('base64') !== sound.pcm) invalid('invalid game sound PCM.');
    longest = Math.max(longest, sound.samples);
    sounds.set(id, {
      id, samples: sound.samples, sampleRate: audioRate,
      audio: (index, channel) => index < 0 || index >= sound.samples ? 0 : pcm.readInt16LE(index * 4 + channel * 2) / 32768,
    });
  }
  let tick = 1;
  let perTick = 0;
  for (const cue of audio.cues) {
    if (!Number.isSafeInteger(cue?.tick) || cue.tick < tick || cue.tick > endTick || !sounds.has(cue.id) ||
        !Number.isFinite(cue.gain) || cue.gain < 0 || cue.gain > 4 || !Number.isFinite(cue.pan) || Math.abs(cue.pan) > 1 ||
        (cue.channel !== undefined && cue.channel !== 'music' && cue.channel !== 'voice')) {
      invalid('invalid game sound cue.');
    }
    if (cue.tick !== tick) perTick = 0;
    tick = cue.tick;
    if (++perTick > 32) invalid('too many game sound cues in a tick.');
  }
  // Music is a list of changes: from each tick on, exactly these layers loop until the next change.
  const music = audio.music ?? [];
  if (!Array.isArray(music) || music.length > maxRecordedCues) invalid('invalid game music.');
  let changed = -1;
  for (const change of music) {
    if (!Number.isSafeInteger(change?.tick) || change.tick <= changed || change.tick > endTick ||
        !Array.isArray(change.layers) || change.layers.length > 4) invalid('invalid game music.');
    changed = change.tick;
    for (const layer of change.layers) {
      if (!sounds.has(layer?.id) || sounds.get(layer.id).samples < audioRate / 4 || !Number.isFinite(layer.gain) || layer.gain < 0 ||
          layer.gain > 4 || !Number.isSafeInteger(layer.start) || layer.start < 0 || layer.start > change.tick) invalid('invalid game music layer.');
    }
  }
  return { sounds, cues: audio.cues, longest, music };
}
