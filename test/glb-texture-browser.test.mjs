import assert from 'node:assert/strict';
import test from 'node:test';
import { Bytes } from '../playground/bytes.mjs';
import { bakedImage, picturesIn } from '../playground/images.mjs';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { freezeSurfaces } from '../src/freeze-surface.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { targetTextures } from '../src/image-input.mjs';
import { core } from '../src/project.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

function panel(width, before = 0) {
  const shadeMap = { ...textureFromPixels(width, 1, Buffer.alloc(width * 4, Buffer.of(33, 42, 51, 255))), glbMaxSide: 1024 };
  const bytes = encodeGlb(meshBuffers([{ kind: 'box', size: [1, 1, 1], center: [0, 0, 0], color: '#ffffff', shadeMap }]), 'Panel');
  const length = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + length));
  doc.materials[0].occlusionTexture.strength = 0.5;
  doc.images.unshift(...Array.from({ length: before }, (_, i) => ({ uri: i + '.png' })));
  doc.textures[0].source = before;
  const json = Buffer.from(JSON.stringify(doc));
  const padded = (json.length + 3) & ~3;
  const glb = Buffer.concat([bytes.subarray(0, 20), json, Buffer.alloc(padded - json.length, 32), bytes.subarray(20 + length)]);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(padded, 12);
  return glb;
}

test('the browser counts image ranges, reserves cached large maps in either order and allows replacement', async t => {
  const buffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const small = buffer(panel(1, 32)), large = buffer(panel(513));
  const cache = new Map([['other.glb', { pictures: new Map(Array.from({ length: 8 }, (_, i) => [i, { width: 1024, height: 1024 }])) }]]);
  const decode = t.mock.fn(() => { throw new Error('No decoder'); });
  const before = globalThis.createImageBitmap;
  t.after(() => { if (before) globalThis.createImageBitmap = before; else delete globalThis.createImageBitmap; });
  globalThis.createImageBitmap = decode;
  await assert.rejects(picturesIn(small, '32MiB', cache), /32 MiB/);
  assert.equal(decode.mock.callCount(), 0);
  await picturesIn(small, '32MiB', cache, 'other.glb');
  assert.equal(decode.mock.callCount(), 1);
  const legacy = new Map([['old.glb', { pictures: new Map(Array.from({ length: 32 }, (_, i) => [i, { width: 512, height: 512 }])) }]]);
  await assert.rejects(picturesIn(large, '32MiB', legacy), /32 MiB/);
  await picturesIn(small, '32MiB', legacy);
  assert.equal(decode.mock.callCount(), 2);
});

test('the playground weakens decoded occlusion texels without reinterpreting base64 as text', t => {
  const original = globalThis.Buffer;
  const glb = Bytes.from(panel(1)), pixels = original.of(33, 42, 51, 255);
  t.after(() => { globalThis.Buffer = original; });
  globalThis.Buffer = Bytes;
  const [part] = importGlb(glb, undefined, () => ({ width: 1, height: 1, pixels }),
    (width, height, data) => ({ width, height, id: data.toString('base64'), rgba: data.toString('base64') }));
  assert.deepEqual([...original.from(part.shadeMap.rgba, 'base64')], [144, 42, 51, 255]);
  assert.equal(part.shadeMap.glbMaxSide, 1024);
  assert.deepEqual([...pixels], [33, 42, 51, 255]);
  assert.deepEqual([...Bytes.from('✓')], [...original.from('✓')]);
});

test('the sky charged at half height keeps its exponent and ordinary paint is opaque', () => {
  const pixels = Uint8Array.of(255, 240, 210, 123, 200, 160, 120, 129);
  const sky = bakedImage('sky', 2, pixels, 1);
  assert.deepEqual(sky, { id: 'sky', width: 2, height: 1, rgbe: Buffer.from(pixels).toString('base64') });
  const paint = bakedImage('paint', 1, pixels.subarray(0, 4));
  assert.deepEqual([...Buffer.from(paint.rgba, 'base64')], [255, 240, 210, 255]);
  assert.equal(pixels[3], 123);
});

test('field snapshots share count and pixel limits with large embedded maps and ordinary inputs', () => {
  const { declarations } = compile('main.rg', () => 'const Box = box(1m, 1m, 1m).withSurface(surface(colorField("#234567")))');
  const mesh = core.createEvaluator([...declarations]).evaluate('main.rg#Box');
  const bake = meter => freezeSurfaces([{ mesh }], core, textureFromPixels, {
    budget: meter.remaining(), textureSlots: meter.textureSlots(),
  });
  for (const browser of [false, true]) {
    const meter = targetTextures('32MiB', { browser });
    meter.charge(1024, 1024, undefined, true);
    for (let i = 0; i < 254; i++) meter.charge(1, 1);
    assert.equal(bake(meter).report.textures, 1);
    meter.charge(1, 1);
    assert.throws(() => bake(meter), { code: 'RG435' });
    const full = targetTextures(undefined, { browser });
    full.charge(1024, 1024);
    full.charge(1024, 1024, undefined, true);
    assert.throws(() => bake(full), { code: 'RG435' });
  }
});
