import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { textureAsset, textureFromPixels, validateTextureAssets } from '../src/texture-assets.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { heightAt } from '../src/terrain.mjs';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';

function source(image, body, field = 'heightField(map, 8m, 6m, 4m)') {
  const { declarations } = compile('main.rg', () => `input map: Texture = textureFile("land")
const ground = ${field}
const Output = ${body}
`);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readTexture: () => image }).evaluate('main.rg#Output');
}
const gray = (width, height, values) => textureFromPixels(width, height, values.flatMap(v => [v, v, v, 255]));
const steep = gray(2, 2, [0, 255, 255, 0]);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);

test('height fields use both mesh triangles, including clamped edges and negative relief', () => {
  assert.deepEqual(source(steep, '[ground.width, ground.depth, ground.height]'), [8, 6, 4]);
  // At the diagonal a bilinear sampler would incorrectly report 2 m.
  assert.equal(source(steep, 'ground.heightAt(0m, 0m)'), 4);
  assert.equal(source(steep, 'ground.heightAt(-3m, -1.5m)'), 1.5);
  assert.equal(source(steep, 'ground.heightAt(3m, 1.5m)'), 1.5);
  assert.equal(source(steep, 'ground.heightAt(-8m, 0m)'), 2);
  assert.equal(source(steep, 'ground.heightAt(4m, 12m)'), 0);
  assert.equal(source(steep, 'ground.heightAt(4m, -3m)', 'heightField(map, 8m, 6m, -4m)'), -4);
  const red = textureFromPixels(2, 2, new Array(4).fill([255, 0, 0, 255]).flat());
  near(source(red, 'ground.heightAt(0m, 0m)'), 0.2126 * 4);
});

test('the ground stays on every triangle of a rectangular map across part seams and exports valid glTF', async () => {
  const image = gray(67, 34, Array.from({ length: 67 * 34 }, (_, i) => i * 37 % 256));
  const field = source(image, 'ground');
  const parts = source(image, 'ground.mesh()');
  assert.deepEqual(parts.map(p => p.polygons.length), [4096, 260]);
  const seen = new Map();
  for (const part of parts) for (const [index, face] of part.polygons.entries()) {
    const world = face.map(point => point.map((value, axis) => value + part.center[axis]));
    for (const [corner, [x, y, z]] of world.entries()) {
      const uv = part.uvs[index][corner];
      near(uv[0], x / field.width + 0.5);
      near(uv[1], z / field.depth + 0.5);
      near(y, heightAt(field, x, z));
      const normal = part.normals[index][corner];
      assert.ok(normal[1] > 0 && Math.abs(Math.hypot(...normal) - 1) < 1e-5);
      if (seen.has(uv.join())) assert.deepEqual(seen.get(uv.join()), normal);
      seen.set(uv.join(), normal);
    }
    const [x, y, z] = world[0].map((a, axis) => a * 0.3 + world[1][axis] * 0.55 + world[2][axis] * 0.15);
    near(y, heightAt(field, x, z));
  }
  assert.equal(seen.size, 67 * 34);
  const glb = encodeGlb(meshBuffers(parts), 'land');
  const { issues } = await validator.validateBytes(new Uint8Array(glb));
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
});

test('limits height maps independently from color textures and reports type and dimension mistakes', () => {
  assert.throws(() => source({ width: 2, height: 2, rgbe: 'AAAA' }, 'ground.mesh()'), { code: 'RG435' });
  for (const image of [{ ...steep, width: 513 }, { ...steep, height: 1 }]) {
    assert.throws(() => source(image, 'ground.mesh()'), { code: 'RG302', message: /2 to 512/ });
  }
  assert.throws(() => source(steep, 'ground.mesh()', 'heightField(map, 0m, 6m, 4m)'), { code: 'RG302' });
  assert.throws(() => source(steep, 'ground.heightAt(1s, 0m)'), /Length/);
  const media = { kind: 'image', width: 1024, height: 1024, picture() { return { ...this, pixels: Buffer.alloc(1024 * 1024 * 4, 255) }; } };
  const image = textureAsset(media);
  assert.ok(validateTextureAssets([image], assert.fail).has(image.id));
  assert.throws(() => textureAsset({ ...media, width: 1025 }), { code: 'RG435' });
});

const fog = method => core.sampleScene(source(steep, `scene3d([object3d("wall", box(8m, 8m, 2m).paint("#000000"), point3(0m, 0m, 0m))],
    orthographic(point3(0m, 0m, 6m), point3(0m, 0m, 0m), 4m)).lit(point3(0m, 1m, 0m)).${method}`), core.zero);
const atmosphere = [
  'withFog("#ffffff", 0m, 10m)',
  'withFog("#ffffff", 0m, 10m, "srgb")',
  'withHaze("#ffffff", 0.16651092, space = "srgb")',
  'withFog("#ffffff", 0m, 10m, "display").graded(2, "aces")',
  'withHaze("#ffffff", 0.16651092, space = "display").graded(0.5, "neutral")',
  'withFog("#ffffff", 0m, 20m, "display", "smooth").graded(0.75, "aces")',
  'withFog("#ffffff", 0m, 10m, "display").withBloom(0.1, 2).graded(2, "none")',
];
const draw = scene => {
  const surface = graphics.raster(80, 80);
  graphics.draw(surface, scene);
  return surface.pixels;
};

test('fog and exponential haze can mix in display space while linear light remains the default', () => {
  for (const [i, method] of atmosphere.entries()) {
    const pixels = draw(fog(method));
    const expected = [188, 128, 128, 128, 128, 40, 188][i];
    assert.ok(Math.abs(pixels[40 * 81 * 4] - expected) <= 1, `${method} gave ${pixels[40 * 81 * 4]}`);
  }
  assert.throws(() => fog('withFog("#ffffff", 0m, 10m, falloff = "unavailable")'), { code: 'RG308', message: /falloff/ });
  for (const method of ['withFog("#ffffff", 0m, 10m, "bad")', 'withHaze("#ffffff", 0.1, "bad")']) {
    assert.throws(() => fog(method), { code: 'RG308', message: /space/ });
  }
});

test('compares the fog options in WebGL and software', { skip: !process.env.RIFFGLASS_CHROME || !process.env.RIFFGLASS_MEDIA_TEST }, async t => {
  const renderer = await openOfflineWebGL(80, 80, process.env.RIFFGLASS_CHROME);
  t.after(() => renderer.close());
  const scenes = atmosphere.map(fog);
  const frames = await renderer.render(scenes);
  for (const [i, bytes] of frames.entries()) {
    const result = pictureDifference(decodeStill(bytes, 80).pixels, draw(scenes[i]));
    assert.ok(result.meanRGB <= 1 && result.shareOver8 === 0, JSON.stringify(result));
  }
});
