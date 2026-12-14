import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, validateTake } from '../src/project.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';
import { openGameAssets, packGameAssets } from '../src/web-package.mjs';

function mesh(expression, bytes) {
  const { declarations } = compile('paint.rg', () => `
    ${bytes ? 'input original: Mesh = meshFile("test.glb")' : ''}
    const colors = rgbField(fieldInput("u"), fieldInput("v"), fieldInput("time"))
    const bones = skeleton([joint("root", point3(0m, 0m, 0m))])
    const turn = jointMotion(1s, [jointKey(0s, "root", roll = 45deg)])
    const Result = ${expression}
  `);
  const readMesh = () => importGlb(bytes, undefined, data => decodeStill(data, 512), textureFromPixels);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readMesh }).evaluate('paint.rg#Result');
}

const box = 'box(2m, 2m, 2m)';
const ramp = box + '.vertexColors(colors, 250ms)';
const code = bytes => JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
const encode = parts => encodeGlb(meshBuffers(parts), 'Paint');

function scene(mesh, lit = true, tilted = true) {
  return { kind: 'scene3d', background: '#303346',
    view: { mode: 'perspective', eye: tilted ? [1, 0.6, 4.5] : [0, 0, 4], target: [0, 0, 0], size: 48 },
    objects: [{ id: 'paint', mesh, position: [0, 0, 0], yaw: 0, scale: 1 }],
    ...(lit && { light: { toSun: [0.6, 0, 0.8], sun: '#ffffff', sunStrength: 0.4, sky: '#ffffff', skyStrength: 0.68 } }),
  };
}
const size = 95;
function image(frame, traced = false) {
  const surface = graphics.raster(size, size);
  graphics.draw(surface, traced ? { ...frame, tracing: { samples: 1, bounces: 1, seed: 18 } } : frame);
  return surface.pixels;
}
const middle = pixels => [...pixels.slice((size * size - 1) * 2, (size * size - 1) * 2 + 3)];

function card() {
  return {
    kind: 'solid', polygons: [[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]],
    size: [2, 2, 0.001], center: [0, 0, 0], color: '#ffffff',
    colors: [[[1, 0, 0], [0, 0, 1], [0, 0, 1], [1, 0, 0]]],
  };
}
const gray = textureFromPixels(4, 4, Buffer.from(Array.from({ length: 16 }, () => [173, 207, 122, 255]).flat()));

test('a vertex color is sampled once in mesh coordinates and follows a transform', () => {
  const [b] = mesh(ramp);
  assert.deepEqual(b.colors[0], [[1, 1, 0.25], [1, 0, 0.25], [0, 0, 0.25], [0, 1, 0.25]]);
  assert.equal(b.color, '#ffffff');
  const [moved] = mesh(ramp + '.rotate(24deg, 79deg, 0deg).at(1m, 0m, -4m).paint("#465668")');
  assert.deepEqual(moved.colors, b.colors);
  assert.equal(moved.color, '#465668');
  const [spatial] = mesh(box + '.vertexColors(rgbField(fieldInput("x").scale(0.5, 0.5), fieldInput("nz"), fieldValue(3)))');
  assert.deepEqual(spatial.colors[1], [[0, 1, 1], [1, 1, 1], [1, 1, 1], [0, 1, 1]]);
  assert.ok(!('colors' in mesh(ramp + '.withoutVertexColors()')[0]));
  for (const op of ['.vertexColors(colorField("#ffffff").multiply(fieldInput("facing")))',
    '.vertexColors(colors, 3601s)', '.vertexColors(time = 1s)', '.vertexColors().simplify(0.5, 0.12m)',
    '.subtract(box(1m, 1m, 1m).vertexColors())']) {
    assert.throws(() => mesh(box + op), { code: 'RG302', message: /vertex|color/i });
  }
});

