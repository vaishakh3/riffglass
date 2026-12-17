import assert from 'node:assert/strict';
import { voice } from './fixtures/expressions.mjs';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import validator from 'gltf-validator';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { rigProblem, rigValueLimit, rotationTracks } from '../src/skeleton.mjs';
import { unpackDraco } from '../src/draco.mjs';
import { createRequire } from 'node:module';

const repository = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(repository, 'bin', 'riffglass.mjs');
const source = body => {
  const { declarations } = compile('main.rg', () => `const Output = ${body}`);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Output');
};
const exported = body => Buffer.from(encodeGlb(meshBuffers(source(body)), 'model'));
const imported = (bytes, body = 'model') => {
  const { declarations } = compile('main.rg', () => `input model: Mesh = meshFile("m.glb")\nconst Output = ${body}`);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readMesh: () => importGlb(bytes) }).evaluate('main.rg#Output');
};
function shape(parts) {
  const { positions, groups, min, max } = meshBuffers(parts);
  let volume = 0;
  let triangles = 0;
  const point = index => [positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]];
  for (const { indices } of groups) for (let at = 0; at < indices.length; at += 3) {
    const [a, b, c] = [point(indices[at]), point(indices[at + 1]), point(indices[at + 2])];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    triangles++;
  }
  return { volume, triangles, min, max };
}
const near = (actual, expected, tolerance = 1e-4) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

// Builds a GLB from a glTF document and one binary buffer.
function glb(document, binary = Buffer.alloc(0)) {
  let json = Buffer.from(JSON.stringify(document));
  json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const bin = Buffer.concat([binary, Buffer.alloc((4 - binary.length % 4) % 4)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + (bin.length ? 8 + bin.length : 0), 8);
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(data.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, data]);
  };
  return Buffer.concat([header, chunk(0x4e4f534a, json), ...(bin.length ? [chunk(0x004e4942, bin)] : [])]);
}

// A unit right-angled tetrahedron: interleaved positions with padding, 8-bit indices.
function tetrahedron(node = {}, extra = {}) {
  const points = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const vertices = Buffer.alloc(4 * 16);
  points.forEach((point, index) => point.forEach((value, axis) => vertices.writeFloatLE(value, index * 16 + axis * 4)));
  const indices = Buffer.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
  return glb({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ children: [1], translation: [0, 2, 0] }, { mesh: 0, name: 'wedge', ...node }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0.5, roughnessFactor: 0.25 }, emissiveFactor: [0, 0, 1] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5121, count: 12, type: 'SCALAR' },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 64, byteStride: 16, target: 34962 }, { buffer: 0, byteOffset: 64, byteLength: 12, target: 34963 }],
    buffers: [{ byteLength: 76 }],
    ...extra,
  }, Buffer.concat([vertices, indices]));
}

test('re-imports an exported GLB with the same shape, part keys, paint and surface values', async () => {
  const body = `merge([
    revolve([point2(0m, 0m), point2(1m, 0m), point2(1m, 2m), point2(0m, 2m)], 16).paint("#3366cc").material(1, 0.25).namedPart("drum"),
    box(1m, 1m, 1m).at(3m, 0.5m, 0m).paint("#ffcc00").material(0, 0.9, "#ff8800").namedPart("crate/lid")
  ])`;
  const before = source(body);
  const after = imported(exported(body));
  const [a, b] = [shape(before), shape(after)];
  assert.equal(b.triangles, a.triangles);
  near(b.volume, a.volume, 1e-4);
  for (let axis = 0; axis < 3; axis++) { near(b.min[axis], a.min[axis], 1e-5); near(b.max[axis], a.max[axis], 1e-5); }
  assert.deepEqual(after.map(part => [part.key, part.color, part.material]), [
    ['drum', '#3366cc', { metallic: 1, roughness: 0.25, emissive: '#000000' }],
    ['crate/lid', '#ffcc00', { metallic: 0, roughness: 0.9, emissive: '#ff8800' }],
  ]);
  // A second export of the import is a valid file and is stable from then on.
  const second = Buffer.from(encodeGlb(meshBuffers(after), 'model'));
  const report = await validator.validateBytes(new Uint8Array(second));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  assert.deepEqual(Buffer.from(encodeGlb(meshBuffers(imported(second)), 'model')), second);
});

test('a see-through part is exported as a blended glTF material and comes back with its opacity', async () => {
  const body = `merge([box(1m, 1m, 1m).paint("#3366cc").namedPart("frame"), box(2m, 1m, 0.1m).at(0m, 2m, 0m).paint("#99ccff").material(0, 0.2).namedPart("glass").opacity(0.25)]).opacityPart("frame", 1)`;
  const bytes = exported(body);
  const report = await validator.validateBytes(new Uint8Array(bytes));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  const { materials } = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  assert.deepEqual(materials.map(material => [material.alphaMode, material.pbrMetallicRoughness.baseColorFactor[3]]), [[undefined, 1], ['BLEND', 0.25]]);
  assert.deepEqual(imported(bytes).map(part => [part.key, part.opacity]), [['frame', undefined], ['glass', 0.25]]);
  assert.deepEqual(Buffer.from(encodeGlb(meshBuffers(imported(bytes)), 'model')), bytes);
  // Another tool's opaque material with a base alpha below one stays solid; a blended alpha of zero is kept just visible.
  const other = alpha => imported(tetrahedron({}, { materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, alpha[0]] }, ...(alpha[1] && { alphaMode: alpha[1] }) }] }))[0].opacity;
  assert.deepEqual([other([0.5]), other([0.5, 'BLEND']), other([0, 'BLEND']), other([1, 'BLEND'])], [undefined, 0.5, 1 / 255, undefined]);
});

test('applies node transforms, strides and mirrored nodes from a GLB written by another tool', async () => {
  const report = await validator.validateBytes(new Uint8Array(tetrahedron()));
  assert.equal(report.issues.numErrors, 0, JSON.stringify(report.issues.messages));
  const [part] = imported(tetrahedron());
  assert.deepEqual([part.key, part.color, part.material], ['wedge', '#ff0000', { metallic: 0.5, roughness: 0.25, emissive: '#0000ff' }]);
  let measured = shape([part]);
  near(measured.volume, 1 / 6);
  assert.deepEqual([measured.min, measured.max], [[0, 2, 0], [1, 3, 1]]);
  // Scale, quarter turn about Y, then the parent's lift: x maps to -z.
  const turned = shape(imported(tetrahedron({ scale: [2, 2, 2], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], translation: [5, 0, 0] })));
  near(turned.volume, 8 / 6);
  [[5, 2, -2], [7, 4, 0]].forEach((corner, at) => corner.forEach((value, axis) => near([turned.min, turned.max][at][axis], value, 1e-5)));
  // A mirrored node keeps faces pointing outward.
  measured = shape(imported(tetrahedron({ scale: [-1, 1, 1] })));
  near(measured.volume, 1 / 6);
  assert.deepEqual([measured.min[0], measured.max[0]], [-1, 0]);
  // The import takes part in ordinary mesh operations.
  near(shape(imported(tetrahedron(), 'model.scale(2, 2, 2).rotate(0deg, 90deg, 0deg).paint("#00ff00")')).volume, 8 / 6);
});

test('refuses GLB content outside the supported subset with RG443', () => {
  const refuse = (bytes, message) => assert.throws(() => importGlb(bytes), error => error.code === 'RG443' && message.test(error.message),
    `expected ${message}`);
  const good = tetrahedron();
  refuse(Buffer.alloc(0), /not a binary glTF/);
  refuse(Buffer.from('{"asset":{"version":"2.0"}}'), /not a binary glTF/);
  refuse(good.subarray(0, good.length - 9), /cut short/);
  refuse(tetrahedron({}, { extensionsRequired: ['KHR_draco_mesh_compression'] }), /KHR_draco_mesh_compression/);
  refuse(tetrahedron({}, { buffers: [{ byteLength: 76, uri: 'model.bin' }] }), /external buffers/);
  refuse(tetrahedron({}, { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 1 }] }] }), /triangle lists/);
  refuse(tetrahedron({}, { meshes: [{ primitives: [{ attributes: { POSITION: 7 } }] }] }), /missing accessor/);
  refuse(tetrahedron({}, { nodes: [{ children: [1] }, { mesh: 0, children: [0] }] }), /node tree/);
  refuse(tetrahedron({ translation: [1e9, 0, 0] }), /within 500 m/);
  refuse(tetrahedron({ scale: [0, 0, 0] }), /no triangles/);
  const accessors = count => [
    { bufferView: 0, componentType: 5126, count, type: 'VEC3' }, { bufferView: 1, componentType: 5121, count: 12, type: 'SCALAR' },
  ];
  refuse(tetrahedron({}, { accessors: accessors(5) }), /outside its binary data/);
  refuse(tetrahedron({}, { accessors: accessors(3) }), /past its vertices/);
});

test('answers every single-field change to a GLB document with a mesh or RG443', () => {
  let seed = 11;
  const next = () => ((seed = seed * 1103515245 + 12345 >>> 0) >>> 8) / 2 ** 24;
  const pick = list => list[Math.floor(next() * list.length)];
  const junk = [null, -1, 1e308, 0.5, '', 'x'.repeat(300), [], {}, true, 2 ** 31, 4294967295, 'VEC3', [0], NaN];
  const good = tetrahedron();
  const length = good.readUInt32LE(12);
  const original = good.subarray(20, 20 + length).toString();
  const binary = good.subarray(20 + length + 8);
  function paths(value, at = [], found = []) {
    if (value && typeof value === 'object') for (const key of Object.keys(value)) { found.push([...at, key]); paths(value[key], [...at, key], found); }
    return found;
  }
  let refused = 0;
  for (let round = 0; round < 600; round++) {
    const document = JSON.parse(original);
    const path = pick(paths(document));
    let parent = document;
    for (const key of path.slice(0, -1)) parent = parent[key];
    if (next() < 0.25) Array.isArray(parent) ? parent.splice(path.at(-1), 1) : delete parent[path.at(-1)];
    else parent[path.at(-1)] = pick(junk);
    try {
      const parts = imported(glb(document, binary));
      assert.ok(parts.length >= 1 && parts.every(part => part.kind === 'solid'));
    } catch (error) {
      assert.equal(error.code, 'RG443', `${path.join('.')} → ${error.stack}`);
      refused++;
    }
  }
  assert.ok(refused > 200, `${refused} changes were refused`);
  // Random damage to the binary part never escapes either.
  for (let round = 0; round < 200; round++) {
    const bytes = Buffer.from(good);
    bytes[Math.floor(next() * bytes.length)] = Math.floor(next() * 256);
    try { imported(bytes); } catch (error) { assert.equal(error.code, 'RG443', error.stack); }
  }
});

test('builds an asset from an imported GLB in a clean project and tracks the file as an input', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-import-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(repository, 'templates', 'asset', 'riffglass.lock.json'), join(root, 'riffglass.lock.json'));
  writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, language: '0.1', name: 'Import', entry: 'main.rg' }));
  mkdirSync(join(root, 'models'));
  writeFileSync(join(root, 'models', 'wedge.glb'), tetrahedron());
  writeFileSync(join(root, 'main.rg'), readFileSync(join(repository, 'docs', 'examples', 'import.rg')));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args, '--json', '--project', root], { encoding: 'utf8' });
  let result = run('build', 'Pair');
  assert.equal(result.status, 0, result.stderr);
  const [{ output, manifest, fingerprint }] = JSON.parse(result.stdout);
  const pair = importGlb(readFileSync(join(root, output)));
  assert.deepEqual(pair.map(part => part.key), ['left/wedge', 'right/wedge']);
  const recorded = JSON.parse(readFileSync(join(root, manifest)));
  assert.match(JSON.stringify(recorded), /models\/wedge\.glb/);
  // Editing the model rebuilds the asset; restoring it is cached again.
  assert.equal(JSON.parse(run('build', 'Pair').stdout)[0].cached, true);
  writeFileSync(join(root, 'models', 'wedge.glb'), tetrahedron({ scale: [2, 1, 1] }));
  const rebuilt = JSON.parse(run('build', 'Pair').stdout)[0];
  assert.equal(rebuilt.cached, false);
  assert.notEqual(rebuilt.fingerprint, fingerprint);
  // A damaged model is reported at the source call.
  writeFileSync(join(root, 'models', 'wedge.glb'), tetrahedron().subarray(0, 100));
  result = run('check', 'Pair');
  assert.equal(result.status, 1);
  const diagnostic = JSON.parse(result.stderr);
  assert.deepEqual([diagnostic.code, diagnostic.location.file, diagnostic.location.line], ['RG443', 'main.rg', 3]);
});

