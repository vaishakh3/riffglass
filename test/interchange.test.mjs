import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import validator from 'gltf-validator';
import { AnimationMixer, Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { composeModel, openProject } from 'riffglass';
import { importGlb } from '../src/gltf-import.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const chime = readFileSync(new URL('../benchmarks/interchange-chime.rg', import.meta.url), 'utf8');
const editable = { editable: true };
const documentOf = bytes => JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
const load = bytes => new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');

function fixture(t, source, template = 'asset') {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-parts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, template);
  if (source) writeFileSync(join(root, 'main.rg'), source);
  return root;
}

function run(root, ...args) {
  return spawnSync(process.execPath, [cli, ...args, '--json', '--project', root], { encoding: 'utf8' });
}

async function valid(bytes) {
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  return documentOf(bytes);
}

test('build --editable, modelGlb and the cache agree when alternating layouts', async t => {
  const root = fixture(t);
  const read = path => readFileSync(join(root, path));
  const config = { ...JSON.parse(read('riffglass.json')), author: 'A. Tester', license: 'MIT' };
  writeFileSync(join(root, 'riffglass.json'), JSON.stringify(config));
  const project = openProject(root);
  const name = 'CreekCrossing';
  const ordinary = project.modelGlb(name), split = project.modelGlb(name, editable);
  assert.equal(existsSync(join(root, 'build')), false);
  assert.deepEqual(project.modelGlb(name, editable), split);
  assert.deepEqual(project.modelGlb(name, { editable: false }), ordinary);
  assert.equal((await valid(split)).asset.copyright, 'A. Tester, MIT');
  assert.equal((await valid(ordinary)).meshes.length, 1);
  const first = project.build(name);
  const base = JSON.parse(read(first.manifest));
  assert.equal(base.profile, 'glb-static');
  assert.deepEqual(read(first.output), ordinary);
  assert.equal(project.build(name).cached, true);
  const result = run(root, 'build', '--editable');
  assert.equal(result.status, 0, result.stderr);
  const builds = JSON.parse(result.stdout);
  assert.deepEqual(builds.map(item => item.cached), [false, false]);
  assert.notEqual(builds[0].fingerprint, first.fingerprint);
  assert.equal(project.build(name, editable).cached, true);
  assert.deepEqual(read(first.output), split);
  const current = JSON.parse(read(first.manifest));
  assert.equal(current.profile, 'glb-editable');
  for (const [file, info] of Object.entries(base.outputs)) {
    if (!file.endsWith('.glb')) assert.deepEqual(current.outputs[file], info);
  }
  writeFileSync(join(root, first.output), ordinary);
  assert.equal(project.build(name, editable).cached, false, 'a stale GLB invalidates a matching manifest');
  assert.deepEqual(read(first.output), split);
  assert.equal(project.build(name).cached, false);
  assert.deepEqual(read(first.output), ordinary);
  assert.throws(() => project.modelGlb(name, { editable: 'true' }), { code: 'RG405' });
  assert.throws(() => project.build(name, { editable: 1 }), { code: 'RG405' });
  assert.throws(() => project.modelGlb('Missing', editable), { code: 'RG404' });
  assert.match(run(root, 'check', name, '--editable').stderr, /RG000.*editable/);
});

test('non-model targets reject editable builds without writing artifacts', t => {
  const root = fixture(t, undefined, 'game');
  const project = openProject(root);
  for (const name of ['Switchyard', 'GateCut']) {
    assert.throws(() => project.modelGlb(name, editable), { code: 'RG404' });
    assert.throws(() => project.build(name, editable), { code: 'RG405' });
  }
  const rejected = run(root, 'build', '--editable');
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /RG405.*model target/);
  assert.equal(existsSync(join(root, 'build')), false);
});

function nodes(scene, property) {
  const result = new Map();
  scene.traverse(object => {
    const key = object.userData[property];
    if (!key) return;
    assert.ok(!result.has(key));
    result.set(key, object);
  });
  return result;
}

