import { audioRate } from './media-format.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { synthesizeSound } from './web-audio.mjs';

const profile = 'riffglass.game-audio/1';
const timed = 'riffglass.game-audio/2';
const importedBytes = 4 * 1024 * 1024;
const soundBytes = 16 * 1024 * 1024;
const maxSounds = 64;
export const maxRecordedCues = 4096;

// `recipes`, when given, collects what a page needs to synthesize each sound itself.
export function bakeGameSounds(declarations, evaluator, core, recipes) {
  const sounds = [];
  let bytes = 0, imported = 0;
  for (const [id, declaration] of declarations) {
    if (declaration.kind !== 'sound') continue;
    const sound = evaluator.evaluate(id);
    const { samples, made } = core.soundRecipe(sound);
    if (sounds.length >= maxSounds || (bytes += samples * 4) > soundBytes) {
      throw new Diagnostic('RG425', 'A game can package up to 64 sounds and 16 MiB of decoded stereo PCM.', declaration.loc);
    }
    if (!made && (imported += samples * 4) > importedBytes) {
      throw new Diagnostic('RG425', 'Imported sounds can use up to 4 MiB of stereo PCM. Use shorter files or synthesize layers in the game.', declaration.loc);
    }
    if (made) recipes?.set(id, { samples, made });
    // Pages embed the recipe. A take or an imported sound actually needs PCM.
    // Check the full decoded size above even when the samples are never read.
    let encoded;
    sounds.push([id, { samples, get pcm() {
      if (encoded !== undefined) return encoded;
      if (!made) return encoded = sound.pcm.toString('base64');
      const mono = synthesizeSound(made, samples);
      const bytes = Buffer.alloc(samples * 4);
      for (let index = 0; index < samples; index++) {
        bytes.writeInt16LE(mono[index], index * 4);
        bytes.writeInt16LE(mono[index], index * 4 + 2);
      }
      return encoded = bytes.toString('base64');
    } }]);
  }
  return sounds;
}

export function capturedGameAudio(sounds, cues, music) {
  // Older players cannot recover within-tick timing. Keep the original
  // profile when every cue sits exactly on a tick boundary.
  const format = cues.some(c => c.fraction !== undefined) ? timed : profile;
  return { format, sounds, cues, ...(music.length && { music }) };
}

export function decodeGameAudio(audio, endTick, invalid) {
  if (!audio || ![profile, timed].includes(audio.format) || !Array.isArray(audio.sounds) || !audio.sounds.length ||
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
  let perTick = 0, previous = 0;
  for (const cue of audio.cues) {
    if (!Number.isSafeInteger(cue?.tick) || cue.tick < tick || cue.tick > endTick || !sounds.has(cue.id) ||
        !Number.isFinite(cue.gain) || cue.gain < 0 || cue.gain > 4 || !Number.isFinite(cue.pan) || Math.abs(cue.pan) > 1 ||
        (cue.channel !== undefined && cue.channel !== 'music' && cue.channel !== 'voice')) {
      invalid('invalid game sound cue.');
    }
    const phase = cue.fraction === undefined ? 1 : cue.fraction;
    if (!Number.isFinite(phase) || phase < 0 || phase > 1 || phase !== Math.round(phase * 1e9) / 1e9 ||
        audio.format === profile && cue.fraction !== undefined || cue.tick === tick && phase < previous) {
      invalid('invalid game sound cue timing.');
    }
    if (cue.tick !== tick) perTick = 0;
    previous = phase;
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
