// Independent check for the static opaque props in PROTOCOL.md. Project the
// original face vertices and depth-test triangles at grid centres. No ray index.
import assert from 'node:assert/strict';
import { graphics } from '../../src/artifacts.mjs';
import { core, hash } from '../../src/project.mjs';

const rad = Math.PI / 180;
const rounded = n => Number(n.toFixed(6));
const near = (a, b, field, tolerance = 5.0001e-7) =>
  assert.ok(Number.isFinite(a) && Math.abs(a - b) <= tolerance, field);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Interpolate reciprocal depth under perspective. Both windings count.
// Keep an independent silhouette mask even where a sibling wins the depth test.
function raster([cols, rows], perspective, part) {
  const depth = new Float64Array(cols * rows).fill(Infinity);
  const front = new Array(depth.length), mask = new Uint8Array(depth.length);
  function triangle(a, b, c, key) {
    const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y;
    const area = bx * cy - by * cx;
    if (!area) return;
    const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x) - 1e-8));
    const x1 = Math.min(cols - 1, Math.floor(Math.max(a.x, b.x, c.x) + 1e-8));
    const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y) - 1e-8));
    const y1 = Math.min(rows - 1, Math.floor(Math.max(a.y, b.y, c.y) + 1e-8));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const u = ((x - a.x) * cy - (y - a.y) * cx) / area;
      const v = ((y - a.y) * bx - (x - a.x) * by) / area;
      const w = 1 - u - v;
      if (Math.min(u, v, w) < -1e-10) continue;
      const z = perspective ? 1 / (w / a.z + u / b.z + v / c.z) : w * a.z + u * b.z + v * c.z;
      const i = y * cols + x;
      if (key === part) mask[i] = 1;
      if (z < depth[i]) {
        depth[i] = z;
        front[i] = key;
      }
    }
  }
  function check(row) {
    const counts = new Map();
    let potential = 0, visible = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i]) {
      potential++;
      const key = front[i];
      if (key === part) visible++;
      else counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const blockers = Array.from(counts, ([key, count]) =>
      ({ object: 'product', ...(key && { part: key }), count })).sort((a, b) => b.count - a.count);
    const subject = row.subject;
    assert.equal(subject.potential, potential, 'isolated grid');
    assert.equal(subject.visible, visible, 'first hits');
    assert.deepEqual(subject.blockers, blockers, 'blocking parts');
    assert.equal(subject.coverage, rounded(visible / mask.length), 'coverage');
    assert.equal(subject.visibility, potential >= 4 ? rounded(visible / potential) : null, 'visibility');
    const flag = !potential ? 'unsampled' : potential < 4 ? 'sparse' :
      !visible ? 'blocked' : visible * 2 < potential ? 'mostly-blocked' : undefined;
    assert.deepEqual(row.flags, flag ? [flag] : [], 'framing flags');
    assert.equal(row.close, 0, 'clearance');
    const closest = Math.min(...depth);
    if (Number.isFinite(closest)) {
      assert.equal(row.nearest?.object, 'product');
      near(row.nearest.depth, closest, 'nearest depth');
    } else assert.equal(row.nearest, undefined);
  }
  return { triangle, check };
}

