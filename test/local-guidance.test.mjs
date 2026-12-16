import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkSource } from '../src/api.mjs';
import { compile } from '../src/compiler.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { initializeProject } from '../src/templates.mjs';
import { connect } from './fixtures/lsp-client.mjs';
import { controls } from './fixtures/local-guidance.mjs';

test('syntax and type advice uses bounded operands and only unique visible typed names', () => {
  for (const [name, source, code, expected] of controls) {
    const [d] = checkSource(source);
    assert.equal(d?.code, code, name);
    if (!expected) assert.equal(d.context?.suggestion, undefined, name);
    else {
      assert.match(d.context?.suggestion ?? '', expected, name);
      assert.equal(d.notes.at(-1), d.context.suggestion);
    }
  }
});

test('no partial numeric fragments, literal string echoes, invented IDs or unbounded suggestions', () => {
  const long = 'a'.repeat(1800);
  for (const [code, avoid] of [
    ['box(width:0.1m + 1m, height:1m, depth:0.3m)', /0\.1m/],
    ['box(width:1m, height:2m, width:3m)', /width =/],
    ['box(width:2m, height:fn(1m), depth:1m)', /width =/],
    ['box(width:1m,', /width =/],
    ['box(width:"private", height:1m, depth:2m)', /private/],
    ['box(' + long + ':1m)', /aaaaaaa/],
  ]) {
    const [d] = checkSource('const base = ' + code);
    assert.equal(d.code, 'RG101');
    assert.doesNotMatch(d.notes[0], avoid);
    assert.ok(d.notes[0].length <= 128);
  }
  const [d] = checkSource('const mark = sphere(1m)\nconst ruby = "#ffee22"\nconst token: Node3D = mark');
  assert.match(d.notes[0], /unique.*mark.*Point3/);
  assert.doesNotMatch(d.notes[0], /ruby|ffee22|\bat\b|id, mesh/);
});

test('visibility agrees with local shadowing and public imports without evaluating invalid declarations', () => {
  const point = 'const seat = point3(0m, 1m, 0m)';
  const needs = 'const A = object3d("a", sphere(1m), at)';
  function note(text, other, third) {
    const files = { 'main.rg': text, 'seat.rg': other, 'second.rg': third };
    let diagnostic;
    try { compile('main.rg', file => files[file]); } catch (e) { diagnostic = e; }
    assert.equal(diagnostic.code, 'RG205');
    return diagnostic.context?.suggestion;
  }
  const start = 'use "seat.rg"\n';
  assert.match(note(start + needs, 'pub ' + point), /seat.*Point3/);
  assert.equal(note(start + needs, point), undefined);
  assert.equal(note(start + 'const seat = true\n' + needs, 'pub ' + point), undefined);
  assert.equal(note(start + 'use "second.rg"\n' + needs, 'pub ' + point, 'pub ' + point), undefined);
  assert.equal(note(needs + '\nconst bad: Point3 = bad'), undefined);
  assert.equal(note(point + '\n' + needs + '\nconst bad = bad'), undefined);
  assert.equal(note(point + '\n' + needs + '\nconst spare = point3(1m, 1m, 1m)'), undefined);
  assert.equal(note('const start = locate()\nfn locate() -> Point3 { return at }'), undefined);
  assert.equal(note('const start = locate()\nfn locate() -> Point3 { return resolve() }\nfn resolve() -> Point3 { return at }'), undefined);
  assert.match(note(point + '\n' + needs + '\nconst shape = sphere(0.1m)'), /seat.*Point3/);
  assert.equal(note(point + '\n' + needs + '\nconst shape = cone(0.1m)\nfn cone(r: Length) -> Point3 { return seat }'), undefined);
  for (const [name, call] of [
    ['merge', 'const a: Mesh = [sphere(1m)]'],
    ['object3d', 'const n: Node3D = sphere(1m)'],
    ['point3', 'const a: Point3 = sphere(1m)'],
  ]) {
    const [d] = checkSource('const ' + name + ' = 42\n' + call);
    assert.match(d.context.suggestion, /shadowed/);
    assert.doesNotMatch(d.context.suggestion, /\(/);
  }
});

test('MCP draft checks and LSP overlays expose matching notes and leave the project untouched', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'riffglass-local-notes-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  initializeProject(folder, 'asset');
  const path = 'main.rg', file = join(folder, path), uri = pathToFileURL(file).href;
  const original = readFileSync(file);
  const service = projectService(folder), lsp = await connect(t, folder);
  let version = 0;
  for (const item of ['typed','node','inferred','multiple']) {
    const text = '// 🪶\r\n' + controls.find(([id]) => id === item)[1].replaceAll('\n', '\r\n');
    const [d] = checkSource(text);
    const result = service.fixes({ path, text });
    assert.deepEqual(result.diagnostic, d);
    assert.deepEqual(result.fixes, []);
    if (++version === 1) await lsp.open(uri, text);
    else await lsp.change(uri, version, [{ text }]);
    const [published] = await lsp.diagnostics(uri, version);
    assert.deepEqual(published.data, d.context);
    assert.equal(published.message, [d.message, ...d.notes].join('\n'));
    assert.deepEqual(published.range.start, { line: d.location.line-1, character: d.location.column-1 });
    assert.deepEqual(await lsp.request('codeAction', uri,
      { range: published.range, context: { diagnostics: [published] } }), []);
  }
  assert.deepEqual(readFileSync(file), original);
});