test('the center of a red to blue ramp is linear purple in raster and path tracing', () => {
  const panel = card();
  const flat = { ...panel, colors: undefined, color: '#bc00bc' };
  for (const [lit, traced] of [[false, false], [true, false], [true, true]]) {
    const read = part => middle(image(scene([part], lit, false), traced));
    const actual = read(panel), expected = read(flat);
    assert.ok(actual[0] > 80 && actual[2] > 80 && actual[1] === 0, String(actual));
    assert.ok(actual.every((value, c) => Math.abs(value - expected[c]) <= 3), JSON.stringify({ actual, expected, lit, traced }));
  }
});

function examples() {
  const part = card();
  const metal = { ...part, material: { metallic: 0.2, roughness: 0.68, emissive: '#221300' }, color: '#a8efca' };
  const textured = { ...metal, texture: gray, uvs: [[[0, 1], [1, 1], [1, 0], [0, 0]]] };
  const plain = scene([{ ...part, colors: undefined }]);
  const actor = mesh(`scene3d([object3d("cube", ${ramp}.material(0.23, 0.51).skinned(bones)
    .withClip("turn", turn), point3(0m, 0m, 0m)).playing("turn")],
    perspective(point3(-1.43m, 1.08m, 4.43m), point3(0m, 0m, 0m), 48deg)).lit(point3(2m, 3m, 1m))`);
  const skinned = core.sampleScene(actor, core.zero);
  const detailed = { ...textured, tangents: [Array(4).fill([1, 0, 0, 1])], normalMap: gray, normalScale: 0.25,
    uvs1: [[[0, 0], [0, 1], [1, 1], [1, 0]]], placements: { normalMap: { set: 1, shift: [0, 0, 0, 1, 1], wrap: false } } };
  return [plain, scene([part]), scene([part], false), scene([metal]), scene([textured]), scene([textured], false),
    scene([{ ...textured, opacity: 0.57 }]), scene(mesh(ramp + '.material(0.16, 0.76)')),
    scene([detailed]), skinned, plain];
}

for (const renderer of ['webgl', 'webgpu']) test(renderer + ' interpolates in linear light and can switch back to flat color', {
  skip: !process.env.RIFFGLASS_CHROME || renderer === 'webgpu' && !process.env.RIFFGLASS_WEBGPU_TEST,
}, async t => {
  const surface = await openOfflineBrowser(size, size, process.env.RIFFGLASS_CHROME, { antialias: false, renderer });
  t.after(() => surface.close());
  const frames = examples();
  const results = await surface.render(frames);
  assert.deepEqual(results[0], results.at(-1));
  for (const [i, frame] of frames.entries()) {
    const cpu = image(frame), gpu = decodeStill(results[i], size).pixels;
    const error = pictureDifference(cpu, gpu);
    if (process.env.RIFFGLASS_PICTURE_REPORT) t.diagnostic(i + ' ' + JSON.stringify(error));
    assert.ok(error.meanRGB < 0.8 && error.p95MaxRGB <= 2, JSON.stringify({ i, error, cpu: middle(cpu), gpu: middle(gpu) }));
  }
});

test('painted corners stay separate at a seam, but compatible materials share one draw in Three.js', async () => {
  const pair = 'merge([box(1m, 1m, 1m).at(-0.5m, 0m, 0m).paint("#090104"), box(1m, 1m, 1m).at(0.5m, 0m, 0m).paint("#12b4d1")])';
  const before = mesh(pair), painted = mesh(pair + '.vertexColors()');
  const packed = meshBuffers(painted);
  assert.equal(meshBuffers(before).groups.length, 2);
  assert.equal(packed.groups.length, 1);
  assert.equal(packed.positions.length, 48 * 3);
  assert.ok(!meshBuffers(before).colors);
  const bytes = encode(painted);
  const { issues, info } = await validator.validateBytes(new Uint8Array(bytes));
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  assert.equal(info.drawCallCount, 1);
  assert.equal(info.totalTriangleCount, 24);
  const doc = code(bytes);
  const attr = doc.accessors[doc.meshes[0].primitives[0].attributes.COLOR_0];
  assert.deepEqual([attr.type, attr.componentType, attr.normalized], ['VEC4', 5123, true]);
  const imported = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
  const { geometry, material } = imported.scene.children[0];
  assert.equal(material.vertexColors, true);
  const color = geometry.attributes.color;
  assert.equal(color.count, 48);
  for (let i = 0; i < 48; i++) {
    const original = i < 24 ? [9, 1, 4] : [18, 180, 209];
    assert.deepEqual([color.getX(i), color.getY(i), color.getZ(i)].map(v => Math.round(graphics.srgb(v))), original);
    assert.equal(color.getW(i), 1);
  }
  const back = mesh('original', bytes);
  for (const lit of [false, true]) {
    assert.deepEqual(image(scene(before, lit)), image(scene(painted, lit)));
    assert.ok(pictureDifference(image(scene(before, lit)), image(scene(back, lit))).meanRGB < 0.25);
  }
  const separate = 'merge([box(1m, 1m, 1m).paint("#110000")%finish%, box(2m, 1m, 1m).paint("#000022")]).vertexColors()';
  for (const modifier of ['.material(0.07, 0.31)', '.opacity(0.42)', '.namedPart("rim")']) {
    assert.equal(meshBuffers(mesh(separate.replace('%finish%', modifier))).groups.length, 2);
  }
});

