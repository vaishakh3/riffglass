import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { warnings } from '../src/lint.mjs';
import { connect } from './fixtures/lsp-client.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const templates = fileURLToPath(new URL('../templates/', import.meta.url));

function project(t) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-lint-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  execFileSync(process.execPath, [cli, 'init', directory, '--template', 'asset']);
  const main = join(directory, 'main.rg');
  const source = 'use "lib.rg"\n' + readFileSync(main, 'utf8')
    .replace('    let side = merge(railParts)\n', '    let side = merge(railParts)\n    let spare = taken(3m)\n    let _kept = 1m\n    var tally = 0\n    tally = 2\n    var count = 0\n    count = count + 1\n')
    + '\nconst orphan: Length = 2m\nfn helper(a: Length, idle: Length, _later: Length) -> Length { return a }\n';
  writeFileSync(main, source);
  // A private name used only by a `pub` function nobody imports is in use; the `pub` function itself is not reported.
  writeFileSync(join(directory, 'lib.rg'), 'const inner: Length = 1m\nfn hidden(a: Length) -> Length { return a + inner }\n'
    + 'pub fn offered(a: Length) -> Length { return hidden(a) }\npub fn taken(a: Length) -> Length { return a }\n');
  return { directory, main, source };
}

test('no template declares a name it never uses', () => {
  for (const name of readdirSync(templates)) assert.deepEqual(warnings(join(templates, name)), [], name);
});

test('check warns of unused locals, constants and functions, and still succeeds', t => {
  const { directory, source } = project(t);
  const found = warnings(directory);
  assert.deepEqual(found.map(({ code, name, location: { file, line } }) => [code, name, file, line]), [
    ['RG801', 'spare', 'main.rg', source.split('\n').findIndex(line => line.includes('let spare')) + 1],
    ['RG801', 'tally', 'main.rg', source.split('\n').findIndex(line => line.includes('var tally')) + 1],
    ['RG801', 'orphan', 'main.rg', source.split('\n').findIndex(line => line.startsWith('const orphan')) + 1],
    ['RG801', 'helper', 'main.rg', source.split('\n').findIndex(line => line.startsWith('fn helper')) + 1],
    ['RG801', 'idle', 'main.rg', source.split('\n').findIndex(line => line.startsWith('fn helper')) + 1],
  ]);
  const text = execFileSync(process.execPath, [cli, 'check'], { cwd: directory, encoding: 'utf8' });
  assert.match(text, /^warning RG801 main\.rg:\d+:9 {2}The local spare is never used\.$/m);
  assert.match(text, /^Checked CreekCrossing, CanalCrossing$/m);
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [cli, 'check', '--json'], { cwd: directory, encoding: 'utf8' })).warnings, found);
});

test('the editor marks an unused name as a warning, and drops it once the name is used', { timeout: 10_000 }, async t => {
  const { directory, main, source } = project(t);
  const uri = pathToFileURL(main).href;
  const lsp = await connect(t, directory);
  await lsp.open(uri, source);
  const first = await lsp.diagnostics(uri, 1);
  assert.deepEqual(first.map(({ code, severity, tags, message }) => [code, severity, tags, message]), [
    ['RG801', 2, [1], 'The local spare is never used.'],
    ['RG801', 2, [1], 'The local tally is assigned and never read.'],
    ['RG801', 2, [1], 'The constant orphan is never used.'],
    ['RG801', 2, [1], 'The function helper is never used.'],
    ['RG801', 2, [1], 'The parameter idle is never used.'],
  ]);
  const line = source.split('\n').findIndex(text => text.includes('let spare'));
  assert.deepEqual(first[0].range, { start: { line, character: 8 }, end: { line, character: 13 } });
  const fixes = await lsp.request('codeAction', uri, { range: first[0].range, context: { diagnostics: first } });
  // The function spans no single-line declaration this fix handles, and the assigned var keeps its assignment.
  assert.deepEqual(fixes.map(({ title }) => title), ['Remove spare', 'Remove orphan']);
  assert.deepEqual(Object.values(fixes[0].edit.changes ?? {})[0] ?? fixes[0].edit.documentChanges[0].edits,
    [{ range: { start: { line, character: 0 }, end: { line: line + 1, character: 0 } }, newText: '' }]);
  await lsp.change(uri, 2, [{ text: source.replace('const orphan: Length = 2m', 'pub const orphan: Length = helper(2m, 1m, 1m)') }]);
  assert.deepEqual((await lsp.diagnostics(uri, 2)).map(({ message }) => message), ['The local spare is never used.', 'The local tally is assigned and never read.', 'The parameter idle is never used.']);
  await lsp.close();
});

test('check warns of a use line that brings in nothing used, however the names are used', t => {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-lint-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  execFileSync(process.execPath, [cli, 'init', directory, '--template', 'asset']);
  writeFileSync(join(directory, 'lamp.rg'), 'pub record Lamp(scale: Length)\n');
  writeFileSync(join(directory, 'mode.rg'), 'pub enum Mode { Waiting, Ready(n: Int) }\n');
  writeFileSync(join(directory, 'held.rg'), 'use "mode.rg"\npub const held = Mode.Ready(2)\n');
  writeFileSync(join(directory, 'spare.rg'), 'pub const spare: Length = 1m\n');
  // lamp.rg is used only as a written type, mode.rg only in match arms, held.rg as a value; spare.rg not at all.
  writeFileSync(join(directory, 'main.rg'), `use "lamp.rg"
use "mode.rg"
use "held.rg"
use "spare.rg"
fn width(_lamps: List<Lamp>) -> Length { return 1m }
fn count() -> Int {
    match held {
        Waiting { return 1 }
        Ready(n) { return n }
    }
}
asset Block() -> Mesh { return box(width([]) * count(), 1m, 1m) }
export Block to "block.glb"
`);
  assert.deepEqual(warnings(directory).map(({ code, message, location: { file, line, column, length } }) => [code, message, file, line, column, length]),
    [['RG802', 'Nothing here uses a name from spare.rg.', 'main.rg', 4, 1, 3]]);
});
