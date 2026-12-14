import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { AnimationMixer, Box3, Vector3 } from 'three';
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

test('separated collinear edges can bound a notch, but touching and overlapping edges cannot', () => {
  // Reflect the axes, windings and slopes to avoid relying on a horizontal edge test.
  const notch = [[0, 0], [4, 0], [4, 3], [3, 3], [3, 1], [1, 1], [1, 3], [0, 3]];
  const outline = points => '[' + points.map(([x, y]) => `point2(${x}m, ${y}m)`).join(', ') + ']';
  for (const points of [notch, notch.map(([x, y]) => [y, x]), notch.map(([x, y]) => [x, y + x])]) {
    const { volume, open } = measure(mesh(`extrude(${outline(points)}, 2m)`));
    near(volume, 16);
    assert.equal(open, 0);
  }
  for (const bottom of [[[2, 0]], [[3, 0], [1, 0]]]) {
    const touching = [...notch.slice(0, 4), ...bottom, ...notch.slice(6)];
    assert.throws(() => mesh(`extrude(${outline(touching)}, 1m)`), /crosses itself/);
  }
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

test('turned meshes share spatial corners across both seams and split the UVs', () => {
  const [ring] = mesh('torus(1m, 0.13m, 32, 9)');
  assert.equal(new Set(ring.polygons.flat()).size, 32 * 9);
  assert.equal(new Set(ring.uvs.flat()).size, 33 * 10);
  for (let band = 0; band < 9; band++) for (let step = 0; step < 32; step++) {
    const face = band * 32 + step;
    const across = band * 32 + (step + 1) % 32;
    const above = (band + 1) % 9 * 32 + step;
    assert.equal(ring.polygons[face][3], ring.polygons[across][0]);
    assert.equal(ring.polygons[face][1], ring.polygons[above][0]);
    assert.equal(ring.uvs[face][3] === ring.uvs[across][0], step < 31);
    assert.equal(ring.uvs[face][1] === ring.uvs[above][0], band < 8);
  }
  // Extra points along the axis produce no faces, even if they cross
  // the profile seam. Each pole still takes the middle U of its face.
  const [drum] = mesh('revolve([point2(0m, 1m), point2(0m, 0m), point2(1m, 0m), point2(1m, 2m), point2(0m, 2m)], 7)');
  assert.equal(drum.polygons.length, 21);
  for (let i = 0; i < 7; i++) {
    near(drum.uvs[i][2][0], 1 - (i + 0.5) / 7);
    near(drum.uvs[i + 14][1][0], 1 - (i + 0.5) / 7);
  }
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

// Counts edges that are not matched by the same number of opposite edges, at 0.1 µm.
function unpaired(parts) {
  const { positions, groups } = meshBuffers(parts);
  const id = index => [0, 1, 2].map(axis => positions[index * 3 + axis].toFixed(7)).join(',');
  const edges = new Map();
  for (const { indices } of groups) for (let at = 0; at < indices.length; at += 3) {
    for (const [from, to] of [[0, 1], [1, 2], [2, 0]]) {
      const key = `${id(indices[at + from])}>${id(indices[at + to])}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  return [...edges].filter(([key, count]) => count !== edges.get(key.split('>').reverse().join('>'))).length;
}

test('subtracts, intersects and unites solids into closed meshes of the right volume', async () => {
  const cube = 'box(2m, 2m, 2m)';
  const drill = 'revolve([point2(0m, -2m), point2(0.5m, -2m), point2(0.5m, 2m), point2(0m, 2m)], 32)';
  const drilled = 8 - 2 * 16 * 0.25 * Math.sin(Math.PI / 16);
  for (const [body, volume] of [
    [`${cube}.subtract(${cube}.at(1m, 1m, 1m))`, 7],
    [`${cube}.union(${cube}.at(1m, 1m, 1m))`, 15],
    [`${cube}.intersect(${cube}.at(1m, 1m, 1m))`, 1],
    // Shared faces, identical solids, an enclosed void and solids that do not touch.
    [`${cube}.subtract(${cube}.at(1m, 0m, 0m))`, 4],
    [`${cube}.union(${cube}.at(1m, 0m, 0m))`, 12],
    [`${cube}.union(${cube})`, 8],
    [`${cube}.subtract(box(1m, 1m, 1m))`, 7],
    [`${cube}.subtract(box(1m, 1m, 1m).at(5m, 0m, 0m))`, 8],
    [`${cube}.union(box(1m, 1m, 1m).at(5m, 0m, 0m))`, 9],
    [`${cube}.subtract(${drill})`, drilled],
    [`${cube}.subtract(${drill}).subtract(${drill}.rotate(90deg, 0deg, 0deg)).union(box(0.2m, 3m, 0.2m))`, undefined],
  ]) {
    const result = mesh(body);
    if (volume !== undefined) near(measure(result).volume, volume, 1e-6);
    assert.equal(unpaired(result), 0, body);
    const report = await validator.validateBytes(new Uint8Array(encodeGlb(meshBuffers(result), 'cut')));
    assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], body + JSON.stringify(report.issues.messages));
  }
  // The same source gives the same bytes.
  const again = () => Buffer.from(encodeGlb(meshBuffers(mesh(`${cube}.subtract(${drill}.rotate(20deg, 30deg, 40deg))`)), 'cut'));
  assert.deepEqual(again(), again());
});

test('keeps part keys, paint and surface values through Boolean operations', () => {
  const pair = `merge([box(2m, 2m, 2m).paint("#ff0000").namedPart("left"), box(2m, 2m, 2m).at(3m, 0m, 0m).paint("#0000ff").material(1, 0.2).namedPart("right")])`;
  const cut = mesh(`${pair}.subtract(box(6m, 1m, 1m).at(1m, 0m, 0m))`);
  assert.deepEqual(cut.map(part => [part.key, part.color, part.material?.metallic]), [['left', '#ff0000', undefined], ['right', '#0000ff', 1]]);
  near(measure(cut).volume, 16 - 4, 1e-6);
  // A part that is cut away entirely is dropped; cutting everything away is an error.
  assert.deepEqual(mesh(`${pair}.subtract(box(2.5m, 3m, 3m))`).map(part => part.key), ['right']);
  assert.deepEqual(mesh(`${pair}.intersect(box(1m, 1m, 1m))`).map(part => part.key), ['left']);
  assert.throws(() => mesh(`${pair}.subtract(box(9m, 9m, 9m))`), { code: 'RG302', message: /leaves nothing/ });
  // A union fuses the other mesh into the first part, and no part overlaps another afterwards.
  const united = mesh(`${pair}.union(box(4m, 1m, 1m).at(1.5m, 0m, 0m).paint("#00ff00"))`);
  assert.deepEqual(united.map(part => [part.key, part.color]), [['left', '#ff0000'], ['right', '#0000ff']]);
  near(measure(united).volume, 16 + 1, 1e-6);
  assert.equal(unpaired(united), 0);
  // The face limit of a part is reported at the call.
  const dense = 'revolve([point2(0m, -1m), point2(0.3m, -1m), point2(0.9m, -0.6m), point2(1m, 0m), point2(0.9m, 0.6m), point2(0.3m, 1m), point2(0m, 1m)], 64)';
  const turns = ['90deg, 20deg, 0deg', '30deg, 20deg, 60deg', '50deg, 70deg, 10deg', '10deg, 40deg, 80deg', '70deg, 10deg, 40deg', '20deg, 80deg, 30deg'];
  const pile = dense + turns.map((turn, index) => `.union(${dense}.rotate(${turn}).at(${(0.3 - index * 0.1).toFixed(1)}m, 0.2m, ${(index * 0.1 - 0.2).toFixed(1)}m))`).join('');
  assert.throws(() => mesh(pile), { code: 'RG302', message: /4,096 faces/ });
});

test('holds the volume identities and closed edges over 500 seeded Boolean pairs', () => {
  let seed = 99;
  const next = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  // Coarse steps make shared faces, touching edges and exact overlaps common.
  const pick = (low, high, step) => (low + Math.floor(next() * ((high - low) / step + 1)) * step).toFixed(2);
  const shapes = [
    () => `box(${pick(0.5, 2, 0.5)}m, ${pick(0.5, 2, 0.5)}m, ${pick(0.5, 2, 0.5)}m)`,
    () => `wheel(${pick(0.5, 1, 0.25)}m, ${pick(0.5, 2, 0.5)}m)`,
    () => `revolve([point2(0m, -1m), point2(${pick(0.25, 1, 0.25)}m, -1m), point2(${pick(0.25, 1, 0.25)}m, 1m), point2(0m, 1m)], ${Math.floor(3 + next() * 14)})`,
    () => `extrude(${L}, ${pick(0.5, 2, 0.5)}m)`,
  ];
  const shape = () => {
    let body = shapes[Math.floor(next() * shapes.length)]();
    if (next() < 0.5) body += `.rotate(${pick(0, 90, next() < 0.5 ? 45 : 7)}deg, ${pick(0, 90, next() < 0.5 ? 90 : 13)}deg, ${pick(0, 90, 30)}deg)`;
    return `${body}.at(${pick(-1, 1, 0.5)}m, ${pick(-1, 1, 0.5)}m, ${pick(-1, 1, 0.5)}m)`;
  };
  const volume = body => {
    try {
      const result = mesh(body);
      assert.equal(unpaired(result), 0, body);
      return measure(result).volume;
    } catch (error) {
      if (/leaves nothing/.test(error.message)) return 0;
      throw error;
    }
  };
  let overlapping = 0;
  for (let round = 0; round < 500; round++) {
    const [a, b] = [shape(), shape()];
    const common = volume(`${a}.intersect(${b})`);
    if (common > 1e-6) overlapping++;
    near(volume(`${a}.union(${b})`), volume(a) + volume(b) - common, 1e-5);
    near(volume(`${a}.subtract(${b})`), volume(a) - common, 1e-5);
  }
  assert.ok(overlapping > 150, `${overlapping} pairs overlapped`);
});

test('builds the documented bracket with Boolean operations in a clean project', async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-bracket-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), readFileSync(fileURLToPath(new URL('../docs/examples/bracket.rg', import.meta.url))));
  const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'build', 'Bracket', '--project', root, '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const bytes = readFileSync(join(root, JSON.parse(result.stdout)[0].output));
  const report = await validator.validateBytes(new Uint8Array(bytes));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  scene.updateMatrixWorld(true);
  const box = new Box3().setFromObject(scene);
  near(box.max.x - box.min.x, 0.4, 1e-6);
  near(box.max.y - box.min.y, 0.4, 1e-6);
  near(box.max.z - box.min.z, 0.2, 1e-6);
});

// Reads each triangle with its positions and UVs back out of the exported buffers.
function layout(parts) {
  const { positions, uvs, groups } = meshBuffers(parts);
  const triangles = [];
  for (const { indices } of groups) for (let at = 0; at < indices.length; at += 3) {
    const corners = [0, 1, 2].map(offset => indices[at + offset]);
    const p = corners.map(index => [positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]]);
    const t = corners.map(index => [uvs[index * 2], uvs[index * 2 + 1]]);
    const [e, f] = [[1, 2].map(n => p[n].map((value, axis) => value - p[0][axis]))].flat();
    const area = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
    const signed = ((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[1][1] - t[0][1]) * (t[2][0] - t[0][0])) / 2;
    triangles.push({ t, area, signed });
  }
  // Each texel centre may lie strictly inside one triangle at most.
  const size = 1024;
  const cover = new Uint8Array(size * size);
  let overlaps = 0;
  for (const { t, signed } of triangles) {
    const edge = (a, b, x, y) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    const span = axis => [Math.floor(Math.min(...t.map(c => c[axis])) * size), Math.ceil(Math.max(...t.map(c => c[axis])) * size)];
    const [[x0, x1], [y0, y1]] = [span(0), span(1)];
    for (let y = Math.max(y0, 0); y < Math.min(y1, size); y++) for (let x = Math.max(x0, 0); x < Math.min(x1, size); x++) {
      const [u, v] = [(x + 0.5) / size, (y + 0.5) / size];
      const inside = [[0, 1], [1, 2], [2, 0]].every(([a, b]) => edge(t[a], t[b], u, v) * Math.sign(signed) > 1e-7);
      if (inside && cover[y * size + x]++) overlaps++;
    }
  }
  const ratios = triangles.filter(({ area }) => area > 1e-6).map(({ area, signed }) => signed / area);
  return {
    overlaps, covered: cover.reduce((sum, value) => sum + (value ? 1 : 0), 0) / (size * size),
    low: Math.min(...ratios), high: Math.max(...ratios),
    inside: triangles.every(({ t }) => t.every(corner => corner.every(value => value >= 0 && value <= 1))),
  };
}

test('unwraps meshes into one image without overlap, mirroring or uneven scale', async () => {
  const shapes = {
    box: 'box(2m, 1m, 3m).unwrap()',
    drum: 'revolve([point2(0m, 0m), point2(1m, 0m), point2(0.6m, 2m), point2(0m, 2m)], 12).rotate(20deg, 30deg, 0deg).unwrap()',
    cut: 'box(2m, 2m, 2m).subtract(wheel(0.6m, 3m, 16)).unwrap()',
    pair: 'merge([box(1m, 1m, 1m).namedPart("a"), wheel(0.5m, 0.4m, 10).at(2m, 0m, 0m).namedPart("b")]).unwrap()',
  };
  for (const [name, source] of Object.entries(shapes)) {
    const parts = mesh(source);
    const { overlaps, low, high, inside, covered } = layout(parts);
    assert.equal(overlaps, 0, name);
    assert.ok(inside, name);
    // V runs down the image, so an unmirrored face has negative signed area; one ratio means no stretch.
    assert.ok(high < 0 && low / high < 1.001, `${name}: ${low}–${high}`);
    assert.ok(covered > 0.2, `${name} uses ${covered} of the image`);
    assert.deepEqual(mesh(source), parts);
    assert.equal(measure(parts).open, 0, name);
    const report = await validator.validateBytes(new Uint8Array(encodeGlb(meshBuffers(parts), name)));
    assert.equal(report.issues.numErrors + report.issues.numWarnings, 0, JSON.stringify(report.issues.messages));
    assert.ok(report.info.maxUVs === 1, name);
  }
  assert.equal(layout(mesh('box(1m, 1m, 1m).unwrap()')).covered > 0.6, true);
});

test('keeps an unwrapped layout through later moves and drops it when a Boolean rebuilds the faces', () => {
  const base = mesh('box(2m, 1m, 3m).unwrap()');
  const moved = mesh('box(2m, 1m, 3m).unwrap().rotate(0deg, 45deg, 0deg).at(1m, 2m, 3m).smooth(30deg)');
  assert.deepEqual(moved[0].uvs, base[0].uvs);
  assert.equal(mesh('box(2m, 1m, 3m).unwrap().subtract(box(1m, 1m, 1m))')[0].uvs, undefined);
  // About 128 × 128 flat regions can each keep a margin in one image; 260 drums have 17,160.
  const crowded = `asset drums(count: Int) -> Mesh {
    var all: List<Mesh> = []
    for index in range(count) {
        all = all.append(revolve([point2(0m, 0m), point2(1m, 0m), point2(1m, 1m), point2(0m, 1m)], 64).at(index * 3m, 0m, 0m))
    }
    return merge(all).unwrap()
}
const Output = drums(260)`;
  const { declarations } = compile('main.rg', () => crowded);
  assert.throws(() => core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Output'),
    { code: 'RG302' });
});

const armSource = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8');
const arm = (expression, extra = '') => {
  const { declarations } = compile('main.rg', () => `${armSource.replace(/^export .*$/gm, '')}\n${extra}\nconst Output = ${expression}`);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations], (_, value) => typeof value === 'bigint' ? `${value}n` : value),
    (_, value) => typeof value === 'string' && /^-?\d+n$/.test(value) ? BigInt(value.slice(0, -1)) : value)).evaluate('main.rg#Output');
};

test('bends a mesh about its joints, rigidly away from a joint and blended near it', async () => {
  const rest = arm('sleeve');
  const still = arm('arm(0s)');
  const bent = arm('arm(1s)');
  // At rest the pose only triangulates; the surface stays closed with the same volume.
  assert.equal(measure(still).open, 0);
  assert.ok(Math.abs(measure(still).volume - measure(rest).volume) < 1e-9);
  assert.equal(measure(bent).open, 0);
  assert.ok(measure(bent).volume > 0);
  // Rolling the elbow 90° lays the forearm along −X: the tip ring moves from y = 2 to x = −1, y = 1.
  const { min, max } = measure(bent);
  assert.ok(Math.abs(min[0] + 1) < 1e-6 && Math.abs(max[1] - 1.17) < 1e-6, `${min} ${max}`);
  assert.ok(Math.abs(min[1]) < 1e-9);
  // Points below the blend band near the shoulder do not move at all.
  const points = parts => new Set(parts.flatMap(part => meshBuffers([part]).positions.length ? [...Array(meshBuffers([part]).positions.length / 3)].map((_, index) =>
    [...meshBuffers([part]).positions.subarray(index * 3, index * 3 + 3)].map(value => value.toFixed(5)).join(',')) : []));
  const [before, after] = [points(still), points(bent)];
  for (const point of before) if (Number(point.split(',')[1]) <= 0.5) assert.ok(after.has(point), point);
  // Halfway through the key, the angle is halfway: the wrist sits at 45°.
  const half = measure(arm('arm(500ms)'));
  assert.ok(Math.abs(half.min[0] + Math.SQRT1_2 + 0.16 * Math.SQRT1_2) < 1e-6, String(half.min));
  // The motion loops, and a zero blend makes every point follow one joint.
  assert.deepEqual(arm('arm(3s)'), bent);
  assert.deepEqual(arm('sleeve.posed(armBones, jointMotion(2s, [jointKey(1s, "elbow", roll = 90deg)], false), 9s)'), bent);
  const rigid = measure(arm('sleeve.posed(armBones, wave, 1s, 0m)'));
  assert.equal(rigid.open, 0);
  assert.deepEqual(arm('arm(1s)'), bent);
  const report = await validator.validateBytes(new Uint8Array(encodeGlb(meshBuffers(bent), 'arm')));
  assert.equal(report.issues.numErrors + report.issues.numWarnings, 0, JSON.stringify(report.issues.messages));
});

test('carries a child joint with its parent and keeps keys, paint and an unwrapped layout', () => {
  // Turning the shoulder swings the whole arm; the elbow then bends in the turned frame.
  const swung = measure(arm('sleeve.posed(armBones, jointMotion(1s, [jointKey(0s, "shoulder", roll = 90deg), jointKey(0s, "elbow", roll = 90deg)]), 0s, 0m)'));
  // Shoulder roll 90° takes +Y to −X; the forearm, rolled another 90°, points along −Y from x = −1.
  assert.ok(Math.abs(swung.min[0] + 1.17) < 1e-6 && Math.abs(swung.min[1] + 1) < 1e-6, `${swung.min} ${swung.max}`);
  const [part] = arm('sleeve.namedPart("sleeve").unwrap().posed(armBones, wave, 1s)');
  assert.equal(part.key, 'sleeve');
  assert.equal(part.color, '#58e5d0');
  assert.equal(part.uvs.length, part.polygons.length);
  assert.equal(layout([part]).overlaps, 0);
});

test('reports skeleton and motion mistakes at the call', () => {
  const failing = (expression, code, message) => assert.throws(() => arm(expression), error => {
    assert.equal(error.code, code);
    assert.match(error.message, message);
    return true;
  });
  failing('skeleton([joint("a", point3(0m, 0m, 0m), parent = "b")])', 'RG308', /parent "b", which is not declared before it/);
  failing('skeleton([joint("a", point3(0m, 0m, 0m)), joint("a", point3(0m, 1m, 0m))])', 'RG308', /declared twice/);
  failing('skeleton([joint("Bad Name", point3(0m, 0m, 0m))])', 'RG308', /lowercase/);
  failing('jointMotion(1s, [jointKey(2s, "elbow")])', 'RG308', /after the motion ends/);
  failing('jointMotion(1s, [jointKey(500ms, "elbow"), jointKey(500ms, "elbow")])', 'RG308', /increasing time order/);
  failing('sleeve.posed(armBones, jointMotion(1s, [jointKey(0s, "knee")]), 0s)', 'RG430', /no joint named knee/);
});

test('writes a skin and clip that Three.js plays to the same shape as posed()', async () => {
  const skinned = arm('Arm');
  const bytes = new Uint8Array(encodeGlb(meshBuffers(skinned), 'arm'));
  const report = await validator.validateBytes(bytes);
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  assert.equal(report.info.animationCount, 1);
  const { scene, animations } = await new GLTFLoader().parseAsync(bytes.buffer, '');
  assert.deepEqual(animations.map(clip => [clip.name, clip.duration]), [['wave', 2]]);
  let body;
  scene.traverse(object => { if (object.isSkinnedMesh) body = object; });
  assert.deepEqual(body.skeleton.bones.map(bone => bone.name), ['shoulder', 'elbow', 'wrist']);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[0]).play();
  const shape = buffers => [...Array(buffers.positions.length / 3)].map((_, index) => [...buffers.positions.subarray(index * 3, index * 3 + 3)]);
  let furthest = 0;
  for (const time of [0, 0.25, 0.5, 1, 1.4, 1.75]) {
    mixer.setTime(time);
    scene.updateMatrixWorld(true);
    const expected = shape(meshBuffers(arm(`sleeve.posed(armBones, wave, ${time * 1000}ms)`)));
    const position = body.geometry.getAttribute('position');
    for (let index = 0; index < position.count; index++) {
      const point = body.getVertexPosition(index, new Vector3()).applyMatrix4(body.matrixWorld);
      const gap = Math.min(...expected.map(([x, y, z]) => Math.hypot(point.x - x, point.y - y, point.z - z)));
      furthest = Math.max(furthest, gap);
    }
  }
  assert.ok(furthest < 1e-4, `A played vertex is ${furthest}m from every posed vertex.`);
  // Built-in views show a skinned mesh at rest.
  assert.deepEqual(shape(meshBuffers(skinned)).length, shape(meshBuffers(arm('sleeve'))).length);
});

test('plays multi-axis and long turns within a millimetre and refuses to move a skinned mesh', async () => {
  const extra = `const spin = jointMotion(2s, [
    jointKey(0s, "shoulder", yaw = 30deg), jointKey(2s, "shoulder", pitch = 80deg, yaw = -60deg, roll = 300deg),
    jointKey(0s, "elbow"), jointKey(1s, "elbow", pitch = 120deg, roll = 45deg)
  ], false)`;
  const bytes = new Uint8Array(encodeGlb(meshBuffers(arm('sleeve.skinned(armBones, 0.4m).withClip("wave", wave).withClip("spin", spin)', extra)), 'arm'));
  const report = await validator.validateBytes(bytes);
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  const { scene, animations } = await new GLTFLoader().parseAsync(bytes.buffer, '');
  assert.deepEqual(animations.map(clip => clip.name), ['wave', 'spin']);
  let body;
  scene.traverse(object => { if (object.isSkinnedMesh) body = object; });
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[1]).play();
  let furthest = 0;
  for (const time of [0.3, 0.77, 1.31, 1.9]) {
    mixer.setTime(time);
    scene.updateMatrixWorld(true);
    const { positions } = meshBuffers(arm(`sleeve.posed(armBones, spin, ${Math.round(time * 1000)}ms, 0.4m)`, extra));
    for (let index = 0; index < body.geometry.getAttribute('position').count; index++) {
      const point = body.getVertexPosition(index, new Vector3()).applyMatrix4(body.matrixWorld);
      let gap = Infinity;
      for (let at = 0; at < positions.length; at += 3) gap = Math.min(gap, Math.hypot(point.x - positions[at], point.y - positions[at + 1], point.z - positions[at + 2]));
      furthest = Math.max(furthest, gap);
    }
  }
  assert.ok(furthest < 1e-3, `A played vertex is ${furthest}m from every posed vertex.`);
  for (const call of ['at(1m, 0m, 0m)', 'rotate(0deg, 90deg, 0deg)', 'scale(2, 2, 2)', 'union(box(1m, 1m, 1m))', 'skinned(armBones)']) {
    assert.throws(() => arm(`Arm.${call}`), { code: 'RG302', message: /apply it before skinned\(\)/ });
  }
  assert.throws(() => arm('merge([Arm, box(1m, 1m, 1m)])'), { code: 'RG302', message: /share one skin/ });
  assert.throws(() => arm('sleeve.withClip("wave", wave)'), { code: 'RG302' });
  assert.throws(() => arm('sleeve.skinned(armBones).withClip("spin", wave, gltf = "fast")'), { code: 'RG308' });
  assert.throws(() => arm('Arm.withClip("wave", wave)'), { code: 'RG308', message: /already has a clip named wave/ });
  assert.throws(() => arm('sleeve.skinned(armBones).withClip("kick", jointMotion(1s, [jointKey(0s, "knee")]))'), { code: 'RG430' });
});

test('makes closed round solids centered on the origin whose volume approaches the exact one', () => {
  // A faceted solid sits inside the exact one, so its volume is a little under and closes in as sides are added.
  const within = (actual, exact, low) => assert.ok(actual < exact && actual > exact * low, `${actual} against ${exact}`);
  const cases = [
    ['sphere(1m, sides = 64)', 4 / 3 * Math.PI, 0.99, [1, 1, 1]],
    ['sphere(1m)', 4 / 3 * Math.PI, 0.94, [1, 1, 1]],
    ['cylinder(0.5m, 2m, sides = 64)', Math.PI * 0.25 * 2, 0.99, [0.5, 1, 0.5]],
    ['cone(0.5m, 2m, sides = 64)', Math.PI * 0.25 * 2 / 3, 0.99, [0.5, 1, 0.5]],
    ['torus(1m, 0.25m, sides = 64)', 2 * Math.PI ** 2 * 0.0625, 0.98, [1.25, 0.25, 1.25]],
  ];
  for (const [source, exact, low, half] of cases) {
    const { volume, open, min, max } = measure(mesh(source));
    assert.equal(open, 0, source);
    within(volume, exact, low);
    for (const axis of [0, 1, 2]) {
      assert.ok(Math.abs(max[axis] - half[axis]) < 0.01 && Math.abs(min[axis] + half[axis]) < 0.01, `${source} axis ${axis}: ${min[axis]} to ${max[axis]}`);
    }
  }
  assert.throws(() => mesh('sphere(0m)'), { code: 'RG302' });
  assert.throws(() => mesh('cylinder(1m, 1m, sides = 5)'), { code: 'RG302' });
  assert.throws(() => mesh('torus(0.2m, 0.2m)'), { code: 'RG302' });
});

test('disks and open rings face up and share a planar texture across the seam', async () => {
  for (const [sides, inner] of [[3, 0], [64, 0], [11, 0.25], [512, 0.94]]) {
    const parts = mesh(`disk(1m, ${sides}, inner = ${inner}m)`);
    const [{ polygons, uvs, center }] = parts;
    assert.equal(polygons.length, sides);
    let area = 0;
    for (const [i, face] of polygons.entries()) {
      assert.equal(face.length, inner ? 4 : 3);
      for (const [j, [x, y, z]] of face.entries()) {
        assert.equal(y, 0);
        const [u, v] = uvs[i][j];
        assert.ok(Math.abs(x + center[0] - (2 * u - 1)) < 1e-12);
        assert.ok(Math.abs(z + center[2] - (2 * v - 1)) < 1e-12);
        const [xx, , zz] = face[(j + 1) % face.length];
        area += (z * xx - x * zz) * 0.5;
      }
    }
    assert.ok(Math.abs(area - 0.5 * sides * Math.sin(2 * Math.PI / sides) * (1 - inner ** 2)) < 1e-10);
    const report = await validator.validateBytes(new Uint8Array(encodeGlb(meshBuffers(parts), 'disk')));
    assert.equal(report.issues.numErrors + report.issues.numWarnings, 0, JSON.stringify(report.issues));
  }
  assert.equal(mesh('disk(1m)')[0].polygons.length, 64);
  for (const invalid of ['0m', '501m', '1m, 2', '1m, 513', '1m, inner = 1m', '1m, inner = -0.1m']) {
    assert.throws(() => mesh(`disk(${invalid})`), { code: 'RG302' });
  }
});

test('close-up rings and turned profiles spend the face budget where the camera sees it', async () => {
  const profile = '[point2(0m, 0m), point2(1m, 0m), point2(1m, 1m), point2(0m, 1m)]';
  for (const [source, faces, triangles] of [
    ['sphere(1m, 128, 32)', 4096, 7936],
    ['torus(1m, 0.05m, 256, bands = 12)', 3072, 6144],
    ['torus(1m, 0.05m, 512)', 4096, 8192],
    ['cylinder(1m, 1m, 512)', 1536, 2048],
    ['cone(1m, 1m, 512)', 1024, 1024],
    [`revolve(${profile}, 512)`, 1536, 2048],
  ]) {
    const parts = mesh(source);
    assert.equal(parts[0].polygons.length, faces, source);
    const solid = measure(parts);
    assert.equal(solid.open, 0, source);
    assert.equal(solid.triangles, triangles, source);
    assert.ok(solid.volume > 0, source);
    const report = await validator.validateBytes(new Uint8Array(encodeGlb(meshBuffers(parts), 'macro')));
    assert.equal(report.issues.numErrors, 0, JSON.stringify(report.issues.messages.slice(0, 2)));
  }
  assert.deepEqual(mesh('sphere(1m, 64)'), mesh('sphere(1m, 64, 32)'));
  assert.deepEqual(mesh('torus(1m, 0.05m, 8)'), mesh('torus(1m, 0.05m, 8, 6)'));
  for (const source of ['sphere(1m, 513)', 'cylinder(1m, 1m, 513)', `revolve(${profile}, 513)`,
    'sphere(1m, 12, 256)', 'sphere(1m, 12, -1)', 'torus(1m, 0.1m, 12, 5)', 'torus(1m, 0.1m, 12, 257)']) {
    assert.throws(() => mesh(source), { code: 'RG302', message: /sides|bands/ }, source);
  }
  const lathe = Array.from({ length: 10 }, (_, i) => `point2(${2 + Math.cos(i * Math.PI / 5)}m, ${Math.sin(i * Math.PI / 5).toFixed(6)}m)`).join(', ');
  for (const source of ['torus(1m, 0.01m, 512, 9)', 'sphere(1m, 128, 33)', `revolve([${lathe}], 512)`]) {
    assert.throws(() => mesh(source), { code: 'RG302', message: /4,096/ }, source);
  }
});

test('exports an asset recipe that needs no arguments by its own name and explains one that does', () => {
  const program = source => compile('main.rg', () => source);
  const { declarations, exports } = program('asset Post(height: Length = 2m) -> Mesh {\n    return box(0.2m, height, 0.2m)\n}\nexport Post to "models/post.glb"');
  const item = exports.get('Post');
  assert.equal(item.type, 'Mesh');
  const parts = core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate(item.id);
  near(measure(parts).volume, 0.2 * 2 * 0.2);
  assert.throws(() => program('asset Post(height: Length) -> Mesh {\n    return box(0.2m, height, 0.2m)\n}\nexport Post to "models/post.glb"'),
    error => error.code === 'RG203' && /Post needs arguments/.test(error.notes[0]));
});

test('simplifies a mesh to fewer faces that stay closed, in place and within the tolerance', () => {
  // Every vertex of the result is measured against the exact sphere the dense mesh was built on.
  const reach = parts => {
    const { positions } = meshBuffers(parts);
    let [low, high] = [Infinity, 0];
    for (let at = 0; at < positions.length; at += 3) {
      const radius = Math.hypot(positions[at], positions[at + 1], positions[at + 2]);
      [low, high] = [Math.min(low, radius), Math.max(high, radius)];
    }
    return [low, high];
  };
  const dense = measure(mesh('sphere(1m, sides = 64)'));
  let last = dense.triangles;
  for (const tolerance of [0.001, 0.005, 0.02]) {
    const parts = mesh(`sphere(1m, sides = 64).simplify(0.01, ${tolerance}m)`);
    const { triangles, open, volume } = measure(parts);
    const [low, high] = reach(parts);
    assert.equal(open, 0, `closed at ${tolerance}`);
    assert.ok(triangles < last * 0.75, `${triangles} faces at ${tolerance} against ${last}`);
    assert.ok(low > 1 - 1e-6 && high < 1 + 2 * tolerance, `radii ${low} to ${high} at ${tolerance}`);
    assert.ok(Math.abs(volume - dense.volume) < dense.volume * 3 * tolerance, `volume ${volume} at ${tolerance}`);
    last = triangles;
  }
  // The share of faces is a floor: a loose tolerance stops at it.
  assert.equal(measure(mesh('sphere(1m, sides = 64).simplify(0.25, 1m)')).triangles, dense.triangles / 4);
  assert.equal(measure(mesh('sphere(1m, sides = 64).simplify(1, 1m)')).triangles, dense.triangles);
  // Flat regions lose their extra triangles and nothing else: the volume is unchanged and corners stay.
  const drilled = 'box(2m, 2m, 2m).subtract(cylinder(0.5m, 3m, sides = 32))';
  const [before, after] = [measure(mesh(drilled)), measure(mesh(`${drilled}.simplify(0.01, 0.0001m)`))];
  assert.equal(after.open, 0);
  assert.ok(after.triangles < before.triangles * 0.6, `${after.triangles} of ${before.triangles}`);
  near(after.volume, before.volume, 1e-6);
  assert.deepEqual([after.min, after.max], [before.min, before.max]);
  // A box has nothing to give at a centimetre.
  const box = measure(mesh('box(1m, 1m, 1m).simplify(0.01, 0.01m)'));
  assert.deepEqual([box.triangles, box.open], [12, 0]);
  near(box.volume, 1, 1e-9);
  // Parts are simplified separately and keep their keys, paint and surface values; an unwrapped layout is dropped.
  const pair = mesh('merge([sphere(1m, sides = 32).paint("#ff0000").namedPart("ball"), torus(1m, 0.25m, sides = 32).at(3m, 0m, 0m).paint("#0000ff").material(1, 0.2).namedPart("ring")]).simplify(0.3, 0.05m)');
  assert.deepEqual(pair.map(part => [part.key, part.color, part.material?.metallic]), [['ball', '#ff0000', undefined], ['ring', '#0000ff', 1]]);
  assert.equal(measure(pair).open, 0);
  assert.equal(mesh('box(2m, 1m, 3m).unwrap().simplify(0.5, 0.01m)')[0].uvs, undefined);
  // The same source gives the same triangles.
  assert.deepEqual(mesh('torus(1m, 0.25m, sides = 32).simplify(0.2, 0.01m)'), mesh('torus(1m, 0.25m, sides = 32).simplify(0.2, 0.01m)'));
  assert.throws(() => mesh('box(1m, 1m, 1m).simplify(0, 0.01m)'), { code: 'RG302', message: /share of faces/ });
  assert.throws(() => mesh('box(1m, 1m, 1m).simplify(1.5, 0.01m)'), { code: 'RG302' });
  assert.throws(() => mesh('box(1m, 1m, 1m).simplify(0.5, 0m)'), { code: 'RG302', message: /tolerance/ });
});

test('a revolved solid wraps an image once around its axis and along its profile by distance', () => {
  const [drum] = mesh('revolve([point2(0m, 0m), point2(1m, 0m), point2(1m, 2m), point2(0m, 2m)], 32)');
  assert.equal(drum.uvs.length, drum.polygons.length);
  let checked = 0;
  for (const [face, polygon] of drum.polygons.entries()) {
    const angles = [];
    for (const [corner, local] of polygon.entries()) {
      const [x, y, z] = local.map((value, axis) => value + drum.center[axis]);
      const radius = Math.hypot(x, z);
      const [u, v] = drum.uvs[face][corner];
      // The profile is 4 m long: 1 m across the bottom, 2 m up the side, 1 m across the top; the image's top is its end.
      const along = y < 1e-9 ? radius : y > 2 - 1e-9 ? 4 - radius : 1 + y;
      near(v, 1 - along / 4, 1e-9);
      assert.ok(u >= 0 && u <= 1);
      if (radius < 1e-9) continue;
      // Around the axis u falls as the angle from +x toward +z grows, so the image reads left to right from outside.
      const turn = (Math.atan2(z, x) / (2 * Math.PI) + 1) % 1;
      const wrapped = Math.min(Math.abs(u - (1 - turn)), Math.abs(u - (1 - turn) + 1), Math.abs(u - (1 - turn) - 1));
      near(wrapped, 0, 1e-9);
      angles.push(u);
      checked++;
    }
    // No face straddles the seam: its corners span one step of the 32.
    assert.ok(Math.max(...angles) - Math.min(...angles) < 1 / 32 + 1e-9);
  }
  assert.equal(checked, 32 * 2 * 2 + 32 * 4);
  // The layout costs an export nothing until an image uses it, and unwrap() replaces it.
  assert.equal(meshBuffers([drum]).uvs, undefined);
  assert.equal(mesh('sphere(1m).unwrap()')[0].wrapped, undefined);
  assert.notEqual(meshBuffers(mesh('sphere(1m).unwrap()')).uvs, undefined);
});

test('a shape moves the points of a mesh by an amount, adds to other shapes, and exports as glTF morph targets', async () => {
  const head = 'sphere(1m).smooth().withShape("tall", sphere(1m).scale(1, 1.5, 1)).withShape("wide", sphere(1m).scale(2, 1, 1))';
  const corners = parts => parts.flatMap(part => part.polygons.flatMap(polygon => polygon.map(point => point.map((value, axis) => value + part.center[axis]))));
  const rest = corners(mesh('sphere(1m)'));
  const both = corners(mesh(`${head}.shaped("tall", 0.5).shaped("wide", -0.25)`));
  assert.equal(both.length, rest.length);
  for (const [index, [x, y, z]] of rest.entries()) {
    near(both[index][0], x * 0.75, 1e-12); near(both[index][1], y * 1.25, 1e-12); near(both[index][2], z, 1e-12);
  }
  assert.deepEqual(corners(mesh(`${head}.shaped("tall", 0)`)), corners(mesh(head)));
  // Moving the whole mesh keeps its shapes; the shaped copy still carries them.
  const moved = mesh(`${head}.at(0m, 3m, 0m).shaped("tall", 1)`);
  near(Math.max(...corners(moved).map(point => point[1])), 4.5, 1e-9);
  assert.deepEqual(moved[0].shapes.map(shape => shape.name), ['tall', 'wide']);

  assert.throws(() => mesh('sphere(1m).withShape("tall", sphere(1m, 12))'), { code: 'RG302', message: /same mesh with its points moved/ });
  assert.throws(() => mesh(`${head}.shaped("round")`), { code: 'RG430', notes: ['Available shapes: tall, wide.'] });
  assert.throws(() => mesh(`${head}.shaped("tall", 3)`), { code: 'RG302' });
  assert.throws(() => mesh(`${head}.withShape("tall", sphere(1m))`), { code: 'RG308' });
  assert.throws(() => mesh(`${head}.subtract(box(1m, 1m, 1m))`), { code: 'RG302', message: /before withShape/ });
  // A turned or stretched mesh carries its shapes along: shaping after equals shaping before.
  for (const change of ['rotate(20deg, 90deg, -35deg)', 'scale(2, 0.5, 3)']) {
    const [after, before] = [corners(mesh(`${head}.${change}.shaped("tall", 0.7).shaped("wide", 0.4)`)), corners(mesh(`${head}.shaped("tall", 0.7).shaped("wide", 0.4).${change}`))];
    assert.equal(after.length, before.length);
    for (const [index, point] of after.entries()) for (let axis = 0; axis < 3; axis++) near(point[axis], before[index][axis], 1e-9);
  }

  const bytes = Buffer.from(encodeGlb(meshBuffers(mesh(head)), 'head'));
  const report = await validator.validateBytes(new Uint8Array(bytes));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  let model;
  scene.traverse(object => { if (object.isMesh) model = object; });
  assert.deepEqual(model.morphTargetDictionary, { tall: 0, wide: 1 });
  // Three.js at given weights shows the points and normals that shaped() makes.
  for (const [tall, wide] of [[1, 0], [0.5, 0.25], [0, 1]]) {
    model.morphTargetInfluences[0] = tall;
    model.morphTargetInfluences[1] = wide;
    const { positions, normals } = meshBuffers(mesh(`${head}.shaped("tall", ${tall}).shaped("wide", ${wide})`));
    const wanted = new Map();
    const id = (x, y, z) => [x, y, z].map(value => value.toFixed(4)).join(',');
    for (let at = 0; at < positions.length; at += 3) {
      const key = id(positions[at], positions[at + 1], positions[at + 2]);
      wanted.set(key, [...wanted.get(key) ?? [], [normals[at], normals[at + 1], normals[at + 2]]]);
    }
    const { position, normal } = model.geometry.attributes;
    const morphs = model.geometry.morphAttributes;
    const point = new Vector3();
    let furthest = 0;
    for (let index = 0; index < position.count; index++) {
      model.getVertexPosition(index, point);
      const expected = wanted.get(id(point.x, point.y, point.z));
      assert.ok(expected, `Three.js point ${index} at ${point.toArray()} is not a point of the shaped mesh.`);
      if (tall + wide !== 1 || tall * wide) continue;
      const which = tall ? 0 : 1;
      const turned = [0, 1, 2].map(axis => normal.getComponent(index, axis) + morphs.normal[which].getComponent(index, axis));
      // A stretched shape can crease where the rest shape is smooth, so one point may carry several normals.
      furthest = Math.max(furthest, Math.min(...expected.map(one => Math.hypot(...turned.map((value, axis) => value - one[axis])))));
    }
    assert.ok(furthest < 1e-5, `Normals differ by ${furthest}.`);
  }
});

test('a shape clip exports as a glTF weights animation that Three.js plays to the keyed amounts, eased or linear', async () => {
  const head = 'sphere(1m).withShape("tall", sphere(1m).scale(1, 1.5, 1)).withShape("wide", sphere(1m).scale(2, 1, 1)).withShape("deep", sphere(1m).scale(1, 1, 2))'
    + '.withShapeClip("talk", "tall", [shapeKey(0s, 0), shapeKey(1s, 1), shapeKey(2s, 0.5)], "smooth")'
    + '.withShapeClip("talk", "deep", [shapeKey(500ms, 1), shapeKey(1500ms, -0.5)])'
    + '.withShapeClip("nod", "wide", [shapeKey(0s, 0), shapeKey(1s, 2)])';
  const bytes = Buffer.from(encodeGlb(meshBuffers(mesh(head)), 'head'));
  const report = await validator.validateBytes(new Uint8Array(bytes));
  assert.deepEqual([report.issues.numErrors, report.issues.numWarnings], [0, 0], JSON.stringify(report.issues.messages));
  const length = bytes.readUInt32LE(12);
  const { animations: written } = JSON.parse(bytes.subarray(20, 20 + length));
  assert.deepEqual(written.map(clip => [clip.name, clip.samplers[0].interpolation, clip.channels[0].target.path]), [['talk', 'CUBICSPLINE', 'weights'], ['nod', 'LINEAR', 'weights']]);

  const { scene, animations } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  let model;
  scene.traverse(object => { if (object.isMesh) model = object; });
  assert.deepEqual(model.morphTargetDictionary, { tall: 0, wide: 1, deep: 2 });
  const smooth = phase => phase * phase * (3 - 2 * phase);
  const talk = seconds => [
    seconds < 1 ? smooth(seconds) : 1 - 0.5 * smooth(seconds - 1),
    0,
    1 - 1.5 * Math.min(1, Math.max(0, seconds - 0.5)),
  ];
  for (const [index, wanted, times] of [[0, talk, [0, 0.2, 0.5, 0.8, 1, 1.3, 1.5, 1.9]], [1, seconds => [0, 2 * seconds, 0], [0, 0.25, 0.9]]]) {
    const mixer = new AnimationMixer(scene);
    mixer.clipAction(animations[index]).play();
    for (const time of times) {
      mixer.setTime(time);
      wanted(time).forEach((amount, shape) => near(model.morphTargetInfluences[shape], amount, 1e-6));
    }
    mixer.stopAllAction();
  }

  assert.throws(() => mesh(`${head}.withShapeClip("talk", "tall", [shapeKey(0s, 1)])`), { code: 'RG308', message: /already keys the shape tall/ });
  assert.throws(() => mesh(`${head}.withShapeClip("talk", "round", [shapeKey(0s, 1)])`), { code: 'RG430', notes: ['Available shapes: tall, wide, deep.'] });
  assert.throws(() => mesh('sphere(1m).withShapeClip("talk", "tall", [shapeKey(0s, 1)])'), { code: 'RG430' });
  assert.throws(() => mesh(`${head}.withShapeClip("Talk", "wide", [shapeKey(0s, 1)])`), { code: 'RG308' });
});

test('parts share a shape namespace and contribute their own tracks to one animation', () => {
  const eye = (name, end = 1, clip = 'wink') => `box(1m, 1m, 1m).withShape("${name}", box(1m, 0.1m, 1m))
    .withShapeClip("${clip}", "${name}", [shapeKey(0s, 0), shapeKey(500ms, ${end})])`;
  const face = `merge([box(2m, 1m, 2m), ${eye('left')}, ${eye('right', 0.2)}, ${eye('left')}, ${eye('left', 0.8, 'blink')}])`;
  const parts = mesh(face);
  const { shapes, shapeClips } = meshBuffers(parts);
  assert.deepEqual(shapes.map(shape => shape.name), ['left', 'right']);
  assert.ok(parts.every(part => part.shapeClips === shapeClips));
  assert.deepEqual(shapeClips.map(c => [c.name, c.tracks.map(t => [t.shape, t.keys.at(-1).amount])]), [
    ['wink', [['left', 1], ['right', 0.2]]], ['blink', [['left', 0.8]]],
  ]);
  assert.throws(() => mesh(`merge([${face}, ${eye('left', 0.7)}])`), { code: 'RG308', message: /conflicting tracks/ });
  const eight = `merge([${Array.from({ length: 8 }, (_, index) => eye('s' + index)).join(', ')}])`;
  assert.equal(meshBuffers(mesh(eight)).shapes.length, 8);
  for (const tooMany of [`merge([${eight}, ${eye('s8')}])`, `${eight}.withShape("s8", ${eight})`]) {
    assert.throws(() => mesh(tooMany), { code: 'RG302', message: /up to 8 shapes/ });
  }
  const clips = Array.from({ length: 17 }, (_, index) => eye('left', 1, 'c' + index));
  assert.throws(() => mesh(`merge([${clips.join(', ')}])`), { code: 'RG302', message: /16 shape clips/ });
});
