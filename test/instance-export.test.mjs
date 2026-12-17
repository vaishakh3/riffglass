import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';
import { Matrix4, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openProject } from 'riffglass';
import { importGlb } from '../src/gltf-import.mjs';
import { initializeProject } from '../src/templates.mjs';

const extension = 'EXT_mesh_gpu_instancing';
const options = { instancing: true };
const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const document = data => JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)));
const load = async data => {
  const result = await new GLTFLoader().parseAsync(Uint8Array.from(data).buffer, '');
  result.scene.updateMatrixWorld(true);
  return result.scene;
};

function fixture(t, model, props) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-instance-export-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeProject(dir, 'stage');
  writeFileSync(join(dir, 'main.rg'), `
const item = ${model}
const origin = point3(0m, 0m, 0m)
const cam = perspective(point3(0m, 2m, 5m), origin)
const light = point3(-1m, 4m, 3m)
const props = ${props}
const stage = scene3d([object3d("Sun", item, origin)], cam).withInstances(props).lit(light)
video ArrayShot { sequence [sceneShot(stage, 1s)] }
export ArrayShot to "array.mp4" at 24fps
record State(n: Int)
system tick(s: State, input: WorldInput) -> State { return State(s.n + 1) }
fn draw(s: State) -> Scene3D { return stage }
game ArrayGame { initial = State(0) step = tick draw = draw tickRate = 24 }
export ArrayGame to "array.html"
`);
  const api = openProject(dir);
  return { dir, film: api.film('ArrayShot'), game: api.game('ArrayGame').start() };
}

const props = `[
  object3d("Camera", item, point3(1m, 1m, -1m), yaw = -32deg, scale = 1.7),
  object3d("row", item, point3(-3m, 2m, -8m), yaw = 128deg, pitch = 14deg, roll = -8deg, scale = 0.25),
  object3d("glass", box(0.3m, 1m, 1m).opacity(0.25), point3(5m, 0m, 0m))
]`;

for (const quantized of [false, true]) {
  test('Three reads all world corners, IDs, camera and lights from a ' + (quantized ? 'quantized' : 'float') + ' batch', async t => {
    const { game, film } = fixture(t, 'box(1m, 2m, 0.25m).at(3m, -1m, 1m)' + (quantized ? '.quantized()' : ''), props);
    const plain = film.frameGlb(0);
    const compact = film.frameGlb(0, 640, 360, options);
    assert.deepEqual(film.frameGlb(0, 640, 360, { instancing: false }), plain);
    assert.deepEqual(game.frameGlb(640, 360, options), compact);
    const { issues } = await validator.validateBytes(compact);
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    const doc = document(compact);
    assert.deepEqual(doc.extensionsRequired, [...(quantized ? ['KHR_mesh_quantization'] : []), extension]);
    const batch = doc.nodes[0];
    const ids = ['Sun', 'Camera', 'row'];
    assert.deepEqual(batch.extras.riffglassInstanceIds, ids);
    const rows = batch.extensions[extension].attributes;
    assert.deepEqual(Object.keys(rows), ['TRANSLATION', 'ROTATION', 'SCALE']);
    for (const id of Object.values(rows)) assert.equal(doc.accessors[id].count, 3);
    const regular = await load(plain), streamed = await load(compact);
    const model = streamed.getObjectByName('Sun');
    assert.ok(model.isInstancedMesh);
    assert.deepEqual(model.userData.riffglassInstanceIds, ids);
    assert.equal(model.count, 3);
    assert.equal(streamed.getObjectByName('Camera-2').isCamera, true);
    assert.equal(streamed.getObjectByName('Sun-2').isLight, true);
    assert.equal(streamed.getObjectByName('glass').material.transparent, true);
    for (const [i, name] of ids.entries()) {
      const object = regular.getObjectByName(name);
      const expected = quantized ? object.children[0] : object;
      const matrix = new Matrix4();
      model.getMatrixAt(i, matrix);
      matrix.premultiply(model.matrixWorld);
      const points = model.geometry.attributes.position;
      for (let j = 0; j < points.count; j++) {
        const point = new Vector3().fromBufferAttribute(points, j);
        assert.ok(point.clone().applyMatrix4(matrix).distanceTo(point.applyMatrix4(expected.matrixWorld)) < 2e-6);
      }
    }
    const expanded = importGlb(compact);
    assert.equal(expanded.reduce((n, part) => n + part.polygons.length, 0), 48);
  });
}