test('cuts a closed imported mesh and refuses one with a missing face in a Boolean', () => {
  const whole = exported('box(2m, 2m, 2m)');
  near(shape(imported(whole, 'model.subtract(box(1m, 1m, 4m))')).volume, 6);
  near(shape(imported(whole, 'box(1m, 1m, 4m).intersect(model)')).volume, 2);
  // Dropping the last triangle leaves a hole with three unmatched edges.
  const size = whole.readUInt32LE(12);
  const document = JSON.parse(whole.toString('utf8', 20, 20 + size));
  const indices = document.accessors[document.meshes[0].primitives[0].indices];
  indices.count -= 3;
  const holed = glb(document, whole.subarray(20 + size + 8));
  assert.equal(shape(imported(holed)).triangles, 11);
  assert.throws(() => imported(holed, 'model.subtract(box(1m, 1m, 4m))'),
    { code: 'RG302', message: 'Part "model" is not a closed solid: 3 of its edges have no matching face on the other side.' });
  assert.throws(() => imported(holed, 'box(1m, 1m, 4m).union(model)'),
    { code: 'RG302', message: 'The mesh given to union is not a closed solid: 3 of its edges have no matching face on the other side.' });
});

test('re-imports normal, surface, glow and shade images, and draws the same lit frame', async () => {
  const { decodeStill } = await import('../src/ingest.mjs');
  const { textureFromPixels } = await import('../src/texture-assets.mjs');
  const image = seed => textureFromPixels(4, 4, Buffer.from(Array.from({ length: 64 }, (_, at) => at % 4 === 3 ? 255 : (at * 37 + seed * 91) % 256)));
  const bank = { 'bumps.png': image(1), 'finish.png': image(2), 'glow.png': image(3), 'shade.png': image(4) };
  const head = Object.keys(bank).map(name => `input ${name.slice(0, -4)}: Texture = textureFile("${name}")`).join('\n');
  const body = `merge([
    box(1m, 1m, 1m).unwrap().material(0.8, 0.9, "#ff8040").withNormalMap(bumps, 2).withSurfaceMap(finish).withGlowMap(glow).withShadeMap(shade).namedPart("all"),
    box(1m, 2m, 1m).at(3m, 0m, 0m).paint("#808080").unwrap().material(0, 0.5).withGlowMap(glow).namedPart("dark"),
    box(1m, 1m, 1m).at(-3m, 0m, 0m).unwrap().withGlowMap(glow).withShadeMap(shade).namedPart("plain")
  ])`;
  const scene = mesh => `${head}\n${mesh}\nconst view = perspective(point3(5m, 4m, 7m), point3(0m, 0.3m, 0m), 40deg)
video Look { sequence [sceneShot(scene3d([object3d("thing", thing, point3(0m, 0m, 0m))], view, background = "#203040").lit(point3(1m, 2m, 0.5m), sunStrength = 2, skyStrength = 0.5), 1s)] }
const Output = thing`;
  const evaluate = (text, host) => core.createEvaluator(JSON.parse(JSON.stringify([...compile('main.rg', () => text).declarations])), host);
  const authored = evaluate(scene(`const thing = ${body}`), { readTexture: path => bank[path] });
  const before = authored.evaluate('main.rg#Output');
  const bytes = Buffer.from(encodeGlb(meshBuffers(before), 'model'));
  const report = await validator.validateBytes(new Uint8Array(bytes));
  assert.equal(report.issues.numErrors, 0, JSON.stringify(report.issues.messages));
  const after = importGlb(bytes, undefined, picture => decodeStill(picture, 512), textureFromPixels);
  const maps = parts => parts.map(part => [part.key, part.normalMap?.id, part.normalScale, part.surfaceMap?.id, part.glowMap?.id, part.shadeMap?.id]);
  assert.deepEqual(maps(after), maps(before));
  assert.deepEqual(maps(after)[0].slice(1), [bank['bumps.png'].id, 2, bank['finish.png'].id, bank['glow.png'].id, bank['shade.png'].id]);
  assert.deepEqual(importGlb(bytes).map(part => [part.normalMap, part.surfaceMap, part.glowMap, part.shadeMap]), Array(3).fill(Array(4).fill(undefined)), 'without a decoder the images are left out');

  const draw = evaluator => {
    const surface = graphics.raster(160, 160);
    graphics.draw(surface, core.timeline(evaluator.evaluate('main.rg#Look')).sample(core.decimal(0)));
    return surface.pixels;
  };
  const reread = evaluate(scene('input model: Mesh = meshFile("m.glb")\nconst thing = model'), { readTexture: path => bank[path], readMesh: () => after });
  const [first, second] = [draw(authored), draw(reread)];
  let [far, lit] = [0, 0];
  for (let at = 0; at < first.length; at++) {
    if (Math.abs(first[at] - second[at]) > 2) far++;
    if (at % 4 === 0 && first[at] !== 32) lit++;
  }
  assert.ok(lit > 2000, `the boxes cover ${lit} pixels`);
  assert.ok(far <= lit * 0.01, `${far} channel values differ by more than 2`);

  // Each edit also drops the materials' names, which leaves room in the file for the changed value.
  const edited = change => {
    const document = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    for (const material of document.materials) delete material.name;
    change(document.materials);
    const json = Buffer.from(JSON.stringify(document).padEnd(bytes.readUInt32LE(12)));
    assert.equal(json.length, bytes.readUInt32LE(12));
    return Buffer.concat([bytes.subarray(0, 20), json, bytes.subarray(20 + json.length)]);
  };
  const read = change => importGlb(edited(change), undefined, picture => decodeStill(picture, 512), textureFromPixels);
  assert.equal(read(materials => { materials[0].normalTexture.scale = 9; })[0].normalScale, 4);
  assert.throws(() => read(materials => { materials[0].normalTexture.scale = -1; }), error => error.code === 'RG443' && /normal image/.test(error.message));
  // A glow image under a black glow color shows nothing in glTF, so it is not read: Riffglass would glow white.
  assert.equal(read(materials => { delete materials[1].emissiveFactor; })[1].glowMap, undefined);
  assert.equal(read(() => {})[1].glowMap.id, bank['glow.png'].id);
  // An occlusion strength s is written into the image: red r becomes 1 + s (r - 1), the other channels stay.
  const red = texture => [...Buffer.from(texture.rgba, 'base64')];
  const full = red(bank['shade.png']);
  const half = read(materials => { materials[0].occlusionTexture.strength = 0.25; });
  red(half[0].shadeMap).forEach((value, at) => assert.equal(value, at % 4 ? full[at] : Math.round(255 + 0.25 * (full[at] - 255))));
  assert.equal(half[2].shadeMap.id, bank['shade.png'].id, 'another material keeps the image as stored');
  assert.equal(read(materials => { materials[0].occlusionTexture.strength = 1; })[0].shadeMap.id, bank['shade.png'].id);
  assert.equal(read(materials => { materials[0].occlusionTexture.strength = 0; })[0].shadeMap, undefined);
  assert.equal(read(materials => { materials[0].occlusionTexture.strength = 3; })[0].shadeMap.id, bank['shade.png'].id);
  assert.throws(() => read(materials => { materials[0].occlusionTexture.strength = -1; }), error => error.code === 'RG443' && /occlusion image/.test(error.message));
});

test('re-imports UV layouts and base-color textures, and scales a large image down', async () => {
  const { png } = await import('../src/artifacts.mjs');
  const { decodeStill } = await import('../src/ingest.mjs');
  const { textureFromPixels } = await import('../src/texture-assets.mjs');
  const checker = textureFromPixels(2, 2, Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255]));
  const body = `merge([
    box(1m, 1m, 1m).unwrap().withTexture(skin).namedPart("crate"),
    box(1m, 2m, 1m).at(3m, 0m, 0m).paint("#808080").unwrap().namedPart("plain")
  ])`;
  const { declarations } = compile('main.rg', () => `input skin: Texture = textureFile("skin.png")\nconst Output = ${body}`);
  const before = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readTexture: () => checker }).evaluate('main.rg#Output');
  const bytes = Buffer.from(encodeGlb(meshBuffers(before), 'model'));
  const decode = image => decodeStill(image, 512);
  const after = importGlb(bytes, undefined, decode, textureFromPixels);
  assert.deepEqual(after.map(part => [part.key, part.texture?.id, part.uvs.length]), [['crate', checker.id, 12], ['plain', undefined, 12]]);
  assert.deepEqual(after[0].texture, checker);
  // A part authored without material() comes back without one, so it is drawn as plainly as before the round trip.
  assert.deepEqual(after.map(part => part.material), before.map(part => part.material));
  // Every imported corner keeps the coordinate the exporter wrote for it.
  const corners = parts => {
    const { positions, uvs } = meshBuffers(parts);
    return Array.from({ length: positions.length / 3 }, (_, at) => [...positions.slice(at * 3, at * 3 + 3), ...uvs.slice(at * 2, at * 2 + 2)].map(value => value.toFixed(5)).join()).sort();
  };
  const solids = imported(bytes, 'model');
  assert.deepEqual(solids.map(part => [part.texture, part.uvs.length]), [[undefined, 12], [undefined, 12]], 'without a decoder the texture is left out');
  const { declarations: again } = compile('main.rg', () => 'input model: Mesh = meshFile("m.glb")\nconst Output = model');
  const reread = core.createEvaluator(JSON.parse(JSON.stringify([...again])), { readMesh: () => importGlb(bytes, undefined, decode, textureFromPixels) }).evaluate('main.rg#Output');
  assert.deepEqual(corners(reread), corners(before));
  const second = Buffer.from(encodeGlb(meshBuffers(reread), 'model'));
  const report = await validator.validateBytes(new Uint8Array(second));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));

  const wide = { width: 600, height: 300, pixels: Buffer.alloc(600 * 300 * 4, 200) };
  const small = decodeStill(Buffer.from(png(wide)), 512);
  assert.deepEqual([small.width, small.height, small.pixels.length], [512, 256, 512 * 256 * 4]);
  assert.equal(decodeStill(Buffer.from('not an image at all, just text'), 512), undefined);
});

