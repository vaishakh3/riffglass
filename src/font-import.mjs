import { realpathSync } from 'node:fs';
import { Diagnostic } from './diagnostic.mjs';
import { atomic, fileInside, hash, readProjectFile } from './project.mjs';
import { fontLimit, validateTypeface } from './typography.mjs';

export function ingestFont(directory, path) {
  if (!/\.(ttf|otf)$/i.test(path)) throw new Diagnostic('RG438', 'Choose a project-relative .ttf or .otf font.');
  const root = realpathSync(directory);
  const bytes = readProjectFile(root, path, fontLimit);
  const { name, extension } = validateTypeface(bytes);
  const sha256 = hash(bytes);
  const output = `fonts/objects/${sha256}.${extension}`;
  atomic(fileInside(root, output, { write: true }), bytes);
  return { name, output, sha256, bytes: bytes.length };
}
