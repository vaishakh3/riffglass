import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { DoubleSide, FrontSide } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, validateTake } from '../src/project.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

const width = 160, height = 96;
const source = `
const sheetFront = sheet(1.4m, 2m, 1, 1).rotate(90deg, 0deg, 0deg).paint("#f4a766")
const sheetBack = sheetFront.rotate(0deg, 180deg, 0deg)
const trio = merge([
    sheetFront.at(-2m, 0m, 0m), sheetBack.doubleSided(), sheetBack.at(2m, 0m, 0m)
])
const veil = merge([
    sheetBack.doubleSided().at(-2m, 0m, 0.3m),
    sheetBack.at(0m, 0m, 0.3m),
    sheetFront.paint("#18abc4").at(0m, 0m, -0.6m),
    sheetBack.doubleSided().at(2m, 0m, -0.6m),
    sheetFront.paint("#e32d43").at(2m, 0m, 0.3m)
]).opacity(0.64)
const center = point3(0m, 0m, 0m)
const orth = orthographic(point3(0m, 0m, 5m), center, 4m)
`;
function value(expression, name = 'out') {
  const { declarations } = compile('main.rg', () => source + 'const out = ' + expression);
  return core.createEvaluator([...declarations]).evaluate('main.rg#' + name);
}
const frame = (mesh, lighting = '.lit(point3(0m, 0m, 1m), skyStrength = 0)', view = 'orth') =>
  core.sampleScene(value(`scene3d([object3d("sample", ${mesh}, center)], ${view}, "#000000")${lighting}`), core.zero);
function draw(scene) {
  const surface = graphics.raster(width, height);
  graphics.draw(surface, scene);
  return surface.pixels;
}
function pixel(bytes, x = 0) {
  const at = (height / 2 * width + width / 2 + x * 24) * 4;
  return [...bytes.slice(at, at + 3)];
}

test('doubleSided preserves topology, culls selectively and groups transparent depth by side', () => {
  const mesh = value('trio');
  const plain = value('trio.doubleSided(false)');
  const a = graphics.stageGeometry(mesh), b = graphics.stageGeometry(plain);
  assert.equal(a.ranges.length, 3);
  assert.equal(b.ranges.length, 1);
  assert.deepEqual(a.indices, b.indices);
  assert.deepEqual(a.vertices, b.vertices);
  assert.equal(a.indices.length, 18);
  assert.equal(plain.some(part => 'doubleSided' in part), false);
  const panes = graphics.stageGeometry(value('veil'));
  assert.deepEqual(graphics.paneSpans(panes.ranges).map(({ count }) => count), [6, 12, 6, 6]);
  assert.equal(graphics.paneSpans(graphics.stageGeometry(value('veil.doubleSided()')).ranges).length, 1);
  assert.throws(() => value('trio.doubleSided(1)'), /Bool/);
});

test('glTF keeps the flag on only the requested materials without duplicating triangles', async () => {
  const bytes = encodeGlb(meshBuffers(value('trio')), 'Vanes');
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numWarnings + issues.numErrors, 0, JSON.stringify(issues));
  const result = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  const sides = new Map();
  result.scene.traverse(node => {
    if (node.isMesh) sides.set(node.material.side, node.geometry.index.count / 3);
  });
  assert.deepEqual(sides, new Map([[DoubleSide, 2], [FrontSide, 4]]));
  const restored = importGlb(bytes);
  assert.equal(restored.length, 2);
  assert.equal(restored.find(p => p.doubleSided).polygons.length, 2);
  assert.equal(restored.find(p => !p.doubleSided).polygons.length, 4);
  const corrupt = Buffer.from(bytes);
  const offset = corrupt.indexOf('"doubleSided":true');
  assert.ok(offset > 0);
  corrupt.write('"doubleSided":null', offset);
  assert.throws(() => importGlb(corrupt), { code: 'RG443', message: /doubleSided/ });
});

