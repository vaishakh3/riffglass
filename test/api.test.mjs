import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createHash } from 'node:crypto';
import * as api from 'riffglass';
import { projectService } from '../src/mcp/project-service.mjs';
import { initializeProject } from '../src/templates.mjs';

const exporter = fileURLToPath(new URL('../docs/examples/tools/to-obj.mjs', import.meta.url));

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-api-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  return root;
}

test('the package exports only its supported interface', () => {
  assert.deepEqual(Object.keys(api).sort(), ['Diagnostic', 'checkSource', 'formatSource', 'language', 'openProject', 'version']);
  assert.equal(api.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
  assert.throws(() => import.meta.resolve('riffglass/src/core.mjs'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
});

test('opens a project, lists its targets, and hands over a model as triangles grouped by surface', t => {
  const root = project(t);
  const opened = api.openProject(root);
  assert.equal(opened.name, 'Footbridge');
  assert.deepEqual(opened.targets().map(({ name, kind }) => [name, kind]), [['CreekCrossing', 'model'], ['CanalCrossing', 'model']]);
  const mesh = opened.mesh('CreekCrossing');
  assert.equal(mesh.positions.length, mesh.normals.length);
  assert.deepEqual(mesh.bounds.min.map(value => Math.round(value * 1000) / 1000), [-1, -0.1, -2.5]);
  assert.deepEqual(mesh.groups.map(group => group.part), ['deck', 'west/rail', 'west/posts', 'east/rail', 'east/posts']);
  for (const group of mesh.groups) {
    assert.match(group.color, /^#[\da-f]{6}$/);
    assert.equal(group.indices.length % 3, 0);
    assert.ok(group.indices.every(index => index < mesh.positions.length / 3));
  }
  assert.equal(opened.build('CreekCrossing').output, 'build/assets/creek-crossing.glb');
  assert.throws(() => opened.mesh('Nowhere'), error => error instanceof api.Diagnostic && error.code === 'RG404');
  writeFileSync(join(root, 'main.rg'), 'const A = box(1m, 1m)\nexport A to "a.glb"\n');
  assert.throws(() => api.openProject(root), error => error instanceof api.Diagnostic && error.code === 'RG206');
});

test('checks and formats one module without a project', () => {
  assert.deepEqual(api.checkSource('const A = box(1m, 1m, 1m)\n'), []);
  const [problem] = api.checkSource('const A = box(1m, 1m)\n');
  assert.equal(problem.code, 'RG206');
  assert.deepEqual(problem.location, { file: 'main.rg', line: 1, column: 11, length: 3 });
  assert.equal(api.checkSource('use "parts.rg"\n')[0].code, 'RG402');
  assert.equal(api.formatSource('const   A = box(1m,1m,1m)'), 'const A = box(1m, 1m, 1m)\n');
});

test('the example OBJ exporter writes a model another tool can read back face for face', t => {
  const root = project(t);
  const output = join(root, 'bridge.obj');
  execFileSync(process.execPath, [exporter, root, 'CreekCrossing', output]);
  const obj = readFileSync(output, 'utf8').split('\n');
  const mesh = api.openProject(root).mesh('CreekCrossing');
  const points = obj.filter(line => line.startsWith('v ')).map(line => line.split(' ').slice(1).map(Number));
  const faces = obj.filter(line => line.startsWith('f ')).map(line => line.split(' ').slice(1).map(corner => Number(corner.split('/')[0]) - 1));
  assert.equal(points.length, mesh.positions.length / 3);
  assert.equal(faces.length, mesh.groups.reduce((sum, group) => sum + group.indices.length / 3, 0));
  assert.deepEqual(faces[0].map(index => points[index]), [0, 1, 2].map(corner => [...mesh.positions.subarray(mesh.groups[0].indices[corner] * 3, mesh.groups[0].indices[corner] * 3 + 3)]));
  assert.match(readFileSync(join(root, 'bridge.mtl'), 'utf8'), /^newmtl surface0\nKd 0\.3020 0\.6627 0\.5529\n/);
  assert.ok(obj.includes('g west/posts'));
});

test('hands over a film\'s timing and the frames the MCP preview draws', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-api-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const film = api.openProject(root).film('KineticSignal');
  assert.deepEqual([film.frames, film.fps, film.seconds], [150, 30, 5]);
  const { width, height, pixels } = film.frame(40, 64, 36);
  assert.equal(pixels.length, width * height * 4);
  assert.ok(new Set(pixels).size > 8, 'the frame is not one flat color');
  const preview = projectService(root).frame('KineticSignal', 40, 64, 36);
  assert.equal(createHash('sha256').update(film.framePng(40, 64, 36)).digest('hex'), preview.meta.sha256);
  for (const bad of [[150, 64, 36], [-1, 64, 36], [0.5, 64, 36], [0, 0, 36], [0, 64, 9000]]) {
    assert.throws(() => film.frame(...bad), error => error.code === 'RG405', String(bad));
  }
  assert.throws(() => api.openProject(root).film('DockingBay'), error => error.code === 'RG404');
});
