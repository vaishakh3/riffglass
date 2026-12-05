import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { TextDocument } from 'vscode-languageserver-textdocument';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const palette = 'pub record Lamp(scale: Length)\npub const radius: Length = 5m\n';
const source = `use "palette.rg"
fn signal(distance: Length) -> Lamp {
var cursor = distance
  if true {
     cursor = cursor + 2m
  }
  return Lamp(scale = cursor)
}
fn distance() -> Length {
  let privateRadius = 3m
  return radius + privateRadius
}
const sample: Lamp = signal(distance = 1m)
const power: Length = sample.scale
const many: List<Lamp> = [sample]
const banner = "a { // literal"
 // and a } comment [
`;

function project(t) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-lsp-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  execFileSync(process.execPath, [cli, 'init', directory]);
  writeFileSync(join(directory, 'main.rg'), source);
  writeFileSync(join(directory, 'palette.rg'), palette);
  return directory;
}

function position(text, needle, shift = 0) {
  const offset = text.indexOf(needle);
  assert.notEqual(offset, -1, needle);
  return TextDocument.create('', 'riffglass', 0, text).positionAt(offset + shift);
}

async function connect(t, directory) {
  const child = spawn(process.execPath, [cli, 'lsp', '--project', directory], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  const connection = createMessageConnection(new StreamMessageReader(child.stdout), new StreamMessageWriter(child.stdin));
  connection.listen();
  const diagnostics = [];
  const listeners = new Set();
  connection.onNotification('textDocument/publishDiagnostics', report => {
    diagnostics.push(report);
    for (const listener of listeners) listener(report);
  });
  const reply = await connection.sendRequest('initialize', {
    processId: process.pid,
    capabilities: { workspace: { workspaceEdit: { documentChanges: true } } },
  });
  await connection.sendNotification('initialized', {});
  return {
    reply,
    open(uri, text) {
      return connection.sendNotification('textDocument/didOpen', { textDocument: { uri, text, version: 1, languageId: 'riffglass' } });
    },
    change(uri, version, contentChanges) {
      return connection.sendNotification('textDocument/didChange', { textDocument: { uri, version }, contentChanges });
    },
    diagnostics(uri, version) {
      const seen = diagnostics.find(item => item.uri === uri && item.version === version);
      if (seen) return Promise.resolve(seen.diagnostics);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          listeners.delete(notify);
          reject(new Error(`Missing diagnostic publication for version ${version}`));
        }, 3000);
        function notify(report) {
          if (report.uri !== uri || report.version !== version) return;
          listeners.delete(notify);
          clearTimeout(timer);
          resolve(report.diagnostics);
        }
        listeners.add(notify);
      });
    },
    request(method, uri, fields) {
      return connection.sendRequest('textDocument/' + method, { textDocument: { uri }, ...fields });
    },
    async close() {
      const exited = once(child, 'exit');
      await connection.sendRequest('shutdown');
      await connection.sendNotification('exit');
      const [code] = await exited;
      assert.equal(code, 0);
      connection.dispose();
    },
  };
}

