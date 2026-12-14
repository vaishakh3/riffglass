import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { Ray, Vector3 } from 'three';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { textureAsset, textureFromPixels, validateTextureAssets } from '../src/texture-assets.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { heightAt, terrainRay, terrainSpans, terrainTrail } from '../src/terrain.mjs';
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

test('a translated field shares the same points, normals, slope and bounds as its mesh', () => {
  const ground = 'heightField(map, 8m, 6m, 4m).at(8m, -1m, 3m).at(-3m, 2m, -4m)';
  const hit = source(steep, 'ground.surfaceAt(2m, -2.5m)', ground);
  assert.deepEqual(hit.at, { x: 2, y: 2.5, z: -2.5 });
  assert.equal(hit.distance, 0);
  near(hit.normalX, -3 / Math.sqrt(61));
  near(hit.normalZ, -4 / Math.sqrt(61));
  near(hit.normalY, 6 / Math.sqrt(61));
  near(hit.slope, Math.atan(5 / 6) * 180 / Math.PI);
  const edge = source(steep, 'ground.surfaceAt(99m, 9m)', ground);
  assert.deepEqual(edge.at, { x: 9, y: 1, z: 2 });
  near(edge.normalX, -hit.normalX);
  for (const part of source(steep, 'ground.mesh()', ground)) {
    for (const point of part.polygons.flat()) {
      const [x, y, z] = point.map((a, i) => a + part.center[i]);
      near(source(steep, `ground.heightAt(${x}m, ${z}m)`, ground), y);
      assert.ok(x === 1 || x === 9);
    }
  }
  assert.throws(() => source(steep, 'ground.at(9992m, 0m, 0m)', ground), { code: 'RG302' });
  assert.throws(() => source(steep, 'ground.surfaceAt(1s, 0m)'), /Length/);
  assert.throws(() => source(steep, 'ground.raycast(1m, 0m)'), /Point3/);
});

test('a terrain ray picks the nearest point in either direction, through the finite footprint only', () => {
  const cast = (a, b, field) => {
    const point = p => `point3(${p.join('m, ')}m)`;
    return source(steep, `ground.raycast(${point(a)}, ${point(b)})`, field).values[0];
  };
  const left = cast([-8, 3, 0], [8, 3, 0]);
  const right = cast([8, 3, 0], [-8, 3, 0]);
  assert.deepEqual(left.at, { x: -2, y: 3, z: 0 });
  assert.deepEqual(right.at, { x: 2, y: 3, z: 0 });
  near(left.normalX, -right.normalX);
  near(left.distance, 6);
  assert.equal(cast([5, 7, 0], [5, -7, 0]), undefined);
  assert.equal(cast([-4, 3, 0], [-2.01, 3, 0]), undefined);
  assert.equal(cast([0, 0, 0], [0, 0, 0]), undefined);
  near(cast([0, 4, 0], [0, 4, 0]).distance, 0);
  near(cast([0, 0, 0], [0, 4, 0]).distance, 4);
  near(cast([-6, -1, -3], [0, 2, -3]).distance, Math.sqrt(5)); // coplanar from left edge
  near(cast([-6, 4, 0], [6, 4, 0]).distance, 6); // touches the ridge
  near(cast([-5, 0, -2], [-3, 0, -4]).distance, Math.SQRT2); // touches a single corner
  const inverted = cast([8, 6, 3], [8, -4, 3], 'heightField(map, 8m, 6m, -4m).at(8m, 1m, 3m)');
  near(inverted.distance, 9);
  assert.ok(inverted.normalY > 0 && inverted.normalX > 0);
});

test('the diagonal edge walk crosses a full resolution map with bounded work and can stop early', () => {
  const w = 512, h = 509;
  const field = { image: gray(w, h, new Array(w * h).fill(0)), width: 10, height: 2, depth: 7 };
  let cost = 0;
  const a = { x: -5, z: -3.5, y: 50 }, b = { x: 5, z: 3.5, y: 0 };
  let spans = 0;
  terrainSpans(field, a.x, a.z, 10, 7, () => { spans++; });
  assert.ok(spans >= 1000 && spans <= 2048);
  const hit = terrainRay(field, a, b, count => { cost += count; });
  near(hit.distance, Math.hypot(10, 7, 50));
  assert.ok(cost > 0 && cost < 300);
  cost = 0;
  near(terrainRay(field, b, a, count => { cost += count; }).distance, 0);
  assert.ok(cost <= 2);
});

