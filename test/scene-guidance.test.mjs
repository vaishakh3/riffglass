import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { projectService } from '../src/mcp/project-service.mjs';
import { compactReference } from '../src/reference.mjs';
import { core, loadProject } from '../src/project.mjs';

const root = fileURLToPath(new URL('../templates/asset/', import.meta.url));
const base = `const Model = box(1m, 1m, 1m)
const hub = point3(0m, 0m, 0m)
const camera = perspective(point3(0m, 1m, 3m), hub)
const piece = object3d("panel", Model, hub)
const set = scene3d([piece], camera)
const supports = [Model]
`;

test('explain the actual scene type mismatch without choosing an ID, position or duration', () => {
  const project = projectService(root);
  for (const [code, expected, actual, hint] of [
    ['const film = scene3d([Model], perspective(point3(0m, 0.8m, 3m), Model, 32deg))', 'Node3D', 'Mesh', /object3d.*unique.*Point3/],
    ['const room = scene3d(supports, camera)', 'List<Node3D>', 'List<Mesh>', /object3d/],
    ['const room = scene3d(Model, camera)', 'List<Node3D>', 'Mesh', /object3d/],
    ['const seat = merge([Model, supports])', 'Mesh', 'List<Mesh>', /merge/],
    ['const lens = perspective(hub, Model, 32deg)', 'Point3', 'Mesh', /point3/],
    ['const lens = perspective(hub, piece)', 'Point3', 'Node3D', /point3/],
    ['video Film { sequence [set] }', 'Clip', 'Scene3D', /sceneShot/],
    ['video Film { sequence [Model] }', 'Clip', 'Mesh', /turntable/],
  ]) {
    const { diagnostic, fixes } = project.fixes({ path: 'main.rg', text: base + code });
    assert.deepEqual([diagnostic.code, diagnostic.context.expected, diagnostic.context.actual], ['RG204', expected, actual]);
    assert.match(diagnostic.context.suggestion, hint);
    assert.equal(diagnostic.notes.at(-1), diagnostic.context.suggestion);
    assert.deepEqual(fixes, []);
  }
  const other = project.fixes({ path: 'main.rg', text: base + 'const cue = poseKey(0s, 20deg)' });
  assert.equal(other.diagnostic.context.suggestion, undefined);
  assert.deepEqual(other.fixes, []);
});

test('the video guide samples the requested scene and a second, rotating clip', () => {
  const { guide } = compactReference('video');
  assert.ok(Buffer.byteLength(guide) < 512);
  assert.equal(compactReference('clips').guide, guide);
  const project = loadProject(root, new Map(), { overlay: new Map([['main.rg', guide]]) });
  const { value, fps } = project.plan(project.target('Film'));
  const film = core.timeline(value);
  assert.equal(core.show(fps), '24');
  assert.equal(core.show(film.duration), '4');
  const sample = frame => film.sample(core.frameTime(frame, fps)).objects[0];
  assert.equal(sample(0).id, 'panel');
  assert.deepEqual(sample(0).mesh, sample(60).mesh);
  assert.ok(Math.abs(sample(60).yaw - 90) < 1e-6);
});
