import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import validator from 'gltf-validator';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { core, validateTake } from '../src/project.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

const picture = (normal = false) => textureFromPixels(4, 4, Buffer.from(Array.from({ length: 16 }, (_, i) => normal
  ? [42 + 53 * (i % 4), 199 - 41 * (i >> 2), 222, 255] : [15 + 15 * i, 52 + 58 * (i % 4), 193 - 43 * (i >> 2), 255]).flat()));
const paint = picture(), dents = picture(true);
const layouts = {
  texture: { set: 0, shift: [0.15, -0.13, 0.34, 1.27, 0.55], wrap: true },
  normalMap: { set: 1, shift: [0.37, 0.65, 0.92, 0.89, 1.11], wrap: true },
  surfaceMap: { set: 0, shift: [0.91, -0.18, 0, -0.77, 1.6], wrap: false },
  shadeMap: { set: 1, shift: [-0.42, 0.19, -0.22, 0.72, 1.7], wrap: false },
  glowMap: { set: 1, shift: [0.26, -0.64, -0.69, 1.14, -1.53], wrap: true },
};
function panel(keys = Object.keys(layouts)) {
  return {
    kind: 'solid', polygons: [[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]],
    center: [0, 0, 0], size: [2, 2, 0.001], color: '#dab89a',
    uvs: [[[0, 1], [1, 1], [1, 0], [0, 0]]],
    uvs1: [[[0, 0.125], [0, 1], [1, 1], [1, 0.125]]],
    placements: Object.fromEntries(keys.map(key => [key, layouts[key]])),
    material: { metallic: 0.63, roughness: 0.74, emissive: keys.includes('glowMap') ? '#8c4d32' : '#000000' },
    ...Object.fromEntries(keys.map(name => [name, name === 'normalMap' ? dents : paint])),
    ...(keys.includes('normalMap') && { normalScale: 0.85, tangents: [Array(4).fill([1, 0, 0, 1])] }),
  };
}
const encode = mesh => encodeGlb(meshBuffers(mesh), 'Panel');
const documentOf = bytes => JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
function read(bytes, expression = 'model') {
  const { declarations } = compile('test.rg', () => `input model: Mesh = meshFile("panel.glb")
const Output = ${expression}`);
  const readMesh = () => importGlb(bytes, undefined, data => decodeStill(data, 512), textureFromPixels);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readMesh }).evaluate('test.rg#Output');
}
function scene(part) {
  return { kind: 'scene3d', background: '#263449',
    view: { mode: 'perspective', eye: [0.28, 0.09, 3], target: [0, 0, 0], size: 45 },
    objects: [{ id: 'textured', mesh: [part], position: [0, 0, 0], yaw: 0, scale: 1 }],
    light: { toSun: [0.6, 0, 0.8], sun: '#ffffff', sunStrength: 0.75, sky: '#efebff', skyStrength: 0.45 },
  };
}
function image(frame, traced) {
  const surface = graphics.raster(53, 53);
  graphics.draw(surface, traced ? { ...frame, tracing: { samples: 1, bounces: 1, seed: 23 } } : frame);
  return surface.pixels;
}
const hash = pixels => createHash('sha256').update(pixels).digest('hex');

// Replace a single map's declaration with explicit transformed corners.
function baked(part, key) {
  const { placements, uvs, uvs1, ...rest } = part;
  const { set, shift: [x, y, rotation, sx, sy], wrap } = placements[key];
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const coords = (set ? uvs1 : uvs).map(face => face.map(([u, v]) => [
    x + u * sx * c + v * sy * s, y - u * sx * s + v * sy * c,
  ]));
  return { ...rest, uvs: coords, ...(wrap && { repeat: [1, 1] }) };
}

test('a two-layout GLB keeps five independent placements and two samplers for the same pixels', async () => {
  const file = encode([panel()]);
  for (const asset of [file, encode(read(file))]) {
    const { issues } = await validator.validateBytes(asset);
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    const doc = documentOf(asset);
    const attributes = doc.meshes[0].primitives[0].attributes;
    assert.notEqual(attributes.TEXCOORD_0, attributes.TEXCOORD_1);
    assert.equal(doc.images.length, 2);
    assert.equal(doc.textures.length, 3);
    const [part] = read(asset);
    assert.deepEqual(part.placements, layouts);
    assert.equal(part.uvs1.length, 2);
    assert.deepEqual(part.uvs1[0], panel().uvs1[0].slice(0, 3));
    assert.equal(part.normalMap.id, dents.id);
    assert.equal(hash(image(scene(part))), hash(image(scene(panel()))));
  }
  const [retained] = read(file, 'model.scale(2, 1, 1).rotate(0deg, 15deg, 0deg).smooth()');
  assert.deepEqual(retained.placements, layouts);
  assert.ok(retained.uvs1);
  const [unwrapped] = read(file, 'model.unwrap()');
  assert.equal(unwrapped.placements, undefined);
  assert.equal(unwrapped.uvs1, undefined);
  const mixed = meshBuffers([panel(), { ...panel(), placements: { ...layouts, shadeMap: layouts.normalMap } }]);
  assert.equal(mixed.groups.length, 2);
  assert.equal(mixed.uvs1.length, mixed.uvs.length);
  const seam = panel();
  seam.uvs1[0][0] = [0.25, 0.5];
  assert.equal(meshBuffers([panel(), seam]).positions.length / 3, 5);
});