// A bent strip written the way other tools write rigs: joints with rest rotations and scale, a turned holder node
// above the root joint, inverse bind matrices that are not plain offsets, four weights a vertex, an unskinned
// prop under a joint, and clips of translation, rotation and scale keys.
function riggedStrip(spline = false) {
  const f32 = values => Buffer.from(Float32Array.from(values).buffer);
  const chunks = [];
  const views = [];
  const accessors = [];
  let length = 0;
  const add = (bytes, type, componentType, count, extra = {}) => {
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    chunks.push(bytes, Buffer.alloc((4 - bytes.length % 4) % 4));
    length += bytes.length + (4 - bytes.length % 4) % 4;
    accessors.push({ bufferView: views.length - 1, componentType, count, type, ...extra });
    return accessors.length - 1;
  };
  const positions = [];
  const joints = [];
  const weights = [];
  const rows = 9;
  for (let row = 0; row < rows; row++) {
    const y = row * 0.25;
    for (const [x, z] of [[-0.2, -0.2], [0.2, -0.2], [0.2, 0.2], [-0.2, 0.2]]) {
      positions.push(x, y, z);
      const share = Math.min(Math.max(y - 0.5, 0), 1);
      joints.push(0, 1, 2, 0);
      weights.push((1 - share) * 0.75, (1 - share) * 0.25 + share * 0.5, share * 0.5, 0);
    }
  }
  const indices = [];
  for (let row = 0; row + 1 < rows; row++) for (let side = 0; side < 4; side++) {
    const [a, b] = [row * 4 + side, row * 4 + (side + 1) % 4];
    indices.push(a, b, b + 4, a, b + 4, a + 4);
  }
  indices.push(0, 2, 1, 0, 3, 2, 32, 33, 34, 32, 34, 35);
  const turn = (axis, degrees) => { const q = [0, 0, 0, Math.cos(degrees * Math.PI / 360)]; q[axis] = Math.sin(degrees * Math.PI / 360); return q; };
  const nodes = [
    { name: 'Body', mesh: 0, skin: 0, translation: [9, 9, 9] },
    { name: 'Armature', rotation: turn(1, 30), translation: [0.1, 0, 0], children: [2] },
    { name: 'Hip Bone', translation: [0, 0.2, 0], rotation: turn(2, 10), children: [3] },
    { name: 'Spine.001', translation: [0, 0.8, 0], rotation: turn(0, -15), scale: [1, 1.1, 1], children: [4, 5] },
    { name: 'Head!', translation: [0, 0.7, 0.05] },
    { name: 'Lamp', mesh: 1, translation: [0.4, 0, 0], rotation: turn(2, 45) },
  ];
  const clip = (name, tracks) => ({ name, samplers: tracks.map(([, , times, values, mode]) => ({
    input: add(f32(times), 'SCALAR', 5126, times.length, { min: [times[0]], max: [times.at(-1)] }),
    output: add(f32(values.flat()), values[0].length === 4 ? 'VEC4' : 'VEC3', 5126, values.length), interpolation: mode ?? 'LINEAR',
  })), channels: tracks.map(([node, path], sampler) => ({ sampler, target: { node, path } })) });
  const document = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes,
    meshes: [
      { primitives: [{ attributes: { POSITION: add(f32(positions), 'VEC3', 5126, 36, { min: [-0.2, 0, -0.2], max: [0.2, 2, 0.2] }),
        JOINTS_0: add(Buffer.from(joints), 'VEC4', 5121, 36), WEIGHTS_0: add(f32(weights), 'VEC4', 5126, 36) },
      indices: add(Buffer.from(Uint16Array.from(indices).buffer), 'SCALAR', 5123, indices.length) }] },
      { primitives: [{ attributes: { POSITION: add(f32([0, 0, 0, 0.3, 0, 0, 0, 0.3, 0, 0, 0, 0.3]), 'VEC3', 5126, 4, { min: [0, 0, 0], max: [0.3, 0.3, 0.3] }) },
        indices: add(Buffer.from(Uint16Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]).buffer), 'SCALAR', 5123, 12) }] },
    ],
    skins: [{ joints: [3, 2, 4], inverseBindMatrices: add(f32([
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.05, -1, 0, 1,
      0.98, 0.17, 0, 0, -0.17, 0.98, 0, 0, 0, 0, 1, 0, 0, -0.2, 0, 1,
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.7, -0.05, 1,
    ]), 'MAT4', 5126, 3) }],
  };
  document.animations = [
    clip('Bend Over', [
      [3, 'rotation', [0, 0.5, 1.5], [turn(0, -15), turn(0, 70), turn(2, 200)]],
      [2, 'translation', [0.25, 1], [[0, 0.2, 0], [0.3, 0.5, -0.2]]],
      [4, 'scale', [0, 1.5], [[1, 1, 1], [1.5, 0.5, 2]]],
    ]),
    clip('nod', [
      [4, 'rotation', [0, 1, 2], [turn(1, 0), turn(1, 90), turn(1, 0)], 'STEP'],
      [1, 'rotation', [0, 2], [turn(1, 30), turn(1, 90)]],
    ]),
  ];
  if (spline) {
    const zero = [0, 0, 0], still = [0, 0, 0, 0];
    document.animations.push(clip('arch', [
      [3, 'rotation', [0, 0.3125, 1.75], [
        still, turn(0, -15), [0.1, 0.4, -1, 0.2],
        [1, -1, 0, 0.1], turn(1, 34), [0.5, 0.8, 1, -0.14],
        [0, 0.2, -1, 0.35], turn(2, 215), still,
      ], 'CUBICSPLINE'],
      [2, 'translation', [0.125, 1.625], [zero, [0, 0.2, 0], [1.1, -1.7, 0], [0, 2, -0.3], [0.4, 0.3, -0.5], zero], 'CUBICSPLINE'],
      [4, 'scale', [0, 1.5], [zero, [1, 1, 1], [0.8, 0, 1], [0, 1, -1], [1.5, 0.5, 2], zero], 'CUBICSPLINE'],
    ]));
  }
  document.bufferViews = views;
  document.accessors = accessors;
  document.buffers = [{ byteLength: length }];
  const json = Buffer.from(JSON.stringify(document));
  const text = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + text.length + length, 8);
  header.writeUInt32LE(text.length, 12);
  header.write('JSON', 16);
  const bin = Buffer.alloc(8);
  bin.writeUInt32LE(length);
  bin.write('BIN\0', 4);
  return Buffer.concat([header, text, bin, ...chunks]);
}

// The largest distance from a vertex Three.js plays to the nearest corner Riffglass computes, over a set of times.
async function playedGap(bytes, clipName, times, corners) {
  const { AnimationMixer, Vector3 } = await import('three');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { scene, animations } = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
  const mixer = new AnimationMixer(scene);
  for (const [name, weight] of Array.isArray(clipName) ? clipName : [[clipName, 1]]) {
    mixer.clipAction(animations.find(clip => clip.name === name)).setEffectiveWeight(weight).play();
  }
  let furthest = 0;
  let count = 0;
  for (const time of times) {
    mixer.setTime(time);
    scene.updateMatrixWorld(true);
    const expected = corners(time);
    scene.traverse(object => {
      if (!object.isMesh) return;
      const position = object.geometry.getAttribute('position');
      for (let at = 0; at < position.count; at++) {
        const point = object.getVertexPosition(at, new Vector3());
        point.applyMatrix4(object.matrixWorld);
        let gap = Infinity;
        for (const [x, y, z] of expected) gap = Math.min(gap, Math.hypot(point.x - x, point.y - y, point.z - z));
        furthest = Math.max(furthest, gap);
        count++;
      }
    });
  }
  return { furthest, count, names: animations.map(clip => clip.name) };
}

const played = (bytes, clip, seconds, mix = '') => {
  const { declarations } = compile('main.rg', () => `input model: Mesh = meshFile("m.glb")
const Output = scene3d([object3d("body", model, point3(0m, 0m, 0m)).playing("${clip}")${mix}], orthographic(point3(0m, 1m, 8m), point3(0m, 1m, 0m), 4m))`);
  const scene = core.createEvaluator(JSON.parse(JSON.stringify([...declarations], (_, value) => typeof value === 'bigint' ? `${value}n` : value),
    (_, value) => typeof value === 'string' && /^-?\d+n$/.test(value) ? BigInt(value.slice(0, -1)) : value), { readMesh: () => importGlb(bytes) }).evaluate('main.rg#Output');
  const { positions } = meshBuffers(core.sampleScene(scene, core.decimal(seconds)).objects[0].mesh);
  return Array.from({ length: positions.length / 3 }, (_, at) => [...positions.subarray(at * 3, at * 3 + 3)]);
};

test('imports a rig with its weights and clips and plays them to the shape Three.js plays', async () => {
  const bytes = riggedStrip();
  const report = await validator.validateBytes(new Uint8Array(bytes));
  assert.equal(report.issues.numErrors, 0, JSON.stringify(report.issues.messages));
  const parts = importGlb(bytes);
  const { skin } = parts[0];
  assert.ok(parts.every(part => part.skin === skin));
  assert.deepEqual(skin.joints.map(joint => [joint.name, joint.parent]), [
    ['hip-bone', undefined], ['spine-001', 'hip-bone'], ['head-', 'spine-001'], ['fixed-lamp', 'spine-001'],
  ]);
  assert.deepEqual(skin.clips.map(clip => [clip.name, clip.duration, clip.tracks.length]), [['bend-over', 1.5, 3], ['nod', 2, 1]]);
  const times = [0, 0.2, 0.5, 0.9, 1.3, 1.5];
  let result = await playedGap(bytes, 'Bend Over', times, time => played(bytes, 'bend-over', time));
  assert.equal(result.count, 40 * times.length);
  assert.ok(result.furthest < 1e-5, `A vertex Three.js plays is ${result.furthest}m from every imported vertex.`);
  result = await playedGap(bytes, 'nod', [0.4, 1.2, 1.9], time => played(bytes, 'nod', time));
  // The holder above the root joint is not a joint, so its animation is not imported; Three.js plays it.
  assert.ok(result.furthest > 0.01);

  // Exported again, the rig is a valid file that Three.js plays to the same shape.
  const again = Buffer.from(encodeGlb(meshBuffers(imported(bytes)), 'strip'));
  const second = await validator.validateBytes(new Uint8Array(again));
  assert.deepEqual([second.issues.numErrors, second.issues.numWarnings], [0, 0], JSON.stringify(second.issues.messages));
  result = await playedGap(again, 'bend-over', times, time => played(bytes, 'bend-over', time));
  assert.ok(result.furthest < 1e-5, `A re-exported vertex is ${result.furthest}m from every imported vertex.`);
  result = await playedGap(again, 'bend-over', times, time => played(again, 'bend-over', time));
  assert.ok(result.furthest < 1e-5, `A twice-imported vertex is ${result.furthest}m away.`);
});

test('GLB cubic joint curves keep signed derivatives, nonuniform time and rotation normalization through re-export', async t => {
  const bytes = riggedStrip(true);
  const mesh = imported(bytes);
  const { skin } = mesh[0];
  const curves = skin.clips.find(c => c.name === 'arch');
  assert.ok(curves.tracks.every(track => track.cubic && !track.step));
  assert.equal(curves.tracks[0].values.length, 36);
  assert.equal(curves.tracks[0].values[8 + 2], -1);
  const times = [0, 0.125, 0.175, 0.3125, 0.54, 0.88, 1.2, 1.51, 1.7, 1.75, 1.875, 2.4];
  const again = Buffer.from(encodeGlb(meshBuffers(mesh), 'strip'));
  const output = JSON.parse(again.subarray(20, 20 + again.readUInt32LE(12)));
  const cubic = output.animations.find(a => a.name === 'arch');
  assert.ok(cubic.samplers.every(s => s.interpolation === 'CUBICSPLINE'));
  for (const sample of [bytes, again]) {
    const { issues } = await validator.validateBytes(sample);
    assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
    const { count, furthest } = await playedGap(sample, 'arch', times, time => played(bytes, 'arch', time));
    assert.ok(count >= 40 * times.length);
    t.diagnostic(`${sample === bytes ? 'source' : 're-exported'} maximum distance ${furthest} m`);
    assert.ok(furthest < 1e-5);
  }
  for (const change of [{ cubic: 1 }, { cubic: false }, { step: true }, { times: [0, 0, 1] }, { values: curves.tracks[0].values.slice(1) }]) {
    const invalid = structuredClone(skin);
    Object.assign(invalid.clips.at(-1).tracks[0], change);
    assert.match(rigProblem(invalid), /invalid track/);
  }
});

test('mix two imported actions with different local channels as the Three.js mixer does', async t => {
  // Exporting the fixture once leaves only the supported joint tracks.
  const bytes = Buffer.from(encodeGlb(meshBuffers(imported(riggedStrip())), 'strip'));
  let worst = 0;
  for (const weight of [0, 0.25, 0.5, 0.75, 1]) {
    const result = await playedGap(bytes, [['bend-over', 1 - weight], ['nod', weight]], [0, 0.4, 0.9, 1.1, 1.3, 1.8, 2.2],
      time => played(bytes, 'bend-over', time, `.blendClip("nod", ${weight})`));
    assert.ok(result.count >= 40 * 7);
    worst = Math.max(worst, result.furthest);
  }
  t.diagnostic(`Five weights × seven times, maximum distance ${worst} m`);
  assert.ok(worst < 1e-5);
});