test('the CLI reports real batches, keeps editable exports intact and refuses animation flags', async t => {
  const { dir, film } = fixture(t, 'box(0.4m, 1m, 0.5m)',
    'range(4095).map(i => object3d("post-" + text(i), item, point3(i * 0.1m, 0m, 0m)))');
  const run = args => JSON.parse(execFileSync(process.execPath, [cli, 'render', 'ArrayShot', '--json', ...args],
    { cwd: dir, stdio: 'pipe' }));
  const base = ['--frame', '0', '--glb'];
  const old = run(base);
  const original = readFileSync(join(dir, old.output));
  const args = [...base, '--glb-instances'];
  const result = run(args);
  const bytes = readFileSync(join(dir, result.output));
  assert.deepEqual(readFileSync(join(dir, old.output)), original);
  t.diagnostic(`4096 placements in bytes, editable ${original.length}, instanced ${bytes.length}`);
  assert.ok(bytes.length < original.length * 0.4);
  assert.deepEqual(run([...args, '--check']).scene, result.scene);
  assert.equal(result.scene.objects, 4096);
  assert.deepEqual(result.scene.instancing, { batches: 1, placements: 4096, individual: 0 });
  assert.deepEqual(Object.keys(document(bytes).nodes[0].extensions[extension].attributes), ['TRANSLATION']);
  const scene = await load(bytes);
  assert.equal(scene.getObjectByName('Sun').count, 4096);
  assert.equal(scene.getObjectByName('Sun').userData.riffglassInstanceIds.at(-1), 'post-4094');
  assert.equal(importGlb(bytes).reduce((n, part) => n + part.polygons.length, 0), 49152);
  for (const [extra, code, status] of [
    [['--glb'], 'RG405', 1], [['--frame', '0'], 'RG405', 1], [['--glb-instances', ...base], 'RG000', 2],
  ]) {
    assert.throws(() => run(['--glb-instances', ...extra]), error => {
      const diagnostic = JSON.parse(error.stderr);
      return error.status === status && diagnostic.code === code && diagnostic.message.includes('--glb-instances');
    });
  }
  for (const incorrect of [null, true, { instancing: 'yes' }, { instances: true }]) {
    assert.throws(() => film.frameGlb(0, 320, 180, incorrect), { code: 'RG405' });
  }
});

test('panes keep their own nodes and an empty batch list requires no extension', async t => {
  const { film } = fixture(t, 'box(0.3m, 1m, 1m).opacity(0.5)', props);
  const bytes = film.frameGlb(0, 640, 360, options);
  const doc = document(bytes);
  assert.equal(doc.extensionsRequired, undefined);
  assert.deepEqual(doc.scenes[0].extras.riffglass.instancing, { batches: 0, placements: 0, individual: 4 });
  assert.equal(doc.nodes.filter(node => node.mesh !== undefined).length, 4);
});

test('a ray through either primitive resolves the same original ID in Three', async t => {
  const { film } = fixture(t,
    'merge([box(1m, 1m, 1m).paint("#ff0000"), box(1m, 1m, 1m).at(0m, 2m, 0m).paint("#00ff00")])',
    '[object3d("second", item, point3(4m, 0m, 0m))]');
  const scene = await load(film.frameGlb(0, 640, 360, options));
  const meshes = new Set();
  for (const y of [0, 2]) {
    const ray = new Raycaster(new Vector3(4, y, 4), new Vector3(0, 0, -1));
    const [hit] = ray.intersectObject(scene);
    assert.ok(hit?.object.isInstancedMesh);
    meshes.add(hit.object);
    const ids = hit.object.userData.riffglassInstanceIds ?? hit.object.parent.userData.riffglassInstanceIds;
    assert.equal(ids[hit.instanceId], 'second');
    assert.equal(hit.instanceId, 1);
  }
  assert.equal(meshes.size, 2);
});
