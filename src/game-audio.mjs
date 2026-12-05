import { audioRate } from './media-format.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { synthesizeSound } from './web-audio.mjs';

const profile = 'riffglass.game-audio/1';
const soundBytes = 4 * 1024 * 1024;
const maxSounds = 64;
export const maxRecordedCues = 4096;

// `recipes`, when given, collects what a page needs to make each tone and tune itself.
export function bakeGameSounds(declarations, evaluator, core, recipes) {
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
    // A tone or tune is made from a few numbers, which a packaged game carries in place of the samples.
    const made = sound.kind === 'tone' ? { kind: 'tone', hz: sound.hz, endHz: sound.endHz, duration: core.asNumber(sound.duration) } :
      sound.kind === 'tune' ? { kind: 'tune', tempo: sound.tempo, notes: sound.notes, wave: sound.wave } : undefined;
    if (made) {
      const mono = synthesizeSound(made, samples);
      pcm = Buffer.alloc(samples * 4);
      for (let index = 0; index < samples; index++) {
        pcm.writeInt16LE(mono[index], index * 4);
        pcm.writeInt16LE(mono[index], index * 4 + 2);
      }
      recipes?.set(id, { samples, made });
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