test('preserve cubic morph slopes across another target’s keys, hold steps and match the Three.js mixer', async t => {
  const base = 'box(0.4m, 0.8m, 0.3m)';
  const both = base + '.withShape("tall", ' + base + '.scale(1, 2, 1)).withShape("wide", ' + base + '.scale(1.4, 1, 1))';
  const expression = both + `
    .withShapeClip("curve", "tall", [
        shapeKey(0s, 0, outgoing = 2.5), shapeKey(0.75s, 1, incoming = -0.5, outgoing = 0.75), shapeKey(2s, 0, incoming = -0.25)
    ], "cubic")
    .withShapeClip("curve", "wide", [shapeKey(0s, 0), shapeKey(0.3s, 1), shapeKey(1.75s, 0)])
    .withShapeClip("click", "tall", [shapeKey(0s, 0), shapeKey(1s, 1), shapeKey(2s, 0)], "step")
    .withShapeClip("both", "tall", [shapeKey(0s, 0), shapeKey(1s, 1), shapeKey(2s, 0)], "step")
    .withShapeClip("both", "wide", [shapeKey(0s, 0), shapeKey(2s, 1)], "smooth")`;
  const authored = source(expression)[0].shapeClips;
  const curve = authored[0].tracks[0];
  assert.equal(core.shapeSlope(curve, 0.75, false), -0.5);
  assert.equal(core.shapeSlope(curve, 0.75, true), 0.75);
  assert.equal(core.shapeAmount(curve, 0.375), 0.78125);
  const raw = exported(expression);
  const mesh = imported(raw);
  assert.equal(mesh[0].shapeClips[0].tracks[0].keys.length, 5);
  assert.equal(mesh[0].shapeClips[0].tracks[0].easing, 'cubic');
  assert.equal(mesh[0].shapeClips[1].tracks[0].easing, 'step');
  const times = [0, 0.02, 0.23, 0.30, 0.47, 0.75, 0.85, 0.99999, 1, 1.00001, 1.25, 1.55, 1.7501, 1.98];
  for (const bytes of [raw, Buffer.from(encodeGlb(meshBuffers(mesh), 'again'))]) {
    const { issues } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    const clips = imported(bytes)[0].shapeClips;
    for (const { name, tracks } of authored) {
      for (const expected of tracks) {
        const actual = clips.find(clip => clip.name === name).tracks.find(track => track.shape === expected.shape);
        for (const time of times) assert.ok(Math.abs(core.shapeAmount(expected, time) - core.shapeAmount(actual, time)) < 2e-6, name + ' at ' + time);
      }
      const report = await playedGap(bytes, name, times, time => played(bytes, name, time));
      t.diagnostic(`${name}, maximum distance ${report.furthest} m`);
      assert.ok(report.furthest < 2e-6);
    }
  }
  assert.throws(() => source(expression.replace('"cubic"', '"smooth"')), { code: 'RG308', message: /slopes/ });
});

test('an imported GLB brings its morph targets as shapes and its weight animations as shape clips', async () => {
  const head = 'sphere(1m).withShape("tall", sphere(1m).scale(1, 1.5, 1)).withShape("wide", sphere(1m).scale(2, 1, 1)).withShape("deep", sphere(1m).scale(1, 1, 2))'
    + '.withShapeClip("talk", "tall", [shapeKey(0s, 0), shapeKey(1s, 1), shapeKey(2s, 0.5)], "smooth")'
    + '.withShapeClip("talk", "deep", [shapeKey(500ms, 1), shapeKey(1500ms, -0.5)])'
    + '.withShapeClip("nod", "wide", [shapeKey(0s, 0), shapeKey(1s, 2)])';
  const bytes = exported(head);
  // The same set of points, whatever order the triangles come back in.
  const points = parts => parts.flatMap(part => part.polygons.flatMap(polygon => polygon.map(point => point.map((value, axis) => value + part.center[axis]))))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const alike = (a, b, slack) => {
    const [first, second] = [points(a), points(b)];
    const reach = point => Math.min(...second.map(other => Math.hypot(point[0] - other[0], point[1] - other[1], point[2] - other[2])));
    const furthest = Math.max(...first.filter((_, at) => at % 7 === 0).map(reach));
    assert.ok(furthest < slack, `A point is ${furthest} from the nearest expected point.`);
  };
  const model = imported(bytes);
  assert.deepEqual([...new Set(model.flatMap(part => part.shapes.map(shape => shape.name)))], ['tall', 'wide', 'deep']);
  for (const amounts of ['.shaped("tall", 1)', '.shaped("tall", 0.7).shaped("deep", -0.3)', '.shaped("wide", 2)']) {
    alike(imported(bytes, `model${amounts}`), source(`sphere(1m).withShape("tall", sphere(1m).scale(1, 1.5, 1)).withShape("wide", sphere(1m).scale(2, 1, 1)).withShape("deep", sphere(1m).scale(1, 1, 2))${amounts}`), 1e-5);
  }
  // Shapes follow a mesh that is turned and stretched after import.
  alike(imported(bytes, 'model.scale(2, 2, 2).rotate(0deg, 90deg, 0deg).shaped("tall", 1)'), source('sphere(1m).scale(1, 1.5, 1).scale(2, 2, 2).rotate(0deg, 90deg, 0deg)'), 1e-5);

  // The clips come back with their names, shapes, easing and keys.
  const clips = model[0].shapeClips;
  const written = source(head)[0].shapeClips;
  assert.deepEqual(clips.map(clip => clip.name).sort(), ['nod', 'talk']);
  for (const clip of written) {
    const read = clips.find(entry => entry.name === clip.name);
    for (const track of clip.tracks) {
      const back = read.tracks.find(entry => entry.shape === track.shape);
      assert.equal(back.easing, track.easing);
      // An eased track comes back with exactly its own keys; a straight one may gain keys that lie on its line.
      if (track.easing === 'smooth') assert.equal(back.keys.length, track.keys.length);
      else for (const [at, key] of back.keys.entries()) {
        const [before, after] = [track.keys.findLast(entry => entry.time <= key.time + 1e-6) ?? track.keys[0], track.keys.find(entry => entry.time >= key.time - 1e-6) ?? track.keys.at(-1)];
        const expected = before === after ? before.amount : before.amount + (after.amount - before.amount) * (key.time - before.time) / (after.time - before.time);
        assert.ok(Math.abs(key.amount - expected) < 1e-6, `${clip.name}/${track.shape} key ${at}`);
      }
      // The file keys every shape of a clip at every time of that clip, so the authored keys are among those read back.
      for (const key of track.keys) {
        const same = back.keys.find(entry => Math.abs(entry.time - key.time) < 1e-6);
        assert.ok(same && Math.abs(same.amount - key.amount) < 1e-6, `${clip.name}/${track.shape} at ${key.time}: ${JSON.stringify(back.keys)}`);
      }
    }
  }

  // Exported again, the file is valid and holds the same targets and animations.
  const again = Buffer.from(encodeGlb(meshBuffers(model), 'model'));
  const report = await validator.validateBytes(new Uint8Array(again));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  const document = JSON.parse(again.subarray(20, 20 + again.readUInt32LE(12)));
  assert.deepEqual(document.meshes[0].extras.targetNames, ['tall', 'wide', 'deep']);
  assert.deepEqual(document.animations.map(animation => animation.name).sort(), ['nod', 'talk']);

  // A target that does not match its vertices is refused.
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + length));
  json.accessors[json.meshes[0].primitives[0].targets[0].POSITION].count -= 3;
  const text = Buffer.from(JSON.stringify(json));
  const padded = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
  const header = Buffer.alloc(20);
  bytes.copy(header, 0, 0, 12);
  header.writeUInt32LE(padded.length, 12);
  header.writeUInt32LE(0x4E4F534A, 16);
  const broken = Buffer.concat([header, padded, bytes.subarray(20 + length)]);
  broken.writeUInt32LE(broken.length, 8);
  assert.throws(() => importGlb(broken), error => error.code === 'RG443' && /morph target/.test(error.message));
});

// The fixture is Khronos's AnimatedMorphCube sample (CC0-1.0), written by a tool other than Riffglass.
test('a morph-target GLB from another tool reads to the points Three.js gives it, with its weight animation', async () => {
  const { Vector3 } = await import('three');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const bytes = readFileSync(join(repository, 'test', 'fixtures', 'animated-morph-cube.glb'));
  const gltf = await new Promise((resolve, reject) => new GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '', resolve, reject));
  gltf.scene.updateMatrixWorld(true);
  const far = (points, others) => Math.max(...points.map(point => Math.min(...others.map(other => Math.hypot(point[0] - other[0], point[1] - other[1], point[2] - other[2])))));
  for (const [first, second] of [[0, 0], [1, 0], [0.3, 0.8], [-0.5, 2]]) {
    const mine = imported(bytes, `model.shaped("shape-1", ${first}).shaped("shape-2", ${second})`)
      .flatMap(part => part.polygons.flatMap(polygon => polygon.map(point => point.map((value, axis) => value + part.center[axis]))));
    const theirs = [];
    gltf.scene.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.morphTargetInfluences[0] = first;
      mesh.morphTargetInfluences[1] = second;
      for (let at = 0; at < mesh.geometry.attributes.position.count; at++) theirs.push(mesh.getVertexPosition(at, new Vector3()).applyMatrix4(mesh.matrixWorld).toArray());
    });
    assert.equal(mine.length, 36);
    assert.ok(far(mine, theirs) < 1e-6 && far(theirs, mine) < 1e-6);
  }
  // Its one animation keys both weights at 127 times; each key read back equals the file's sampler at that time.
  const [clip] = imported(bytes)[0].shapeClips;
  assert.deepEqual([clip.name, clip.tracks.map(track => [track.shape, track.easing, track.keys.length])], ['square', [['shape-1', 'linear', 127], ['shape-2', 'linear', 127]]]);
  const [times, values] = [gltf.animations[0].tracks[0].times, gltf.animations[0].tracks[0].values];
  for (const [slot, track] of clip.tracks.entries()) {
    for (const [at, key] of track.keys.entries()) {
      assert.ok(Math.abs(key.time - times[at]) < 1e-6 && Math.abs(key.amount - values[at * 2 + slot]) < 1e-6);
    }
  }
});