function project(mesh, part, view, grid, aspect, row) {
  const [dx, dy, dz] = view.eye.map((v, i) => v - view.target[i]);
  const r = Math.hypot(dx, dz), distance = Math.hypot(r, dy);
  const right = [dz / r, 0, -dx / r], forward = [-dx / distance, -dy / distance, -dz / distance];
  const up = [-dx * dy / (r * distance), r / distance, -dz * dy / (r * distance)];
  const perspective = view.mode === 'perspective';
  assert.ok((perspective || view.mode === 'orthographic') && !view.roll && !view.shift && !view.lens);
  const span = perspective ? 2 * Math.tan(view.size * rad / 2) : view.size;
  const buffer = raster(grid, perspective, part);
  let left = Infinity, top = Infinity, rightEdge = -Infinity, bottom = -Infinity;
  let min = Infinity, max = -Infinity;
  for (const piece of mesh) for (const face of graphics.faces(piece)) {
    const points = face.points.map(point => {
      const delta = point.map((v, i) => v - view.eye[i]);
      const z = dot(delta, forward);
      assert.ok(z >= 0.05 - 1e-12 && z <= 50000 + 1e-12, 'clipped vertex');
      const height = perspective ? span * z : span;
      const u = 0.5 + dot(delta, right) / (aspect * height), v = 0.5 - dot(delta, up) / height;
      if (piece.key === part) {
        left = Math.min(left, u);
        top = Math.min(top, v);
        rightEdge = Math.max(rightEdge, u);
        bottom = Math.max(bottom, v);
        min = Math.min(min, z);
        max = Math.max(max, z);
      }
      return { x: u * grid[0] - 0.5, y: v * grid[1] - 0.5, z };
    });
    for (let i = 2; i < points.length; i++) buffer.triangle(points[0], points[i - 1], points[i], piece.key);
  }
  const border = Math.min(left, top, 1 - rightEdge, 1 - bottom);
  assert.ok(border >= 0.12 - 1e-12 && rightEdge > left && bottom > top, 'detail margin');
  const { extent } = row.subject;
  assert.deepEqual(extent.outside, []);
  for (const [name, values] of [['rect', [left, top, rightEdge, bottom]], ['depth', [min, max]]]) {
    assert.equal(extent[name].length, values.length);
    values.forEach((value, i) => near(extent[name][i], value, 'projected ' + name));
  }
  near(row.subject.depth, -dot(view.eye, forward), 'actor origin depth');
  buffer.check(row);
  return { min, max, border, area: (rightEdge - left) * (bottom - top) };
}

export function verifyOrbit({ timeline, fps, first, last, width, height }, { part, start, yaw }, samples) {
  assert.ok(Number.isFinite(start) && Number.isFinite(yaw), 'bearing and signed sweep');
  assert.deepEqual([core.asNumber(fps), first, last, samples.length], [8, 2, 10, 8], 'detail frames');
  const shot = timeline.shots.find(s => s.name === 'detail');
  assert.deepEqual([core.asNumber(shot.start), core.asNumber(shot.end)], [0.25, 1.25], 'detail timing');
  const grid = width >= height ? [65, 37] : [37, 65];
  const base = timeline.sceneAt(core.zero);
  const mesh = base.objects[0].mesh, chosen = mesh.filter(piece => piece.key === part);
  assert.ok(part && chosen.length, 'exact named part');
  const centre = [0, 1, 2].map(i => (Math.min(...chosen.map(p => p.center[i] - p.size[i] / 2)) +
    Math.max(...chosen.map(p => p.center[i] + p.size[i] / 2))) / 2);
  const headings = [], areas = [];
  let minBorder = Infinity, min = Infinity, max = -Infinity, camera;
  for (let frame = first; frame < last; frame++) {
    const row = samples[frame - first];
    assert.deepEqual([row.frame, row.shot], [frame, 'detail'], 'frame identity');
    const time = core.frameTime(frame, fps);
    const phase = core.asNumber(core.div(core.sub(time, shot.start), core.sub(shot.end, shot.start)));
    const { view, objects, light } = timeline.sceneAt(time);
    assert.deepEqual(objects, [{ id: 'product', mesh, position: [0, 0, 0], yaw: 0, scale: 1 }], 'actor pose or mesh');
    assert.deepEqual(light, base.light, 'lighting');
    centre.forEach((v, i) => near(view.target[i], v, 'detail centre', 1e-10));
    const [x, y, z] = view.eye.map((v, i) => v - view.target[i]);
    const heading = Math.atan2(x, z), expected = (start + yaw * phase) * rad;
    near(Math.atan2(Math.sin(heading - expected), Math.cos(heading - expected)), 0, 'heading', 1e-10);
    near(Math.atan2(y, Math.hypot(x, z)) / rad, 8, 'elevation', 1e-9);
    camera ??= { mode: view.mode, size: view.size, radius: Math.hypot(x, z) };
    assert.deepEqual([view.mode, view.size], [camera.mode, camera.size], 'fixed lens');
    near(Math.hypot(x, z), camera.radius, 'orbit radius', 1e-10);
    const bounds = project(mesh, part, view, grid, width / height, row);
    headings.push(rounded(heading / rad));
    areas.push(bounds.area);
    min = Math.min(min, bounds.min);
    max = Math.max(max, bounds.max);
    minBorder = Math.min(minBorder, bounds.border);
  }
  return { part, pieces: chosen.length, grid, frames: samples.length, camera, elevation: 8, headings,
    areas, minBorder, depth: [min, max], meshSha256: hash(JSON.stringify(mesh)), lightSha256: hash(JSON.stringify(base.light)) };
}