test('uses typed cross-file symbols, checks unsaved edits, and rejects scope-capturing renames over LSP', { timeout: 10_000 }, async t => {
  const directory = project(t);
  const main = pathToFileURL(join(directory, 'main.rg')).href;
  const paletteUri = pathToFileURL(join(directory, 'palette.rg')).href;
  const lsp = await connect(t, directory);
  assert.equal(lsp.reply.capabilities.positionEncoding, 'utf-16');
  await lsp.open(main, source);
  const lamp = position(source, 'List<Lamp>', 5);
  const definition = await lsp.request('definition', main, { position: lamp });
  assert.equal(definition.uri, paletteUri);
  assert.deepEqual(definition.range.start, position(palette, 'Lamp'));
  const hover = await lsp.request('hover', main, { position: position(source, '2m') });
  assert.equal(hover.contents.value, 'Length · m');
  const typedParameter = await lsp.request('hover', main, { position: position(source, 'distance = 1m') });
  assert.equal(typedParameter.contents.value, 'parameter distance: Length');
  assert.deepEqual((await lsp.request('definition', main, { position: position(source, 'sample.scale', 7) })).range.start,
    position(palette, 'scale'));

  const completions = await lsp.request('completion', main, { position: lamp });
  assert.ok(completions.some(item => item.label === 'Lamp'));
  assert.ok(completions.some(item => item.label === 'wheel'));
  const symbols = await lsp.request('documentSymbol', main);
  assert.ok(symbols.some(item => item.name === 'signal'));
  assert.ok(!symbols.some(item => item.name === 'Lamp'));

  const refs = await lsp.request('references', main, { position: lamp, context: { includeDeclaration: true } });
  assert.equal(refs.filter(ref => ref.uri === main).length, 4);
  assert.equal(refs.filter(ref => ref.uri === paletteUri).length, 1);
  assert.deepEqual(await lsp.request('prepareRename', main, { position: lamp }), {
    range: { start: lamp, end: { ...lamp, character: lamp.character + 4 } }, placeholder: 'Lamp',
  });
  const rename = await lsp.request('rename', main, { position: lamp, newName: 'Beacon' });
  assert.equal(rename.documentChanges.find(change => change.textDocument.uri === main).textDocument.version, 1);
  assert.equal(rename.documentChanges.find(change => change.textDocument.uri === paletteUri).textDocument.version, null);
  assert.equal(rename.documentChanges.flatMap(change => change.edits).length, 5);
  const cursor = position(source, 'cursor = cursor', 9);
  const local = await lsp.request('rename', main, { position: cursor, newName: 'traveled' });
  assert.equal(local.documentChanges[0].edits.length, 4);
  await assert.rejects(lsp.request('rename', main, { position: position(source, 'radius +'), newName: 'privateRadius' }),
    /change which declarations/);
  await assert.rejects(lsp.request('rename', main, { position: lamp, newName: 'true' }), /valid Riffglass identifier/);

  const start = position(source, '2m');
  await lsp.change(main, 2, [{ range: { start, end: { ...start, character: start.character + 2 } }, text: '2s' }]);
  const [unitError] = await lsp.diagnostics(main, 2);
  assert.equal(unitError.code, 'RG207');
  assert.match(unitError.message, /Length and Time/);
  await lsp.change(main, 3, [{ text: source.replace('return radius', 'return raduis') }]);
  const [typo] = await lsp.diagnostics(main, 3);
  assert.equal(typo.code, 'RG205');
  const actions = await lsp.request('codeAction', main, { range: typo.range, context: { diagnostics: [typo] } });
  assert.deepEqual(actions.map(action => action.title), ['Replace raduis with radius']);
  assert.equal(actions[0].edit.documentChanges[0].edits[0].newText, 'radius');
  // A misspelled method is fixed from the methods its type has.
  await lsp.change(main, 40, [{ text: `${source}\nconst crate: Mesh = box(1m, 1m, 1m).piant("#ffffff")\n` }]);
  const [method] = await lsp.diagnostics(main, 40);
  assert.match(method.message, /Mesh has no method piant/);
  const mended = await lsp.request('codeAction', main, { range: method.range, context: { diagnostics: [method] } });
  assert.deepEqual(mended.map(action => action.title), ['Replace piant with paint']);
  // A match short of an arm is given one.
  await lsp.change(main, 41, [{ text: `${source}\nenum Coat { Bare, Oiled(coats: Int) }\nfn coats(coat: Coat) -> Int {\n    var total = 0\n    match coat {\n        Bare { total = 0 }\n    }\n    return total\n}\n` }]);
  const [short] = await lsp.diagnostics(main, 41);
  assert.equal(short.code, 'RG209');
  const [arm] = await lsp.request('codeAction', main, { range: short.range, context: { diagnostics: [short] } });
  assert.equal(arm.title, 'Add an arm for Oiled');
  const [added] = arm.edit.documentChanges[0].edits;
  assert.equal(added.newText, '        Oiled(coats) { }\n');
  assert.deepEqual(added.range.start, added.range.end);
  await lsp.change(main, 4, [{ text: source }]);
  assert.deepEqual(await lsp.diagnostics(main, 4), []);

  const formatting = await lsp.request('formatting', main, { options: { tabSize: 2, insertSpaces: true } });
  assert.equal(formatting.length, 1);
  assert.match(formatting[0].newText, /\n  var cursor = distance\n  if true \{\n    cursor/);
  assert.ok(formatting[0].newText.endsWith('const banner = "a { // literal"\n// and a } comment [\n'));
  await lsp.change(main, 5, [{ text: formatting[0].newText }]);
  assert.deepEqual(await lsp.request('formatting', main, { options: { tabSize: 2, insertSpaces: true } }), []);
  assert.equal(readFileSync(join(directory, 'main.rg'), 'utf8'), source);
  assert.equal(readFileSync(join(directory, 'palette.rg'), 'utf8'), palette);
  await lsp.close();
});

test('opens definitions from locked package snapshots and rejects a consumer rename', { timeout: 10_000 }, async t => {
  const directory = project(t);
  const cliRun = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', directory, '--json']));
  writeFileSync(join(directory, 'riffglass.package.json'), JSON.stringify({
    format: 1, name: 'palette', version: '1.0.0', license: 'MIT', entry: 'palette.rg',
  }));
  const archive = cliRun('bundle');
  writeFileSync(join(directory, 'riffglass.json'), JSON.stringify({
    format: 1, entry: 'main.rg', dependencies: { palette: archive.output },
  }));
  cliRun('deps');
  const attached = source.replace('use "palette.rg"', 'use "@palette"');
  writeFileSync(join(directory, 'main.rg'), attached);
  const uri = pathToFileURL(join(directory, 'main.rg')).href;
  const lsp = await connect(t, directory);
  await lsp.open(uri, attached);
  const lamp = position(attached, 'List<Lamp>', 5);
  const link = await lsp.request('definition', uri, { position: lamp });
  assert.equal(link.uri, pathToFileURL(join(directory, 'packages', 'objects', archive.sha256, 'sources', 'palette.rg')).href);
  assert.equal(await lsp.request('prepareRename', uri, { position: lamp }), null);
  await assert.rejects(lsp.request('rename', uri, { position: lamp, newName: 'Beacon' }), /package authoring project/);
  await lsp.close();
});

test('hover shows generic declarations whole and a field with its type parameters filled in', { timeout: 10_000 }, async t => {
  const directory = project(t);
  const generic = `record Pair<A, B>(first: A, second: B)
enum Slot<T> { Empty, Full(item: T) }
fn swap<A, B>(pair: Pair<A, B>) -> Pair<B, A> {
  return Pair(first = pair.second, second = pair.first)
}
const both = Pair(first = "a", second = 2m)
const back = swap(both)
const held: Slot<Pair<String, Length>> = Slot.Full(item = both)
const width: Length = back.first
fn alike<T: Equal>(a: T, b: T) -> Bool { return a == b }
const same = alike(both, both)
`;
  writeFileSync(join(directory, 'main.rg'), generic);
  const main = pathToFileURL(join(directory, 'main.rg')).href;
  const lsp = await connect(t, directory);
  await lsp.open(main, generic);
  const hover = async (needle, shift = 0) => (await lsp.request('hover', main, { position: position(generic, needle, shift) })).contents.value;
  assert.equal(await hover('Pair<A, B>(first'), 'record Pair<A, B>(first: A, second: B)');
  assert.equal(await hover('Slot<T>'), 'enum Slot<T> { Empty, Full(item: T) }');
  assert.equal(await hover('swap<A'), 'fn swap<A, B>(pair: Pair<A,B>) -> Pair<B,A>');
  assert.equal(await hover('both ='), 'const both: Pair<String,Length>');
  assert.equal(await hover('alike<T'), 'fn alike<T: Equal>(a: T, b: T) -> Bool');
  assert.equal(await hover('back ='), 'const back: Pair<Length,String>');
  assert.equal(await hover('held:'), 'const held: Slot<Pair<String,Length>>');
  // Inside the generic function the field is still open; on a finished value it is the filled-in type.
  assert.equal(await hover('pair.second', 5), 'field second: B');
  assert.equal(await hover('back.first', 5), 'field first: Length');
  const definition = await lsp.request('definition', main, { position: position(generic, 'back.first', 5) });
  assert.deepEqual(definition.range.start, position(generic, 'first: A'));
});
