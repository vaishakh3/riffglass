import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { CatmullRomCurve3, Vector3 } from 'three';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { createCurves } from '../src/curves.mjs';
import { core } from '../src/project.mjs';

const path = [[1.2, 5, 1], [1.2, 5.02, 1], [0.4, -3, -1.3], [0, -2.3, 0], [1.2, -0.6, 4.8], [8, 0, 0.4]];
const spline = (points, closed = false) =>
  `curve3d([${points.map(xyz => `point3(${xyz.join('m, ')}m)`).join(', ')}], ${closed})`;
function model(expression) {
  const { declarations } = compile('main.rg', () => `const Output = ${expression}`);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Output');
}

test('centripetal splines match Three.js in parameter time and resolve distance against dense reference samples', t => {
  const curves = createCurves(assert.fail);
  for (const closed of [false, true]) {
    const curve = JSON.parse(JSON.stringify(model(spline(path, closed))));
    const reference = new CatmullRomCurve3(path.map(p => new Vector3(...p)), closed);
    const standard = reference.clone();
    reference.arcLengthDivisions = 100000;
    let max = 0, param = 0, stock = 0, degrees = 0;
    for (let i = 0; i <= 1000; i++) {
      const f = i / 1000;
      const p = curves.sample(curve, f, true, false);
      const dense = reference.getPointAt(f);
      max = Math.max(max, dense.distanceTo(p));
      stock = Math.max(stock, dense.distanceTo(standard.getPointAt(f)));
      param = Math.max(param, reference.getPoint(f).distanceTo(curves.sample(curve, f, false, false)));
      const tangent = new Vector3().copy(curves.sample(curve, f, true, true));
      assert.ok(Math.abs(1 - tangent.length()) < 1e-10);
      if (i > 0 && i < 1000) {
        const delta = reference.getPointAt(f + 1e-7).sub(reference.getPointAt(f - 1e-7));
        degrees = Math.max(degrees, tangent.angleTo(delta) * 180 / Math.PI);
      }
    }
    t.diagnostic(JSON.stringify({ closed, param, max, stock, degrees, lengthError: curve.length - reference.getLength() }));
    assert.ok(param < 1e-12);
    assert.ok(max < 0.000001);
    assert.ok(Math.abs(curve.length - reference.getLength()) < 1e-6);
    assert.ok(degrees < 0.001);
  }
});

test('length uses world units, tangents have unit length and the author can address exact knots', () => {
  const route = spline([[1, 1, 1], [1, 1, 1.5], [1, 1, 11]]);
  assert.ok(Math.abs(model(`${route}.length / 1m`) - 10) < 1e-12);
  assert.equal(model(`${route}.closed`), false);
  assert.equal(model(`${spline(path, true)}.closed`), true);
  assert.deepEqual(model(`${route}.pointAt(0.5, byLength = false)`), { x: 1, y: 1, z: 1.5 });
  assert.ok(Math.abs(model(`${route}.pointAt(0.5).z`) - 6) < 1e-9);
  assert.deepEqual(model(`${route}.tangentAt(1)`), { x: 0, y: 0, z: 1 });
  for (const fn of ['pointAt', 'tangentAt']) {
    const loop = spline(path, true);
    assert.deepEqual(model(`${loop}.${fn}(0)`), model(`${loop}.${fn}(1)`));
  }
});

function watertight(part) {
  const faces = graphics.faces(part);
  const edges = new Map();
  for (const [face, { points, normal }] of faces.entries()) {
    assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-9);
    for (let i = 0; i < 3; i++) {
      assert.ok(part.uvs[face][i].every(t => t >= 0 && t <= 1));
      const a = points[i].join(), b = points[(i + 1) % 3].join();
      const key = [a, b].join('/');
      assert.ok(!edges.has(key));
      edges.set(key, [b, a].join('/'));
    }
  }
  for (const opposite of edges.values()) assert.ok(edges.has(opposite));
  return faces;
}

test('elliptical sweeps have parallel frames through vertical inflections, normalized UVs and outward caps', () => {
  const route = spline([[0, 0, 0], [0, 1, 0], [0, 4, 0]]);
  const [part] = model(`${route}.tube(0.5m, sides = 8, steps = 3, taper = 0.2, flatten = 0.4, twist = 90deg)`);
  const faces = watertight(part);
  assert.equal(faces.length, 112);
  assert.deepEqual(faces[0].points[0], [0.5, 0, 0]);
  assert.equal(faces.at(-1).normal[1], 1);
  assert.equal(faces.at(-9).normal[1], -1);
  assert.ok(faces[0].normal[0] > 0);
  assert.ok(Math.abs(faces[81].points[2][2] + 0.1) < 1e-10);
  assert.ok(Math.abs(part.uvs[48][0][1] - 0.25) < 1e-14);
  assert.equal(part.uvs[0][0][0], 0);
  assert.equal(part.uvs[14][1][0], 1);
  watertight(model(`${spline([[-2, 1, 1], [0, 1, 1], [2, 1, 1], [3, 5, 1]])}.tube(0.15m, 5, 4, roll = 23deg)`)[0]);
});

test('a spatial loop closes its transported frame across a twisted UV seam and validates as GLB', async () => {
  const points = [[0, 0, 0], [0.6, -1.6, 0.3], [2, 0, -0.2], [1.8, 0.8, 0.4], [0.8, 1.6, -0.7]];
  const mesh = model(`${spline(points, true)}.tube(0.13m, 12, 16, flatten = 0.45, twist = 360deg).smooth(76deg)`);
  const faces = watertight(mesh[0]);
  assert.equal(faces.length, 12 * 2 * 16 * 5);
  for (let j = 0; j < 12; j++) {
    const first = faces[2 * j], last = faces.at(-23 + 2 * j);
    assert.deepEqual(first.points[0], last.points[2]);
    assert.equal(mesh[0].uvs[2 * j][0][1], 0);
    assert.equal(mesh[0].uvs.at(-23 + 2 * j)[2][1], 1);
    assert.ok(new Vector3(...first.normal).dot(new Vector3(...last.normal)) > 0.86);
  }
  const { issues } = await validator.validateBytes(new Uint8Array(encodeGlb(meshBuffers(mesh), 'loop')));
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
});

test('curves diagnose wrong units, degenerate points, range and complexity at the call site', () => {
  const open = spline(path), closed = spline(path, true);
  for (const [expression, message] of [
    [spline([[1, 2, 3]]), /points/],
    [spline(path.slice(0, 2), true), /points/],
    [spline([...path, path[0]], true), /apart/],
    [spline([path[0], path[1], path[0]]), /reverse/],
    [`${open}.pointAt(1.01)`, /fraction/], [`${closed}.tangentAt(-1)`, /fraction/],
    [`${open}.tube(0m)`, /radius/], [`${open}.tube(0.01m, taper = 0)`, /taper/],
    [`${closed}.tube(0.01m, twist = 45deg)`, /turns/],
    [`${closed}.tube(0.01m, taper = 2)`, /taper/],
    [`${open}.tube(0.01m, 2)`, /sides/], [`${open}.tube(0.01m, 64, 64)`, /triangles/],
  ]) assert.throws(() => model(expression), { code: 'RG302', message });
  assert.throws(() => model(`${open}.pointAt(1m)`), { code: 'RG204' });
  assert.throws(() => model(`${open}.tube(2deg)`), { code: 'RG204' });
});
