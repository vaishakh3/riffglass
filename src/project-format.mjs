import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { localImportPath } from './compiler.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { formatModule } from './format.mjs';
import { atomic, fileInside, parseJson, readProjectFile, relativePath } from './project.mjs';

export function formatProject(directory, file, check, sources) {
  const maxSource = 256_000;
  const root = realpathSync(directory);
  let entry = file;
  if (entry === undefined) {
    const manifest = parseJson(readProjectFile(root, 'riffglass.json', 64_000), 'riffglass.json');
    if (manifest?.format !== 1 || typeof manifest.entry !== 'string') {
      throw new Diagnostic('RG403', 'riffglass.json requires format 1 and an entry .rg file.');
    }
    entry = manifest.entry;
  }

  const pending = new Map([[entry, undefined]]);
  const changed = [];
  for (const [path, location] of pending) {
    if (!relativePath(path) || !path.endsWith('.rg') || path.startsWith('packages/objects/')) {
      throw new Diagnostic('RG401', 'Use a portable project-relative .rg path outside installed package objects.', location);
    }
    const filename = fileInside(root, path, { location });
    if (filename !== resolve(root, path)) throw new Diagnostic('RG401', `Format the real source path for ${path}.`, location);
    const bytes = readProjectFile(root, path, maxSource, location);
    const source = bytes.toString('utf8');
    if (!bytes.equals(Buffer.from(source))) throw new Diagnostic('RG401', `Source ${path} must contain valid UTF-8.`, location);
    sources.set(path, source);
    const { text, imports } = formatModule(path, source);
    if (Buffer.byteLength(text) > maxSource) throw new Diagnostic('RG424', `Formatted source ${path} exceeds ${maxSource} bytes.`);
    if (text !== source) changed.push({ path, filename, bytes, text, mode: lstatSync(filename).mode & 0o777 });
    if (file !== undefined) continue;
    for (const node of imports) {
      if (node.path.startsWith('@')) continue;
      const dependency = localImportPath(path, node);
      if (!pending.has(dependency)) pending.set(dependency, node.loc);
    }
  }

  if (!check) {
    // Check all inputs before replacing any file. Each replacement publishes atomically.
    for (const { path, filename, bytes } of changed) {
      if (!lstatSync(filename).isFile() || realpathSync(filename) !== filename || !readFileSync(filename).equals(bytes)) {
        throw new Diagnostic('RG424', `Source ${path} changed while formatting. Run the command again.`);
      }
    }
    for (const { filename, text, mode } of changed) atomic(filename, text, mode);
  }
  return { files: [...pending.keys()], changed: changed.map(({ path }) => path) };
}
