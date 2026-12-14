import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { graphics } from '../src/artifacts.mjs';
import { build } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-pelagic-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../docs/examples/pelagic/', import.meta.url), root, {
    recursive: true, filter: path => statSync(path).isDirectory() || /\.(?:rg|json)$/.test(path),
  });
  const project = loadProject(root);
  return { root, project, model: name => project.plan(project.target(name)).value };
}

test('Pelagic exports two manta rigs with a single draw, two swim cycles and the same skeleton', async t => {
  const { root, project, model } = fixture(t);
  const rigs = [];
  for (const [name, count] of [['Manta', 1452], ['Hero', 11296]]) {
    const artifact = build(project, project.target(name));
    const bytes = readFileSync(join(root, artifact.output));
    const { issues, info } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    assert.equal(info.totalTriangleCount, count);
    const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    assert.deepEqual(gltf.animations.map(clip => clip.name), ['cruise', 'glide']);
    assert.equal(gltf.meshes[0].primitives.length, 1);
    assert.equal(gltf.images.length, 1);
    assert.equal(gltf.skins[0].joints.length, 17);
    const mesh = model(name);
    rigs.push(mesh[0].skin);
    assert.equal(graphics.stageGeometry(mesh, true, true).ranges.length, 1);
    const [x] = graphics.bounds(mesh);
    assert.ok(Math.abs(x[1] - x[0] - 5.8) < 0.01);
  }
  assert.deepEqual(rigs[0], rigs[1]);
});

test('Pelagic fin movement is continuous at the loop seam and spreads away from the body', t => {
  const { model } = fixture(t);
  const { objects } = core.timeline(model('MantaStudy')).sample(core.zero);
  const mesh = model('Manta');
  const node = { mesh, id: 'ray', pose: { position: [0, 0, 0], yaw: 0, scale: 1 } };
  const scene = { kind: 'scene3d', nodes: [node], view: { mode: 'perspective', eye: [0, 1, -7], target: [0, 0, 0], size: 40 } };
  const fin = (clip, seconds) => {
    node.play = { clip, from: core.zero };
    const { pose } = core.sampleScene(scene, core.decimal(seconds)).objects[0].actor;
    const [r, t] = pose.transforms[11];
    return r[3] * 2.9 + r[4] * 0.135 + r[5] * 0.89 + t[1];
  };
  assert.equal(objects[0].actor.clip.name, 'cruise');
  const stroke = (clip, period) => {
    const heights = Array.from({ length: 60 }, (_, i) => fin(clip, i / 60 * period));
    assert.ok(Math.abs(fin(clip, period - 1e-6) - heights[0]) < 0.00001);
    return Math.max(...heights) - Math.min(...heights);
  };
  const cruise = stroke('cruise', 2.4);
  const glide = stroke('glide', 4.8);
  assert.ok(cruise > 1.5 && glide > 0 && glide < cruise / 3);
});

test('Pelagic garden assets preserve their materials and eelgrass animation through GLB', async t => {
  const { root, project } = fixture(t);
  for (const [name, count] of [['Fan', 5124], ['Violet', 2160], ['TableCoral', 2016], ['Grass', 1872]]) {
    const artifact = build(project, project.target(name));
    const bytes = readFileSync(join(root, artifact.output));
    const { issues, info } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    assert.equal(info.totalTriangleCount, count);
    const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    assert.equal(gltf.meshes[0].primitives.length, 1);
    assert.equal(gltf.images.length, 1);
    if (name === 'Grass') {
      assert.equal(gltf.skins[0].joints.length, 4);
      assert.equal(gltf.animations[0].name, 'sway');
    }
  }
});

test('a fusilier keeps its five-joint dart cycle and three material groups in GLB', async t => {
  const { root, project } = fixture(t);
  const artifact = build(project, project.target('Gold'));
  const bytes = readFileSync(join(root, artifact.output));
  const { issues, info } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  assert.equal(info.totalTriangleCount, 420);
  const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
  assert.equal(gltf.meshes[0].primitives.length, 3);
  assert.equal(gltf.skins[0].joints.length, 5);
  assert.deepEqual(gltf.animations.map(clip => clip.name), ['dart']);
});