test('patch skipping agrees with a two-sided triangle scan on signed, translated, uneven fields', () => {
  let seed = 602281;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 2 ** 32;
  const texture = gray(24, 11, Array.from({ length: 24 * 11 }, () => Math.floor(random() * 256)));
  for (const size of [5, -5]) {
    const args = `heightField(map, 15m, 11m, ${size}m).at(0.25m, -1m, 2.5m)`;
    const field = source(texture, 'ground', args);
    const faces = source(texture, 'ground.mesh()', args).flatMap(part => part.polygons.map(face =>
      face.map(p => new Vector3(...p.map((v, axis) => v + part.center[axis])))));
    let hits = 0;
    const target = new Vector3();
    for (let i = 0; i < 400; i++) {
      const point = () => new Vector3(random() * 28 - 14, -1 + size * (random() * 1.8 - 0.4), random() * 19 - 7);
      const a = point(), b = point();
      if (i % 11 === 0) b.x = a.x;
      if (i % 17 === 0) b.z = a.z;
      const ray = new Ray(a, b.clone().sub(a).normalize());
      const length = a.distanceTo(b);
      let best = Infinity;
      for (const [p, q, r] of faces) {
        if (ray.intersectTriangle(p, q, r, false, target)) best = Math.min(best, a.distanceTo(target));
      }
      const hit = terrainRay(field, a, b);
      if (best > length) assert.equal(hit, undefined);
      else {
        hits++;
        near(hit.distance, best);
        near(hit.at.y, heightAt(field, hit.at.x, hit.at.z));
        near(Math.hypot(hit.normalX, hit.normalY, hit.normalZ), 1);
        assert.ok(hit.normalY > 0);
      }
    }
    assert.ok(hits > 100 && hits < 400);
  }
});

test('a scalar field samples a rectangular lattice at the vertices, in meters and with linear precision', () => {
  const dimensions = (field, expr = 'ground') => source(steep, expr, field);
  const ramp = 'fieldInput("u").heightField(20m, 8m, 30m, columns = 9, rows = 5)';
  const ground = dimensions(ramp);
  assert.deepEqual([ground.columns, ground.rows, ground.image.heights.length], [9, 5, 45]);
  assert.deepEqual(dimensions(ramp, '[ground.columns, ground.rows]'), [9, 5]);
  near(heightAt(ground, -10, 0), 0);
  near(heightAt(ground, 10, 0), 30);
  near(heightAt(ground, -5, 0), 7.5);
  const ridge = dimensions('fieldInput("x").hypot(fieldInput("z")).scale(-0.25, 1).heightField(8m, 6m, 3m, 17, 13)');
  near(heightAt(ridge, 0, 0), 3);
  near(heightAt(ridge, 3, 0), 0.75);
  near(heightAt(ridge, -4, -3), 0);
  const wave = dimensions('fieldInput("time").add(fieldInput("v")).heightField(8m, 4m, -2m, time = 125ms)');
  near(heightAt(wave, 0, -2), -0.25);
  near(heightAt(wave, 0, 2), -2);
  const delta = dimensions('fieldInput("v").scale(0.0001, 0.5).heightField(8m, 6m, 30m, 2, 2)');
  near(heightAt(delta, 0, 3) - heightAt(delta, 0, -3), 0.003);
  near(terrainRay(delta, { x: 0, y: 20, z: 3 }, { x: 0, y: 0, z: 3 }).distance, 4.997);
  const sample = dimensions('fieldInput("ny").heightField(2m, 2m, 1m)');
  assert.equal(heightAt(sample, 0, 0), 1);
  assert.throws(() => dimensions('fieldValue(1).heightField(2m, 2m, 1m, 1, 100)'), { code: 'RG302' });
  assert.throws(() => dimensions('fieldValue(1).heightField(2m, 2m, 1m, 9, 513)'), { code: 'RG302' });
  assert.throws(() => dimensions('fieldValue(1).heightField(0m, 2m, 1m)'), { code: 'RG302' });
  assert.throws(() => dimensions('fieldValue(1).heightField(1s, 2m, 1m)'), /Length/);
});

