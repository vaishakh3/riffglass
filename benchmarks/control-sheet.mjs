// Measure one JSON serialization of each discovery payload. This reads
// project metadata without starting a server, invoking a model or rendering.
// Optional: --tokens DIRECTORY with js-tiktoken@1.0.21 installed privately.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { composeModel, openProject } from '../src/api.mjs';
import { briefCheck, controlPage } from '../src/mcp/authoring.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { createBreeze } from '../docs/examples/breeze/create.mjs';
import { createCampaign } from '../docs/examples/solstice-campaign/create.mjs';
import { measureArguments } from './campaign.mjs';

const { values: { tokens } } = parseArgs({ options: { tokens: { type: 'string' } } });
const queries = { Campaign: 'enamel', Workshop: 'glaze', Breeze: 'speed', Film: 'duration', Tiles: 'row7.rg#ink31' };
const fixture = file => new URL('../' + file, import.meta.url);

function prepare(dir, target) {
  const path = join(dir, target);
  if (target === 'Campaign') return createCampaign(path, undefined, { directions: true });
  if (target === 'Breeze') return createBreeze(path);
  if (target === 'Workshop') return fixture('docs/examples/workshop');
  mkdirSync(path);
  for (const file of ['riffglass.json', 'riffglass.lock.json']) copyFileSync(fixture('templates/asset/' + file), join(path, file));
  if (target === 'Film') {
    const desk = JSON.parse(readFileSync(fixture('docs/examples/desk.json')));
    writeFileSync(join(path, 'main.rg'), composeModel(desk));
  } else {
    // Same repeated local control names and tile positions as mcp-controls.mjs.
    const rows = Array.from({ length: 8 }, (_, i) => {
      const ids = Array.from({ length: 32 }, (_, n) => 'ink' + n);
      const fields = ids.map(id => 'const ' + id + ': String = control("#8bdad6")');
      const tiles = ids.map((id,n) => 'box(1m, 0.2m, 1m).paint(' + id + ').at(' + n + 'm, 0m, ' + i + 'm)');
      writeFileSync(join(path, 'row' + i + '.rg'), fields.join('\n') + '\npub const row' + i + ' = merge([' + tiles.join(', ') + '])\n');
      return 'row' + i;
    });
    writeFileSync(join(path, 'main.rg'), rows.map(row => 'use "' + row + '.rg"\n').join('') +
      'const Tiles = merge([' + rows.join(', ') + '])\nexport Tiles to "tiles.glb"\n');
  }
  return path;
}

function collect(path, target, controls) {
  const sdk = openProject(path), full = sdk.controls(target), sheet = sdk.controlSheet(target);
  const check = projectService(path).inspect(target), brief = briefCheck(check);
  const pages = [];
  let offset = 0;
  do {
    const page = controlPage(check, { controls: '', offset });
    pages.push(page);
    offset = page.nextOffset;
  } while (offset !== undefined);
  const filtered = controlPage(check, { controls });
  assert.equal(filtered.controls.length, 1);
  const id = c => c.id;
  assert.deepEqual(sheet.rows.map(row => row[0]), full.map(id));
  assert.deepEqual(pages.flatMap(page => page.controls.map(id)), full.map(id));
  const { sheetRevision, ...forModel } = sheet;
  assert.match(sheetRevision, /^[a-f0-9]{64}$/);
  return { target, controls, full, sheet, forModel, brief, pages, filtered };
}

const dir = mkdtempSync(join(tmpdir(), 'riffglass-control-sheet-'));
try {
  const cases = Object.entries(queries).map(([target, query]) => collect(prepare(dir, target), target, query));
  // Intentional exclusion of request bytes, response envelopes, schemas,
  // model instructions, decisions and previews. Each page counts once.
  const measure = measureArguments(tokens);
  const sum = pages => pages.map(measure).reduce((a,b) =>
    Object.fromEntries(Object.keys(a).map(k => [k, a[k] + b[k]])));
  const runs = cases.map(({ target, controls, full, sheet, forModel, brief, pages, filtered }) => ({
    target, controls, total: full.length, briefRows: brief.controls.length, pages: pages.length,
    sdk: measure(full), sheet: measure(sheet), forModel: measure(forModel),
    briefCheck: measure(brief), allPages: sum(pages), oneMatch: measure(filtered),
  }));
  console.log(JSON.stringify({ tokenizer: tokens ? 'js-tiktoken@1.0.21/o200k_base' : null, runs }, null, 2));
} finally { rmSync(dir, { recursive: true, force: true }); }