test('a packaged game writes each image of an imported model once, and its parts still carry them', async t => {
  const { textureFromPixels } = await import('../src/texture-assets.mjs');
  const { initializeProject } = await import('../src/templates.mjs');
  const { loadProject } = await import('../src/project.mjs');
  const { build } = await import('../src/jobs.mjs');
  const image = seed => textureFromPixels(8, 8, Buffer.from(Array.from({ length: 256 }, (_, at) => at % 4 === 3 ? 255 : ((at >> 4) * 37 + seed * 91) % 256)));
  const bank = { 'bumps.png': image(1), 'finish.png': image(2) };
  const head = Object.keys(bank).map(name => `input ${name.slice(0, -4)}: Texture = textureFile("${name}")`).join('\n');
  const part = (x, name) => `box(1m, 1m, 1m).at(${x}m, 0m, 0m).unwrap().material(0.8, 0.9, "#ff80${x}0").withNormalMap(bumps).withSurfaceMap(finish).namedPart("${name}")`;
  const authored = core.createEvaluator(JSON.parse(JSON.stringify([...compile('main.rg', () =>
    `${head}\nconst Output = merge([${part(0, 'a')}, ${part(2, 'b')}, ${part(4, 'c')}])`).declarations])), { readTexture: path => bank[path] });
  const root = mkdtempSync(join(tmpdir(), 'riffglass-model-game-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'crate.glb'), Buffer.from(encodeGlb(meshBuffers(authored.evaluate('main.rg#Output')), 'model')));
  const text = readFileSync(join(root, 'main.rg'), 'utf8');
  const dock = '        object3d("dock", dockPad, point3(3m, 0.04m, -2m)),';
  assert.ok(text.includes(dock));
  writeFileSync(join(root, 'main.rg'), `input crate: Mesh = meshFile("crate.glb")\n${text.replace(dock, `${dock}\n        object3d("crate", crate, point3(-3m, 0.5m, -2m)),`)}`);
  const project = loadProject(root);
  const page = readFileSync(join(root, build(project, project.target('DockingBay')).output), 'utf8');
  // Each image is written once, packed, however many parts use it; opened, it is the image again.
  const { packImage, openImages } = await import('../src/web-package.mjs');
  const { deflateSync } = await import('node:zlib');
  const packed = Object.values(bank).map(each => packImage(each, deflateSync));
  for (const [at, each] of Object.values(bank).entries()) {
    assert.equal(packed[at].rgba, undefined);
    assert.ok(packed[at].packed.length < each.rgba.length);
    assert.equal(page.split(JSON.stringify(packed[at])).length, 2);
    assert.ok(!page.includes(each.rgba));
  }
  assert.deepEqual(await openImages(packed), Object.values(bank));
  assert.deepEqual(Object.keys((await openImages(packed))[0]), Object.keys(bank['bumps.png']));
  // An image with a see-through pixel, or one that packing would not shorten, is written as it is.
  const noise = textureFromPixels(8, 8, Buffer.from(Array.from({ length: 256 }, (_, at) => (at * at * 7919 + at * 104729 >> 3) % 256)));
  assert.equal(packImage(noise, bytes => Buffer.concat([bytes, bytes])), noise);
  const clear = { ...image(3), rgba: Buffer.alloc(256, 9).toString('base64') };
  assert.equal(packImage(clear, deflateSync), clear);
  const plain = image(3);
  assert.equal(packImage(plain), plain);
  const sky = { id: 'sky', width: 4, height: 4, rgbe: 'AAAA' };
  assert.equal(packImage(sky, deflateSync), sky);
});

test('keeps the normals a GLB stores, turns them with the mesh, and lets smooth() replace them', () => {
  // Every corner as its point and its normal; an import is triangles, so corners are matched by point, not order.
  const cornersOf = parts => parts.flatMap(part => graphics.faces(part).flatMap(face => face.points.map((point, corner) => [point, (face.normals ?? face.points.map(() => face.normal))[corner]])));
  const normalsOf = parts => cornersOf(parts).map(([, normal]) => normal);
  const close = (actual, expected, slack = 2e-5) => {
    if (actual.length && !Array.isArray(actual[0][0])) {
      assert.equal(actual.length, expected.length);
      for (const [at, normal] of actual.entries()) for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(normal[axis] - expected[at][axis]) <= slack, `${at}: ${normal} against ${expected[at]}`);
      return;
    }
    assert.ok(actual.length > 0);
    for (const [point, normal] of actual) {
      assert.ok(expected.some(([other, lean]) => Math.hypot(point[0] - other[0], point[1] - other[1], point[2] - other[2]) < 1e-5 &&
        Math.hypot(normal[0] - lean[0], normal[1] - lean[1], normal[2] - lean[2]) <= slack), `No authored corner at ${point} leans ${normal}.`);
    }
  };
  // A rounded mesh comes back with the shared normals it was written with; a flat one carries none.
  const round = 'sphere(1m, 12).smooth(80deg)';
  const bytes = exported(round);
  const back = imported(bytes);
  assert.ok(back.every(part => part.normals && part.smooth === undefined));
  close(cornersOf(back), cornersOf(source(round)));
  assert.ok(imported(exported('box(1m, 2m, 3m)')).every(part => part.normals === undefined));
  // Turning and stretching the mesh turns its normals as they turn on the authored mesh.
  close(cornersOf(imported(bytes, 'model.rotate(20deg, 30deg, 40deg).at(1m, 2m, 3m)')), cornersOf(source(`${round}.rotate(20deg, 30deg, 40deg).at(1m, 2m, 3m)`)), 4e-5);
  const stretched = normalsOf(imported(bytes, 'model.scale(1, 3, 1)'));
  for (const [at, normal] of normalsOf(back).entries()) {
    const expected = [normal[0], normal[1] / 3, normal[2]];
    const length = Math.hypot(...expected);
    for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(stretched[at][axis] - expected[axis] / length) <= 2e-5);
  }
  // smooth() and a cut work the normals out again; unwrap() keeps them.
  const flat = imported(bytes, 'model.smooth(1deg)');
  assert.ok(flat.every(part => part.normals === undefined && part.smooth === 1));
  assert.ok(imported(bytes, 'model.subtract(box(1m, 1m, 1m).at(1m, 0m, 0m))').every(part => part.normals === undefined));
  close(normalsOf(imported(bytes, 'model.unwrap()')), normalsOf(back));
  // A node that mirrors its mesh turns the normals with it, and a normal of no length gives way to the face's own.
  const document = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
  const rest = bytes.subarray(20 + bytes.readUInt32LE(12));
  const rebuilt = change => {
    const copy = structuredClone(document);
    change(copy);
    let json = Buffer.from(JSON.stringify(copy));
    json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
    const head = Buffer.alloc(20);
    head.write('glTF');
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(20 + json.length + rest.length, 8);
    head.writeUInt32LE(json.length, 12);
    head.write('JSON', 16);
    return Buffer.concat([head, json, rest]);
  };
  const mirrored = imported(rebuilt(copy => { copy.nodes[copy.scenes[0].nodes[0]].scale = [-1, 1, 2]; }));
  for (const part of mirrored) for (const face of graphics.faces(part)) {
    for (const [corner, normal] of face.normals.entries()) {
      assert.ok(normal[0] * face.normal[0] + normal[1] * face.normal[1] + normal[2] * face.normal[2] > 0.5, 'A stored normal stays on its face\'s side.');
      const [x, y, z] = face.points[corner];
      // On a sphere stretched to x, y, 2z the normal runs along x, y, z / 4.
      const expected = [x, y, z / 4];
      const length = Math.hypot(...expected);
      for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(normal[axis] - expected[axis] / length) < 0.35);
    }
  }
});

test('reads a camera stored in a GLB as a view', async () => {
  const { importGlbViews } = await import('../src/gltf-import.mjs');
  const file = document => {
    let json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, ...document }));
    json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
    const head = Buffer.alloc(20);
    head.write('glTF');
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(20 + json.length, 8);
    head.writeUInt32LE(json.length, 12);
    head.write('JSON', 16);
    return Buffer.concat([head, json]);
  };
  // A quarter turn about y points a camera's -z line of sight along -x; its parent lifts and doubles it.
  const turn = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
  const bytes = file({
    scene: 0, scenes: [{ nodes: [0, 2] }],
    nodes: [{ name: 'rig', translation: [0, 1, 0], scale: [2, 2, 2], children: [1] }, { name: 'Lens', camera: 0, translation: [1, 0, 3], rotation: turn },
      { camera: 1, translation: [0, 5, 0], rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] }],
    cameras: [{ type: 'perspective', perspective: { yfov: Math.PI / 4, znear: 0.1 } }, { name: 'Top', type: 'orthographic', orthographic: { xmag: 3, ymag: 2, znear: 0.1, zfar: 10 } }],
  });
  const near = (actual, expected) => actual.forEach((value, axis) => assert.ok(Math.abs(value - expected[axis]) < 1e-9, `${actual} against ${expected}`));
  const views = importGlbViews(bytes);
  assert.deepEqual(views.map(view => [view.name, view.mode]), [['Lens', 'perspective'], ['Top', 'orthographic']]);
  near(views[0].eye, [2, 1, 6]);
  near(views[0].target, [1, 1, 6]);
  near([views[0].size], [45]);
  near(views[1].eye, [0, 5, 0]);
  near(views[1].target, [0, 4, 0]);
  near([views[1].size], [4]);
  // In a program the view is the one written by hand, and the first camera is read when no name is given.
  const pick = (name, files = bytes) => {
    const { declarations } = compile('main.rg', () => `input shot: View3D = viewFile("m.glb"${name === undefined ? '' : `, ${JSON.stringify(name)}`})\nconst Output = shot`);
    return core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readView: (path, wanted) => {
      const found = importGlbViews(files);
      return wanted === '' ? found[0] : found.find(view => view.name === wanted);
    } }).evaluate('main.rg#Output');
  };
  const written = source('perspective(point3(2m, 1m, 6m), point3(1m, 1m, 6m), 45deg)');
  for (const view of [pick(), pick('Lens')]) {
    assert.equal(view.mode, written.mode);
    near([...view.eye, ...view.target, view.size], [...written.eye, ...written.target, written.size]);
  }
  assert.equal(pick('Top').mode, 'orthographic');
  const tilted = transform => file({
    nodes: [{ ...transform, children: [1] }, { camera: 0 }], scenes: [{ nodes: [0] }],
    cameras: [{ type: 'perspective', perspective: { yfov: Math.PI / 3, znear: 0.1 } }],
  });
  const bank = pick('', tilted({ rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }));
  near([...bank.eye, ...bank.target, bank.size, bank.roll], [0, 0, 0, 0, 0, -1, 60, 90]);
  assert.throws(() => pick('', tilted({ scale: [0, 1, 1] })), { code: 'RG443', message: /right axis/ });
  // Refusals: a lens outside what a view allows, a camera with no lens, a looping node tree, and a use outside an input or without a project host.
  assert.throws(() => pick('', file({ nodes: [{ camera: 0 }], cameras: [{ type: 'perspective', perspective: { yfov: 3 } }] })), { code: 'RG308' });
  assert.throws(() => importGlbViews(file({ nodes: [{ camera: 0 }], cameras: [{ type: 'perspective' }] })), { code: 'RG443', message: 'The GLB has a camera with no readable lens.' });
  assert.throws(() => importGlbViews(file({ nodes: [{ children: [1] }, { children: [0] }], scenes: [{ nodes: [0] }] })), { code: 'RG443', message: 'The GLB node tree is invalid.' });
  assert.deepEqual(importGlbViews(file({ nodes: [{ name: 'empty' }] })), []);
  assert.throws(() => compile('main.rg', () => 'const shot = viewFile("m.glb")'), { code: 'RG208' });
  const { declarations } = compile('main.rg', () => 'input shot: View3D = viewFile("m.glb")\nconst Output = shot');
  assert.throws(() => core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), {}).evaluate('main.rg#Output'), { code: 'RG304' });
});

