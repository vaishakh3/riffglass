import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import validator from 'gltf-validator';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { importGlb } from '../src/gltf-import.mjs';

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
  const after = importGlb(bytes, undefined, decode);
  assert.deepEqual(after.map(part => [part.key, part.texture?.id, part.uvs.length]), [['crate', checker.id, 12], ['plain', undefined, 12]]);
  assert.deepEqual(after[0].texture, checker);
  // Every imported corner keeps the coordinate the exporter wrote for it.
  const corners = parts => {
    const { positions, uvs } = meshBuffers(parts);
    return Array.from({ length: positions.length / 3 }, (_, at) => [...positions.slice(at * 3, at * 3 + 3), ...uvs.slice(at * 2, at * 2 + 2)].map(value => value.toFixed(5)).join()).sort();
  };
  const solids = imported(bytes, 'model');
  assert.deepEqual(solids.map(part => [part.texture, part.uvs.length]), [[undefined, 12], [undefined, 12]], 'without a decoder the texture is left out');
  const { declarations: again } = compile('main.rg', () => 'input model: Mesh = meshFile("m.glb")\nconst Output = model');
  const reread = core.createEvaluator(JSON.parse(JSON.stringify([...again])), { readMesh: () => importGlb(bytes, undefined, decode) }).evaluate('main.rg#Output');
  assert.deepEqual(corners(reread), corners(before));
  const second = Buffer.from(encodeGlb(meshBuffers(reread), 'model'));
  const report = await validator.validateBytes(new Uint8Array(second));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));

  const wide = { width: 600, height: 300, pixels: Buffer.alloc(600 * 300 * 4, 200) };
  const small = decodeStill(Buffer.from(png(wide)), 512);
  assert.deepEqual([small.width, small.height, small.pixels.length], [512, 256, 512 * 256 * 4]);
  assert.equal(decodeStill(Buffer.from('not an image at all, just text'), 512), undefined);
});
