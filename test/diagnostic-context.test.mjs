import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkSource } from '../src/api.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { initializeProject } from '../src/templates.mjs';

test('the failing parameter and innermost signature survive JSON without touching a user definition', () => {
  const [mixed] = checkSource('const cue = poseKey(0s, 10deg)');
  assert.equal(mixed.code, 'RG204');
  assert.deepEqual([mixed.context.call, mixed.context.reference, mixed.context.parameter, mixed.context.actual, mixed.context.expected],
    ['poseKey', 'poseKey', 'at', 'Angle', 'Point3']);
  const [nested] = checkSource('const image = object3d("ball", sphere(1), point3(0m,0m,0m))');
  assert.equal(nested.context.call, 'sphere');
  assert.equal(nested.context.expected, 'Length');
  assert.match(nested.context.suggestion, /1m/);
  const [method] = checkSource('const a = box(1m,1m,1m).paint(hxe = "#a0b1c2")');
  assert.equal(method.context.reference, 'Mesh.paint');
  assert.equal(method.context.kind, 'unknown-argument');
  assert.equal(method.context.actual, 'hxe');
  assert.equal(method.location.length, 3);
  const [own] = checkSource('fn box(key: String) -> String { return key }\nconst a = box(5)');
  assert.equal(own.context.reference, undefined);
  assert.equal(own.context.signature, 'box(key: String)');
  assert.equal(own.context.parameter, 'key');
  const [order] = checkSource('const c = sphere(radius = 1m, 8)');
  assert.equal(order.context.kind, 'order');
  const [syntax] = checkSource('const c = sphere(1m');
  assert.equal(syntax.code, 'RG101');
  assert.equal(syntax.context.actual, '<end of file>');
});

test('checked token repairs preserve unrelated bytes and distinguish choices from syntax', t => {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-context-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  initializeProject(dir, 'stage');
  writeFileSync(join(dir, 'parts.rg'), 'pub const Block = box(1m,1m,1m)\n');
  const service = projectService(dir);
  const path = 'main.rg';
  const before = readFileSync(join(dir, path));
  const cases = [
    ['import "parts.rg"\nexport Block to "tile.glb"', 'use', 'syntax'],
    ['include "parts.rg"\nexport Block to "tile.glb"', 'use', 'syntax'],
    ['const Block = box(1m,1m,1m)\nexport Block() to "tile.glb"', '', 'syntax'],
    ['const Mark = sphere(raduis = 0.6m)', 'radius', 'spelling'],
    ['const X = object3d("x", sphere(1m))', ', at = point3(0m, 0m, 0m)', 'review'],
    ['const cue = poseKey(1s, yaw = 90deg)', ', at = point3(0m, 0m, 0m)', 'review'],
    ['const X = group3d("row")', ', at = point3(0m, 0m, 0m)', 'review'],
    ['video V { sequence [card("a","b",2s)] }\nexport V to "v.mp4" at 30', 'fps', 'review'],
  ];
  for (const [source, replacement, intent] of cases) {
    const text = '// untouched 🪑\r\n' + source.replaceAll('\n', '\r\n') + ' // retain\r\n';
    const { fixes, diagnostic } = service.fixes({ path, text });
    assert.equal(fixes.length, 1, JSON.stringify({ source, fixes, diagnostic }));
    const [fix] = fixes;
    assert.deepEqual([fix.replacement, fix.intent, fix.remaining], [replacement, intent, undefined], source);
    const lines = text.split('\n');
    const line = lines[fix.line - 1];
    lines[fix.line - 1] = line.slice(0, fix.column - 1) + replacement + line.slice(fix.column - 1 + fix.length);
    assert.equal(service.edit({ path, text: lines.join('\n'), expectedSha256: service.source(path).sha256 }).applied, false);
  }
  for (const text of [
    'const x = poseKey(1s, 2deg)', 'const x = sphere(color = "#ffeebb")',
    'fn f(cat: Int, cot: Int) -> Int { return cat + cot }\nconst number = f(cut = 1)',
    'const M = sphere(1m)\nexport M(2m) to "m.glb"',
  ]) assert.deepEqual(service.fixes({ path, text }).fixes, [], text);
  assert.deepEqual(readFileSync(join(dir, path)), before);
});
