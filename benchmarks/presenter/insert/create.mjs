// Run from the Riffglass checkout root with a fresh output directory.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { readSection } = await import(pathToFileURL(resolve('src/mcp/source-edit.mjs')));
const [out, mode, ...extra] = process.argv.slice(2);
if (!out || extra.length || (mode !== undefined && mode !== '--end-card')) {
  throw Error('Supply one new project directory and optionally --end-card.');
}

const read = path => readFileSync(path, 'utf8');
const source = { path: 'solstice.rg', text: read('docs/examples/solstice.rg') };
const recipes = ['gilt', 'name', 'origin', 'Seal', 'Cap', 'Blossom'].map(declaration =>
  (declaration === 'gilt' ? '' : 'pub ') + readSection(source, { declaration }).text);

const files = {
  'riffglass.json': JSON.stringify({ ...JSON.parse(read('templates/asset/riffglass.json')), name: 'Néroli' }, null, 2) + '\n',
  'riffglass.lock.json': read('templates/asset/riffglass.lock.json'),
  'solstice.rg': '// From docs/examples/solstice.rg\n' + recipes.join('\n\n') + '\n',
  'bottle.rg': read('docs/examples/solstice-campaign/bottle.rg'),
  'brief.rg': read(new URL('brief.rg', import.meta.url)),
  'main.rg': read(new URL(mode === '--end-card' ? 'end-card.rg' : 'main.rg', import.meta.url)),
};

mkdirSync(out);
for (const [file, content] of Object.entries(files)) writeFileSync(join(out, file), content, { flag: 'wx' });
