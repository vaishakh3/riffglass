import assert from 'node:assert/strict';
import test from 'node:test';
import { createAnisotropy } from '../src/anisotropy.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { panelTools } from '../src/panels.mjs';

const panels = [
  { at: [-1.25, 1, 2], right: [1, 0, 0], up: [0, 0.6, 0], radiance: [2, 1.7, 1.5] },
  { at: [1.5, -0.5, 1], right: [0.7, 0, 0], up: [0, 0.8, 0], radiance: [0.3, 0.7, 1.3] },
];

test('a nested panel visibility query leaves both axes and the pending reflection intact', () => {
  const direct = panelTools.prepare(panels);
  const seen = [];
  const sample = (shade, tilted) => {
    const color = [0, 0, 0];
    const normal = tilted ? [0.96, 0, 0.28] : [0, 0, 1];
    const eye = tilted ? [0, 0.6, 0.8] : [0, 0, 1];
    shade(color, [0, 0, 0], normal, eye, [0.19, 0.4, 0.8], [0.04, 0.23, 0.76], tilted ? 0.91 : 0.25);
    return color;
  };
  const expected = sample(direct, false), other = sample(direct, true);
  assert.notDeepEqual(expected, other);
  const visible = panelTools.prepare(panels, undefined, (point, x, y, normal) => {
    seen.push([x, y, x.slice(), y.slice()]);
    if (!normal[0]) assert.deepEqual(sample(visible, true), other);
    return 1;
  });
  assert.deepEqual(sample(visible, false), expected);
  assert.deepEqual(sample(direct, false), expected);
  assert.ok(seen.length > panels.length);
  for (const [x, y, a, b] of seen) {
    assert.deepEqual(x, a);
    assert.deepEqual(y, b);
  }
});

test('neighboring surfaces keep their own tint, tangent, coat and incident light', () => {
  const graphics = createGraphics(undefined, undefined, undefined, undefined, undefined, panelTools,
    undefined, undefined, createAnisotropy());
  const pixel = (...rgb) => ({ width: 1, height: 1, decoded: Uint8Array.of(...rgb, 255) });
  const row = value => [Array(4).fill(value)];
  const material = { roughness: 0.39, metallic: 0.43, emissive: '#08091d' };
  const coat = { ...material, clearcoat: 0.65, clearcoatRoughness: 0.08 };
  const brushed = { ...coat, anisotropy: { strength: 0.73, rotation: 0.24 } };
  const paint = { texture: pixel(196, 118, 167), colors: row([0.32, 0.8, 0.58]) };
  const map = { normalMap: pixel(101, 224, 203), normalScale: 0.81 };
  const styles = [
    { material, ...paint },
    { material: brushed, ...paint, ...map, tangents: row([1, 0, 0, -1]) },
    { material: coat, ...map, tangents: row([1, 0, 0, 1]), surfaceMap: pixel(0, 240, 160) },
    { material, ...map, colors: row([0.9, 0.23, 0.47]) },
    { material: brushed, tangents: row([0, 1, 0, -1]) },
    { ...paint, opacity: 0.47 },
    { material, texture: pixel(80, 163, 224) },
    { material },
  ];
  // Each quad covers one pixel. The translucent one is shaded last.
  const width = styles.length;
  const parts = styles.map((style, x) => ({
    kind: 'solid', size: [1, 1, 0.001], center: [x + 0.5 - width / 2, 0, 0], color: '#bc8f76',
    polygons: [[[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]]],
    uvs: [[[0, 1], [1, 1], [1, 0], [0, 0]]], ...style,
  }));
  const light = {
    panels, tone: 'aces', toSun: [-0.48, 0.64, 0.6], sun: '#f0d9ab', sunStrength: 0.57,
    sky: '#d5e9fa', skyStrength: 0.38, ground: '#454e59',
    lamps: [
      { at: [0, 3, -1], reach: 0.2, color: '#ffffff', strength: 2 },
      { at: [1, -1, 1.5], reach: 5, color: '#f1faff', strength: 1.8 },
    ],
  };
  const draw = mesh => {
    const target = graphics.raster(width, 1);
    graphics.draw(target, { kind: 'scene3d', background: '#22190f', light,
      view: { mode: 'orthographic', size: 1, eye: [0, 0, 2], target: [0, 0, 0] },
      objects: [{ mesh, position: [0, 0, 0], scale: 1, yaw: 0 }] });
    return parts.map((_, x) => Array.from(target.pixels.slice(x * 4, x * 4 + 3)));
  };
  const reference = parts.map((part, x) => draw([part])[x]);
  // RGB bytes from the scalar implementation, before sharing scratch vectors.
  assert.deepEqual(reference, [
    [39, 23, 31], [13, 10, 21], [180, 138, 113], [165, 56, 71],
    [172, 138, 122], [52, 34, 31], [28, 61, 84], [130, 94, 78],
  ]);
  assert.deepEqual(draw(parts), reference);
  assert.deepEqual(draw(parts.toReversed()), reference);
});

test('clipped faces keep their own UV frames, pane coordinates and instance owners', () => {
  const graphics = createGraphics();
  const base = [[-2, -0.5, 0], [0, -0.5, 0], [0, 0.5, 0], [-2, 0.5, 0]];
  // One edge crosses the near plane. Reverse the second face's UVs to
  // give each of the two faces a different generated tangent direction.
  const upper = base.map(([x, y]) => [x + 2, y, y > 0 ? 2.1 : 0]);
  const uv = [[0, 1], [1, 1], [1, 0], [0, 0]];
  const part = {
    kind: 'solid', size: [4, 1, 2.1], center: [0, 0, 0], color: '#e0ae5c',
    polygons: [base, upper], uvs: [uv, uv.map(([u, v]) => [1 - u, v])],
    normalMap: { width: 1, height: 1, decoded: Uint8Array.of(220, 128, 200, 255) }, normalScale: 0.8,
  };
  const light = { toSun: [0.8, 0, 0.6], sun: '#ffe7d2', sunStrength: 0.9, sky: '#ecf3ff', skyStrength: 0.1 };
  function draw(mesh, selection, lit = true) {
    const target = graphics.raster(9, 1);
    const objects = [-2.5, 2.5].map((x, id) => ({ mesh, id, position: [x, 0, 0], yaw: 0, scale: 1 }));
    const view = { mode: 'orthographic', eye: [0, 0, 2], target: [0, 0, 0], size: 1 };
    graphics.draw(target, { kind: 'scene3d', background: '#170926', light: lit && light, view, objects }, false, selection);
    return target.pixels;
  }
  let reads = 0;
  const opaque = draw([part], {
    subject: 1,
    read(owner, records, start, end) {
      reads++;
      assert.deepEqual(Array.from(owner), [0, 0, 1, 1, -1, 2, 2, 3, 3]);
      assert.deepEqual([start, end], [2, 4]);
      assert.ok(records.every(record => record.part === part));
    },
  });
  assert.equal(reads, 1);
  const one = id => ({ ...part, polygons: [part.polygons[id]], uvs: [part.uvs[id]] });
  assert.deepEqual(opaque, draw([one(0), one(1)]));
  for (const lit of [true, false]) {
    const pane = draw([{ ...part, opacity: 0.43 }], undefined, lit);
    const isolated = [0, 1].map(id => draw([{ ...one(id), opacity: 0.43 }], undefined, lit));
    for (const x of [0, 1, 2, 3, 5, 6, 7, 8]) {
      const expected = isolated[Number(x % 5 >= 2)];
      assert.deepEqual(pane.slice(4 * x, 4 * x + 4), expected.slice(4 * x, 4 * x + 4));
    }
  }
});