// Change a real exported document without relying on the exporter to
// produce its own test data for float, byte or interleaved attributes.
function fixture(componentType, size, values, change = () => {}) {
  const original = encode([card()]);
  const doc = code(original);
  const start = 28 + original.readUInt32LE(12);
  const primitive = doc.meshes[0].primitives[0];
  const attribute = doc.accessors[primitive.attributes.COLOR_0];
  const bytes = Buffer.from(original.subarray(start));
  const stride = 20;
  const data = Buffer.alloc(stride * attribute.count);
  for (let i = 0; i < attribute.count; i++) for (let c = 0; c < size; c++) {
    const offset = 4 + i * stride, v = values[i][c];
    if (componentType === 5126) data.writeFloatLE(v, offset + c * 4);
    else data.writeUInt8(Math.round(v * 255), offset + c);
  }
  const binary = Buffer.concat([bytes, data]);
  doc.buffers[0].byteLength = binary.length;
  attribute.bufferView = doc.bufferViews.push({ buffer: 0, byteOffset: bytes.length, byteLength: data.length, byteStride: stride }) - 1;
  Object.assign(attribute, { componentType, type: 'VEC' + size, byteOffset: 4, normalized: componentType !== 5126 });
  change(attribute, doc.materials[primitive.material], doc);
  const text = Buffer.from(JSON.stringify(doc));
  const chunk = Buffer.alloc((text.length + 3) & ~3, 32);
  text.copy(chunk);
  const head = Buffer.from(original.subarray(0, 20));
  const tail = Buffer.from(original.subarray(start - 8, start));
  head.writeUInt32LE(28 + chunk.length + binary.length, 8);
  head.writeUInt32LE(chunk.length, 12);
  tail.writeUInt32LE(binary.length);
  return Buffer.concat([head, chunk, tail, binary]);
}

test('interleaved glTF colors respect mirrored winding, alpha mode, layout and value bounds', () => {
  const colors = [[1, 0, 0, 0.5], [0, 1, 0, 0.5], [0, 0, 1, 0.5], [1, 0, 1, 0.5]];
  for (const type of [5121, 5126]) for (const width of [3, 4]) {
    const bytes = fixture(type, width, colors, (attr, material, doc) => {
      doc.nodes[0].scale = [-1, 1, 1];
      material.alphaMode = 'BLEND';
      material.pbrMetallicRoughness.baseColorFactor[3] = 0.4;
    });
    const [part] = importGlb(bytes);
    assert.deepEqual(part.colors[0], [colors[0], colors[2], colors[1]].map(c => c.slice(0, 3)));
    assert.equal(part.opacity, 0.4 * (width === 3 ? 1 : type === 5126 ? 0.5 : 128 / 255));
  }
  for (const change of [{ type: 'VEC2' }, { count: 3 }, { normalized: true }]) {
    assert.throws(() => importGlb(fixture(5126, 3, colors, attr => Object.assign(attr, change))), /COLOR_0/);
  }
  assert.throws(() => importGlb(fixture(5121, 3, colors, attr => { attr.normalized = false; })), /COLOR_0/);
  for (const invalid of [NaN, Infinity, 1.01, -0.05]) {
    assert.throws(() => importGlb(fixture(5126, 3, [[0, invalid, 0], ...colors.slice(1)])), /vertex colors/);
  }
  colors[1][3] = 1;
  assert.equal(importGlb(fixture(5126, 4, colors))[0].opacity, undefined);
  assert.throws(() => importGlb(fixture(5126, 4, colors, (attr, mat) => { mat.alphaMode = 'BLEND'; })), /uniform vertex alpha/);
});

