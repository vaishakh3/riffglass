// Recoverability of the exact edit action is measurable offline. This is
// a targeted regression corpus, not a distribution of agent mistakes.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const engine = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname, '../..');
const { projectService } = await import(pathToFileURL(join(engine, 'src/mcp/project-service.mjs')));
const { initializeProject } = await import(pathToFileURL(join(engine, 'src/templates.mjs')));
const root = mkdtempSync(join(tmpdir(), 'riffglass-repairs-'));
const samples = {
  import: 'import "palette.rg"\nexport Tile to "tile.glb"',
  include: 'include "palette.rg"\nexport Tile to "tile.glb"',
  exportCall: 'const Tile = box(1m,1m,1m)\nexport Tile() to "model.glb"',
  radius: 'const Button = sphere(raduis = 0.2m)',
  hex: 'const Button = sphere(0.2m).paint(hxe = "#112233")',
  atPose: 'const K = poseKey(3s, yaw = 90deg)',
  atObject: 'const Leaf = object3d("leaf", sphere(1m))',
  atGroup: 'const Group = group3d("root")',
  fps: 'video V { sequence [card("A","B",2s)] }\nexport V to "v.mp4" at 30',
  unit: 'const Crate = box(1m,1m,1)',
  spelling: 'const V = spheer(0.5m)',
  missing: 'const Base = box(1m,2m)',
  ambiguous: 'fn f(cat: Int, cot: Int) -> Int { return cat + cot }\nconst x = f(cut = 1)',
  wrongUnit: 'const A = poseKey(1s, 2deg)',
  needsMesh: 'const V = merge()',
};
try {
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'palette.rg'), 'pub const Tile = box(1m,1m,1m)\n');
  const project = projectService(root);
  const rows = Object.entries(samples).map(([name, text]) => {
    const path = 'main.rg';
    const { diagnostic, fixes } = project.fixes({ path, text });
    assert.ok(diagnostic?.code, name);
    const good = fixes.filter(fix => {
      const lines = text.split('\n');
      const before = lines[fix.line - 1];
      lines[fix.line - 1] = before.slice(0, fix.column - 1) + fix.replacement + before.slice(fix.column - 1 + fix.length);
      return !project.fixes({ path, text: lines.join('\n') }).diagnostic;
    });
    return { name, code: diagnostic.code, context: Boolean(diagnostic.context),
      compilingFixes: good.map(f => f.title) };
  });
  assert.ok(rows.slice(-3).every(r => !r.compilingFixes.length));
  console.log(JSON.stringify({ count: rows.length, oneStep: rows.filter(r => r.compilingFixes.length).length, rows }, null, 2));
} finally { rmSync(root, { recursive: true, force: true }); }