test('a replay cannot opt into two-sided draws with a malformed material', () => {
  const { objects: [{ mesh }], view } = frame('trio');
  const sample = [view, '#000000', [['sample', 0, 0, 0, 0, 0, 1]]];
  const take = {
    format: 'riffglass.stage-take/1', tickRate: 24, startTick: 0, endTick: 1,
    version: 'a'.repeat(64), game: 'Test', binding: { name: 'sample', id: 'a' },
    scene: { assets: [mesh] }, samples: [sample, sample], schemas: [], events: [],
  };
  validateTake(take, 'Vanes.take');
  mesh[1].doubleSided = 'yes';
  assert.throws(() => validateTake(take, 'Vanes.take'), { code: 'RG305', message: /stage mesh/ });
});

// A red-channel normal perturbation turns toward +Y on a front face
// with the stored tangent [0,1,0]. The same tangent turns toward -Y on
// the reverse. Flipping only the geometric normal gives the wrong light.
function relief(sign) {
  const scene = frame('sheetBack.doubleSided()');
  scene.light.toSun = [0, 0.8 * sign, 0.6];
  const part = scene.objects[0].mesh[0];
  part.normalScale = 1;
  part.tangents = [Array(4).fill([0, 1, 0, 1])];
  part.normalMap = textureFromPixels(2, 2, Buffer.from(Array(4).fill([230, 128, 204, 255]).flat()));
  return scene;
}
function scenes() {
  const reflection = core.sampleScene(value(`scene3d([
    object3d("silver", sheet(7m, 5m, 1, 1).reflecting().doubleSided().rotate(-90deg, 0deg, 0deg), center),
    object3d("panels", trio, point3(0m, 0m, 7m))
], orth, "#000000").lit(point3(0m, 0m, -1m), skyStrength = 0)`), core.zero);
  return [
    frame('trio'), frame('trio', ''), frame('trio.material(0.2, 0.5).smooth()'),
    frame('veil'), relief(-1), relief(1), reflection,
    frame('trio', '.lit(point3(1m, 1m, 3m)).withShadows()', 'perspective(point3(0.4m, 1m, 6m), center, 41deg)'),
    frame('trio.doubleSided(false)'), frame('trio'),
  ];
}
function check(images) {
  for (const bytes of images.slice(0, 3)) {
    assert.deepEqual(pixel(bytes, -2), pixel(bytes));
    assert.ok(pixel(bytes)[0] > 100);
    assert.deepEqual(pixel(bytes, 2), [0, 0, 0]);
  }
  const veil = images[3];
  assert.ok(pixel(veil, -2)[0] > 100);
  assert.ok(pixel(veil)[2] > 95 && pixel(veil)[0] < 30);
  assert.ok(pixel(veil, 2)[0] > 110 && pixel(veil, 2)[1] < 50);
  assert.ok(pixel(images[4])[0] > 235 && pixel(images[5])[0] < 3);
  assert.ok(pixel(images[6])[0] > 180 && pixel(images[6], 2)[0] > 180);
  assert.deepEqual(pixel(images[6], -2), [0, 0, 0]);
  assert.deepEqual(pixel(images.at(-2)), [0, 0, 0]);
  assert.deepEqual(images.at(-1), images[0]);
}

test('software flips geometric, smoothed and mapped normals including reflected views', () => check(scenes().map(draw)));

for (const backend of ['webgl', 'webgpu']) test(backend + ' draws mixed faces, transparency and reverse normals', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const inputs = scenes();
  const renderer = await openOfflineBrowser(width, height, process.env.RIFFGLASS_CHROME, { antialias: false, renderer: backend })
    .catch(error => {
      if (backend === 'webgpu' && !process.env.RIFFGLASS_WEBGPU_TEST && error.notes?.some(note => note.includes('open a WebGPU adapter'))) return;
      throw error;
    });
  if (!renderer) return t.skip('No WebGPU adapter on this host.');
  t.after(() => renderer.close());
  const images = (await renderer.render(inputs)).map(png => decodeStill(png, width).pixels);
  check(images);
  for (const [i, bytes] of images.entries()) {
    const diff = pictureDifference(bytes, draw(inputs[i]));
    assert.ok(diff.meanRGB < 1 && diff.shareOver8 < 0.02, `frame ${i}: ${JSON.stringify(diff)}`);
  }
});
