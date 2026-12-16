import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { picturesIn } from '../playground/images.mjs';
import { reviewedPaths } from '../scripts/check-pack.mjs';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { largeTextureProfile, targetTextures } from '../src/image-input.mjs';
import { recordAuthoredGame } from '../src/game-recording.mjs';
import { capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { textureBudget, textureFromPixels } from '../src/texture-assets.mjs';
import { openGameAssets, packGameAssets } from '../src/web-package.mjs';

const MiB = 1024 * 1024;
const profile = '32MiB';
const glb = (meter, width = 1024, height = width) => meter.charge(width, height, undefined, true);

test('only a large embedded image activates the aggregate limit in either input order', () => {
  assert.equal(largeTextureProfile, profile);
  assert.equal(textureBudget, 8 * MiB);
  for (const browser of [false, true]) {
    for (const value of [undefined, 32, true, '32mib', { textureProfile: profile }]) {
      const meter = targetTextures(value, { browser });
      glb(meter);
      glb(meter);
      assert.equal(meter.remaining(), 0);
      assert.throws(() => glb(meter, 1), { code: 'RG435', message: /8 MiB/ });
    }
    const meter = targetTextures(profile, { browser });
    for (let i = 0; i < 8; i++) glb(meter);
    assert.equal(meter.remaining(), 0);
    assert.throws(() => glb(meter, 1), { code: 'RG435', message: /32 MiB/ });
    for (const first of [true, false]) {
      const mixed = targetTextures(profile, { browser });
      if (first) glb(mixed);
      mixed.charge(1024, 1024);
      mixed.charge(1024, 1024);
      if (!first) glb(mixed);
      assert.equal(mixed.remaining(), 0); // No room for field bakes despite the larger total.
      assert.throws(() => mixed.charge(1, 1), { code: 'RG435', message: /8 MiB/ });
    }
    const many = targetTextures(profile, { browser });
    for (let i = 0; i < 255; i++) glb(many, 1);
    glb(many, 513, 1);
    assert.throws(() => glb(many, 1), { code: 'RG435', message: /256/ });
  }
  const small = targetTextures();
  for (let i = 0; i < 9; i++) glb(small, 512);
  assert.equal(small.remaining(), 8 * MiB);
  assert.throws(() => glb(small, 513, 1), { code: 'RG435' });
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-texture-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  return root;
}

test('manifest, editor and published CLI agree on an explicit selection', t => {
  const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)));
  const [binding] = read('../editors/vscode/package.json').contributes.jsonValidation;
  assert.equal(binding.fileMatch, 'riffglass.json');
  assert.deepEqual(read('../editors/vscode/' + binding.url).properties.textureProfile.enum, [profile]);
  assert.ok(reviewedPaths(read('../package.json').files).has('src/image-input.mjs'));
  const root = fixture(t);
  for (const textureProfile of [0, true, '32mib', null, {}, [profile], '64MiB']) {
    writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, entry: 'main.rg', textureProfile }));
    assert.throws(() => loadProject(root), { code: 'RG403', message: /textureProfile/, location: { file: 'riffglass.json', line: 1, column: 1, length: 1 } });
  }
});

test('an opted-in game preserves three GLB images and capture refuses oversized takes before any writes', async t => {
  const root = fixture(t);
  const manifest = join(root, 'riffglass.json');
  const file = join(root, 'part.glb');
  const map = color => ({ ...textureFromPixels(1024, 683, Buffer.alloc(1024 * 683 * 4, Buffer.from(color))), glbMaxSide: 1024 });
  const part = { kind: 'box', size: [1, 1, 1], center: [0, 0, 0], color: '#ffffff',
    texture: map([120, 80, 48, 255]), normalMap: map([120, 140, 255, 255]), surfaceMap: map([0, 180, 20, 255]) };
  const model = encodeGlb(meshBuffers([part]), 'Test');
  // Neither a document request nor an image request can promote the project.
  const length = model.readUInt32LE(12);
  const gltf = JSON.parse(model.toString('utf8', 20, 20 + length));
  gltf.extras = { textureProfile: profile };
  for (const image of gltf.images) image.extras.riffglassTexture.textureProfile = profile;
  const text = Buffer.from(JSON.stringify(gltf));
  const size = (text.length + 3) & ~3;
  const bytes = Buffer.concat([model.subarray(0, 20), text, Buffer.alloc(size - text.length, 32), model.subarray(20 + length)]);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(size, 12);
  writeFileSync(file, bytes);
  writeFileSync(join(root, 'main.rg'), [
    'input model: Mesh = meshFile("part.glb")',
    'record State(x: Int)',
    'system tick(s: State, input: WorldInput) -> State { return s }',
    'fn drawModel(s: State) -> Scene3D {',
    '  let view = perspective(point3(1m, 2m, 3m), point3(0m, 0m, 0m), fov = 42deg)',
    '  return scene3d([object3d("panel", model, point3(0m, 0m, 0m))], view)',
    '}',
    'game Test { initial = State(0) step = tick draw = drawModel tickRate = 12 }',
    'export Test to "play/test.html"',
  ].join('\n'));
  assert.throws(() => loadProject(root).game('Test'), { code: 'RG435', message: /8 MiB/ });
  writeFileSync(manifest, JSON.stringify({ format: 1, entry: 'main.rg', textureProfile: profile }));
  const project = loadProject(root), plan = project.game('Test');
  assert.equal(plan.textureProfile, profile);
  const meshes = (plan.player ?? plan).meshes;
  assert.throws(() => packGameAssets(core, plan.textures, meshes), { code: 'RG435' });
  const packed = packGameAssets(core, plan.textures, meshes, undefined, plan.textureProfile);
  const { models } = await openGameAssets(packed, core.mapNames);
  for (const role of ['texture', 'normalMap', 'surfaceMap']) {
    assert.equal(models[0][1][0][role].id, part[role].id);
    assert.ok(models[0][1][0][role].rgba === part[role].rgba, role);
  }
  const commands = [{ ticks: 1, keys: [] }];
  const recorded = recordAuthoredGame(plan.value, plan.evaluator, commands);
  writeFileSync(join(root, 'replay.json'), JSON.stringify(recorded.replay));
  assert.equal(replay(project, 'Test', 'replay.json').digest, recorded.replay.checkpoints[0][1]);
  writeFileSync(join(root, 'input.json'), JSON.stringify({ commands }));
  for (const compact of [false, true]) {
    assert.throws(() => capture(project, 'Test', 'takes/scene.take', undefined, 'input.json', { compact }),
      { code: 'RG305', message: /texture payload size/ });
  }
  assert.ok(!existsSync(join(root, 'takes')));

  // The browser checks every unique upload range before starting an image decode.
  const glb = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  await assert.rejects(picturesIn(glb), /8 MiB/);
  const reserve = new Map([['other.glb', { pictures: new Map(Array.from({ length: 6 }, (_, i) => [i, { width: 1024, height: 1024 }])) }]]);
  await assert.rejects(picturesIn(glb, profile, reserve), /32 MiB/);
  const decode = t.mock.fn(() => { throw new Error('No browser'); });
  const before = globalThis.createImageBitmap;
  t.after(() => { if (before) globalThis.createImageBitmap = before; else delete globalThis.createImageBitmap; });
  globalThis.createImageBitmap = decode;
  await picturesIn(glb, profile, reserve, 'other.glb');
  assert.equal(decode.mock.callCount(), 3);
});
