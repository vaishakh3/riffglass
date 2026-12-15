import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import validator from 'gltf-validator';
import { Vector3 } from 'three';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { createCurves } from '../src/curves.mjs';
import { core } from '../src/project.mjs';

function model(expression) {
  const { declarations } = compile('main.rg', () => `const ResultMesh = ${expression}`);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#ResultMesh');
}

const points = (n, rows) => `[${rows.map(row => `point${n}(${row.join('m, ')}m)`).join(', ')}]`;
const route = (knots, closed = false) => `curve3d(${points(3, knots)}, ${closed})`;
const profile = radii => points(2, radii);
const close = (x, y, tolerance = 1e-9) => assert.ok(Math.abs(x - y) < tolerance, `${x} expected ${y}`);

// Check geometry independently of smoothing, split normals and duplicate seam UVs.
function surface(part, euler) {
  const faces = graphics.faces(part);
  const vertices = new Set(), edges = new Map();
  for (const [i, { points, normal }] of faces.entries()) {
    close(Math.hypot(...normal), 1);
    for (const [j, vertex] of points.entries()) {
      const a = vertex.join(), b = points[(j + 1) % 3].join();
      assert.notEqual(a, b);
      assert.ok(!edges.has(a + '/' + b));
      vertices.add(a);
      edges.set(a + '/' + b, b + '/' + a);
      assert.ok(part.uvs[i][j].every(v => v >= 0 && v <= 1));
    }
  }
  for (const other of edges.values()) assert.ok(edges.has(other));
  assert.equal(vertices.size - edges.size / 2 + faces.length, euler);
  return faces;
}

test('independent radii hit every knot, ease through extrema and use physical distance on unequal spans', () => {
  const curve = route([[0, 0, 0], [0, 0, 1], [0, 0, 3], [0, 0, 4]]);
  const radii = [[0.02, 0.06], [0.1, 0.04], [0.14, 0.07], [0.08, 0.01]];
  const [part] = model(`${curve}.sweep(${profile(radii)})`);
  const faces = surface(part, 2);
  assert.equal(faces.length, 2 * 8 * (3 * 4 + 1));
  const ring = (i, j) => i === 12 ? faces[11 * 16 + j * 2 + 1].points[2] : faces[i * 16 + j * 2].points[0];
  for (let i = 0; i <= 12; i++) {
    const span = Math.min(2, Math.floor(i / 4)), t = (i - 4 * span) / 4;
    const z = [0, 1, 3][span] + t * [1, 2, 1][span];
    close(ring(i, 0)[2], z);
    if (i < 12) close(part.uvs[i * 16][0][1], z / 4);
    for (const j of [0, 1]) {
      const v = ring(i, j * 2)[j];
      const a = radii[span][j], b = radii[span + 1][j];
      assert.ok((v - a) * (v - b) <= 1e-16);
      if (t === 0 || t === 1) close(v, t ? b : a);
    }
  }
  // At z=1 the X slopes are 0.08 and 0.02, the span weights 5 and 4.
  const slope = 9 / (5 / 0.08 + 4 / 0.02);
  close(ring(2, 0)[0], (0.02 + 0.1) / 2 + (0.08 - slope) / 8);
  close(ring(6, 0)[0], (0.1 + 0.14) / 2 + 2 * slope / 8);
  close(ring(6, 2)[1], (0.04 + 0.07) / 2);
  assert.equal(faces.at(-9).normal[2], -1);
  assert.equal(faces.at(-1).normal[2], 1);
});

const loop = [[0, 0, 0], [0.6, -1.6, 0.3], [2, 0, -0.2], [1.8, 0.8, 0.4], [0.8, 1.6, -0.7]];
const widths = [[0.063, 0.038], [0.084, 0.021], [0.045, 0.078], [0.051, 0.065], [0.031, 0.054]];

test('a variable spatial loop transports perpendicular axes and joins its radii, slopes and UV seam', async () => {
  const path = route(loop, true), steps = 48, sides = 8;
  const curve = model(path), sampler = createCurves(assert.fail);
  const mesh = model(`${path}.sweep(${profile(widths)}, ${sides}, ${steps}, 360deg, -13deg).smooth(64deg)`);
  const [part] = mesh, faces = surface(part, 0);
  const n = loop.length * steps;
  assert.equal(faces.length, sides * 2 * n);
  const rings = [];
  for (let i = 0; i < n; i++) {
    const first = i * sides * 2;
    const v = part.uvs[first][0][1];
    const p = sampler.sample(curve, v, true, false);
    const t = sampler.sample(curve, v, true, true);
    const axes = [0, 4].map(j => new Vector3(...faces[first + j].points[0]).sub(p));
    close(axes[0].dot(axes[1]), 0);
    for (const axis of axes) close(axis.dot(t), 0);
    const r = axes.map(axis => axis.length());
    rings.push(r);
    if (!(i % steps)) for (const j of [0, 1]) close(r[j], widths[i / steps][j]);
    for (const j of [0, 1]) {
      const k = Math.floor(i / steps);
      assert.ok((r[j] - widths[k][j]) * (r[j] - widths[(k + 1) % loop.length][j]) <= 1e-15);
    }
  }
  // A one-sided three-point stencil on each side recovers each seam slope.
  for (const j of [0, 1]) {
    const before = (3 * rings[0][j] - 4 * rings.at(-1)[j] + rings.at(-2)[j]) * steps / (2 * curve.spans.at(-1).length);
    const after = (-3 * rings[0][j] + 4 * rings[1][j] - rings[2][j]) * steps / (2 * curve.spans[0].length);
    close(before, after, 0.0001);
    assert.ok(Math.abs(before) > 0.001);
  }
  for (let j = 0; j < sides; j++) {
    const first = 2 * j, last = first + (n - 1) * sides * 2 + 1;
    assert.deepEqual(faces[first].points[0], faces[last].points[2]);
    assert.equal(part.uvs[first][0][1], 0);
    assert.equal(part.uvs[last][2][1], 1);
    assert.ok(new Vector3(...faces[first].normal).dot(new Vector3(...faces[last].normal)) > 0.9);
  }
  const { issues } = await validator.validateBytes(encodeGlb(meshBuffers(mesh), 'Loop'));
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
});