test('a bridge rail can rotate about its center and a namespace moves exactly its own members', async t => {
  const project = openProject(fixture(t));
  const { scene } = await load(project.modelGlb('CreekCrossing', editable));
  const parts = nodes(scene, 'riffglassPart'), groups = nodes(scene, 'riffglassNamespace');
  assert.deepEqual([...parts.keys()], ['deck', 'west/rail', 'west/posts', 'east/rail', 'east/posts']);
  assert.deepEqual([...groups.keys()], ['west', 'east']);
  const center = mesh => new Box3().setFromObject(mesh, true).getCenter(new Vector3());
  const initial = new Map([...parts].map(([key, mesh]) => [key, center(mesh)]));
  for (const [key, mesh] of parts) {
    assert.equal(mesh.material.userData.riffglassPart, key);
    assert.equal(mesh.geometry.userData.riffglassPart, key);
    const geometry = mesh.geometry;
    assert.equal(new Set(geometry.index.array).size, geometry.attributes.position.count);
    assert.ok(initial.get(key).distanceTo(mesh.getWorldPosition(new Vector3())) < 1e-6);
  }
  parts.get('west/rail').rotation.y = 0.63;
  assert.ok(center(parts.get('west/rail')).distanceTo(initial.get('west/rail')) < 1e-6);
  groups.get('east').position.z += 0.4;
  scene.updateMatrixWorld(true);
  for (const [key, mesh] of parts) {
    const expected = initial.get(key).clone();
    if (key.startsWith('east/')) expected.z += 0.4;
    assert.ok(center(mesh).distanceTo(expected) < 1e-6);
  }
});

test('a plan round trip keeps the same stable object IDs and color edit scope', async t => {
  const plan = JSON.parse(readFileSync(new URL('../docs/examples/radio.json', import.meta.url)));
  const root = fixture(t, composeModel(plan));
  const split = openProject(root).modelGlb('Model', editable);
  const doc = await valid(split);
  assert.deepEqual(doc.nodes.filter(n => n.mesh !== undefined).map(n => n.extras.riffglassPart), plan.parts.map(p => p.id));
  writeFileSync(join(root, 'edit.glb'), split);
  writeFileSync(join(root, 'main.rg'), 'input model: Mesh = meshFile("edit.glb")\nconst Edit = model.paintPart("dial", "#bb22bb")\nexport Edit to "edit.glb"\n');
  const back = openProject(root).mesh('Edit');
  assert.deepEqual(back.groups.map(group => [group.part, group.color]),
    plan.parts.map(({ id, color }) => [id, id === 'dial' ? '#bb22bb' : color]));
});

function samples({ scene, animations }) {
  const mixer = new AnimationMixer(scene);
  if (animations.length) mixer.clipAction(animations[0]).play();
  const samples = [];
  for (const seconds of animations.length ? [0, 0.18, 0.5, 0.74, 0.99] : [0]) {
    mixer.setTime(seconds);
    scene.updateMatrixWorld(true);
    scene.traverse(object => {
      if (!object.isMesh) return;
      const vector = new Vector3();
      const { index } = object.geometry;
      for (let i = 0; i < index.count; i++) {
        const point = object.getVertexPosition(index.getX(i), vector).applyMatrix4(object.matrixWorld);
        samples.push(...point.toArray());
      }
    });
  }
  return samples;
}

test('separate meshes keep one bound rig and synchronized cubic morph tracks in Three.js', async t => {
  const project = openProject(fixture(t, chime));
  for (const name of ['Voice', 'Chime']) {
    const source = project.modelGlb(name);
    const split = project.modelGlb(name, editable);
    const doc = await valid(split);
    assert.equal(doc.meshes.length, 2);
    assert.deepEqual(doc.meshes.map(m => m.primitives.length), [2, 1]);
    assert.equal(doc.animations.length, 1);
    const animation = doc.animations[0];
    const channels = animation.channels.filter(channel => channel.target.path === 'weights');
    assert.equal(channels.length, 2);
    assert.equal(channels[0].sampler, channels[1].sampler);
    assert.equal(animation.samplers[channels[0].sampler].interpolation, 'CUBICSPLINE');
    if (name === 'Chime') {
      assert.equal(doc.skins.length, 1);
      assert.equal(doc.skins[0].joints.length, 2);
      for (const [i, node] of doc.nodes.entries()) if (node.mesh !== undefined) {
        assert.ok(doc.scenes[0].nodes.includes(i));
        assert.equal(node.skin, 0);
        assert.equal(node.translation, undefined);
      }
    }
    const before = samples(await load(source)), after = samples(await load(split));
    assert.ok(before.length > 0);
    assert.equal(after.length, before.length);
    assert.ok(after.every((v, i) => Math.abs(before[i] - v) < 1e-6));
    assert.deepEqual(importGlb(split).map(part => part.key), ['chime/west', 'chime/west', 'chime/east']);
  }
});

