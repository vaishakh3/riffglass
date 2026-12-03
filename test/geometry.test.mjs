import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Box3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { initializeProject } from '../src/templates.mjs';
import validator from 'gltf-validator';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';

const mesh = body => {
  const { declarations } = compile('main.rg', () => `const Output = ${body}`);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Output');
};

// Signed volume and edge pairing prove a closed, outward-facing surface.
function measure(parts) {
  const { positions, groups, min, max } = meshBuffers(parts);
  const point = index => [positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]];
  const id = index => point(index).map(value => value.toFixed(4)).join(',');
  const edges = new Map();
  let volume = 0;
  let triangles = 0;
  for (const { indices } of groups) for (let at = 0; at < indices.length; at += 3) {
    const [a, b, c] = [point(indices[at]), point(indices[at + 1]), point(indices[at + 2])];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    triangles++;
    for (const [from, to] of [[0, 1], [1, 2], [2, 0]]) {
      const key = `${id(indices[at + from])}>${id(indices[at + to])}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  const open = [...edges].filter(([key, count]) => count !== 1 || edges.get(key.split('>').reverse().join('>')) !== 1).length;
  return { volume, triangles, open, min, max };
}
const near = (actual, expected, tolerance = 1e-4) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

const L = '[point2(0m, 0m), point2(2m, 0m), point2(2m, 1m), point2(1m, 1m), point2(1m, 3m), point2(0m, 3m)]';

test('extrudes a concave profile into a closed solid with the profile area times depth', async () => {
  const solid = mesh(`extrude(${L}, 0.5m)`);
  const { volume, open, triangles, min, max } = measure(solid);
  near(volume, 4 * 0.5);
  assert.equal(open, 0);
  assert.equal(triangles, 4 * 2 + 6 * 2);
  assert.deepEqual([min, max], [[0, 0, -0.25], [2, 3, 0.25]]);
  // A clockwise outline describes the same solid.
  const reversed = mesh(`extrude([point2(0m, 3m), point2(1m, 3m), point2(1m, 1m), point2(2m, 1m), point2(2m, 0m), point2(0m, 0m)], 0.5m)`);
  near(measure(reversed).volume, 2);
  const report = await validator.validateBytes(new Uint8Array(encodeGlb(meshBuffers(solid), 'bracket')));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
});

test('revolves a profile about Y into a closed solid, including points on the axis', () => {
  // A cone: the 64-gon volume is (1/3)·h·area of the inscribed polygon.
  const cone = measure(mesh('revolve([point2(0m, 0m), point2(1m, 0m), point2(0m, 2m)], 64)'));
  near(cone.volume, 2 / 3 * (64 / 2) * Math.sin(2 * Math.PI / 64));
  assert.equal(cone.open, 0);
  // A washer: a rectangle away from the axis leaves a hole.
  const washer = measure(mesh('revolve([point2(1m, 0m), point2(2m, 0m), point2(2m, 1m), point2(1m, 1m)], 32)'));
  near(washer.volume, 3 * (32 / 2) * Math.sin(2 * Math.PI / 32));
  assert.equal(washer.open, 0);
  near(washer.min[1], 0); near(washer.max[1], 1); near(washer.max[0], 2);
});

test('rotates and scales any mesh about its origin while keeping volume, keys and paint', () => {
  const turned = mesh('box(2m, 1m, 4m).at(3m, 0m, 0m).namedPart("deck").paint("#ff0000").rotate(0deg, 90deg, 0deg)');
  const { volume, open, min, max } = measure(turned);
  near(volume, 8); assert.equal(open, 0);
  // +X moves to −Z under a 90° turn about Y.
  [[-2, -0.5, -4], [2, 0.5, -2]].forEach((corner, at) => corner.forEach((value, axis) => near([min, max][at][axis], value)));
  assert.deepEqual([turned[0].key, turned[0].color, turned[0].kind], ['deck', '#ff0000', 'solid']);
  const wheel = measure(mesh('wheel(1m, 0.5m, 12).rotate(30deg, 45deg, 60deg).scale(2, 3, 4)'));
  near(wheel.volume, measure(mesh('wheel(1m, 0.5m, 12)')).volume * 24, 1e-3);
  assert.equal(wheel.open, 0);
  near(measure(mesh(`merge([extrude(${L}, 1m), box(1m, 1m, 1m).at(5m, 0m, 0m)]).scale(1, 1, 2)`)).volume, 10);
});

test('reports degenerate profiles and out-of-range transforms', () => {
  const fails = (body, message) => assert.throws(() => mesh(body), error => error.code === 'RG302' && message.test(error.message), body);
  fails('extrude([point2(0m, 0m), point2(1m, 0m)], 1m)', /3–256 points/);
  fails('extrude([point2(0m, 0m), point2(1m, 0m), point2(2m, 0m)], 1m)', /encloses no area/);
  fails('extrude([point2(0m, 0m), point2(0m, 0m), point2(1m, 1m)], 1m)', /repeats point 1/);
  fails('extrude([point2(0m, 0m), point2(2m, 2m), point2(2m, 0m), point2(0m, 2m)], 1m)', /crosses itself between edges 1 and 3/);
  fails(`extrude(${L}, 0m)`, /depth/);
  fails('revolve([point2(0m - 1m, 0m), point2(1m, 0m), point2(0m, 2m)])', /x ≥ 0/);
  fails('revolve([point2(0m, 0m), point2(1m, 0m), point2(0m, 2m)], 2)', /sides/);
  fails('box(1m, 1m, 1m).scale(0, 1, 1)', /Scale factors/);
  assert.throws(() => mesh('box(1m, 1m, 1m).rotate(90, 0deg, 0deg)'), { code: 'RG204' });
});

test('builds the documented lamp from a clean project and loads its named parts in Three.js', async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-lamp-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), readFileSync(new URL('../docs/examples/lamp-post.rg', import.meta.url)));
  const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
  const build = () => {
    const result = spawnSync(process.execPath, [cli, 'build', 'StreetLamp', '--project', root, '--json'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout)[0];
  };
  const built = build();
  const bytes = readFileSync(join(root, built.output));
  const report = await validator.validateBytes(new Uint8Array(bytes));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  scene.updateMatrixWorld(true);
  const parts = [];
  scene.traverse(object => { if (object.isMesh) parts.push(object.material.userData.riffglassPart); });
  assert.deepEqual(parts, ['base', 'pole', 'bracket', 'shade']);
  const box = new Box3().setFromObject(scene);
  near(box.min.y, 0); near(box.max.y, 3);
  near(box.min.x, -0.3);
  // The 45° shade spans its diagonal: 0.8 + 0.2·√2/2.
  near(box.max.x, 0.8 + 0.1 * Math.SQRT2);
  const manifest = JSON.parse(readFileSync(join(root, built.manifest)));
  assert.deepEqual(manifest.asset.parts.map(part => part.key), ['base', 'pole', 'bracket', 'shade']);
  const { triangles } = await measureFile(bytes);
  assert.equal(manifest.asset.triangles, triangles);
  assert.equal(manifest.asset.triangles, 176);

  // A budget below the asset stops check and build at the export, and names each excess.
  const project = join(root, 'riffglass.json');
  const settings = JSON.parse(readFileSync(project));
  const attempt = (command, budgets) => {
    writeFileSync(project, JSON.stringify({ ...settings, budgets }));
    const result = spawnSync(process.execPath, [cli, command, 'StreetLamp', '--project', root, '--json'], { encoding: 'utf8' });
    return result.status === 0 ? undefined : JSON.parse(result.stderr || result.stdout);
  };
  for (const command of ['check', 'build']) {
    const error = attempt(command, { triangles: 150, parts: 3 });
    assert.equal(error.code, 'RG442');
    assert.equal(error.message, 'StreetLamp exceeds the project asset budget: 176 triangles of 150 allowed; 4 parts of 3 allowed.');
    assert.equal(error.location.file, 'main.rg');
  }
  assert.equal(attempt('check', { triangles: 176, parts: 4, textures: 1 }), undefined);
  assert.equal(attempt('check', { triangles: 0 }).code, 'RG403');
  assert.equal(attempt('check', { vertices: 10 }).code, 'RG403');
  writeFileSync(project, JSON.stringify(settings));
  // A second build from the same source is byte-identical.
  rmSync(join(root, 'build'), { recursive: true, force: true });
  rmSync(join(root, built.output), { force: true });
  build();
  assert.deepEqual(readFileSync(join(root, built.output)), bytes);
});

async function measureFile(bytes) {
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  let triangles = 0;
  scene.traverse(object => { if (object.isMesh) triangles += object.geometry.index.count / 3; });
  return { triangles };
}

test('scatters the documented rock field identically for one seed and differently for another', () => {
  const source = readFileSync(new URL('../docs/examples/scatter.rg', import.meta.url), 'utf8');
  const field = seed => {
    const { declarations } = compile('main.rg', () => source.replace('control(7,', `control(${seed},`));
    return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#RockField');
  };
  const bytes = seed => Buffer.from(encodeGlb(meshBuffers(field(seed)), 'rocks'));
  assert.deepEqual(bytes(7), bytes(7));
  assert.notDeepEqual(bytes(7), bytes(8));
  const rocks = field(7);
  assert.equal(rocks.length, 24);
  assert.equal(measure(rocks).open, 0);
  for (const { center, size } of rocks) {
    assert.ok(Math.abs(center[0]) <= 10 && Math.abs(center[2]) <= 10);
    assert.ok(size[1] >= 0.6 * 0.8 * 0.6 - 1e-9 && size[1] <= 1.4 * 0.8 * 0.6 + 1e-9);
  }
});

test('smooths normals across faces within the crease angle and keeps sharp edges', async () => {
  const cylinder = 'revolve([point2(0m, 0m), point2(1m, 0m), point2(1m, 2m), point2(0m, 2m)], 32)';
  const flat = meshBuffers(mesh(cylinder));
  const smooth = meshBuffers(mesh(`${cylinder}.smooth()`));
  assert.ok(smooth.positions.length < flat.positions.length, 'shared corners reuse one vertex');
  let side = 0;
  let cap = 0;
  for (let at = 0; at < smooth.positions.length; at += 3) {
    const [x, y, z] = smooth.positions.subarray(at, at + 3);
    const [nx, ny, nz] = smooth.normals.subarray(at, at + 3);
    near(Math.hypot(nx, ny, nz), 1, 1e-6);
    if (Math.abs(ny) > 0.5) { near(Math.abs(ny), 1, 1e-6); cap++; }
    else { near(nx, x, 1e-5); near(nz, z, 1e-5); near(ny, 0, 1e-6); side++; }
    assert.ok(y >= 0 && y <= 2);
  }
  // 32 rim points on each end for the side, and the same again plus a centre for each cap.
  assert.deepEqual([side, cap], [64, 66]);
  assert.equal(measure(mesh(`${cylinder}.smooth()`)).open, 0);
  // A 90° crease keeps a box flat; 180° joins every face.
  assert.equal(meshBuffers(mesh('box(1m, 1m, 1m).smooth()')).positions.length, 24 * 3);
  assert.equal(meshBuffers(mesh('box(1m, 1m, 1m).smooth(180deg)')).positions.length, 8 * 3);
  // Smoothing survives later transforms and passes independent validation.
  const turned = mesh(`${cylinder}.smooth().rotate(90deg, 0deg, 0deg).at(0m, 1m, 0m)`);
  assert.equal(turned[0].smooth, 40);
  const report = await validator.validateBytes(new Uint8Array(encodeGlb(meshBuffers(turned), 'drum')));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  assert.throws(() => mesh('box(1m, 1m, 1m).smooth(0deg)'), { code: 'RG302' });
});

test('exports metallic, roughness and emissive surface values as glTF materials', async () => {
  const lamp = mesh(`merge([
    box(1m, 1m, 1m).paint("#b87333").material(1, 0.25).namedPart("frame"),
    box(0.5m, 0.5m, 0.5m).at(0m, 1m, 0m).paint("#fff2c0").material(0, 0.9, "#ffcc66").namedPart("bulb"),
    box(0.2m, 0.2m, 0.2m).at(0m, 2m, 0m).namedPart("cap")
  ])`);
  const bytes = new Uint8Array(encodeGlb(meshBuffers(lamp), 'lamp'));
  const report = await validator.validateBytes(bytes);
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true);
  const { materials } = JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset + 20, length).toString());
  const named = Object.fromEntries(materials.map(material => [material.name, material]));
  assert.deepEqual([named.frame.pbrMetallicRoughness.metallicFactor, named.frame.pbrMetallicRoughness.roughnessFactor], [1, 0.25]);
  assert.equal(named.frame.emissiveFactor, undefined);
  near(named.bulb.emissiveFactor[0], 1, 1e-9);
  near(named.bulb.emissiveFactor[2], ((0.4 + 0.055) / 1.055) ** 2.4, 1e-9);
  assert.deepEqual([named.cap.pbrMetallicRoughness.metallicFactor, named.cap.pbrMetallicRoughness.roughnessFactor], [0, 0.8]);
  // The values survive later transforms.
  assert.deepEqual(mesh('box(1m, 1m, 1m).material(1, 0.25).rotate(0deg, 30deg, 0deg)')[0].material,
    { metallic: 1, roughness: 0.25, emissive: '#000000' });
  assert.throws(() => mesh('box(1m, 1m, 1m).material(1.5, 0.2)'), { code: 'RG302' });
  assert.throws(() => mesh('box(1m, 1m, 1m).material(1, 0.2, "amber")'));
});
