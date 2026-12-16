import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { projectService } from '../src/mcp/project-service.mjs';
import { pngPixels } from '../src/png-input.mjs';
import { hash } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { inspectionInput } from '../src/workspace-input.mjs';

// The shield in benchmarks/detail-orbit hides both pieces on the front.
const source = `
const studs = merge([
    box(0.14m, 0.17m, 0.04m).at(-0.17m, 0m, 0m),
    box(0.10m, 0.21m, 0.04m).at(0.14m, 0.03m, 0m)
]).namedPart("pair/stud")
const screen = box(1.1m, 0.7m, 0.04m).at(0m, 0m, 0.12m).namedPart("shield")
const Model = merge([studs, screen])
export Model to "model.glb"
`;
const part = 'pair/stud';
const options = { views: ['front', 'back'], size: '144x96' };

function fixture(t, text = source) {
  const root = mkdtempSync(join(tmpdir(), 'mesh-focus-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), text);
  return root;
}

test('mesh part checks name an occluding sibling without moving the camera or hiding geometry', t => {
  const project = openProject(fixture(t));
  const contacts = [part, 'shield'];
  const ordinary = project.inspect('Model', { ...options, contacts });
  const { report, png } = project.inspect('Model', { ...options, contacts, part });
  assert.equal(report.part, part);
  assert.deepEqual(report.contacts, ordinary.report.contacts);
  assert.deepEqual(report.unsampledParts, []);
  assert.equal(report.flagged, 1);
  const [front, back] = report.tiles;
  assert.deepEqual(front.flags, ['blocked']);
  assert.ok(front.subject.potential >= 4);
  assert.equal(front.subject.visible, 0);
  assert.deepEqual(front.subject.blockers, [{ object: 'model', part: 'shield', count: front.subject.potential }]);
  assert.deepEqual(back.flags, []);
  assert.equal(back.subject.visibility, 1);
  // Label bands can change color. Every unlabelled picture stays identical.
  const before = pngPixels(ordinary.png, report.width, report.height);
  const after = pngPixels(png, report.width, report.height);
  for (const [i, tile] of report.tiles.entries()) {
    assert.equal(tile.coverage, ordinary.report.tiles[i].coverage);
    assert.deepEqual(tile.partIndices, ordinary.report.tiles[i].partIndices);
    assert.equal(ordinary.report.tiles[i].subject, undefined);
    for (let y = tile.y; y < tile.y + report.tile.height; y++) {
      const start = 4 * (y * report.width + tile.x), end = start + report.tile.width * 4;
      assert.deepEqual(after.subarray(start, end), before.subarray(start, end));
    }
  }
  const missing = project.inspect('Model', { ...options, part: 'pair' }).report;
  assert.ok(missing.tiles.every(tile => tile.flags.includes('missing-part') && !tile.subject && tile.coverage > 0));
  for (const invalid of [{ part: '#1' }, { part: 'pair//stud' }, { part, subject: 'model' }, { part, margin: 0 }]) {
    assert.throws(() => project.inspect('Model', invalid), { code: 'RG405' });
  }
});

test('a tiny named detail beyond the label limit still reports sparse visibility', t => {
  const boxes = Array.from({ length: 128 }, (_, i) =>
    `box(0.05m, 1m, 0.1m).at(${i / 20}m, 0m, 0m).namedPart("body${i}")`);
  boxes.push('box(0.001m, 0.001m, 0.001m).at(3.175m, 0m, 0.1m).namedPart("dot")');
  boxes.push('box(6.4m, 1m, 0.01m).at(3.175m, 0m, -0.08m).namedPart("panel")');
  const root = fixture(t, `const Model = merge([${boxes.join(', ')}])\nexport Model to "dot.glb"\n`);
  const project = openProject(root);
  const { report } = project.inspect('Model', { views: ['front'], size: '64x64', part: 'dot' });
  assert.equal(report.partsTotal, 130);
  assert.equal(report.parts.includes('dot'), false);
  const [tile] = report.tiles;
  assert.deepEqual(tile.flags, ['sparse']);
  assert.equal(tile.subject.visible, 1);
  assert.equal(tile.subject.visibility, null);
  const [panel] = project.inspect('Model', { views: ['front'], size: '64x64', part: 'panel' }).report.tiles;
  assert.deepEqual(panel.flags, ['blocked']);
  assert.equal(panel.subject.blockers.length, 8);
  assert.ok(panel.subject.blockersTotal > 8);
});

test('MCP checks the same part on a guarded draft and a saved mesh', t => {
  const root = fixture(t), service = projectService(root);
  const input = inspectionInput.parse({ target: 'Model', ...options, part });
  const saved = service.inspection(input);
  assert.deepEqual(saved.report, openProject(root).inspect('Model', { ...options, part }).report);
  const draft = { path: 'main.rg', mode: 'replace', declaration: 'screen',
    expectedSha256: hash(source), find: '0.12m', text: '-0.12m' };
  const revised = service.inspection(inspectionInput.parse({ ...input, draft }));
  assert.equal(revised.report.draft.applied, false);
  assert.deepEqual(revised.report.tiles.map(t => t.flags), [[], ['blocked']]);
  assert.throws(() => service.inspection({ ...input, fingerprint: revised.report.fingerprint }), { code: 'RG426' });
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), source);
  assert.ok(!existsSync(join(root, 'build')));
});

test('CLI mesh inspection accepts a slash key and identifies the blocker in plain text', t => {
  const root = fixture(t);
  const cli = resolve(import.meta.dirname, '../bin/riffglass.mjs');
  const run = (...args) => spawnSync(process.execPath, [cli, 'inspect', 'Model', '--project', root,
    '--size', options.size, '--views', options.views.join(','), '--part', part, ...args], { encoding: 'utf8' });
  const result = run('--json');
  assert.equal(result.status, 0, result.stderr);
  const { output, ...report } = JSON.parse(result.stdout);
  const sdk = openProject(root).inspect('Model', { ...options, part });
  assert.deepEqual(report, sdk.report);
  assert.deepEqual(readFileSync(join(root, output)), sdk.png);
  assert.match(run().stdout, /pair\/stud · front · blocked .*behind shield/);
});
