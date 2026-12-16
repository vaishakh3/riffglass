// Measurements on the same triangle fans as mesh inspection, in metres.
// No statement about whether parts *should* touch, intersect or be nested.
import { core } from './project.mjs';
import { graphics } from './artifacts.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { rayGeometry } from './ray-index.mjs';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, t) => [a[0] + t * b[0], a[1] + t * b[1], a[2] + t * b[2]];
const norm = a => Math.sqrt(dot(a, a));
const unit = a => {
  const size = norm(a);
  return size ? [a[0] / size, a[1] / size, a[2] / size] : null;
};
const clamp = t => Math.max(0, Math.min(1, t));
const round = n => Number(n.toPrecision(12));

function triangle(tree, i) {
  if (tree.cache[i]) return tree.cache[i];
  const { points } = tree.polygons[i], corner = tree.corners[i];
  const p = [points[0], points[corner], points[corner + 1]];
  const edges = p.map((v, j) => sub(p[(j + 1) % 3], v));
  const normal = unit(cross(edges[0], edges[1]));
  const inward = normal && edges.map(e => unit(cross(normal, e)));
  const box = [0, 1, 2].map(k => Math.min(p[0][k], p[1][k], p[2][k]));
  for (let k = 0; k < 3; k++) box.push(Math.max(p[0][k], p[1][k], p[2][k]));
  tree.cache[i] = { tree, p, edges, normal, inward, box };
  return tree.cache[i];
}

// Candidate features for the minimum between disjoint triangles are a
// vertex projected into a face, or two points on edges (including ends).
function nearest(best, a, b) {
  const d = sub(a, b);
  const d2 = dot(d, d);
  if (d2 < best.d2) Object.assign(best, { d2, a, b });
}
function project(best, v, face, reverse) {
  if (!face.inward || face.inward.some((n, i) => dot(n, sub(v, face.p[i])) < 0)) return;
  const q = add(v, face.normal, dot(face.normal, sub(face.p[0], v)));
  if (reverse) nearest(best, q, v);
  else nearest(best, v, q);
}
function edges(best, a, u, b, v) {
  const r = sub(a, b);
  const uu = dot(u, u), vv = dot(v, v), uv = dot(u, v);
  const ur = dot(u, r), vr = dot(v, r);
  // Solve the unconstrained minimum along two lines. On clamping to
  // one endpoint, project that endpoint back onto the other segment.
  const n = cross(u, v), det = dot(n, n);
  let s = det ? clamp(dot(cross(v, r), n) / det) : 0;
  let t = vv ? (uv * s + vr) / vv : 0;
  if (t < 0 || t > 1 || !vv) {
    t = clamp(t);
    s = uu ? clamp((uv * t - ur) / uu) : 0;
  }
  nearest(best, add(a, u, s), add(b, v, t));
}

// An intersection may fall exactly on a tessellation seam. On demand
// look up the two opposite vertices of each shared edge. Reject open
// and non-manifold edges. Exact keying avoids welding unrelated edges.
function edgeKey(a, b) {
  const x = a.join(','), y = b.join(',');
  return x < y ? x + '/' + y : y + '/' + x;
}
function neighbor(tree, a, b, c) {
  if (!tree.seams) {
    const edges = tree.seams = new Map();
    for (let i = 0; i < tree.polygons.length; i++) {
      const { points } = tree.polygons[i], j = tree.corners[i];
      const p = [points[0], points[j], points[j + 1]];
      for (let k = 0; k < 3; k++) {
        const key = edgeKey(p[k], p[(k + 1) % 3]);
        if (!edges.has(key)) edges.set(key, []);
        edges.get(key).push(p[(k + 2) % 3]);
      }
    }
  }
  const vertices = tree.seams.get(edgeKey(a, b));
  if (vertices.length === 2) return vertices[0] === c ? vertices[1] : vertices[0];
}

// Cut a triangle with a plane. For a seam, require the neighbor to
// continue across that plane. Two bent seams could simply graze.
function section(t, distances, plane, eps) {
  if (Math.min(...distances) >= -eps || Math.max(...distances) <= eps) {
    const near = distances.map(d => Math.abs(d) <= eps);
    if (near.filter(Boolean).length !== 2) return null;
    const i = near.indexOf(false), a = t.p[(i + 1) % 3], b = t.p[(i + 2) % 3];
    const opposite = neighbor(t.tree, a, b, t.p[i]);
    if (!opposite || dot(plane.normal, sub(opposite, plane.p[0])) * Math.sign(distances[i]) >= -eps) return null;
    return { a, b, bend: Math.abs(dot(t.normal, sub(opposite, a))) > eps };
  }
  const ends = [];
  for (let i = 0; i < 3; i++) {
    const a = distances[i], b = distances[(i + 1) % 3];
    if (!a) ends.push(t.p[i]);
    else if (a * b < 0) ends.push(add(t.p[i], t.edges[i], a / (a - b)));
  }
  return { a: ends[0], b: ends[1] };
}

