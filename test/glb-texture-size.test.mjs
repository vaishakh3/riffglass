import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { encodeGlb, meshBuffers, png } from '../src/artifacts.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { decodeStill, ingest, ingestSequence } from '../src/ingest.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';
import { openGameAssets, packGameAssets } from '../src/web-package.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-glb-map-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), 'input model: Mesh = meshFile("panel.glb")\nexport model to "model.glb"\n');
  return root;
}

function map(size, rgba) {
  return textureFromPixels(size, size, Buffer.alloc(size * size * 4, Buffer.from(rgba)));
}

function panel(maps) {
  return encodeGlb(meshBuffers([{ kind: 'box', size: [1, 1, 1], center: [0, 0, 0], color: '#ffffff', ...maps }]), 'Panel');
}

test('two 1024² GLB maps retain their bytes in a game package and a take, using the full texture budget', async t => {
  const root = fixture(t);
  const texture = { ...map(1024, [42, 93, 111, 255]), glbMaxSide: 1024 };
  const normalMap = { ...map(1024, [128, 132, 252, 255]), glbMaxSide: 1024 };
  const file = join(root, 'panel.glb');
  const maps = { texture, normalMap, normalScale: 0.5 };
  writeFileSync(file, panel(maps));
  const project = loadProject(root), model = project.target('model');
  const plan = project.plan(model);
  const [mesh] = plan.value;
  assert.deepEqual(mesh.texture, texture);
  assert.deepEqual(mesh.normalMap, normalMap);
  assert.equal(mesh.normalScale, 0.5);
  const roundTrip = encodeGlb(meshBuffers(plan.value), 'Again');
  const doc = JSON.parse(roundTrip.toString('utf8', 20, 20 + roundTrip.readUInt32LE(12)));
  for (const image of doc.images) assert.deepEqual(image.extras.riffglassTexture, { version: 1, maxSide: 1024 });
  const game = packGameAssets(core, plan.textures, plan.meshes, deflateSync);
  const { models } = await openGameAssets(game, core.mapNames);
  for (const name of ['texture', 'normalMap']) assert.equal(models[0][1][0][name].rgba, maps[name].rgba);
  const { meshes, textures } = core.packTextureMeshes([plan.value]);
  const view = { mode: 'perspective', eye: [2, 4, 6], target: [0, 0, 0], size: 50 };
  const frame = [view, '#aec1df', [['panel', 0, 0, 0, 0, 0, 1]]];
  validateTake({ format: 'riffglass.stage-take/1', game: 'main.rg#Test', binding: { id: 'test', name: 'Test' },
    version: plan.fingerprint, tickRate: 30, startTick: 0, endTick: 1, schemas: [], events: [],
    scene: { assets: meshes }, samples: [frame, frame], textures }, 'panel.take');
  writeFileSync(file, panel({ ...maps, shadeMap: texture }));
  assert.notEqual(project.plan(model).fingerprint, plan.fingerprint);
  writeFileSync(file, panel({ ...maps, shadeMap: map(1, [9, 8, 7, 255]) }));
  assert.throws(() => project.plan(model), { code: 'RG435' });
});

test('only the exact per-image opt-in changes the legacy 512 fit and target fingerprint', t => {
  const root = fixture(t);
  const source = panel({ texture: map(1024, [80, 140, 180, 255]) });
  const length = source.readUInt32LE(12), json = JSON.parse(source.toString('utf8', 20, 20 + length));
  assert.equal(json.images[0].extras, undefined);
  const file = join(root, 'panel.glb');
  const project = loadProject(root), model = project.target('model');
  writeFileSync(file, source);
  const legacy = project.plan(model);
  assert.equal(legacy.value[0].texture.width, 512);
  for (const [version, maxSide, expected] of [[2, 1024, 512], [1, '1024', 512], [1, 2048, 512], [1, 1024, 1024]]) {
    json.images[0].extras = { riffglassTexture: { version, maxSide } };
    const text = Buffer.from(JSON.stringify(json));
    const size = (text.length + 3) & ~3;
    const bytes = Buffer.concat([source.subarray(0, 20), text, Buffer.alloc(size - text.length, 32), source.subarray(20 + length)]);
    bytes.writeUInt32LE(bytes.length, 8);
    bytes.writeUInt32LE(size, 12);
    writeFileSync(file, bytes);
    const plan = project.plan(model);
    assert.equal(plan.value[0].texture.width, expected);
    assert.notEqual(plan.fingerprint, legacy.fingerprint);
  }
});

test('JPEG decodes at 1024 and larger in-bounds PNGs scale down proportionally', t => {
  const bytes = png({ width: 1024, height: 64, pixels: Buffer.alloc(1024 * 64 * 4, Buffer.of(231, 17, 50, 255)) });
  const jpeg = execFileSync('ffmpeg', ['-loglevel', 'error', '-threads', '1', '-filter_threads', '1', '-i', 'pipe:0',
    '-frames:v', '1', '-c:v', 'mjpeg', '-threads', '1', '-f', 'image2pipe', 'pipe:1'], { input: bytes });
  const root = fixture(t);
  writeFileSync(join(root, 'proof.jpg'), jpeg);
  assert.equal(ingest(root, 'proof.jpg').width, 1024);
  const picture = decodeStill(jpeg, 1024), small = decodeStill(bytes, 512);
  assert.deepEqual([picture.width, picture.height, picture.pixels[3], small.width, small.height], [1024, 64, 255, 512, 32]);
  assert.ok(picture.pixels[0] > 200 && picture.pixels[1] < 40);
});

test('unsupported GIFs and out-of-profile PNG and JPEG dimensions never reach a decoder', t => {
  const root = fixture(t);
  const path = process.env.PATH;
  process.env.PATH = '';
  t.after(() => { if (path === undefined) delete process.env.PATH; else process.env.PATH = path; });
  const header = png({ width: 1, height: 1, pixels: Buffer.alloc(4) });
  header.writeUInt32BE(16385, 16);
  const jpeg = Buffer.from('ffd8ffc0000b081001100101011100ffd9', 'hex');
  const gif = Buffer.from('474946383961ffffffff000000', 'hex');
  for (const [suffix, bad] of [['png', header], ['jpg', jpeg], ['jpg', gif]]) {
    assert.equal(decodeStill(bad, 1024), undefined);
    const name = 'map-0.' + suffix;
    writeFileSync(join(root, name), bad);
    const reason = { code: 'RG409', message: /2,073,600/ };
    assert.throws(() => ingest(root, name), reason);
    assert.throws(() => ingestSequence(root, 'map-%d.' + suffix, { count: 1, rate: '24' }), reason);
  }
});

test('the GLB image limit stops the 33rd decode', () => {
  const parts = Array.from({ length: 33 }, (_, i) => ({ kind: 'box', size: [1, 1, 1], center: [i, 0, 0],
    color: '#ffffff', texture: map(1, [i, 0, 0, 255]) }));
  const bytes = encodeGlb(meshBuffers(parts), 'Boxes');
  let calls = 0;
  assert.throws(() => importGlb(bytes, undefined, image => {
    calls++;
    return decodeStill(image, 1024);
  }, textureFromPixels), { code: 'RG443', message: /32 texture images/ });
  assert.equal(calls, 32);
});
