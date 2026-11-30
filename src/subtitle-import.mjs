import { realpathSync } from 'node:fs';
import { Diagnostic } from './diagnostic.mjs';
import { atomic, core, fileInside, hash, json, readProjectFile } from './project.mjs';
import { parseSubtitleSource, subtitleInputLimit } from './subtitles.mjs';

export function ingestSubtitles(directory, path) {
  const format = /\.(srt|vtt)$/i.exec(path)?.[1].toLowerCase();
  if (!format) throw new Diagnostic('RG439', 'Choose a project-relative .vtt or .srt subtitle file.');
  const root = realpathSync(directory);
  const source = readProjectFile(root, path, subtitleInputLimit);
  const track = parseSubtitleSource(source, format, path, core);
  const bytes = json(track);
  const sha256 = hash(bytes);
  const output = `subtitles/objects/${sha256}.rgsub`;
  atomic(fileInside(root, output, { write: true }), bytes);
  return { output, sha256, sourceSha256: hash(source), cues: track.cues.length };
}