test('texture transforms in a GLB can share a layout or use an independent one', async () => {
  const { decodeStill } = await import('../src/ingest.mjs');
  const { textureFromPixels } = await import('../src/texture-assets.mjs');
  const picture = seed => textureFromPixels(2, 2, Buffer.from(Array.from({ length: 16 }, (_, at) => at % 4 === 3 ? 255 : (at * 37 + seed) % 256)));
  const bank = { 'skin.png': picture(1), 'bumps.png': picture(90) };
  const { declarations } = compile('main.rg', () => `input skin: Texture = textureFile("skin.png")
input bumps: Texture = textureFile("bumps.png")
const Output = box(1m, 1m, 1m).unwrap().withTexture(skin).withNormalMap(bumps, 1).namedPart("crate")`);
  const before = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readTexture: path => bank[path] }).evaluate('main.rg#Output');
  const bytes = Buffer.from(encodeGlb(meshBuffers(before), 'model'));
  const length = bytes.readUInt32LE(12);
  const read = edit => {
    const document = JSON.parse(bytes.subarray(20, 20 + length).toString('utf8'));
    const material = document.materials[0];
    edit(material.pbrMetallicRoughness.baseColorTexture, material.normalTexture, document);
    return importGlb(glb(document, bytes.subarray(28 + length)), undefined, image => decodeStill(image, 512), textureFromPixels);
  };
  const place = (reference, value) => { reference.extensions = { KHR_texture_transform: value }; };
  const flat = part => part.uvs.flat();
  const same = (actual, expected) => actual.forEach((value, axis) => near(value, expected[axis]));
  const [plain] = read(() => {});
  assert.ok(plain.texture && plain.normalMap);

  // Scale, then offset: u' = 0.5 u + 0.25, v' = 0.25 v + 0.5, the same for both images.
  const [scaled] = read((paint, bumps, document) => {
    for (const reference of [paint, bumps]) place(reference, { offset: [0.25, 0.5], scale: [0.5, 0.25] });
    document.extensionsRequired = ['KHR_texture_transform'];
  });
  assert.ok(scaled.texture && scaled.normalMap);
  flat(plain).forEach(([u, v], at) => same(flat(scaled)[at], [0.5 * u + 0.25, 0.25 * v + 0.5]));

  // A quarter turn after the scale: u' = v' scaled + offset, v' = -u scaled + offset.
  const [turned] = read((paint, bumps) => {
    for (const reference of [paint, bumps]) place(reference, { offset: [0.25, 0.75], rotation: Math.PI / 2, scale: [0.5, 0.25] });
  });
  flat(plain).forEach(([u, v], at) => same(flat(turned)[at], [0.25 * v + 0.25, -0.5 * u + 0.75]));

  // The stored basis predates the UV transform. A quarter turn moves
  // the lookup but leaves both the tangent and the normal image intact.
  assert.ok(plain.tangents);
  assert.deepEqual(turned.tangents, plain.tangents);
  assert.equal(turned.normalMap.id, plain.normalMap.id);
  const [bare] = read((paint, bumps, document) => {
    for (const reference of [paint, bumps]) place(reference, { offset: [0.25, 0.75], rotation: Math.PI / 2, scale: [0.5, 0.25] });
    for (const mesh of document.meshes) for (const primitive of mesh.primitives) delete primitive.attributes.TANGENT;
  });
  assert.equal(bare.normalMap.id, plain.normalMap.id);
  assert.equal(bare.tangents, undefined);

  // Under a clamping sampler coordinates past the image are kept, so a pixel past it reads the edge texel; under a
  // repeating one they are fitted to 0 to 1 with repeat counts.
  const wide = wrap => read((paint, bumps, document) => {
    for (const reference of [paint, bumps]) place(reference, { offset: [-0.5, 0], scale: [2, 1] });
    for (const sampler of document.samplers) [sampler.wrapS, sampler.wrapT] = [wrap, wrap];
  })[0];
  for (const wrap of [33071, 33648]) {
    const held = wide(wrap);
    assert.equal(held.repeat, undefined);
    flat(plain).forEach(([u, v], at) => same(flat(held)[at], [2 * u - 0.5, v]));
    assert.ok(flat(held).some(([u]) => u < -0.2) && flat(held).some(([u]) => u > 1.2));
  }
  const tiled = wide(10497);
  assert.deepEqual(tiled.repeat, [3, 1]);
  assert.ok(flat(tiled).every(([u, v]) => u >= 0 && u <= 1 && v >= 0 && v <= 1));

  // Independent maps keep their original layout. Only absent sets are skipped.
  const [mixed] = read(paint => place(paint, { scale: [0.5, 0.5] }));
  assert.ok(mixed.texture && mixed.normalMap);
  assert.deepEqual(flat(mixed), flat(plain));
  assert.deepEqual(mixed.placements.texture.shift, [0, 0, 0, 0.5, 0.5]);
  assert.deepEqual(mixed.placements.normalMap.shift, [0, 0, 0, 1, 1]);
  const [other] = read((paint, bumps) => place(bumps, { texCoord: 1 }));
  assert.ok(other.texture && !other.normalMap);
  assert.deepEqual(flat(other), flat(plain));

  // A second coordinate set, here the first with its axes swapped and halved.
  // Replacing one image after import must not change the numbering.
  const second = edit => {
    const document = JSON.parse(bytes.subarray(20, 20 + length).toString('utf8'));
    const binary = bytes.subarray(28 + length, 28 + length + document.buffers[0].byteLength);
    const primitive = document.meshes[0].primitives[0];
    const stored = document.accessors[primitive.attributes.TEXCOORD_0];
    const view = document.bufferViews[stored.bufferView];
    const swapped = Buffer.alloc(stored.count * 8);
    for (let at = 0; at < stored.count; at++) {
      const from = (view.byteOffset ?? 0) + (stored.byteOffset ?? 0) + at * (view.byteStride ?? 8);
      swapped.writeFloatLE(binary.readFloatLE(from + 4) / 2, at * 8);
      swapped.writeFloatLE(binary.readFloatLE(from) / 2, at * 8 + 4);
    }
    primitive.attributes.TEXCOORD_1 = document.accessors.push({ bufferView: document.bufferViews.push({ buffer: 0, byteOffset: binary.length, byteLength: swapped.length }) - 1,
      componentType: 5126, count: stored.count, type: 'VEC2' }) - 1;
    document.buffers[0].byteLength = binary.length + swapped.length;
    edit(document.materials[0].pbrMetallicRoughness.baseColorTexture, document.materials[0].normalTexture);
    return importGlb(glb(document, Buffer.concat([binary, swapped])), undefined, image => decodeStill(image, 512), textureFromPixels)[0];
  };
  const both = second((paint, bumps) => { paint.texCoord = 1; place(bumps, { texCoord: 1 }); });
  assert.ok(both.texture && both.normalMap);
  assert.equal(both.placements.texture.set, 1);
  assert.equal(both.placements.normalMap.set, 1);
  assert.deepEqual(flat(both), flat(plain));
  flat(plain).forEach(([u, v], at) => same(both.uvs1.flat()[at], [v / 2, u / 2]));
  const paintSecond = second(paint => { paint.texCoord = 1; });
  assert.ok(paintSecond.texture && paintSecond.normalMap);
  assert.equal(paintSecond.placements.normalMap.set, 0);
  assert.equal(paintSecond.placements.texture.set, 1);
  assert.deepEqual(paintSecond.uvs1, both.uvs1);
  assert.deepEqual(flat(paintSecond), flat(plain));
  const paintFirst = second((paint, bumps) => { bumps.texCoord = 1; });
  assert.ok(paintFirst.texture && paintFirst.normalMap);
  assert.equal(paintFirst.placements.normalMap.set, 1);
  assert.deepEqual(paintFirst.uvs1, paintSecond.uvs1);
  assert.deepEqual(flat(paintFirst), flat(plain));
  // A set the primitive does not have: the image is left out and the first set stays.
  const absent = second(paint => { paint.texCoord = 5; });
  assert.ok(!absent.texture && absent.normalMap);
  assert.deepEqual(flat(absent), flat(plain));

  for (const value of [{ scale: [1] }, { rotation: 'half' }, { offset: [0, 1e9] }, 3]) {
    assert.throws(() => read(paint => place(paint, value)), { code: 'RG443' }, JSON.stringify(value));
  }
});

test('reads a Draco-compressed GLB to the shape it had before it was packed', () => {
  const require = createRequire(import.meta.url);
  const draco = {
    wasmBinary: readFileSync(require.resolve('draco3d/draco_encoder.wasm')),
    instantiateWasm(imports, done) {
      const instance = new WebAssembly.Instance(new WebAssembly.Module(draco.wasmBinary), imports);
      done(instance);
      return instance.exports;
    },
  };
  require('draco3d/draco_encoder_nodejs.js')(draco);
  // A box with a hole through it, packed by Google's encoder: positions to 14 bits, with a second primitive left plain beside it.
  const { positions, groups, min, max } = meshBuffers(source('box(2m, 1m, 3m).subtract(cylinder(0.3m, 2m, 16))'));
  const indices = Uint32Array.from(groups.flatMap(group => [...group.indices]));
  const [builder, mesh, encoder, out] = [new draco.MeshBuilder(), new draco.Mesh(), new draco.Encoder(), new draco.DracoInt8Array()];
  builder.AddFacesToMesh(mesh, indices.length / 3, indices);
  const id = builder.AddFloatAttributeToMesh(mesh, draco.POSITION, positions.length / 3, 3, Float32Array.from(positions));
  encoder.SetAttributeQuantization(draco.POSITION, 14);
  const length = encoder.EncodeMeshToDracoBuffer(mesh, out);
  assert.ok(length > 0);
  const packed = Buffer.from(Int8Array.from({ length }, (_, at) => out.GetValue(at)).buffer);
  const plain = Buffer.concat([Buffer.from(Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]).buffer), Buffer.from(Uint16Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]).buffer)]);
  const document = (bufferView = 0) => ({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0 }, { mesh: 1, translation: [10, 0, 0] }],
    extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, extensions: { KHR_draco_mesh_compression: { bufferView, attributes: { POSITION: id } } } }] }, { primitives: [{ attributes: { POSITION: 2 }, indices: 3 }] }],
    accessors: [{ componentType: 5126, count: positions.length / 3, type: 'VEC3', min, max }, { componentType: 5123, count: indices.length, type: 'SCALAR' },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] }, { bufferView: 2, componentType: 5123, count: 12, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: packed.length }, { buffer: 0, byteOffset: packed.length + (4 - packed.length % 4) % 4, byteLength: 48 }, { buffer: 0, byteOffset: packed.length + (4 - packed.length % 4) % 4 + 48, byteLength: 24 }],
    buffers: [{ byteLength: packed.length + (4 - packed.length % 4) % 4 + 72 }],
  });
  const binary = Buffer.concat([packed, Buffer.alloc((4 - packed.length % 4) % 4), plain]);
  const { declarations } = compile('main.rg', () => 'input model: Mesh = meshFile("m.glb")\nconst Output = model');
  const read = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readMesh: () => importGlb(glb(document(), binary), undefined, undefined, undefined, unpackDraco) }).evaluate('main.rg#Output');
  const [was, now] = [shape(source('box(2m, 1m, 3m).subtract(cylinder(0.3m, 2m, 16))')), shape(read)];
  assert.equal(now.triangles, was.triangles + 4);
  near(now.volume, was.volume + 1 / 6, 2e-3);
  for (let axis = 0; axis < 3; axis++) near(now.min[axis], was.min[axis], 1e-3);
  near(now.max[0], 11, 1e-3);
  // Without the unpacker the file is refused as before, and damaged packed data is answered, not thrown through.
  assert.throws(() => importGlb(glb(document(), binary)), { code: 'RG443', message: /KHR_draco_mesh_compression/ });
  const broken = Buffer.from(binary);
  broken.fill(7, 12, packed.length);
  assert.throws(() => importGlb(glb(document(), broken), undefined, undefined, undefined, unpackDraco), { code: 'RG443', message: /Draco/ });
  assert.throws(() => importGlb(glb(document(9), binary), undefined, undefined, undefined, unpackDraco), { code: 'RG443', message: /damaged Draco/ });
});

test('a GLB keeps independent normal repeats, including shared images with different samplers', async () => {
  const { decodeStill } = await import('../src/ingest.mjs');
  const { textureFromPixels } = await import('../src/texture-assets.mjs');
  const pixels = textureFromPixels(2, 2, Uint8Array.from([128, 210, 215, 255, 172, 128, 220, 255, 85, 128, 221, 255, 128, 42, 219, 255]));
  for (const [paint, turns, whole] of [[true, 48, false], [true, 1.5, true], [false, 256, false]]) {
    const { declarations } = compile('main.rg', () => `input skin: Texture = textureFile("stone.png")
const Output = sheet(4m, 3m, 2, 2)${paint ? '.withTexture(skin)' : ''}.withNormalMap(skin, 0.75, ${turns})${whole ? '.repeatTextures(2, 3).clearcoat(0.8, 0.2)' : ''}`);
    const parts = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readTexture: () => pixels }).evaluate('main.rg#Output');
    const bytes = Buffer.from(encodeGlb(meshBuffers(parts), 'land'));
    const { issues } = await validator.validateBytes(new Uint8Array(bytes));
    assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
    const size = bytes.readUInt32LE(12);
    const doc = JSON.parse(bytes.subarray(20, 20 + size));
    const material = doc.materials[0];
    assert.equal(doc.images.length, 1);
    const wrap = reference => doc.samplers[doc.textures[reference.index].sampler].wrapS;
    if (paint) assert.equal(wrap(material.pbrMetallicRoughness.baseColorTexture), whole ? 10497 : 33071);
    assert.equal(wrap(material.normalTexture), 10497);
    const read = () => importGlb(glb(doc, bytes.subarray(28 + size)), undefined, image => decodeStill(image, 512), textureFromPixels)[0];
    const after = read();
    assert.equal(after.normalMap.id, pixels.id);
    assert.equal(after.normalRepeat, turns);
    if (whole) {
      assert.deepEqual(doc.extensionsUsed, ['KHR_texture_transform', 'KHR_materials_clearcoat']);
      assert.equal(after.material.clearcoat, 0.8);
    }
    assert.equal(after.normalScale, 0.75);
    assert.equal(after.texture?.id, paint ? pixels.id : undefined);
    assert.deepEqual(after.repeat, whole ? [2, 3] : undefined);
    assert.deepEqual(after.uvs.flat().map(point => point.map(value => +value.toFixed(6))), parts[0].uvs.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
    if (paint && !whole) {
      const transform = material.normalTexture.extensions.KHR_texture_transform;
      for (const scale of [[3, 2], [257, 257], [-2, -2]]) {
        transform.scale = scale;
        assert.deepEqual(read().placements.normalMap.shift.slice(3), scale);
      }
      transform.scale = [3, 3];
      doc.samplers[doc.textures[material.normalTexture.index].sampler].wrapT = 33071;
      assert.equal(read().placements.normalMap.wrap, false);
    }
  }
});