// Clip one coplanar triangle to the other. A shared *area* with the same
// winding often indicates duplicate skins. A shared edge does not.
function sharedPatch(a, b, eps) {
  let poly = a.p;
  for (let i = 0; i < 3; i++) {
    const kept = [], n = b.inward[i];
    for (let j = 0; j < poly.length; j++) {
      const p = poly[j], q = poly[(j + 1) % poly.length];
      const x = dot(sub(p, b.p[i]), n), y = dot(sub(q, b.p[i]), n);
      if (x >= 0) kept.push(p);
      if (x * y < 0) kept.push(add(p, sub(q, p), x / (x - y)));
    }
    if (kept.length < 3) return null;
    poly = kept;
  }
  const center = poly.reduce((p, q) => add(p, sub(q, poly[0]), 1 / poly.length), poly[0]);
  const interior = t => t.inward.every((n, i) => dot(n, sub(center, t.p[i])) > eps);
  return interior(a) && interior(b) ? center : null;
}

function intersect(best, a, b, eps) {
  // A collapsed triangle can still be a segment through a face.
  // It cannot by itself establish a crossing of two surfaces.
  if (!a.normal || !b.normal) {
    const face = a.normal ? a : b, line = a.normal ? b : a;
    if (!face.normal) return;
    const d = line.p.map(p => dot(face.normal, sub(p, face.p[0])));
    for (let i = 0; i < 3; i++) {
      const x = d[i], y = d[(i + 1) % 3];
      if (x * y >= 0) continue;
      const p = add(line.p[i], line.edges[i], x / (x - y));
      if (face.inward.every((n, j) => dot(n, sub(p, face.p[j])) >= -eps)) nearest(best, p, p);
    }
    return;
  }
  const da = a.p.map(p => dot(b.normal, sub(p, b.p[0])));
  const db = b.p.map(p => dot(a.normal, sub(p, a.p[0])));
  if (!best.patch && dot(a.normal, b.normal) > 1 - 1e-12 &&
      da.every(d => Math.abs(d) <= eps) && db.every(d => Math.abs(d) <= eps)) {
    best.patch = sharedPatch(a, b, eps);
    if (best.patch) nearest(best, best.patch, best.patch);
    return;
  }
  // An edge can pierce a face without both triangles straddling (e.g.
  // where the plane passes along a tessellation seam of the other).
  if (!best.strict) return;
  const cut = section(a, da, b, eps), other = section(b, db, a, eps);
  if (!cut || !other) {
    if (best.d2 && (cut || other)) {
      const face = cut ? b : a;
      const line = cut ?? other;
      for (const p of [line.a, line.b]) {
        if (face.inward.every((n, i) => dot(n, sub(p, face.p[i])) >= -eps)) nearest(best, p, p);
      }
    }
    return;
  }
  const delta = sub(cut.b, cut.a), direction = unit(delta);
  if (!direction) return;
  const span = [other.a, other.b].map(p => dot(sub(p, cut.a), direction));
  const lo = Math.max(0, Math.min(...span)), hi = Math.min(norm(delta), Math.max(...span));
  if (lo <= hi) {
    const point = add(cut.a, direction, (lo + hi) * 0.5);
    nearest(best, point, point);
    if (hi - lo > eps && !(cut.bend && other.bend)) best.crossing = point;
  }
}

function distance2(a, i, b, j) {
  let d2 = 0;
  for (let k = 0; k < 3; k++) {
    const gap = Math.max(0, a[i + k] - b[j + k + 3], b[j + k] - a[i + k + 3]);
    d2 += gap * gap;
  }
  return d2;
}
const span = (nodes, i) => nodes[i + 3] + nodes[i + 4] + nodes[i + 5] - nodes[i] - nodes[i + 1] - nodes[i + 2];

