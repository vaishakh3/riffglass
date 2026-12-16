import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkSource, openProject } from '../src/api.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { core } from '../src/project.mjs';
import { argumentFix } from '../src/quick-fixes.mjs';
import { initializeProject } from '../src/templates.mjs';
import { connect } from './fixtures/lsp-client.mjs';

const mark = 'const mark = object3d("mark", sphere(0.4m))';
const origin = ', at = point3(0m, 0m, 0m)';
const local = 'fn place(point3: Int, berth: Point3) -> Node3D { return group3d("dock") }';

test('a missing Point3 never calls a hidden constructor, even for methods or other parameter names', () => {
  for (const [text, name] of [
    [local, 'at'],
    ['fn place() -> Node3D { let point3 = 2 return group3d("dock") }', 'at'],
    ['const cue = poseKey(1s)\nconst point3 = 42', 'at'],
    ['fn place(view: View3D, point3: Bool) -> ScreenPoint { return view.project() }', 'at'],
    ['const point3 = 0\nconst view = perspective()', 'eye'],
    ['const point3 = 0\nfn echo(p: Point3) -> Point3 { return p }\nconst p = echo()', 'p'],
    ['const point3 = 0\nrecord Site(centre: Point3)\nconst site = Site()', 'centre'],
  ]) {
    const [d] = checkSource(text);
    assert.deepEqual([d.code, d.context?.parameter, d.context?.shadowed], ['RG206', name, 'point3'], text);
    assert.match(d.context.suggestion, /point3 is shadowed/);
    assert.doesNotMatch(d.notes.join(' '), /point3\(/);
    assert.equal(argumentFix(d, text), null);
  }
  assert.match(checkSource(local)[0].context.suggestion, /berth has type Point3/);
  assert.doesNotMatch(checkSource(local.replace('berth:', 'spare: Point3, berth:'))[0].context.suggestion, /berth|spare/);
  const later = 'fn place() -> Node3D { let item = group3d("dock") let point3 = 1 return item }';
  assert.equal(argumentFix(checkSource(later)[0], later).replacement, origin);
  const length = 'const point3 = 0\nconst ball = sphere()';
  assert.equal(argumentFix(checkSource(length)[0], length).replacement, 'radius = 1m');
});

test('a project function can accept the proposed coordinates but put the object elsewhere', () => {
  const main = 'use "pier.rg"\nfn point3(x: Length, y: Length, z: Length) -> Point3 { return berth }\n' + mark;
  const files = { 'main.rg': main.slice(0, -1) + origin + ')', 'pier.rg': 'pub const berth = point3(2m, 3m, 4m)' };
  const program = compile('main.rg', file => files[file]);
  const id = 'main.rg#mark';
  assert.deepEqual(core.createEvaluator([...reachable(program, id)]).evaluate(id).pose.position, [2, 3, 4]);
  files['main.rg'] = main;
  assert.throws(() => compile('main.rg', file => files[file]), error => {
    assert.equal(error.context.shadowed, 'point3');
    assert.equal(argumentFix(error, main), null);
    return true;
  });
});

test('SDK, draft fixes and live editor honor the call site including unsaved public imports', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-origin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeProject(dir, 'asset');
  const path = 'main.rg', main = join(dir, path), lib = join(dir, 'lib.rg');
  const uri = pathToFileURL(main).href, imported = pathToFileURL(lib).href;
  const text = 'use "lib.rg"\n' + mark;
  const pub = 'pub const point3 = 1', hidden = 'const point3 = 1';
  writeFileSync(main, text);
  writeFileSync(lib, pub);
  writeFileSync(join(dir, 'other.rg'), pub);
  const service = projectService(dir);
  const { diagnostic, fixes } = service.fixes({ path, text });
  assert.equal(diagnostic.context.shadowed, 'point3');
  assert.deepEqual(fixes, []);
  assert.throws(() => openProject(dir), error => {
    assert.deepEqual(error.toJSON(), diagnostic);
    return true;
  });
  const ambiguous = service.fixes({ path, text: 'use "other.rg"\n' + text });
  assert.equal(ambiguous.diagnostic.context.shadowed, 'point3');
  assert.deepEqual(ambiguous.fixes, []);

  writeFileSync(lib, hidden);
  const [fix] = service.fixes({ path, text }).fixes;
  assert.deepEqual([fix.replacement, fix.intent, fix.remaining], [origin, 'review', undefined]);
  const lsp = await connect(t, dir);
  const actions = d => lsp.request('codeAction', uri, { range: d.range, context: { diagnostics: [d] } });
  await lsp.open(uri, text);
  const [first] = await lsp.diagnostics(uri, 1);
  assert.equal((await actions(first))[0].edit.documentChanges[0].edits[0].newText, origin);
  await lsp.open(imported, pub);
  // A request carrying the previous diagnostic must still consult the current imports.
  assert.deepEqual(await actions(first), []);
  await lsp.change(uri, 2, [{ text }]);
  const [second] = await lsp.diagnostics(uri, 2);
  assert.deepEqual(second.data, diagnostic.context);
  assert.deepEqual(await actions(second), []);
  await lsp.change(uri, 3, [{ text: local }]);
  const [third] = await lsp.diagnostics(uri, 3);
  assert.deepEqual(third.data, checkSource(local)[0].context);
  assert.deepEqual(await actions(third), []);
  await lsp.close();
  assert.equal(readFileSync(main, 'utf8'), text);
  assert.equal(readFileSync(lib, 'utf8'), hidden);
});
