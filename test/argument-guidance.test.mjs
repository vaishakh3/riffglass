import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkSource } from '../src/api.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { compactReference } from '../src/reference.mjs';
import { initializeProject } from '../src/templates.mjs';

const path = 'main.rg';
function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-argument-guide-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'asset');
  return { root, service: projectService(root) };
}

test('RG101 preserves the offending token and explains the distinction between declarations and calls', () => {
  const [problem] = checkSource('const base = box(width:Length = 1.5m, height:Length = 0.8m, depth:Length = 0.1m).paint("#172c4d")');
  assert.deepEqual([problem.code, problem.message, problem.location.line, problem.location.column, problem.location.length],
    ['RG101', 'Expected ), found ":".', 1, 23, 1]);
  assert.deepEqual([problem.context.kind, problem.context.parameter, problem.context.actual, problem.context.expected],
    ['argument-label', 'width', ':', '=']);
  assert.match(problem.notes[0], /name = value.*name: Type/);
  assert.equal(problem.context.suggestion, problem.notes[0]);
  const [local] = checkSource('fn f() -> Mesh {\n    const tealCylinder = cylinder(0.5m, 1m, 24)\n    return tealCylinder\n}');
  assert.deepEqual([local.code, local.message, local.location.line, local.location.column, local.location.length],
    ['RG101', 'Unknown statement const.', 2, 5, 5]);
  assert.match(local.context.suggestion, /let.*const/);
  const [unrelated] = checkSource('const x = (width: 1m)');
  assert.equal(unrelated.context.kind, 'syntax');
  for (const query of ['named arguments', 'arguments', 'parameters']) {
    const { guide } = compactReference(query);
    assert.ok(Buffer.byteLength(guide) < 512);
    assert.deepEqual(checkSource(guide), []);
  }
});

test('one checked edit handles direct labels in a call and preserves every unrelated source byte', t => {
  const { service, root } = project(t);
  const before = readFileSync(join(root, path));
  const cases = [
    ['const base = box(width:1.5m, height:2m, depth:0.5m).at(0m, 0m, 0m).paint("#172c4d")',
      'const base = box(width = 1.5m, height = 2m, depth = 0.5m).at(0m, 0m, 0m).paint("#172c4d")'],
    ['const M = box(1m, height : 2m, depth :0.5m)', 'const M = box(1m, height = 2m, depth = 0.5m)'],
    ['const M = sphere(0.2m).paint(hex:"#2362ab")', 'const M = sphere(0.2m).paint(hex = "#2362ab")'],
    ['fn box(cat: String, kitten: String) -> String { return cat + kitten }\nconst names = box(cat:"🪑, x:y)", kitten: "🔴")',
      'fn box(cat: String, kitten: String) -> String { return cat + kitten }\nconst names = box(cat = "🪑, x:y)", kitten = "🔴")'],
    ['const A = object3d("🌿", mesh:merge([sphere(0.2m), box(1m, 1m, 1m)]), at:point3(0m, 0m, 0m))',
      'const A = object3d("🌿", mesh = merge([sphere(0.2m), box(1m, 1m, 1m)]), at = point3(0m, 0m, 0m))'],
    ['fn f() -> Mesh { const tile: Mesh = sphere(1m) return tile }', 'fn f() -> Mesh { let tile: Mesh = sphere(1m) return tile }'],
  ];
  const annotate = source => '// unchanged 🌿\r\n' + source.replaceAll('\n', '\r\n') + ' // other:words\r\n';
  for (const [source, expected] of cases) {
    const text = annotate(source);
    const { fixes, diagnostic } = service.fixes({ path, text });
    assert.equal(diagnostic.code, 'RG101', source);
    assert.equal(fixes.length, 1, JSON.stringify({ source, diagnostic, fixes }));
    const [fix] = fixes;
    assert.deepEqual([fix.path, fix.intent, fix.remaining], [path, 'syntax', undefined]);
    const lines = text.split('\n');
    const row = lines[fix.line - 1];
    lines[fix.line - 1] = row.slice(0, fix.column - 1) + fix.replacement + row.slice(fix.column - 1 + fix.length);
    const result = lines.join('\n');
    assert.equal(result, annotate(expected));
    assert.equal(service.edit({ path, text: result, expectedSha256: service.source(path).sha256 }).applied, false);
  }
  assert.deepEqual(readFileSync(join(root, path)), before);
});

test('ambiguous, typed, partial or noncompiling edits remain guidance only', t => {
  const { root, service } = project(t);
  writeFileSync(join(root, 'parts.rg'), 'pub const Tile = box(width: 1m, height: 2m, depth: 1m)\n');
  for (const text of [
    'const A = sphere(radius:Length = 1m)', 'const A = sphere(radius:Time = 1m)',
    'const A = box(width:1m, height: Length = 2m, depth:1m)',
    'const A = sphere(radius:2s)', 'const A = sphere(raduis:1m)', 'const A = sphere(radius:1m, radius:2m)',
    'const A = box(width:1m, 2m, 3m)', 'const A = box(width:1m, height:2m)',
    'const A = sphere(radius:1m', 'const A = box(width:1m,\nheight:2m, depth:3m)',
    'const A = sphere(radius:1m)' + ' '.repeat(2048), 'const A = sphere(radius:1m)\nconst B = missing',
    'const A = object3d("leaf", mesh:sphere(radius:1m), at:point3(0m, 0m, 0m))',
    'fn f() -> Mesh { const tile: Time = sphere(1m) return tile }',
    'use "parts.rg"\nconst B = missing',
  ]) {
    const result = service.fixes({ path, text });
    assert.equal(result.diagnostic?.code, 'RG101', text.slice(0, 80));
    assert.match(result.diagnostic.context.suggestion, /name = value|let/);
    assert.deepEqual(result.fixes, [], text.slice(0, 80));
  }
});