test('sanitized names, numbered repeats and multi-slot children cannot steal a morph track', async t => {
  const ids = ['ab', 'a/b', 'ab_1', 'ab_2', 'Model', 'Model_1', '__proto__'];
  const parts = ids.map((key, at) => `${at ? 'unit' : 'two'}.at(${at}m, 0m, 0m).namedPart("${key}")`);
  const project = openProject(fixture(t, `const unit = box(0.1m, 0.1m, 0.1m)
const two = merge([unit, unit.at(0m, 0.3m, 0m).paint("#193569")])
const base = merge([${parts.join(', ')}])
const Model = base.withShape("wide", base.scale(1.3, 1.2, 1.1))
    .withShapeClip("stretch", "wide", [shapeKey(0s, 0), shapeKey(1s, 1)])
export Model to "model.glb"
`));
  const { scene, animations } = await load(project.modelGlb('Model', editable));
  assert.deepEqual([...nodes(scene, 'riffglassPart').keys()], ids);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[0]).play();
  mixer.setTime(0.5);
  const targets = [];
  scene.traverse(node => { if (node.isMesh) targets.push(node.morphTargetInfluences[0]); });
  assert.deepEqual(targets, Array(ids.length + 1).fill(0.5));
});

test('generated skeleton names cannot steal morph tracks from numbered parts', async t => {
  const source = chime.replace('chime/west', 'Chime-skeleton_1').replace('chime/east', 'Chime-skeleton');
  const project = openProject(fixture(t, source));
  const { scene, animations } = await load(project.modelGlb('Chime', editable));
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[0]).play();
  mixer.setTime(0.5);
  const values = [];
  scene.traverse(node => { if (node.isMesh) values.push(node.morphTargetInfluences[0]); });
  assert.deepEqual(values, Array(3).fill(Math.fround(0.8)));
});

test('a part retains its old pivot when float32 recentering would erase small faces', async t => {
  const project = openProject(fixture(t, `const detail = box(0.001m, 0.2m, 0.2m).scale(0.01, 1, 1)
const Model = merge([detail, box(1m, 1m, 1m).at(470m, 0m, 0m)]).namedPart("beam")
export Model to "model.glb"
`));
  const split = project.modelGlb('Model', editable);
  const doc = await valid(split);
  assert.equal(doc.nodes.find(node => node.mesh === 0).translation, undefined);
  assert.deepEqual(importGlb(split)[0].polygons, importGlb(project.modelGlb('Model'))[0].polygons);
  assert.equal(importGlb(split)[0].polygons.length, 24);
});

test('the same quantized grid and color codes survive the split, including a float fallback', async t => {
  const root = fixture(t, chime);
  const project = openProject(root);
  for (const name of ['Packed', 'Narrow']) {
    const source = project.modelGlb(name), split = project.modelGlb(name, editable);
    const doc = await valid(split);
    for (const mesh of doc.meshes) for (const { attributes } of mesh.primitives) {
      assert.equal(doc.accessors[attributes.COLOR_0].componentType, 5123);
      assert.equal(doc.accessors[attributes.POSITION].componentType, name === 'Packed' ? 5122 : 5126);
    }
    const before = samples(await load(source)), after = samples(await load(split));
    assert.equal(after.length, before.length);
    assert.ok(after.every((v, i) => Math.abs(before[i] - v) < 1e-12));
    assert.deepEqual(importGlb(split).map(part => part.colors), importGlb(source).map(part => part.colors));
  }
});