// Traverse both BVHs near-first. A confirmed crossing attains zero;
// otherwise finish the search or discard the incomplete measurement.
function measure(left, right, eps, budget) {
  const a = left.tree, b = right.tree;
  const strict = [0, 1, 2].every(i => left.box[i] + eps < right.box[i + 3] && right.box[i] + eps < left.box[i + 3]);
  const best = { d2: Infinity, strict };
  function visit(i, j) {
    const x = a.nodes, y = b.nodes;
    if (best.crossing || distance2(x, i, y, j) > best.d2) return true;
    if (!budget.nodes) return false;
    budget.nodes--;
    const u = x[i + 6], v = x[i + 7], r = y[j + 6], s = y[j + 7];
    if (v >= 0 && (s < 0 || span(x, i) >= span(y, j))) {
      return distance2(x, u, y, j) <= distance2(x, v, y, j)
        ? visit(u, j) && visit(v, j) : visit(v, j) && visit(u, j);
    }
    if (s >= 0) {
      return distance2(x, i, y, r) <= distance2(x, i, y, s)
        ? visit(i, r) && visit(i, s) : visit(i, s) && visit(i, r);
    }
    for (let p = u; p < u - v; p++) for (let q = r; q < r - s; q++) {
      if (!budget.tests) return false;
      budget.tests--;
      const left = triangle(a, a.order[p]), right = triangle(b, b.order[q]);
      const bound = distance2(left.box, 0, right.box, 0);
      if (bound > eps * eps && bound >= best.d2) continue;
      if (bound <= eps * eps) intersect(best, left, right, eps);
      if (best.crossing) return true;
      if (!best.d2) continue;
      for (let l = 0; l < 3; l++) {
        project(best, left.p[l], right, false);
        project(best, right.p[l], left, true);
        for (let m = 0; m < 3; m++) edges(best, left.p[l], left.edges[l], right.p[m], right.edges[m]);
      }
    }
    return true;
  }
  return visit(0, 0) && best.a ? best : null;
}

// Sum signed solid angles at one witness. A nonzero integer winding is
// evidence for an interior point on a closed, consistently wound model.
// Open or inconsistent skins can yield fractional values.
function winding(point, part, budget) {
  if (point.some((x, i) => x <= part.box[i] || x >= part.box[i + 3])) return 0;
  if (budget.angles < part.count) return null;
  budget.angles -= part.count;
  let sum = 0;
  for (let i = 0; i < part.count; i++) {
    const [a, b, c] = triangle(part.tree, i).p.map(p => sub(p, point));
    const x = norm(a), y = norm(b), z = norm(c);
    const denom = x * y * z + dot(a, b) * z + dot(b, c) * x + dot(c, a) * y;
    sum += Math.atan2(dot(a, cross(b, c)), denom);
  }
  return Math.abs(sum / (2 * Math.PI));
}

function relation(left, right, best, tolerance, budget) {
  const parts = [left.name, right.name];
  const distance = Math.sqrt(best.d2);
  const row = { parts, tolerance: round(tolerance), distance: round(distance),
    point: (best.crossing ?? best.patch ?? best.a).map(n => Number(n.toPrecision(15))) };
  if (best.crossing) return { ...row, kind: 'crossing' };
  if (best.patch) return { ...row, kind: 'coincident' };
  if (distance > 0) row.delta = sub(best.b, best.a).map(round);
  if (distance <= tolerance) {
    const a = left.box, b = right.box;
    const axes = ['x', 'y', 'z'].filter((_, i) =>
      Math.min(Math.abs(a[i] - b[i + 3]), Math.abs(b[i] - a[i + 3])) <= tolerance);
    if (axes.length) row.touchAxes = axes;
    return { ...row, kind: 'touch' };
  }
  const wa = winding(best.a, right, budget), wb = winding(best.b, left, budget);
  if (wa === null || wb === null) return null;
  const inside = w => w > 0.5 && Math.abs(w - Math.round(w)) < 1e-6;
  if (inside(wa) || inside(wb)) return { ...row, kind: 'inside', witness: inside(wa) ? 0 : 1 };
  return { ...row, kind: wa < 1e-6 && wb < 1e-6 ? 'gap' : 'clearance' };
}

export const partLabel = (part, index) => part.key ?? '#' + (index + 1);

