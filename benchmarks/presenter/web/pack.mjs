// node --expose-gc --max-old-space-size=1768 benchmarks/presenter/web/pack.mjs PROJECT NEW_DIRECTORY
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { core, loadProject } from '../../../src/project.mjs';
import { graphics, mixWav } from '../../../src/artifacts.mjs';
import { compileTake, serialize } from './stream.mjs';
import { portrait } from './profile.mjs';
import { readNarration } from './words.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function labels(root) {
  const metadata = resolve(root, 'performance.json');
  const performance = existsSync(metadata) ? JSON.parse(readFileSync(metadata, 'utf8')) : {};
  // Earlier Mira projects predate the performer field. Never interpolate
  // arbitrary metadata or the spoken line into the generated markup.
  const { performer = 'mira' } = performance;
  if (performer !== 'mira' && performer !== 'ines') throw Error('Unknown presenter in performance.json.');
  let displayName = performer === 'ines' ? 'Inés' : 'Mira';
  if (performance.identity !== undefined) {
    const id = performance.identity?.id;
    if (performance.identity?.format !== 'riffglass.portrait/v1' ||
        typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(id)) throw Error('Invalid portrait label.');
    displayName = id[0].toUpperCase() + id.slice(1);
  }
  const { line, voice } = JSON.parse(readFileSync(resolve(root, 'speech.json'), 'utf8'));
  if (typeof line !== 'string' || !line.trim()) throw Error('Missing line in speech.json.');
  return { ...(performance.identity && { portraitId: performance.identity.id }),
    ...(performance.handheld && { handheld: true }), performer, displayName, line,
    voiceLabel: voice === 'supplied' ? 'Supplied narration' : 'Synthetic voice' };
}

// The editor exports one plain-text track of consecutive word groups.
// Use the evaluated timeline, including offsets, trims and retiming. Never
// guess cue boundaries from punctuation or quantize them to stage frames.
function captions(root, timeline, line, audio) {
  if (timeline.subtitles.some(cue => cue.burn)) throw Error('Use non-burned presenter captions.');
  if (timeline.audio.length !== 1) throw Error('Captions need the original narration.');
  const voice = readNarration(root, timeline.audio[0].media.path);
  if (voice.line !== line || !audio.subarray(44).equals(voice.pcm)) {
    throw Error('Captions need the original narration.');
  }
  const { words } = voice;
  let next = 0;
  const matches = (time, ms) => core.compare(time, core.tickTime(ms, 1000)) === 0;
  const cues = timeline.subtitles.map(({ start, end, text }) => {
    const first = words[next];
    const last = words.findIndex(word => matches(end, word.end));
    if (last < next || !matches(start, first.start) || text !== line.slice(first.from, words[last].to)) {
      throw Error('Caption text or timing differs from the aligned words.');
    }
    next = last + 1;
    return { start: first.start, end: words[last].end, text };
  });
  if (next !== words.length) throw Error('Captions must cover the entire spoken line.');
  return cues;
}

export function pack(projectDir, outDir) {
  const output = resolve(outDir);
  if (existsSync(output)) throw Error('Use a new directory for the web preview.');
  const info = labels(projectDir);
  const project = loadProject(resolve(projectDir));
  // Both performers use the authored target Mira. This same plan fingerprint
  // is exposed by film.estimate() to the native renderer.
  const plan = project.plan(project.target('Mira'));
  const timeline = core.timeline(plan.value);
  const count = Number(core.ceil(core.mul(timeline.duration, plan.fps)));
  if (count !== portrait.count || core.asNumber(plan.fps) !== portrait.fps ||
      core.asNumber(timeline.duration) !== count / portrait.fps) {
    throw Error('Expected a five-second take at 24 fps.');
  }
  const audio = mixWav(timeline, 48000);
  if (audio.length !== 44 + count * 2000 * 4) throw Error('The soundtrack duration does not match the performance.');
  if (timeline.subtitles.length) info.captions = captions(projectDir, timeline, info.line, audio);
  const take = compileTake(graphics, count, frame => timeline.sample(core.frameTime(frame, plan.fps)), info);
  take.voice = new Int16Array(audio.buffer.slice(audio.byteOffset + 44, audio.byteOffset + audio.byteLength));
  take.fps = portrait.fps;
  take.sampleRate = 48000;
  take.line = info.line;
  const raw = serialize(take);
  const packed = gzipSync(raw, { level: 4 });
  const config = { ...portrait, ...info, fingerprint: plan.fingerprint,
    takeSha256: hash(packed), wavSha256: hash(audio) };
  const html = readFileSync(new URL('index.html', import.meta.url), 'utf8')
    .replaceAll('{{displayName}}', info.displayName).replaceAll('{{voiceLabel}}', info.voiceLabel);
  mkdirSync(output);
  writeFileSync(resolve(output, 'take.bin'), packed);
  writeFileSync(resolve(output, 'config.json'), JSON.stringify(config));
  writeFileSync(resolve(output, 'index.html'), html);
  for (const file of ['screen.css', 'play.mjs', 'live.mjs', 'stream.mjs']) {
    copyFileSync(new URL(file, import.meta.url), resolve(output, file));
  }
  mkdirSync(resolve(output, 'runtime'));
  for (const name of ['graphics', 'morph-stream', 'panels', 'panel-fit', 'stage-gl']) {
    copyFileSync(new URL('../../../src/' + name + '.mjs', import.meta.url), resolve(output, 'runtime', name + '.mjs'));
  }
  const details = take.actors.map(({ id, names, table, data }) => ({
    id, names, triangles: data.indices.length / 3, vertices: data.vertices.length / data.stride,
    matrices: (table?.length ?? 0) / 12,
  }));
  return { output, displayName: info.displayName, fingerprint: plan.fingerprint, details,
    matrices: take.size, raw: raw.length, gzip: packed.length };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [project, output] = process.argv.slice(2);
  if (!project || !output || process.argv.length !== 4) throw Error('Pass a presenter project and a new output directory.');
  console.log(JSON.stringify(pack(project, output), null, 2));
}
