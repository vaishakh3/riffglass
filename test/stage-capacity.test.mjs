import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { capture, replay } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

test('a stage shares detailed architecture across placements and its game recording', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-court-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const source = readFileSync(new URL('../docs/examples/court.rg', import.meta.url), 'utf8');
  writeFileSync(join(root, 'main.rg'), source + `
record Walk(steps: Int)
system walk(state: Walk, keys: WorldInput) -> Walk { return Walk(state.steps + 1) }
fn draw(state: Walk) -> Scene3D { return courtyard() }
game Court { initial = Walk(0) step = walk draw = draw tickRate = 12 }
export Court to "game.html"
input visit = takeFile("takes/court.take")
video Return { sequence [visit.window(0s, 200ms)] }
export Return to "visit.mp4" at 30fps
`);
  writeFileSync(join(root, 'visit.json'), JSON.stringify({ commands: [{ ticks: 4, keys: [] }] }));
  const project = loadProject(root);
  const frame = core.timeline(project.plan(project.target('SaffronCourt')).value).sample(core.zero);
  const meshes = frame.objects.map(object => object.mesh);
  assert.equal(meshes.length, 233);
  assert.equal(new Set(meshes).size, 6);
  assert.ok(meshes.reduce((n, mesh) => n + mesh.length, 0) > 4500);
  const result = capture(project, 'Court', 'takes/court.take', undefined, 'visit.json');
  assert.equal(replay(project, 'Court', result.replay).ticks, 4);
  const take = JSON.parse(readFileSync(join(root, 'takes/court.take')));
  assert.equal(take.scene.assets.length, 6);
  const loaded = loadProject(root);
  const again = core.timeline(loaded.plan(loaded.target('Return')).value).sample(core.zero);
  assert.equal(again.objects.length, 233);
  assert.equal(new Set(again.objects.map(object => object.mesh)).size, 6);
  const changed = structuredClone(take);
  changed.scene.assets[0] = Array(128).fill(changed.scene.assets[0][0]);
  for (const object of changed.samples[0][2]) object[1] = 0;
  assert.throws(() => validateTake(changed, 'changed.take'), { code: 'RG305', message: /mesh budget/ });
});

test('extra placed parts are limited by distinct meshes, expanded parts and triangle work', () => {
  const boxes = Array(64).fill({ kind: 'box' });
  assert.ok(core.validSceneMeshes(Array(256).fill(boxes)));
  assert.ok(!core.validSceneMeshes(Array(256).fill([...boxes, ...boxes])));
  assert.ok(!core.validSceneMeshes(Array.from({ length: 17 }, () => boxes.slice())));
  const dense = Array(64).fill({ kind: 'solid', polygons: Array(129).fill([0, 1, 2, 3]) });
  assert.ok(!core.validSceneMeshes(Array(256).fill(dense)));
  assert.ok(core.validSceneMeshes(Array(128).fill(dense)));
});