function selection(mesh, request) {
  const byName = new Map();
  mesh.forEach((part, i) => {
    const name = partLabel(part, i);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(part);
  });
  const all = request === true;
  if (!all) {
    if (!Array.isArray(request) || request.length !== 2 || request[0] === request[1] ||
        Array.from(request).some(s => typeof s !== 'string' || !s || s.length > 128)) {
      throw new Diagnostic('RG405', 'Use contacts true or two distinct mesh part names.');
    }
    for (const label of request) {
      if (!byName.has(label)) {
        const hint = [...byName.keys()].slice(0, 8).join(', ');
        throw new Diagnostic('RG405', 'Choose existing mesh parts for contacts.', undefined, ['Part keys include ' + hint + '.']);
      }
    }
  }
  const names = all ? [...byName.keys()].slice(0, 128) : request;
  const groups = names.map(name => {
    const pieces = byName.get(name);
    const bounds = graphics.bounds(pieces);
    const box = [...bounds.map(b => b[0]), ...bounds.map(b => b[1])];
    const scale = Math.max(...box.map(Math.abs)), size = norm(bounds.map(([lo, hi]) => hi - lo));
    return { name, pieces, count: core.triangleCount(pieces), box, size, scale };
  });
  const pairs = [];
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
    const a = groups[i], b = groups[j];
    const bound = distance2(a.box, 0, b.box, 0);
    const eps = Math.max(1e-14, 64 * Number.EPSILON * Math.max(a.scale, b.scale));
    const tolerance = Math.max(eps, 1e-7 * Math.min(a.size, b.size));
    pairs.push({ a, b, bound, eps, tolerance, separated: bound > tolerance * tolerance });
  }
  pairs.sort((p, q) => Number(p.separated) - Number(q.separated) || p.bound - q.bound);
  return { names, pairs, total: all ? byName.size * (byName.size - 1) / 2 : 1 };
}

// A group is connected by measured surface proximity, possibly via
// another part. Interior witnesses alone do not join two surfaces.
function surfaceGroups(names, rows) {
  const labels = names.map((_, i) => i);
  for (const { parts: [a, b], kind } of rows) {
    if (!['touch', 'crossing', 'coincident'].includes(kind)) continue;
    const from = labels[names.indexOf(b)], to = labels[names.indexOf(a)];
    for (let i = 0; i < labels.length; i++) if (labels[i] === from) labels[i] = to;
  }
  return [...new Set(labels)].map(k => labels.flatMap((label, i) => label === k ? [i] : []));
}

const kinds = ['crossing', 'coincident', 'inside', 'clearance', 'gap', 'touch'];
const limits = { triangles: 65_536, nodes: 100_000, tests: 120_000, angles: 120_000 };

export function partContacts(mesh, request) {
  return measurePartContacts(mesh, request).report;
}

// Placement checks need every measured pair, including those omitted
// from the compact, byte-limited inspection report.
export function measurePartContacts(mesh, request, { includePending = false } = {}) {
  const { names, pairs, total } = selection(mesh, request);
  const rows = [], limited = new Set(), budget = { ...limits };
  // A positive distance between world boxes proves separation beyond
  // tolerance. Never report this lower bound as a surface measurement.
  let separatedByBounds = pairs.filter(p => p.separated).length;
  const counts = {};
  if (total > pairs.length) limited.add('parts');
  if (pairs.length > 128) limited.add('pairs');
  for (const pair of pairs.slice(0, 128)) {
    const { a, b, eps, tolerance, separated } = pair;
    if (!budget.nodes || !budget.tests) { limited.add('work'); break; }
    const needed = (a.tree ? 0 : a.count) + (b.tree ? 0 : b.count);
    if (needed > budget.triangles) { limited.add('triangles'); continue; }
    budget.triangles -= needed;
    for (const part of [a, b]) {
      if (!part.tree) {
        part.tree = rayGeometry(part.pieces, graphics.faces);
        part.tree.cache = new Array(part.count);
      }
    }
    const allowance = request === true ? Math.min(budget.tests, 12_000) : budget.tests;
    const local = { nodes: budget.nodes, tests: allowance };
    const best = measure(a, b, eps, local);
    budget.nodes = local.nodes;
    budget.tests -= allowance - local.tests;
    const row = best && relation(a, b, best, tolerance, budget);
    if (!row) { limited.add('work'); continue; }
    if (includePending) pair.measured = true;
    if (separated) separatedByBounds--;
    rows.push(row);
    counts[row.kind] = (counts[row.kind] ?? 0) + 1;
  }
  rows.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.distance - b.distance);
  const checked = rows.length, unchecked = total - checked - separatedByBounds;
  const report = { units: 'm', total, checked, separatedByBounds, unchecked, counts,
    tests: limits.tests - budget.tests, shown: [] };
  if (limited.size) report.limited = [...limited];
  if (!unchecked && request === true) report.surfaceGroups = surfaceGroups(names, rows);
  let bytes = JSON.stringify(report).length;
  for (const row of rows.slice(0, 12)) {
    bytes += JSON.stringify(row).length + 1;
    if (bytes > 4800) break;
    report.shown.push(row);
  }
  // A layout audit needs the exact keys that may still intersect. Omit
  // pairs already proved apart, even when no distance was measured.
  if (includePending) {
    const pending = pairs.filter(p => !p.separated && !p.measured).map(p => [p.a.name, p.b.name]);
    return { report, rows, pending };
  }
  return { report, rows };
}