test('subdivision, displacement, skin animation, standalone packing and GLB retain vertex paint', async () => {
  const [original] = mesh(ramp);
  const [more] = mesh(ramp + '.displaced(0.03m, fieldValue(1), 1)');
  assert.equal(more.colors.length, 48);
  assert.deepEqual(more.colors[0][0], original.colors[0][0]);
  assert.deepEqual(more.colors[0][1], [1, 0.5, 0.25]);
  const [snow] = mesh('sheet(1m, 1m, 4, 4).vertexColors(colors).raised(0.04m, 2, 22)');
  assert.equal(snow.colors.length, snow.polygons.length);
  assert.ok(snow.colors.every((t, i) => t.every(([r, g], j) => r === snow.uvs[i][j][0] && g === snow.uvs[i][j][1])));
  const [turned] = mesh(ramp + '.posed(bones, turn, 0s)');
  const suit = ramp + '.material(0.12, 0.67).skinned(bones).withClip("tilt", turn)';
  const skin = mesh(suit);
  const animated = mesh(`scene3d([object3d("box", ${suit}, point3(0m, 0m, 0m)).playing("tilt")],
    orthographic(point3(0m, 0m, 5m), point3(0m, 0m, 0m), 4m))`);
  const pose = core.sampleScene(animated, core.zero).objects[0].actor.pose;
  assert.deepEqual(turned.colors, pose.mesh[0].colors);
  assert.equal(turned.colors.length, 12);
  const stored = await openGameAssets(packGameAssets(core, [], [['test', skin]], deflateSync), core.mapNames);
  const rest = stored.models[0][1];
  assert.deepEqual(rest[0].colors, original.colors);
  const buffers = rest.drawMesh.skinBuffers;
  assert.equal(buffers.vertexColors, true);
  assert.ok(!buffers.paint);
  assert.deepEqual(buffers.vertices, graphics.skinBuffers(pose.geometry).vertices);
  const bytes = encode(skin);
  const { issues } = await validator.validateBytes(new Uint8Array(bytes));
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
  const [glb] = importGlb(bytes);
  assert.ok(glb.skin);
  assert.ok(glb.colors.every((tri, i) => tri.every((p, j) => p.every((v, c) => Math.abs(v - turned.colors[i][j][c]) <= 1 / 65535))));
});

test('a stage recording only accepts a linear RGB triple at every face corner', () => {
  const part = card();
  const { view, background, light } = scene([part]);
  const sample = [view, background, [['paint', 0, 0, 0, 0, 0, 1]], light];
  const take = {
    format: 'riffglass.stage-take/1', tickRate: 24, startTick: 0, endTick: 1,
    version: 'a'.repeat(64), game: 'Test', binding: { name: 'paint', id: 'a' },
    scene: { assets: [[part]] }, samples: [sample, sample], schemas: [], events: [],
  };
  assert.deepEqual(validateTake(structuredClone(take), 'test.take', undefined, { hydrate: true }).scene.assets[0][0], part);
  for (const bad of [[], [[1, 2]], null, 'red', ...[[0], [0, 1, -1], [0, 0, 1, 1], [0, 0, NaN], [1.1, 0, 0]]
    .map(v => [[v, ...part.colors[0].slice(1)]])]) {
    const changed = structuredClone(take);
    changed.scene.assets[0][0].colors = bad;
    assert.throws(() => validateTake(changed, 'malformed.take'), { code: 'RG305', message: /stage mesh/ });
  }
});
