import assert from 'node:assert/strict';
import test from 'node:test';
import { createGraphics } from '../src/graphics.mjs';

// Each quad shades one pixel. Read the effective material roughness before
// tone mapping via the existing panel lighting callback.
function check(rows, flat = false) {
  const height = rows.length, width = rows[0].length;
  const view = { mode: 'orthographic', eye: [0, 0, 2], target: [0, 0, 0], size: height };
  const light = { toSun: [0, 0, 1], sun: '#ffffff', sunStrength: 0, sky: '#ffffff', skyStrength: 0, panels: [{}] };
  const material = { roughness: 0.125, emissive: '#000000', metallic: 0 };
  const observations = [];
  const panels = { prepare: () => (color, point, normal, eye, diffuse, base, rough) => {
    if (base) observations.push(rough);
  } };
  const graphics = createGraphics(undefined, undefined, undefined, undefined, undefined, panels);
  const values = (x, y) => [(x + 2 * y + 1) / 32, (x * y + 1) / 64, 1];
  const objects = [], expected = [];
  // Opaque owners first, then a different pattern of holes in a translucent pass.
  for (const layer of [0, 1]) {
    const mask = layer ? rows.toReversed().map(row => row.slice(1) + row[0]) : rows;
    const parts = {};
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const id = mask[y][x];
      if (id === '.') continue;
      const part = parts[id] ??= { kind: 'solid', color: '#425b67', size: [width, height, 1], center: [0, 0, 0],
        polygons: [], ...(!flat && { normals: [] }), ...(layer && { opacity: 0.5 }), ...(id !== 'u' && { material }) };
      const corner = (u, v) => [x - width / 2 + u, height / 2 - y - 1 + v,
        layer * 0.25 + (flat ? (u - 0.5) * (x % 2 ? -0.25 : 0.25) : 0)];
      part.polygons.push([corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)]);
      part.normals?.push(Array(4).fill(values(x, y)));
      if (id === 'u') continue;
      let curve = 0;
      if (!flat) {
        const here = values(x, y);
        for (const [a, b] of [[x ^ 1, y], [x, height - 1 - ((height - 1 - y) ^ 1)]]) {
          if (mask[b]?.[a] !== id) continue;
          const there = values(a, b);
          for (let axis = 0; axis < 3; axis++) {
            curve = Math.max(curve, Math.abs(here[axis] / Math.hypot(...here) - there[axis] / Math.hypot(...there)));
          }
        }
      }
      expected.push(material.roughness + curve);
    }
    objects.push({ id: String(layer), mesh: Object.values(parts), position: [0, 0, 0], scale: 1, yaw: 0 });
  }
  graphics.draw(graphics.raster(width, height), { kind: 'scene3d', view, background: '#010710', light, objects });
  assert.deepEqual(observations, expected);
}

test('paired curvature respects odd edges, material boundaries, holes and translucent passes', () => {
  check(['aa.a']);
  check(['aabaa', 'aa.aa', 'aaaab', '.uaba', 'aba.a']);
  check(['aa..', 'aaab', 'a.ua', 'aaaa']);
});

test('separate flat facets do not inflate roughness at their shared edge', () => {
  check(['aaaa', 'aaaa'], true);
});
