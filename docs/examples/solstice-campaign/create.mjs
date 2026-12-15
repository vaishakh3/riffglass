// Materialize just the shared recipes. Projects can only import their own files.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '../../../src/compiler.mjs';
import { applyControlPatch, controlPatch } from '../../../src/control-value.mjs';
import { readSection } from '../../../src/mcp/source-edit.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

function selectEdition(files, edition) {
  const spec = JSON.parse(files['variants.json']);
  const variant = spec.variants.find(item => item.id === edition);
  if (!variant) throw new Error('Choose an edition from ' + spec.variants.map(item => item.id).join(', ') + '.');
  const { declarations } = compile('main.rg', path => files[path]);
  const source = files['brief.rg'];
  const edits = Object.entries(variant.controls).map(([id, value]) =>
    controlPatch(source, declarations.get(id), value));
  for (const patch of edits.sort((a, b) => b.offset - a.offset)) {
    files['brief.rg'] = applyControlPatch(files['brief.rg'], patch);
  }
  // Preserve the selected framing and duration checks. A subsequent batch
  // now reads Studio's edited literals without applying the overrides again.
  spec.variants = [{ ...variant, controls: {} }];
  files['variants.json'] = JSON.stringify(spec, null, 2) + '\n';
}

export function createCampaign(directory, edition) {
  const source = { path: 'solstice.rg', text: read('../solstice.rg') };
  const shared = ['name', 'origin', 'Seal', 'Cap', 'Blossom', 'chime'];
  const recipes = ['gilt', ...shared].map(declaration => {
    const { text } = readSection(source, { declaration });
    return (shared.includes(declaration) ? 'pub ' : '') + text;
  });
  const files = {
    'riffglass.json': JSON.stringify({ ...JSON.parse(read('../../../templates/asset/riffglass.json')), name: 'Les Heures' }, null, 2) + '\n',
    'riffglass.lock.json': read('../../../templates/asset/riffglass.lock.json'),
    'solstice.rg': '// Extracted from docs/examples/solstice.rg. Edit this copy freely.\n' + recipes.join('\n\n') + '\n',
  };
  for (const path of ['brief.rg', 'bottle.rg', 'studio.rg', 'main.rg', 'variants.json']) files[path] = read(path);
  if (edition !== undefined) selectEdition(files, edition);
  const root = resolve(directory);
  mkdirSync(root);
  for (const [file, content] of Object.entries(files)) writeFileSync(resolve(root, file), content, { flag: 'wx' });
  return root;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (![3, 4].includes(process.argv.length)) throw new Error('Pass a new project directory and optionally an edition.');
  console.log(createCampaign(process.argv[2], process.argv[3]));
}
