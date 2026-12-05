// Sends Riffglass exports through Blender and reads them back. Blender is not a dependency: set RIFFGLASS_BLENDER to a
// Python that can `import bpy` (for example a virtual environment with `pip install bpy==4.2.0`) to run this.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

const python = process.env.RIFFGLASS_BLENDER;
const source = `input wall: Texture = bricks(128, 8)
input bumps: Texture = relief(wall, -2)

const armBones = skeleton([
    joint("shoulder", point3(0m, 0m, 0m)),
    joint("elbow", point3(0m, 1m, 0m), parent = "shoulder"),
    joint("wrist", point3(0m, 2m, 0m), parent = "elbow")
])
const wave = jointMotion(2s, [jointKey(0s, "elbow"), jointKey(1s, "elbow", roll = 90deg), jointKey(2s, "elbow")])
const sleeve = revolve([
    point2(0m, 0m), point2(0.2m, 0m), point2(0.19m, 0.5m), point2(0.18m, 1m),
    point2(0.17m, 1.5m), point2(0.16m, 2m), point2(0m, 2m)
], 12).paint("#58e5d0")
const Arm = sleeve.skinned(armBones).withClip("wave", wave)

const Crate = merge([
    box(1m, 1m, 1m).paint("#ffffff").withTexture(wall).withNormalMap(bumps).material(metallic = 0, roughness = 0.6).namedPart("body"),
    sphere(0.3m, 16).at(0m, 0.8m, 0m).paint("#d8a23a").material(metallic = 1, roughness = 0.3).smooth().namedPart("knob"),
    box(0.6m, 0.02m, 0.6m).at(0m, 1.3m, 0m).paint("#3aa0d8").opacity(0.5).namedPart("pane")
])

const ball = sphere(0.5m, 12).paint("#c04060")
const Blob = ball.withShape("tall", sphere(0.5m, 12).scale(1, 1.6, 1).paint("#c04060")).withShapeClip("grow", "tall", [shapeKey(0s, 0), shapeKey(1s, 1)])

export Arm to "arm.glb"
export Crate to "crate.glb"
export Blob to "blob.glb"
`;
const back = `input arm: Mesh = meshFile("arm.glb")
input crate: Mesh = meshFile("crate.glb")
input blob: Mesh = meshFile("blob.glb")
export arm to "arm.glb"
export crate to "crate.glb"
export blob to "blob.glb"
`;
const script = `import bpy, sys
src, dst = sys.argv[-2:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB')
`;

function document(path) {
  const bytes = readFileSync(path);
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
}

test('a model, a rig with its clip, and a shape with its clip come back from Blender as they left', { skip: !python && 'set RIFFGLASS_BLENDER', timeout: 240_000 }, t => {
  const home = mkdtempSync(join(tmpdir(), 'riffglass-blender-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const [out, home2] = [join(home, 'out'), join(home, 'back')];
  for (const [root, text] of [[out, source], [home2, back]]) {
    initializeProject(root, 'asset');
    writeFileSync(join(root, 'main.rg'), text);
  }
  writeFileSync(join(home, 'round.py'), script);
  const sent = openProject(out);
  for (const name of ['arm', 'crate', 'blob']) {
    sent.build(name[0].toUpperCase() + name.slice(1));
    // Blender's Python module may crash as the process ends, after the file is written, so the file is what is checked.
    const run = spawnSync(python, [join(home, 'round.py'), '--', join(out, 'build', `${name}.glb`), join(home2, `${name}.glb`)], { encoding: 'utf8' });
    assert.ok(existsSync(join(home2, `${name}.glb`)), run.stderr.slice(-600));
  }
  const returned = openProject(home2);
  const round = value => Math.round(value * 1000) / 1000;
  const summary = mesh => ({
    bounds: [mesh.bounds.min.map(round), mesh.bounds.max.map(round)], images: Boolean(mesh.uvs),
    groups: mesh.groups.map(group => [group.color, group.indices.length / 3, round(group.metallic), round(group.roughness), group.opacity]),
  });
  for (const name of ['arm', 'crate', 'blob']) {
    assert.deepEqual(summary(returned.mesh(name)), summary(sent.mesh(name[0].toUpperCase() + name.slice(1))), name);
    returned.build(name);
  }
  // Blender writes each part key as a material name, and Riffglass reads it from there.
  assert.deepEqual(returned.mesh('crate').groups.map(group => group.part), ['body', 'knob', 'pane']);

  const crate = document(join(home2, 'build', 'crate.glb'));
  assert.equal(crate.images.length, 2);
  assert.ok(crate.materials[0].normalTexture && crate.materials[2].alphaMode === 'BLEND');
  const arm = document(join(home2, 'build', 'arm.glb'));
  assert.equal(arm.skins[0].joints.length, 3);
  assert.equal(arm.animations[0].name, 'wave');
  assert.ok(arm.animations[0].channels.some(channel => channel.target.path === 'rotation'));
  const blob = document(join(home2, 'build', 'blob.glb'));
  assert.deepEqual(blob.meshes[0].extras.targetNames, ['tall']);
  assert.deepEqual(blob.animations.map(clip => [clip.name, clip.channels[0].target.path]), [['grow', 'weights']]);
});