test('mixed terrain detail keeps all edge vertices, orientation, UVs and normals on a rectangular field', async () => {
  const args = 'noiseField(fieldInput("x"), fieldInput("z"), 53).heightField(23m, 17m, -4m, 24, 18).at(2m, 3m, -1m)';
  const ground = source(steep, 'ground', args);
  const original = source(steep, 'ground.mesh()', args);
  assert.deepEqual(source(steep, 'ground.patch(0, 0, 23, 17)', args), original);
  const normals = new Map();
  for (const part of original) part.uvs.forEach((face, i) => face.forEach((uv, j) => {
    normals.set(uv.join(), part.normals[i][j]);
  }));
  function patch(col, row, width, depth, stride) {
    const parts = source(steep, `ground.patch(${col}, ${row}, ${width}, ${depth}, ${stride})`, args);
    const edges = new Map();
    let area = 0, count = 0;
    for (const part of parts) part.polygons.forEach((face, index) => {
      const p = face.map((vertex, j) => {
        const [x, y, z] = vertex.map((n, k) => n + part.center[k]);
        const uv = part.uvs[index][j];
        near((x - 2) / 23 + 0.5, uv[0]);
        near((z + 1) / 17 + 0.5, uv[1]);
        near(y, heightAt(ground, x, z));
        assert.deepEqual(part.normals[index][j], normals.get(uv.join()));
        return [Math.round(23 * uv[0]), Math.round(17 * uv[1])];
      });
      const [[x, z], [u, v], [a, b]] = p;
      const signed = (v - z) * (a - x) - (u - x) * (b - z);
      assert.ok(signed > 0, 'no folded or degenerate faces');
      area += signed / 2;
      count++;
      for (let i = 0; i < 3; i++) {
        const key = [p[i].join(), p[(i + 1) % 3].join()].sort().join('/');
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    });
    const nx = Math.ceil(width / stride), nz = Math.ceil(depth / stride);
    assert.equal(count, 2 * (nx * nz + width - nx + depth - nz));
    assert.equal(area, width * depth);
    const boundary = [];
    for (const [key, n] of edges) {
      if (n === 2) continue;
      const [[x, z], [u, v]] = key.split('/').map(pair => pair.split(',').map(Number));
      assert.equal(n, 1);
      assert.equal(Math.abs(x - u) + Math.abs(z - v), 1, 'unit edge');
      assert.ok(x === u && (x === col || x === col + width) || z === v && (z === row || z === row + depth));
      boundary.push(key);
    }
    assert.equal(boundary.length, 2 * (width + depth));
    return { parts, boundary };
  }
  const a = patch(0, 0, 11, 17, 1);
  for (const stride of [2, 3, 4, 5, 7, 11, 32]) {
    const b = patch(11, 0, 12, 17, stride);
    assert.equal(a.boundary.filter(edge => b.boundary.includes(edge)).length, 17);
  }
  patch(2, 1, 1, 1, 3);
  patch(2, 1, 17, 1, 4);
  patch(0, 3, 1, 11, 5);
  const glb = encodeGlb(meshBuffers([...a.parts, ...patch(11, 0, 12, 17, 5).parts]), 'patches');
  const { issues } = await validator.validateBytes(new Uint8Array(glb));
  assert.equal(issues.numErrors, 0);
  assert.equal(issues.numWarnings, 0);
  for (const spec of ['0, 0, 0, 1', '1, 1, 23, 1', '0, 0, 23, 18', '0, 0, 1, 1, 0', '-1, 0, 2, 2']) {
    assert.throws(() => source(steep, `ground.patch(${spec})`, args), { code: 'RG302' });
  }
});

function checkTrail(field, parts, lift, check = () => {}) {
  const seen = new Map();
  let area = 0;
  for (const part of parts) for (const [index, triangle] of part.polygons.entries()) {
    const [a, b, c] = triangle.map(point => point.map((value, axis) => value + part.center[axis]));
    const signed = (b[2] - a[2]) * (c[0] - a[0]) - (c[2] - a[2]) * (b[0] - a[0]);
    assert.ok(signed > 0, 'faces point upward');
    area += signed / 2;
    for (const [i, [x, y, z]] of [a, b, c].entries()) {
      near(heightAt(field, x, z) + lift, y);
      const uv = part.uvs[index][i], normal = part.normals[index][i];
      assert.ok(uv.every(n => n >= 0 && n <= 1) && normal[1] > 0);
      near(Math.hypot(...normal), 1);
      const key = [x, z].map(n => Math.round(n * 1e7)).join();
      const values = [...uv, ...normal];
      if (seen.has(key)) values.forEach((value, j) => near(value, seen.get(key)[j]));
      seen.set(key, values);
      check(x, z, uv);
    }
    // Coincident corners alone cannot prove the strip hugs a saddle.
    const [x, y, z] = a.map((value, axis) => value * 0.275 + b[axis] * 0.4 + c[axis] * 0.325);
    near(heightAt(field, x, z) + lift, y);
  }
  return area;
}

test('a trail follows both faces of a saddle, clips at the field edge and preserves distance UVs', () => {
  const parts = source(steep, 'ground.trail([point3(0m, 7m, 4m), point3(0m, -2m, -4m)], 4m)');
  const area = checkTrail(source(steep, 'ground'), parts, 0.01, (x, z, [u, v]) => {
    assert.ok(Math.abs(x) <= 2 && Math.abs(z) <= 3);
    near(u, (x + 2) / 4);
    near(v, (4 - z) / 8);
  });
  near(area, 24);
});

test('translated tracks turn without splitting UVs or crossing crests, and export as glTF', async () => {
  const args = 'noiseField(fieldInput("u").scale(25), fieldInput("v").scale(16), 248).heightField(18m, 11m, -3m, 44, 33).at(1m, 2m, -0.25m)';
  const path = '[point3(-4m, 0m, 4m), point3(-4m, 0m, -2m), point3(-4m, 9m, -2m), point3(2m, 0m, -2m), point3(5m, 0m, 2m)]';
  const parts = source(steep, `ground.trail(${path}, 1.25m, lift = 0.027m)`, args);
  near(checkTrail(source(steep, 'ground', args), parts, 0.027), (6 + 6 + 5) * 1.25);
  const bytes = encodeGlb(meshBuffers(parts), 'trail');
  const { issues } = await validator.validateBytes(new Uint8Array(bytes));
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
});

test('long diagonal trails visit only occupied rows and cells, including grid-aligned vertices', () => {
  const args = 'fieldValue(0.5).heightField(511m, 511m, 1m, 512, 512)';
  const path = '[point3(-251m, 0m, 249m), point3(249m, 0m, -251m)]';
  const trail = source(steep, `ground.trail(${path}, 3.25m, 0m)`, args);
  assert.ok(trail.length > 1);
  const field = source(steep, 'ground', args);
  let visited = 0;
  terrainTrail(field, [{ x: -251, z: 249 }, { x: 249, z: -251 }], 3.25, 0, () => ({}), '#ffffff',
    units => { visited += units; }, assert.fail);
  assert.ok(visited > 500 && visited < 5000, `visited ${visited} rows, cells and points`);
  near(checkTrail(field, trail, 0), Math.hypot(500, 500) * 3.25);
  const grid = source(steep, 'ground.trail([point3(1m, 0m, -4m), point3(1m, 0m, 3m)], 1m)', args);
  near(checkTrail(source(steep, 'ground', args), grid, 0.01), 7);
});

test('trails taper through tight turns and reject ambiguous, empty or oversized paths', () => {
  const p = 'point3(0m, 0m, 0m)', q = 'point3(0m, 0m, 1m)';
  const parts = source(steep, `ground.trail([${p}, ${q}, point3(0.01m, 0m, 0m)], 2m)`);
  assert.ok(parts[0].polygons.length > 0);
  for (const request of [
    `[${p}], 1m`, `[${p}, ${p}], 1m`, `[${p}, ${q}, ${p}], 1m`, `[${p}, ${q}], 0m`,
    `[${p}, ${q}], 1m, -1m`, `[${p}, ${q}], 1m, 11m`, `range(257).map(i => ${p}), 1m`,
    '[point3(10m, 0m, 0m), point3(10m, 0m, 1m)], 0.1m',
  ]) assert.throws(() => source(steep, `ground.trail(${request})`), { code: 'RG302' });
  assert.throws(() => source(steep, `ground.trail([${p}, ${q}], 1s)`), /Length/);
});

test('bounding the coverage of a trail reports an actionable error before allocating an entire field', () => {
  const args = 'fieldValue(0.25).heightField(128m, 128m, 3m, 193, 193)';
  assert.throws(() => source(steep,
    'ground.trail([point3(0m, 0m, 64m), point3(0m, 0m, -64m)], 128m)', args),
  error => error.code === 'RG302' && /65,536/.test(error.message));
});
