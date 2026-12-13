import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { graphics, meshBuffers, encodeGlb } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

const sections = `[
    section(-1.4m, 0.06m, 0.18m, exponent = 1),
    section(-0.3m, 0.6m, 0.27m, y = 0.1m),
    section(0m, 0.9m, 0.52m, y = 0.12m, exponent = 3.2),
    section(0.25m, 0.83m, 0.42m, x = 0.09m, y = 0.13m, exponent = 8),
    section(1.2m, 0.45m, 0.2m)
]`;
function model(expression) {
  const { declarations } = compile('main.rg', () => `input stripe: Texture = textureFile("stripe")
const Output = ${expression}`);
  const image = textureFromPixels(1, 1, [255, 0, 0, 255]);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readTexture: () => image }).evaluate('main.rg#Output');
}

test('a tapered loft is a closed, consistently wound manifold at low and high detail', () => {
  for (const [sides, steps] of [[4, 1], [7, 2], [16, 4], [64, 6]]) {
    const [part] = model(`loft(${sections}, ${sides}, ${steps})`);
    const mesh = graphics.faces(part);
    assert.equal(mesh.length, 2 * sides * (4 * steps + 1));
    const edges = new Map();
    for (const { points, normal } of mesh) {
      assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-9);
      for (let i = 0; i < 3; i++) {
        const edge = [points[i].join(), points[(i + 1) % 3].join()];
        const key = edge.join('/');
        assert.ok(!edges.has(key), 'an oriented edge has only one owner');
        edges.set(key, edge.reverse().join('/'));
      }
    }
    for (const opposite of edges.values()) assert.ok(edges.has(opposite), 'no open edges');
    assert.equal(mesh.at(-1).normal[2], 1);
    assert.equal(mesh.at(-sides - 1).normal[2], -1);
    // Exact stations survive interpolation. No ring may exceed the extrema of adjacent sections.
    const vertices = mesh.flatMap(f => f.points);
    if (sides % 4 === 0) {
      for (const [z, width, height, x, y] of [[-1.4, 0.06, 0.18, 0, 0], [0, 0.9, 0.52, 0, 0.12], [0.25, 0.83, 0.42, 0.09, 0.13]]) {
        const ring = vertices.filter(p => Math.abs(p[2] - z) < 1e-9);
        for (const [axis, span, center] of [[0, width, x], [1, height, y]]) {
          const values = ring.map(v => v[axis]);
          assert.ok(Math.abs(Math.max(...values) - center - span / 2) < 1e-9);
          assert.ok(Math.abs(Math.min(...values) - center + span / 2) < 1e-9);
        }
      }
      for (let i = 0; i < 4 * steps + 1; i++) {
        const ring = vertices.filter(p => Math.abs(p[2] - (i === 4 * steps ? 1.2 : mesh[i * sides * 2].points[0][2])) < 1e-9);
        const width = Math.max(...ring.map(p => p[0])) - Math.min(...ring.map(p => p[0]));
        assert.ok(width >= 0.06 - 1e-9 && width <= 0.9 + 1e-9);
      }
    }
  }
});

test('side texture coordinates wrap at the keel and a painted loft validates as GLB', async () => {
  const result = model(`loft(${sections}, 24, 2).smooth(48deg).withTexture(stripe).material(0.3, 0.24).clearcoat()`);
  const [part] = result;
  for (const uv of part.uvs.flat()) for (const v of uv) assert.ok(v >= -1e-10 && v <= 1 + 1e-10);
  assert.deepEqual(part.polygons[0][0], part.polygons[46][1]);
  assert.equal(part.uvs[0][0][0], 0);
  assert.equal(part.uvs[46][1][0], 1);
  const bytes = new Uint8Array(encodeGlb(meshBuffers(result), 'hull'));
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
});

test('lofts reject mixed units, folded tracks, invalid exponents and excess triangles', () => {
  for (const [value, message] of [
    ['loft([section(0m, 1m, 1m)])', /increasing/],
    ['loft([section(1m, 1m, 1m), section(0m, 1m, 1m)])', /increasing/],
    ['loft([section(0m, 1m, 1m), section(0.0001m, 1m, 1m)])', /increasing/],
    ['section(0m, 0m, 1m)', /width/],
    ['section(0m, 0.1m, 1m, exponent = 0.6)', /exponent/],
    [`loft(${sections}, 3)`, /sides/],
    [`loft(${sections}, 64, 9)`, /triangles/],
  ]) assert.throws(() => model(value), { code: 'RG302', message });
  assert.throws(() => model('section(0deg, 1m, 1m)'), { code: 'RG204' });
});
