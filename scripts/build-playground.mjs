// Builds the browser playground as a folder of static files: node scripts/build-playground.mjs [directory]
// The page runs the same compiler, evaluator and renderers as the installed command, loaded as plain modules.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webPages } from '../src/web-package.mjs';
import { stageFiles } from '../src/graphics.mjs';
import { pathFiles } from '../src/path-tracer.mjs';
import { coreTools } from '../src/core.mjs';

const repository = join(dirname(fileURLToPath(import.meta.url)), '..');
const engine = ['compiler', 'control-value', 'studio/control-presets', 'parser', 'messages', 'diagnostic', 'builtins', 'core', 'collision3d',
  ...[...Object.keys(coreTools), ...pathFiles, ...stageFiles].map(name => name.slice(0, -4)), 'graphics', 'morph-stream', 'glb', 'freeze-surface', 'gltf-import', 'image-input',
  'web-package', 'chase', 'top', 'webgl-batch', 'player', 'authored-player', 'game-saves', 'web-audio', 'game-input', 'game-controls', 'game-title', 'audio-mix', 'game-audio', 'media-format'];
const pages = webPages;

export function buildPlayground(out) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'engine', 'studio'), { recursive: true });
  // The compiler's one Node import becomes the small stand-in beside the page.
  for (const name of engine) {
    writeFileSync(join(out, 'engine', `${name}.mjs`), readFileSync(join(repository, 'src', `${name}.mjs`), 'utf8').replace("from 'node:path'", "from '../node-path.mjs'"));
  }
  for (const name of pages) cpSync(join(repository, 'src', name), join(out, 'engine', name));
  for (const name of readdirSync(join(repository, 'playground'))) {
    const text = readFileSync(join(repository, 'playground', name), 'utf8');
    writeFileSync(join(out, name), name.endsWith('.mjs') ? text.replaceAll("'../src/", "'./engine/") : text);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(buildPlayground(resolve(process.argv[2] ?? join(repository, 'dist', 'playground'))));
