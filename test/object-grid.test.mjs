import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Vector3 } from 'three';
import { compile } from '../src/compiler.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { makeObjectGrid, gridObjects } from '../src/object-grid.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function value(expr, decl = '') {
  const { declarations } = compile('main.rg', () => `
const rock = box(1m, 1m, 1m)
const origin = point3(0m, 0m, 0m)
${decl}
const output = ${expr}
`);
  return core.createEvaluator([...declarations]).evaluate('main.rg#output');
}

const field = `const grove: ObjectGrid = objectGrid(range(4096).map(i =>
    object3d("tree" + text(i), rock, point3((i - 2048) * 1m, 4m, 0m))), cellSize = 8m)`;

test('a grid selects exact edge pivots and keeps source order, meshes and detail choices', () => {
  const result = value('grove.near(origin, 2m)', field);
  assert.deepEqual(result.map(o => o.id), ['tree2046', 'tree2047', 'tree2048', 'tree2049', 'tree2050']);
  assert.equal(result[0].mesh, result[4].mesh);
  assert.equal(value('grove.count', field), 4096);
  assert.equal(value('grove.cellSize', field), 8);
  assert.deepEqual(value('grove.along(point3(2m, 0m, 0m), origin, 0m)', field).map(o => o.id),
    ['tree2048', 'tree2049', 'tree2050']);
  const low = value('objectGrid([object3d("rock", rock, origin).withDetail(3m, rock)]).near(origin, 0m)');
  assert.equal(low[0].mesh, low[0].detail[0].mesh);
  assert.deepEqual(value('objectGrid([]).near(origin, 1m)'), []);
});

test('sparse and dense selections agree with Three.js finite segment closest points in both directions', () => {
  let seed = 89143;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const randomPoint = () => new Vector3(random() * 1600 - 800, 0, random() * 1600 - 800);
  const points = Array.from({ length: 4096 }, randomPoint);
  const nodes = points.map(({ x, z }, i) => ({ id: 'o' + i, mesh: [{}], pose: { position: [x, 127, z] } }));
  const grid = makeObjectGrid(nodes, 20, assert.fail);
  const closest = new Vector3();
  for (let i = 0; i < 72; i++) {
    const start = randomPoint(), end = i % 3 === 0 ? start : randomPoint();
    const radius = 10 + 120 * random();
    const line = new Line3(start, end);
    const expected = nodes.filter((_, j) => points[j].distanceTo(
      start === end ? start : line.closestPointToPoint(points[j], true, closest)) <= radius);
    for (const [a, b] of [[start, end], [end, start]]) {
      let cost = 0;
      const actual = gridObjects(grid, a, b, radius, units => { cost += units; }, assert.fail);
      assert.equal(actual.length, expected.length);
      actual.forEach((node, index) => assert.equal(node, expected[index]));
      if (start === end) assert.ok(cost < 600, `small query took ${cost} units`);
      assert.ok(cost <= 2 * points.length);
    }
  }
  let cost = 0;
  assert.equal(gridObjects(grid, points[0], points[0], 10000, units => { cost += units; }, assert.fail).length, nodes.length);
  assert.equal(cost, nodes.length, 'wide queries never pay for every empty cell');
});

test('a grid rejects bad cell sizes, ambiguous pivots and out-of-domain queries', () => {
  const item = 'object3d("A", rock, origin)';
  for (const expr of [
    `objectGrid([${item}, ${item}])`, `objectGrid([${item}], 0.5m)`,
    `objectGrid([${item}.motion([poseKey(0s, origin)])])`,
    'objectGrid([group3d("B", origin)])', 'objectGrid([object3d("B", rock, origin, parent = "A")])',
    `objectGrid([${item}]).near(origin, -1m)`, `objectGrid([${item}]).along(origin, origin, 10001m)`,
  ]) assert.throws(() => value(expr), { code: 'RG308' }, expr);
  assert.throws(() => value(`objectGrid([${item}], 1s)`), /Length/);
  assert.throws(() => value('objectGrid([rock])'), /Node3D/);
  assert.throws(() => value('scene3d(grove.near(origin, 160m), perspective(point3(0m, 2m, 5m), origin))', field),
    /1–256 nodes/);
});

test('a changing corridor of repeated objects records and replays with the same IDs in every frame', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-corridor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const source = readFileSync(new URL('../docs/examples/markers.rg', import.meta.url), 'utf8');
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  const { value, evaluator } = project.game('Markers');
  const loop = core.makeAuthoredGame(value, evaluator, { tick: 8000, state: { z: -4000 } });
  assert.equal(loop.step({}).scene.view.eye[2], 3999.5);
  const { output } = build(project, project.target('Markers'));
  assert.match(readFileSync(join(root, output), 'utf8'), /function gridObjects/);
  writeFileSync(join(root, 'route.json'), JSON.stringify({ commands: [{ ticks: 120, keys: [] }] }));
  const info = capture(project, 'Markers', 'takes/run.take', undefined, 'route.json');
  assert.equal(replay(project, 'Markers', info.replay).ticks, 120);
  const take = JSON.parse(readFileSync(join(root, info.output)));
  assert.equal(take.samples.length, 121);
  for (const [tick, [view, , objects]] of take.samples.entries()) {
    assert.equal(view.eye[2], -tick * 0.5 || 0);
    const expected = [];
    // Each marker is two metres east of the track. The corridor ends
    // extend sqrt(3^2 - 2^2) metres beyond the segment down the track.
    const pad = Math.sqrt(5);
    const first = 2048 + Math.ceil((tick * 0.5 - pad) / 2);
    const last = 2048 + Math.floor((tick * 0.5 + 40 + pad) / 2);
    for (let i = first; i <= last; i++) expected.push('post' + i);
    assert.deepEqual(objects.map(o => o[0]), expected);
  }
});