test('a texture atlas remaps implicit and explicit UVs before sampling and shares one draw and GLB material', async () => {
  const model = encode([panel()]);
  const tiles = read(model, `merge([
    box(1m, 1m, 1m).uvRegion(0, 0, 0.5, 0.5),
    wheel(0.5m, 0.3m, 8).uvRegion(0.5, 0, 0.5, 0.5),
    sheet(1m, 1m, 2, 2).uvRegion(0, 0.5, 1, 0.5).uvRegion(0.25, 0, 0.5, 1)
  ])`).map(part => ({ ...part, texture: paint }));
  for (const [i, region] of [[0, [0, 0, 0.5, 0.5]], [1, [0.5, 0, 1, 0.5]], [2, [0.25, 0.5, 0.75, 1]]]) {
    const part = tiles[i], points = part.uvs.flat();
    assert.equal(part.kind, 'solid');
    const u = points.map(p => p[0]), v = points.map(p => p[1]);
    assert.deepEqual([Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)], region);
  }
  assert.equal(graphics.stageGeometry(tiles).ranges.length, 1);
  const file = encode(tiles), { issues } = await validator.validateBytes(file);
  assert.equal(issues.numErrors + issues.numWarnings, 0);
  assert.equal(documentOf(file).meshes[0].primitives.length, 1);
  assert.deepEqual(meshBuffers(read(file)).uvs, meshBuffers(tiles).uvs);
  const [stored] = read(model), [next] = read(model, 'model.uvRegion(0.5, 0.25, 0.25, 0.5)');
  assert.deepEqual(next.placements, stored.placements);
  assert.deepEqual(next.uvs1, stored.uvs1);
  assert.deepEqual(next.uvs, stored.uvs.map(face => face.map(([u, v]) => [0.5 + u * 0.25, 0.25 + v * 0.5])));
  assert.deepEqual(next.tangents, stored.tangents);
  for (const invalid of ['0, 0, 0, 1', '-0.01, 0, 1, 1', '0.5, 0, 0.51, 1', '0, 0.5, 1, 0.51']) {
    assert.throws(() => read(model, 'model.uvRegion(' + invalid + ')'), { code: 'RG302' });
  }
});

test('independent paint, normals, material, occlusion and light agree with hand-placed corners', () => {
  for (const key of Object.keys(layouts)) {
    for (const soft of [false, true]) {
      const part = { ...panel([key]), soft };
      const placed = scene(part), expected = scene(baked(part, key));
      for (const tracing of [false, true]) {
        const actual = image(placed, tracing), reference = image(expected, tracing);
        const different = Array.from(actual, (value, at) => Math.abs(value - reference[at])).filter(Boolean);
        if (process.env.RIFFGLASS_PICTURE_REPORT && different.length) console.log({ key, soft, tracing, count: different.length, max: Math.max(...different) });
        assert.ok(!different.length, `${key} soft=${soft} traced=${tracing}, ${different.length} changed, max ${Math.max(...different)}`);
      }
      if (key === 'texture') assert.equal(hash(image({ ...placed, light: undefined })), hash(image({ ...expected, light: undefined })));
      assert.notEqual(hash(image(placed)), hash(image(scene({ ...part, placements: undefined }))), key);
    }
  }
});

test('all layouts survive capture and validate before a replay is hydrated', () => {
  const part = panel();
  const { meshes, textures } = core.packTextureMeshes([[part]]);
  const { view, background, light } = scene(part);
  const frame = [view, background, [['textured', 0, 0, 0, 0, 0, 1]], light];
  const take = {
    format: 'riffglass.stage-take/1', tickRate: 24, startTick: 0, endTick: 1,
    version: 'a'.repeat(64), game: 'Test', binding: { name: 'textured', id: 'a' },
    scene: { assets: meshes }, textures, samples: [frame, frame], schemas: [], events: [],
  };
  const checked = validateTake(JSON.parse(JSON.stringify(take)), 'Panel.take', undefined, { hydrate: true });
  assert.deepEqual(checked.scene.assets[0][0], part);
  for (const changed of [{ uvs1: [] }, { uvs1: undefined }, { uvs1: [[[1, 0]]] }, { repeat: [1, 65] },
    { placements: { lightMap: layouts.texture } }, { placements: [] },
    ...[{ shift: [0, 0] }, { set: 2 }, { set: -1 }, { shift: [0, 1, 2, 3, Infinity] }, { wrap: 1 }].map(change => (
      { placements: { surfaceMap: { ...layouts.surfaceMap, ...change } } }))]) {
    const damaged = structuredClone(take);
    Object.assign(damaged.scene.assets[0][0], changed);
    assert.throws(() => validateTake(damaged, 'Bad.take'), { code: 'RG305', message: /stage mesh/ });
  }
});

test('WebGL switches between separate and shared coordinates, with and without tangents', {
  skip: !process.env.RIFFGLASS_CHROME,
}, async t => {
  const renderer = await openOfflineWebGL(53, 53, process.env.RIFFGLASS_CHROME, { antialias: false });
  t.after(() => renderer.close());
  const independent = panel();
  const frames = [independent, { ...independent, placements: undefined }, { ...independent, soft: true },
    { ...independent, tangents: undefined }, ...Object.keys(layouts).map(key => panel([key])), independent].map(part => scene(part));
  const results = await renderer.render(frames);
  assert.deepEqual(results[0], results.at(-1));
  for (const [i, frame] of frames.entries()) {
    const gpu = decodeStill(results[i], 53).pixels, cpu = image(frame);
    let error = 0;
    for (let at = 0; at < gpu.length; at++) error += Math.abs(gpu[at] - cpu[at]);
    const mean = error / (53 * 53 * 3);
    if (process.env.RIFFGLASS_PICTURE_REPORT) console.log({ frame: i, mean });
    assert.ok(mean < 1, `frame ${i}, mean error ${mean}`);
  }
});