test('two sections give the same linear taper and roll as a tube, down to millimetre-scale axes', () => {
  const line = route([[0, 0, 0], [0, 0.004, 0]]);
  const radii = [[0.002, 0.001], [0.001, 0.0005]];
  const [part] = model(`${line}.sweep(${profile(radii)}, 16, 9, 72deg, -29deg)`);
  const [tube] = model(`${line}.tube(0.002m, 16, 9, 0.5, 0.5, 72deg, -29deg)`);
  const expected = graphics.faces(tube);
  const faces = surface(part, 2);
  assert.deepEqual(part.uvs, tube.uvs);
  for (const [i, { points }] of faces.entries()) {
    for (const [j, point] of points.entries()) {
      for (const [k, v] of point.entries()) close(v, expected[i].points[j][k], 1e-14);
    }
  }
});

test('a bad profile, folded turn, precision loss or oversized mesh fails at the sweep', () => {
  const line = route([[0, 0, 0], [0, 0, 1]]);
  const bend = route([[0, 0, 0], [0, 1, 0], [1, 1, 0]]);
  const far = route([[9999, 9999, 0], [9999, 9999, 0.01]]);
  const radii = profile(widths.slice(0, 2));
  const cycle = route(loop, true);
  for (const [path, values, message] of [
    [line, profile(widths), /Expected 2, received 5/],
    [cycle, profile([...widths, widths[0]]), /Expected 5, received 6/],
    [line, profile([[0.001, 0.00049], widths[0]]), /radii/],
    [line, profile([[-0.005, 0.1], widths[0]]), /radii/],
    [line, profile([[0.05, 501], widths[0]]), /radii/],
    [line, radii + ', 2', /sides/],
    [line, radii + ', 8, 0', /steps/],
    [line, radii + ', 64, 64', /triangles/],
    [line, radii + ', roll = 36001deg', /36,000/],
    [line, radii + ', twist = 360deg', /quarter/],
    [line, profile([[0.5, 0.001], [0.5, 0.001]]) + ', 12, 1, 42deg', /inward/],
    [cycle, profile(widths) + ', twist = 90deg', /whole turns/],
    [bend, profile(Array(3).fill([1, 1])), /fold/],
    [far, profile(Array(2).fill([0.0005, 0.0005])) + ', 12, 1', /float32/],
  ]) {
    assert.throws(() => model(`${path}.sweep(${values})`), { code: 'RG302', message });
  }
  assert.throws(() => model(`${line}.sweep([point3(1m, 1m, 1m)])`), { code: 'RG204' });
  assert.throws(() => model(`${line}.sweep(${radii}, twist = 1m)`), { code: 'RG204' });
});

test('the crown petal changes pose at two detail levels without cracks or UV drift', () => {
  const source = readFileSync(new URL('../docs/examples/crown.rg', import.meta.url), 'utf8');
  for (const [sides, steps] of [[8, 2], [16, 5]]) {
    const { declarations } = compile('main.rg', () => source + `
const Bud = petal(0.0, ${sides}, ${steps})
const Spread = petal(1.0, ${sides}, ${steps})
const Animated = Bud.withShape("opening", Spread).morphNormals()
const Half = Animated.shaped("opening", 0.5)
const Open = Animated.shaped("opening", 1)
`);
    const runtime = core.createEvaluator([...declarations]);
    const get = key => runtime.evaluate('main.rg#' + key)[0];
    const bud = get('Bud'), spread = get('Spread');
    const a = surface(bud, 2), b = surface(spread, 2);
    assert.equal(a.length, 2 * sides * (6 * steps + 1));
    assert.notDeepEqual(bud.uvs, spread.uvs);
    for (const [key, weight] of [['Half', 0.5], ['Open', 1]]) {
      const part = get(key);
      assert.deepEqual(part.uvs, bud.uvs);
      const frames = surface(part, 2);
      for (const [i, { points, normals }] of frames.entries()) {
        for (const [j, point] of points.entries()) {
          close(Math.hypot(...normals[j]), 1);
          for (const [k, v] of point.entries()) {
            close(v, (1 - weight) * a[i].points[j][k] + weight * b[i].points[j][k]);
          }
        }
      }
    }
  }
});