test('a GLB keeps scalar clear coats separate across groups, with both optional and required extensions', async () => {
  const part = 'box(1m, 1m, 1m).paint("#be4719").material(0.75, 0.6)';
  const mesh = source(`merge([${part}, ${part}.clearcoat(0.6, 0.1).at(2m, 0m, 0m), ${part}.clearcoat(0.6, 0.8).at(4m, 0m, 0m)])`);
  const packed = meshBuffers(mesh);
  assert.equal(packed.groups.length, 3);
  assert.equal(graphics.stageGeometry(mesh).ranges.length, 3);
  const bytes = Buffer.from(encodeGlb(packed, 'glaze'));
  const { issues } = await validator.validateBytes(new Uint8Array(bytes));
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
  const length = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + length));
  const binary = bytes.subarray(28 + length);
  assert.deepEqual(doc.extensionsUsed, ['KHR_materials_clearcoat']);
  assert.equal(doc.materials[0].extensions, undefined);
  const coat = doc.materials[1].extensions.KHR_materials_clearcoat;
  assert.deepEqual(coat, { clearcoatFactor: 0.6, clearcoatRoughnessFactor: 0.1 });
  const read = () => importGlb(glb(doc, binary));
  const materials = mesh.map(part => part.material);
  assert.deepEqual(read().map(part => part.material), materials);
  doc.extensionsRequired = doc.extensionsUsed;
  assert.deepEqual(read().map(part => part.material), materials);
  for (const [name, value] of [['clearcoatFactor', -1], ['clearcoatRoughnessFactor', 1.1], ['clearcoatFactor', '1']]) {
    const saved = coat[name];
    coat[name] = value;
    assert.throws(read, { code: 'RG443', message: /material factor/ });
    coat[name] = saved;
  }
  coat.clearcoatRoughnessTexture = { index: 0 };
  assert.throws(read, { code: 'RG443', message: /clear coat textures/ });
  delete doc.extensionsRequired;
  assert.deepEqual(read().map(part => part.material), materials);
  for (const values of ['-0.01', '1.1', '1, 1.001']) {
    assert.throws(() => source(`${part}.clearcoat(${values})`), { code: 'RG302', message: /Clear coat/ });
  }
  assert.deepEqual(source(`${part}.clearcoat().clearcoat(0)`), source(part));
  assert.deepEqual(source('sphere(1m).clearcoat().material(1, 0.2)')[0].material,
    { metallic: 1, roughness: 0.2, emissive: '#000000', clearcoat: 1, clearcoatRoughness: 0.1 });
});

test('emissive strength survives grouping, glTF extensions, and a new base material', async () => {
  const part = 'box(1m, 1m, 1m).clearcoat(0.6, 0.2)';
  const values = [1, 0, 4.25];
  const pieces = values.map((strength, i) => `${part}.material(0, 1, "#808080", ${strength}).at(${2 * i}m, 0m, 0m)`);
  const mesh = source('merge([' + pieces.join(', ') + '])');
  const packed = meshBuffers(mesh);
  assert.equal(packed.groups.length, 3);
  const vertices = graphics.stageGeometry(mesh);
  // WebGL can still draw all three in one call. Linear emitted light is a vertex attribute.
  assert.equal(vertices.ranges.length, 1);
  const stride = vertices.vertices.length / 3;
  values.forEach((strength, i) => assert.ok(Math.abs(vertices.vertices[stride * i + 12] - graphics.linear[128] * strength) < 1e-6));
  const bytes = Buffer.from(encodeGlb(packed, 'lit'));
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
  assert.equal(issues.numWarnings, 0, JSON.stringify(issues.messages));
  const length = bytes.readUInt32LE(12);
  const data = JSON.parse(bytes.subarray(20, 20 + length));
  const binary = bytes.subarray(28 + length);
  assert.deepEqual(data.extensionsUsed, ['KHR_materials_clearcoat', 'KHR_materials_emissive_strength']);
  const read = () => importGlb(glb(data, binary)).map(p => p.material);
  assert.deepEqual(read(), mesh.map(p => p.material));
  data.extensionsRequired = data.extensionsUsed;
  assert.deepEqual(read(), mesh.map(p => p.material));
  assert.deepEqual(source(pieces[2] + '.material(0.2, 0.3)')[0].material,
    { metallic: 0.2, roughness: 0.3, emissive: '#000000', clearcoat: 0.6, clearcoatRoughness: 0.2 });
  const extensions = data.materials[2].extensions;
  for (const value of [null, [], 0, ...[null, '2', -1, 65505].map(emissiveStrength => ({ emissiveStrength }))]) {
    extensions.KHR_materials_emissive_strength = value;
    assert.throws(read, { code: 'RG443', message: /emissive strength/ });
  }
  for (const strength of [-0.01, 65505]) {
    assert.throws(() => source(`${part}.material(emissiveStrength = ${strength})`), { code: 'RG302', message: /Emissive strength/ });
  }
});

test('glass, thin panes, dispersion and attenuation survive GLB and Three.js together with clear coat', async () => {
  const base = 'box(0.9m, 1m, 1m).paint("#f4f6fa").material(0, 0.14)';
  const mesh = source(`merge([${base}, ${base}.glass(0m, 1.37).at(2m, 0m, 0m),
    ${base}.glass(0.18m, 1.64, "#3c94ed", 0.6m, 0.8, 0.37).clearcoat().at(4m, 0m, 0m)])`);
  const packed = meshBuffers(mesh);
  assert.equal(packed.groups.length, 3);
  const bytes = Buffer.from(encodeGlb(packed, 'glass'));
  const { issues } = await validator.validateBytes(new Uint8Array(bytes));
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
  assert.equal(issues.numWarnings, 0, JSON.stringify(issues.messages));
  const length = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + length)), binary = bytes.subarray(28 + length);
  assert.deepEqual(doc.extensionsUsed, ['KHR_materials_clearcoat', 'KHR_materials_transmission', 'KHR_materials_ior', 'KHR_materials_volume', 'KHR_materials_dispersion']);
  assert.equal(doc.materials[1].extensions.KHR_materials_volume, undefined);
  const read = () => importGlb(glb(doc, binary)).map(part => part.material);
  const expected = mesh.map(part => part.material);
  assert.deepEqual(read(), expected);
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const materials = [];
  scene.traverse(object => { if (object.isMesh) materials.push(object.material); });
  const bottle = materials.find(material => material.transmission === 0.8);
  assert.ok(bottle.isMeshPhysicalMaterial);
  assert.equal(bottle.ior, 1.64);
  assert.equal(bottle.clearcoat, 1);
  assert.equal(bottle.thickness, 0.18);
  assert.equal(bottle.attenuationDistance, 0.6);
  assert.equal(bottle.attenuationColor.getHexString(), '3c94ed');
  assert.equal(bottle.dispersion, 0.37);
  doc.extensionsRequired = doc.extensionsUsed;
  assert.deepEqual(read(), expected);
  const extensions = doc.materials[2].extensions;
  for (const [extension, name, bad] of [
    ['volume', 'thicknessFactor', -1], ['volume', 'attenuationDistance', 0], ['volume', 'attenuationColor', [1, 1, 2]],
    ['transmission', 'transmissionFactor', 1.1], ['ior', 'ior', 0.5], ['dispersion', 'dispersion', '1'],
  ]) {
    const layer = extensions['KHR_materials_' + extension];
    const saved = layer[name];
    layer[name] = bad;
    assert.throws(read, { code: 'RG443' });
    layer[name] = saved;
  }
  extensions.KHR_materials_volume.thicknessTexture = { index: 0 };
  assert.throws(read, { code: 'RG443', message: /volume texture/ });
  delete doc.extensionsRequired;
  assert.deepEqual(read(), expected);
  assert.deepEqual(source(`${base}.glass().glass(amount = 0)`), source(base));
  for (const call of ['-1m', 'ior = 0.8', 'amount = 2', 'distance = -1m', 'dispersion = -0.1', '0m, tint = "#ff0000"']) {
    assert.throws(() => source(`${base}.glass(${call})`), { code: 'RG302' });
  }
  assert.throws(() => source('sheet(1m, 1m).mirroring().glass()'), { code: 'RG302' });
  assert.throws(() => source('sheet(1m, 1m).glass().mirroring()'), { code: 'RG302' });
});

for (const gltf of ['portable', 'compact']) test(`${gltf} turns follow uneven keys through Three.js playback and GLB re-export`, async t => {
  const scene = source(`scene3d([
    object3d("test", box(0.31m, 0.13m, 0.27m).at(0.21m, 1.93m, -0.14m)
        .skinned(skeleton([
            joint("base", point3(0m, 0m, 0m)),
            joint("tip", point3(0m, 1m, 0m), parent = "base")]))
        .withWeights([influence("tip", fieldValue(1))])
        .withClip("sweep", jointMotion(3s, [
            jointKey(240ms, "base", roll = -720deg),
            jointKey(2090ms, "base", roll = 360deg),
            jointKey(250ms, "tip", 3deg, -7deg, 4deg),
            jointKey(910ms, "tip", 147deg, 132deg, -83deg),
            jointKey(1517ms, "tip", -72deg, 184deg, -163deg),
            jointKey(2690ms, "tip", 20deg, 223deg, 177deg)
        ]), gltf = "${gltf}"), point3(0m, 0m, 0m)).playing("sweep")
  ], orthographic(point3(0m, 1m, 8m), point3(0m, 1m, 0m), 4m))`);
  const bytes = Buffer.from(encodeGlb(meshBuffers(scene.nodes[0].mesh), 'sweep'));
  const model = imported(bytes);
  const [spin, curve] = model[0].skin.clips[0].tracks;
  assert.ok(!spin.cubic && !spin.step);
  assert.equal(spin.times.length, gltf === 'portable' ? 273 : 12);
  assert.equal(Boolean(curve.cubic), gltf === 'compact');
  const times = [0.001, 0.24, 0.25, 0.90999, 0.91, 0.91001, 1.517, 2.09, 2.69, 2.993,
    ...Array.from({ length: 113 }, (_, i) => i * 3 / 113)];
  const expected = time => {
    const { positions } = meshBuffers(core.sampleScene(scene, core.decimal(time)).objects[0].mesh);
    return Array.from({ length: positions.length / 3 }, (_, i) => positions.subarray(3 * i, 3 * i + 3));
  };
  for (const input of [bytes, Buffer.from(encodeGlb(meshBuffers(model), 'again'))]) {
    const { issues } = await validator.validateBytes(new Uint8Array(input));
    assert.deepEqual([issues.numErrors, issues.numWarnings], [0, 0], JSON.stringify(issues.messages));
    const { furthest, count } = await playedGap(input, 'sweep', times, expected);
    t.diagnostic(`${count} vertices, worst error ${furthest * 1000} mm`);
    assert.ok(count >= 8 * times.length);
    assert.ok(furthest < 0.000025);
  }
  for (const second of [0.15, 0.419, 0.93, 1.69, 2.81]) {
    const corners = expected(second);
    for (const [x, y, z] of played(bytes, 'sweep', second)) {
      assert.ok(corners.some(([a, b, c]) => Math.hypot(a - x, b - y, c - z) < 0.000025));
    }
  }
});

test('export rejects rotation times that collapse in float32 and caps expanded keys across animations', () => {
  const rotation = (time, a) => ({ joint: 'turn', time, angles: [a, 0, 0] });
  const joints = [{ name: 'turn' }];
  const keys = [rotation(1, 0), rotation(1 + 1e-9, 4)];
  assert.throws(() => rotationTracks(joints, { duration: 2, keys }), { code: 'RG308', message: /float32/ });
  const turns = { duration: 2, gltf: 'compact', keys: [rotation(0, 0), rotation(2, 360)] };
  const budget = { values: rigValueLimit - 16 };
  assert.equal(rotationTracks(joints, turns, budget)[0].times.length, 4);
  assert.throws(() => rotationTracks(joints, turns, budget), { code: 'RG308', message: /rotation values/ });
});

