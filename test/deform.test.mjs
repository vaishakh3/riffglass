import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { graphics, meshBuffers, encodeGlb } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';

function model(expression, extra = '') {
  const { declarations } = compile('main.rg', () => extra + '\nconst Output = ' + expression);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Output');
}

const box = 'box(2m, 2m, 2m)';
const zero = 'fieldValue(0)';
const close = (a, b) => assert.ok(Math.abs(a - b) < 2e-7, `${a} differs from ${b}`);
function manifold(mesh) {
  const edges = new Map();
  for (const part of mesh) for (const { points, normal } of graphics.faces(part)) {
    assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-9);
    for (let i = 0; i < 3; i++) {
      const a = points[i].map(v => v.toFixed(7)).join(), b = points[(i + 1) % 3].map(v => v.toFixed(7)).join();
      assert.ok(!edges.has(a + '/' + b));
      edges.set(a + '/' + b, b + '/' + a);
    }
  }
  for (const opposite of edges.values()) assert.ok(edges.has(opposite), opposite);
}

test('normal fields displace a welded cube by the same distance at all eight corners', () => {
  for (const sign of [-1, 1]) {
    const mesh = model(`${box}.displaced(0.3m, fieldValue(${sign}))`);
    assert.equal(core.triangleCount(mesh), 12);
    for (const p of graphics.faces(mesh[0]).flatMap(face => face.points)) {
      for (const v of p) close(Math.abs(v), 1 + sign * 0.3 / Math.sqrt(3));
    }
    manifold(mesh);
  }
});

test('a vector field keeps signed offsets, samples object coordinates after placement and accepts a frozen instant', () => {
  const mesh = model(`${box}.at(4m, -1m, 0m).warped(0.5m, fieldInput("x"), fieldInput("time").scale(-4), fieldInput("z").scale(-1), 1, 750ms)`);
  assert.equal(core.triangleCount(mesh), 48);
  for (let i = 0; i < 3; i++) {
    close(mesh[0].size[i], [3, 2, 1][i]);
    close(mesh[0].center[i], [6, -2.5, 0][i]);
  }
  manifold(mesh);
  const shifted = model(`sheet(1m, 1m, 1, 1).warped(1m, fieldInput("ny"), fieldInput("v"), ${zero}, 2)`);
  assert.equal(core.triangleCount(shifted), 32);
  for (const [x, y, z] of graphics.faces(shifted[0]).flatMap(face => face.points)) {
    close(y, z + 0.5);
    assert.ok(x >= 0.5 && x <= 1.5);
  }
});

test('a discontinuous UV field does not tear a closed surface and a subdivided tube still validates', async () => {
  const ring = `curve3d([point3(0m, 0m, 0m), point3(1m, 1m, -1m), point3(2m, 1m, -1m)]).tube(0.3m)`;
  const detail = 'noiseField(fieldInput("u").scale(14), fieldInput("v").scale(7), 11)';
  const mesh = model(`${ring}.displaced(0.02m, ${detail}, 2).smooth(58deg)`);
  assert.equal(core.triangleCount(mesh), 2304);
  manifold(mesh);
  const levels = mesh[0].uvs.flat().map(uv => uv[0]);
  assert.ok(levels.includes(0) && levels.includes(1) && levels.includes(1 / 32));
  const bytes = new Uint8Array(encodeGlb(meshBuffers(mesh), 'sweep'));
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
});

test('large sheets split on whole triangles and preserve matching edges across parts', () => {
  const mesh = model('sheet(10m, 10m, 24, 24).displaced(0.5m, fieldInput("x").wave(), 1)');
  assert.equal(mesh.length, 2);
  assert.equal(core.triangleCount(mesh), 4608);
  for (const part of mesh) for (const [x, y] of graphics.faces(part).flatMap(face => face.points)) {
    close(y, 0.25 + 0.25 * Math.sin(Math.fround(x) * 2 * Math.PI));
  }
});

test('deformation diagnoses invalid source meshes, fields, units, bounds, topology and sizes', () => {
  for (const [expression, message] of [
    [`${box}.displaced(1001m, ${zero})`, /amount/],
    [`${box}.displaced(1m, ${zero}, 5)`, /subdivision/],
    [`${box}.displaced(1m, ${zero}, time = -1s)`, /between/],
    [`${box}.displaced(1m, fieldInput("facing"))`, /camera/],
    [`${box}.warped(-1m, fieldInput("x"), ${zero}, ${zero})`, /collapsed/],
    [`sphere(1m, 56).displaced(1m, ${zero}, 4)`, /131,072/],
    [`sphere(1m, 20).namedPart("orb").displaced(1m, ${zero}, 2)`, /named/],
    [`${box}.withShape("grow", box(3m, 3m, 3m)).displaced(1m, ${zero})`, /before/],
  ]) assert.throws(() => model(expression), { code: 'RG302', message });
  assert.throws(() => model(`${box}.displaced(1deg, ${zero})`), { code: 'RG204' });
});