test('mixed surfaces keep the part ID, UV sets, maps, material factors and generated field textures', async t => {
  const root = fixture(t, `input tile: Texture = checker(32, 4)
input reliefMap: Texture = relief(tile)
const panel = box(0.22m, 0.3m, 0.2m).unwrap().withTexture(tile).withNormalMap(reliefMap)
    .withShadeMap(tile).unwrapShade().placeTexture("shade", set = 1)
const glass = box(0.2m, 0.01m, 0.22m).paint("#649bc0").opacity(0.65).at(0m, 0.21m, 0m)
const group = merge([panel, glass]).namedPart("tray")
const Tiles = merge([group, panel.at(0.5m, 0m, 0m).namedPart("tray/mirror"), box(1m, 0.05m, 1m).at(0m, -0.2m, 0m)]).quantized(normalBits = 16)
const paint = surface(rgbField(fieldInput("u"), fieldInput("v"), fieldValue(0.2)))
const Field = merge([panel.withSurface(paint).namedPart("cover"), glass.namedPart("glass")])
export Tiles to "tiles.glb"
export Field to "field.glb"
`);
  const project = openProject(root);
  for (const name of ['Tiles', 'Field']) {
    const split = project.modelGlb(name, editable);
    const doc = await valid(split);
    const base = documentOf(project.modelGlb(name));
    assert.equal(doc.images.length, base.images.length);
    assert.deepEqual(doc.materials, base.materials);
    if (name === 'Tiles') {
      assert.equal(doc.meshes.length, 3);
      assert.equal(doc.meshes[0].primitives.length, 2);
      assert.equal(doc.images.length, 2);
      assert.deepEqual(doc.nodes.filter(n => n.mesh !== undefined).map(n => n.extras?.riffglassPart), ['tray', 'tray/mirror', undefined]);
      assert.ok(doc.nodes.some(n => n.extras?.riffglassNamespace === 'tray'));
    }
    writeFileSync(join(root, 'edit.glb'), split);
    writeFileSync(join(root, 'main.rg'), 'input model: Mesh = meshFile("edit.glb")\nexport model to "edit.glb"\n');
    const before = project.mesh(name), after = openProject(root).mesh('model');
    assert.equal(after.groups.length, before.groups.length);
    for (const [i, group] of before.groups.entries()) {
      const got = after.groups[i];
      if (group.part) assert.equal(got.part, group.part);
      assert.equal(got.opacity, group.opacity);
      assert.deepEqual(got.maps, group.maps);
      for (const name of Object.keys(group.maps ?? {})) {
        const identity = { set: 0, shift: [0, 0, 0, 1, 1], wrap: false };
        assert.deepEqual(got.placements?.[name] ?? identity, group.placements?.[name] ?? identity);
      }
    }
    assert.ok(after.uvs && after.tangents);
    if (name === 'Tiles') assert.ok(after.uvs1);
  }
});

function changed(bytes, alter) {
  const doc = documentOf(bytes);
  alter(doc);
  const text = Buffer.from(JSON.stringify(doc));
  const json = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 32)]);
  const result = Buffer.concat([bytes.subarray(0, 20), json, bytes.subarray(20 + bytes.readUInt32LE(12))]);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(json.length, 12);
  return result;
}

test('node metadata accepts full part IDs and rejects ambiguous or invalid identities', t => {
  const key = 'a'.repeat(64) + '/' + 'b'.repeat(63);
  const project = openProject(fixture(t, `const Unit = box(1m, 1m, 1m)
const Body = merge([Unit, Unit.namedPart("part1"), Unit.namedPart("${key}")])
export Body to "body.glb"
`));
  const bytes = project.modelGlb('Body', editable);
  assert.deepEqual(importGlb(bytes).map(p => p.key), ['part2', 'part1', key]);
  for (const invalid of [null, 0, {}, [], '', 'a/', '/a', '../a', 'a//b', 'a/b.c', 'a'.repeat(65), key + 'z']) {
    assert.throws(() => importGlb(changed(bytes, doc => { doc.nodes[2].extras.riffglassPart = invalid; })),
      { code: 'RG443', message: /invalid part ID/ });
  }
  for (const alter of [
    doc => { doc.nodes.at(-1).extras.riffglassPart = 'part1'; },
    doc => { doc.meshes[1].primitives[0].extras.riffglassPart = 'other'; },
    doc => { doc.meshes[1].extras = { riffglassMeshPart: 'other' }; },
    doc => { doc.nodes[1].name = 'part1'; },
  ]) assert.throws(() => importGlb(changed(bytes, alter)), { code: 'RG443' });
  // Reusing another object's material does not exchange their identities.
  assert.deepEqual(importGlb(changed(bytes, doc => {
    doc.meshes[1].primitives[0].material = doc.meshes[2].primitives[0].material;
  })).map(p => p.key), ['part2', 'part1', key]);
});