test('shape and joint keys use one clip clock, retain bind weights and play through Three.js and re-import', async t => {
  const object = mix => source(`scene3d([object3d("jaw", ${voice}, point3(0m, 0m, 0m)).playing("call")${mix}],
      orthographic(point3(0m, 1m, 8m), point3(0m, 1m, 0m), 4m))`);
  const bytes = exported(voice);
  const mesh = imported(bytes);
  assert.deepEqual(mesh[0].skin.clips.map(clip => clip.name), ['call', 'rest']);
  assert.deepEqual(mesh[0].shapeClips.map(clip => clip.name), ['call', 'smile']);
  const times = [0.001, 0.05, 0.381, 0.5, 0.67, 0.859, 1.01, 1.13, 1.249, 1.25, 1.351, 2.27, 2.687];
  const pose = (scene, s) => core.sampleScene(scene, core.decimal(s)).objects[0];
  const call = object('');
  const down = pose(call, 0.5);
  assert.equal(down.shaped.amounts[0][1], 1);
  assert.ok(down.actor.pose.geometry[0].bind.flat().every(corner => corner.length === 1 && corner[0][0] === 1));
  assert.ok(Math.abs(down.mesh[0].center[0] - 0.8 * Math.sin(40 * Math.PI / 180)) < 1e-6);
  const raised = source(`${voice}.shaped("drop")`);
  assert.ok(raised[0].bind.flat().every(corner => corner[0][0] === 1));
  const fade = object('.crossfade("rest", 0.25s, 0.5s)');
  assert.deepEqual(pose(fade, 0.5).shaped.amounts, [['drop', 0.5], ['wide', 0.25]]);
  assert.ok(pose(fade, 0.875).shaped.amounts.every(([, w]) => w === 0));
  const manual = object('.shaping("wide", [shapeKey(0s, 0.875)])');
  assert.deepEqual(pose(manual, 0.5).shaped.amounts, [['drop', 1], ['wide', 0.875]]);
  for (const mix of ['', '.blendClip("rest", 0.25)']) {
    const sample = object(mix);
    const expected = seconds => {
      const { positions } = meshBuffers(pose(sample, seconds).mesh);
      return Array.from({ length: positions.length / 3 }, (_, at) => positions.subarray(at * 3, at * 3 + 3));
    };
    for (const input of [bytes, Buffer.from(encodeGlb(meshBuffers(mesh), 'again'))]) {
      const { issues, info } = await validator.validateBytes(new Uint8Array(input));
      assert.deepEqual([issues.numErrors, issues.numWarnings], [0, 0], JSON.stringify(issues.messages));
      assert.equal(info.animationCount, 3);
      const { furthest, count, names } = await playedGap(input, mix ? [['call', 0.75], ['rest', 0.25]] : 'call', times, expected);
      assert.deepEqual(names, ['call', 'rest', 'smile']);
      assert.ok(count >= times.length * 8);
      t.diagnostic(`${count} vertices, maximum difference ${furthest * 1000} mm`);
      assert.ok(furthest < 0.00001);
      for (const seconds of [0.125, 0.499, 1.014, 1.26]) {
        const points = expected(seconds);
        for (const [x, y, z] of played(input, 'call', seconds, mix)) {
          assert.ok(points.some(([a, b, c]) => Math.hypot(a - x, b - y, c - z) < 0.00001));
        }
      }
    }
  }
});

test('normalized rotation and morph keys play together through Three.js and re-export', async t => {
  const bytes = exported(voice);
  const size = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + size));
  const source = bytes.subarray(28 + size), bin = Buffer.from(source);
  const [both] = doc.animations;
  const keys = path => doc.accessors[both.samplers[both.channels.find(c => c.target.path === path).sampler].output];
  const rotation = keys('rotation'), weights = keys('weights');
  const pack = (accessor, componentType, Kind, min, max) => {
    const view = doc.bufferViews[accessor.bufferView];
    const start = view.byteOffset, count = accessor.count * (accessor.type === 'VEC4' ? 4 : 1);
    const raw = new Float32Array(source.buffer, source.byteOffset + start, count);
    const packed = Kind.from(raw, v => Math.round(Math.max(min, Math.min(v, 1)) * max));
    Buffer.from(packed.buffer).copy(bin, start);
    view.byteLength = packed.byteLength;
    Object.assign(accessor, { componentType, normalized: true });
  };
  pack(rotation, 5122, Int16Array, -1, 32767);
  pack(weights, 5120, Int8Array, -1, 127);
  const input = glb(doc, bin);
  const parts = imported(input);
  const track = parts[0].shapeClips[0].tracks.find(track => track.shape === 'drop');
  assert.equal(track.keys[2].incoming, -1);
  const times = [0, 0.05, 0.25, 0.49, 0.7, 0.92, 1.14];
  const output = Buffer.from(encodeGlb(meshBuffers(parts), 'again'));
  for (const file of [input, output]) {
    const { issues } = await validator.validateBytes(file);
    assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
    const { count, furthest } = await playedGap(file, 'call', times, time => played(input, 'call', time));
    assert.ok(count >= 8 * times.length);
    assert.ok(furthest < 5e-5, String(furthest));
    t.diagnostic(`${count} vertices, maximum difference ${furthest} m`);
  }
  for (const accessor of [rotation, weights]) {
    accessor.normalized = false;
    assert.throws(() => importGlb(glb(doc, bin)), { code: 'RG443', message: /normalized integers/ });
    accessor.normalized = true;
  }
  pack(rotation, 5123, Uint16Array, 0, 65535);
  pack(weights, 5121, Uint8Array, 0, 255);
  const [unsigned] = imported(glb(doc, bin));
  assert.equal(unsigned.shapeClips[0].tracks[0].keys[1].amount, 1);
  assert.equal(unsigned.shapeClips[0].tracks[1].keys[1].amount, 128 / 255);
});

test('unnamed and repeated glTF animation names only link channels from the same animation', () => {
  const bytes = exported(voice);
  const size = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + size));
  const [both, bone, face] = doc.animations;
  for (const name of [undefined, 'again']) {
    doc.animations = [face, bone, both].map(clip => ({ ...clip, name }));
    const [part] = imported(glb(doc, bytes.subarray(28 + size)));
    const joint = part.skin.clips.map(clip => clip.name);
    const shapes = part.shapeClips.map(clip => clip.name);
    assert.equal(new Set([...joint, ...shapes]).size, 3);
    assert.equal(joint.at(-1), shapes.at(-1));
    assert.notEqual(joint[0], shapes[0]);
  }
});

test('a GLB animation cannot merge different shape times by rounding them to float32', () => {
  const buffers = meshBuffers(source(voice));
  const [drop, wide] = buffers.shapeClips[0].tracks;
  // The competing keys can come from different tracks on the same sampler.
  wide.keys[1].time = drop.keys[1].time + 1e-9;
  assert.throws(() => encodeGlb(buffers, 'model'), { code: 'RG308', message: /shape keys in call.*float32/ });
  wide.keys[1].time = 1;
  wide.easing = 'cubic';
  for (const key of wide.keys) key.incoming = key.outgoing = 0;
  wide.keys[0].outgoing = 1e40;
  assert.throws(() => encodeGlb(buffers, 'model'), { code: 'RG308', message: /slopes in call.*float32/ });
});

test('loopClip shares one period, restores a decimal seam from GLB and ignores conflicting metadata', () => {
  const pulse = `box(0.4m, 0.3m, 0.2m)
    .withShape("tip", box(0.6m, 0.3m, 0.2m))
    .withShape("bend", box(0.4m, 0.1m, 0.2m))
    .withShapeClip("pulse", "tip", [shapeKey(0s, 0), shapeKey(100ms, 1)])
    .withShapeClip("pulse", "bend", [shapeKey(0s, 0), shapeKey(300ms, 1)])
    .morphNormals()`;
  const play = body => `scene3d([object3d("sheet", ${body}, point3(0m, 0m, 0m)).playing("pulse", 0.4s)],
    orthographic(point3(0m, 0m, 2m), point3(0m, 0m, 0m), 1m))`;
  const repeating = pulse + '.loopClip("pulse")';
  const bytes = exported(repeating);
  const amounts = (scene, time) => core.sampleScene(scene, core.decimal(time)).objects[0].shaped.amounts.map(pair => pair[1]);
  for (const scene of [source(play(repeating)), imported(bytes, play('model'))]) {
    assert.deepEqual(amounts(scene, 0.3), [0, 0]);
    assert.deepEqual(amounts(scene, 0.4), [0, 0]);
    assert.deepEqual(amounts(scene, 1.9), [0, 0]);
    assert.deepEqual(amounts(scene, 300.4), [0, 0]);
    const before = amounts(scene, 0.699999);
    assert.equal(before[0], 1);
    near(before[1], 0.999997, 1e-6);
    const after = amounts(scene, 0.700001);
    near(after[0], 0.00001, 1e-8);
    near(after[1], 0.00000333, 1e-8);
    const midway = amounts(scene, 0.9);
    assert.equal(midway[0], 1);
    near(midway[1], 2 / 3, 1e-6);
  }
  assert.deepEqual(amounts(imported(bytes, play('model.loopClip("pulse", false)')), 7), [1, 1]);
  assert.deepEqual(amounts(source(play(pulse)), 7), [1, 1]);
  const end = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, end));
  assert.deepEqual(doc.animations[0].extras, { riffglassLoop: true, riffglassPeriod: 0.3 });
  doc.animations[0].extras.riffglassPeriod = 0.6;
  const altered = glb(doc, bytes.subarray(end + 8));
  assert.equal(imported(altered)[0].shapeClips[0].tracks[1].keys.at(-1).time, Math.fround(0.3));
  assert.throws(() => source(pulse + '.loopClip("missing")'), { code: 'RG430' });
  assert.throws(() => source('box(1m, 1m, 1m).withShape("o", box(1m, 2m, 1m)).withShapeClip("one", "o", [shapeKey(0s, 1)]).loopClip("one")'),
    { code: 'RG308' });
});

test('a loop override holds both channels of a joint and shape action at their common end', () => {
  const held = voice + '.loopClip("call", false)';
  const play = body => `scene3d([object3d("face", ${body}, point3(0m, 0m, 0m)).playing("call")],
    orthographic(point3(0m, 0m, 2m), point3(0m, 0m, 0m), 1m))`;
  const bytes = exported(held);
  const at = (scene, time) => core.sampleScene(scene, core.decimal(time)).objects[0];
  for (const scene of [source(play(held)), imported(bytes, play('model'))]) {
    assert.deepEqual(at(scene, 2.5).shaped.amounts, [['drop', 0], ['wide', 1]]);
    assert.deepEqual(at(scene, 2.5).mesh, at(scene, 1.25).mesh);
  }
  const repeat = imported(bytes, play('model.loopClip("call")'));
  assert.deepEqual(at(repeat, 2.5).mesh, at(repeat, 0).mesh);
  assert.deepEqual(at(repeat, 3).mesh, at(repeat, 0.5).mesh);
});

test('a named joint loop restores its decimal period even without weight channels', () => {
  const flap = `box(0.2m, 0.2m, 0.1m).at(0.3m, 0m, 0m)
    .skinned(skeleton([joint("root", point3(0m, 0m, 0m))]))
    .withClip("rise", jointMotion(300ms, [jointKey(0ms, "root"), jointKey(300ms, "root", roll = 90deg)]))
    .loopClip("rise")`;
  const bytes = exported(flap);
  const [part] = imported(bytes);
  assert.equal(part.skin.clips[0].duration, 0.3);
  assert.equal(part.skin.clips[0].loop, true);
  assert.deepEqual(played(bytes, 'rise', 300), played(bytes, 'rise', 0));
  assert.notDeepEqual(played(bytes, 'rise', 299.9999), played(bytes, 'rise', 0));
});
