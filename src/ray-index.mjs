// Two levels of acceleration keep a repeated model in local coordinates.
// A frame rebuilds the small tree of instances. Only new geometry needs a
// triangle tree. All distances on the ray are measured in world space.

const bins = 12;
const leafSize = 4;
const empty = () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];

function include(box, source, at = 0) {
  for (let axis = 0; axis < 3; axis++) {
    box[axis] = Math.min(box[axis], source[at + axis]);
    box[axis + 3] = Math.max(box[axis + 3], source[at + 3 + axis]);
  }
}
function area(box) {
  const x = box[3] - box[0], y = box[4] - box[1], z = box[5] - box[2];
  return x * y + x * z + y * z;
}

// Binned surface area heuristic. A node holds six limits followed by the
// offsets of its children, or the start and negative length of a leaf.
function tree(boxes, maxLeaf = leafSize) {
  const count = boxes.length / 6;
  const order = Uint32Array.from({ length: count }, (_, i) => i);
  const nodes = [];
  function build(low, high, depth) {
    const bounds = empty(), span = empty();
    for (let i = low; i < high; i++) {
      const at = order[i] * 6;
      include(bounds, boxes, at);
      for (let axis = 0; axis < 3; axis++) {
        const mid = (boxes[at + axis] + boxes[at + axis + 3]) / 2;
        span[axis] = Math.min(span[axis], mid);
        span[axis + 3] = Math.max(span[axis + 3], mid);
      }
    }
    const node = nodes.length;
    nodes.push(...bounds, low, low - high);
    if (high - low <= maxLeaf || depth >= 48) return node;
    let best = (high - low - 1) * area(bounds);
    let split, cut;
    for (let axis = 0; axis < 3; axis++) {
      const start = span[axis], range = span[axis + 3] - start;
      if (range <= 1e-14) continue;
      const scale = bins / range;
      const bucket = index => {
        const at = 6 * index + axis;
        return Math.min(bins - 1, Math.floor(((boxes[at] + boxes[at + 3]) / 2 - start) * scale));
      };
      const limits = Array.from({ length: bins }, empty);
      const counts = new Uint32Array(bins);
      for (let i = low; i < high; i++) {
        const b = bucket(order[i]);
        counts[b]++;
        include(limits[b], boxes, order[i] * 6);
      }
      const left = empty(), right = empty(), cost = new Float64Array(bins);
      let size = 0;
      for (let i = 0; i < bins - 1; i++) {
        include(left, limits[i]);
        size += counts[i];
        cost[i] = size ? area(left) * size : Infinity;
      }
      size = 0;
      for (let i = bins - 1; i > 0; i--) {
        include(right, limits[i]);
        size += counts[i];
        if (!size) continue;
        const candidate = cost[i - 1] + size * area(right);
        if (candidate < best) {
          best = candidate;
          split = bucket;
          cut = i;
        }
      }
    }
    if (!split) return node;
    let pivot = low;
    for (let i = low; i < high; i++) {
      if (split(order[i]) < cut) {
        const saved = order[pivot];
        order[pivot++] = order[i];
        order[i] = saved;
      }
    }
    if (pivot === low || pivot === high) return node;
    nodes[node + 6] = build(low, pivot, depth + 1);
    nodes[node + 7] = build(pivot, high, depth + 1);
    return node;
  }
  if (count) build(0, count, 0);
  // Guard zero-width slabs and points on shared faces against last-bit error.
  for (let i = 0; i < nodes.length; i += 8) {
    for (let axis = i; axis < i + 3; axis++) {
      const guard = 1e-11 * (1 + Math.max(Math.abs(nodes[axis]), Math.abs(nodes[axis + 3])));
      nodes[axis] -= guard;
      nodes[axis + 3] += guard;
    }
  }
  return { nodes: Float64Array.from(nodes), order };
}

export function rayGeometry(mesh, faces) {
  const parts = [], polygons = [], corners = [];
  for (const part of mesh) {
    for (const face of faces(part)) {
      for (let i = 1; i + 1 < face.points.length; i++) {
        parts.push(part);
        polygons.push(face);
        corners.push(i);
      }
    }
  }
  const size = parts.length;
  const data = new Float64Array(size * 9);
  const boxes = new Float64Array(size * 6);
  for (let i = 0; i < size; i++) {
    const { points } = polygons[i];
    const a = points[0], b = points[corners[i]], c = points[corners[i] + 1];
    for (let axis = 0; axis < 3; axis++) {
      data[9 * i + axis] = a[axis];
      data[9 * i + axis + 3] = b[axis] - a[axis];
      data[9 * i + axis + 6] = c[axis] - a[axis];
      boxes[6 * i + axis] = Math.min(a[axis], b[axis], c[axis]);
      boxes[6 * i + axis + 3] = Math.max(a[axis], b[axis], c[axis]);
    }
  }
  return { ...tree(boxes), data, parts, polygons, corners };
}

// Start with the authored part bounds. A rigid pick needs neither
// smoothed normals nor a triangle index for every part of every model.
// Cache the completed portions on the shared immutable mesh.
function pickBounds(mesh, faces, count, triangleCount) {
  const nodes = empty();
  for (const part of mesh) includePart(nodes, 0, part);
  let index;
  return { nodes, load: () => index ??= pickGeometry(mesh, faces, count, triangleCount) };
}

function includePart(nodes, at, { center, size }) {
  for (let i = 0; i < 3; i++) {
    const reach = size[i] * 0.5 + 1e-10 * (1 + Math.abs(center[i]) + size[i]);
    nodes[at + i] = Math.min(nodes[at + i], center[i] - reach);
    nodes[at + i + 3] = Math.max(nodes[at + i + 3], center[i] + reach);
  }
}

// First partition the parts. On first contact replace a part leaf in
// place with a subtree over short runs of its polygons. Only a run
// visited by a ray needs its actual triangle vectors. All offsets use
// source order so hits and UVs are independent of query order.
function pickGeometry(mesh, faces, count, triangleCount) {
  const run = 4;
  const offsets = new Uint32Array(mesh.length);
  let triangles = 0, leaves = 0, capacity = mesh.length;
  for (const [i, part] of mesh.entries()) {
    offsets[i] = triangles;
    if (i + 1 < mesh.length) triangles += triangleCount([part]);
    const polygonCount = part.kind === 'box' ? 6 : part.kind === 'wheel' ? part.sides + 2 : part.polygons.length;
    const runs = Math.ceil(polygonCount / run);
    capacity = Math.max(capacity, runs);
    leaves += runs;
  }
  const nodes = new Float64Array(8 * (2 * leaves - 1));
  const slots = new Uint32Array(capacity);
  const pages = new Array(2 * leaves - 1);
  const order = new Uint32Array(count), data = new Float64Array(count * 9);
  const parts = new Array(count);
  const faceIds = new Uint32Array(count), corners = new Uint32Array(count);
  // Store the initial part leaves after their parents. A zero in the
  // child/length slot identifies a branch still waiting to be expanded.
  let next = 0;
  for (let i = 0; i < mesh.length; i++) {
    const at = slots[i] = 8 * (mesh.length - 1 + i);
    nodes.set(empty(), at);
    includePart(nodes, at, mesh[i]);
    nodes[at + 6] = i;
  }
  split(0, mesh.length, 0);
  next = (2 * mesh.length - 1) * 8;

  function expand(node) {
    const index = nodes[node + 6];
    const part = mesh[index], solid = part.kind === 'solid';
    const polygons = solid ? part.polygons : faces(part);
    const center = solid ? part.center : [0, 0, 0];
    let triangle = offsets[index], runs = 0;
    for (let first = 0; first < polygons.length; first += run) {
      const end = Math.min(first + run, polygons.length);
      const at = polygons.length <= run ? node : next;
      if (at !== node) next += 8;
      slots[runs++] = at;
      pages[at / 8] = { part, polygons, center, first, end };
      nodes[at + 6] = triangle;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let f = first; f < end; f++) {
        const p = solid ? polygons[f] : polygons[f].points;
        triangle += p.length - 2;
        for (let i = 0; i < p.length; i++) {
          const q = p[i];
          x0 = Math.min(q[0], x0); x1 = Math.max(q[0], x1);
          y0 = Math.min(q[1], y0); y1 = Math.max(q[1], y1);
          z0 = Math.min(q[2], z0); z1 = Math.max(q[2], z1);
        }
      }
      nodes[at + 7] = nodes[at + 6] - triangle;
      const guard = 1e-10 * (1 + Math.max(Math.abs(x0), Math.abs(y0), Math.abs(z0), Math.abs(x1), Math.abs(y1), Math.abs(z1),
        Math.abs(center[0]), Math.abs(center[1]), Math.abs(center[2])));
      nodes[at] = x0 + center[0] - guard;
      nodes[at + 1] = y0 + center[1] - guard;
      nodes[at + 2] = z0 + center[2] - guard;
      nodes[at + 3] = x1 + center[0] + guard;
      nodes[at + 4] = y1 + center[1] + guard;
      nodes[at + 5] = z1 + center[2] + guard;
    }
    if (runs > 1) split(0, runs, 0, node);
  }

  // Partition the widest centroid span. Within each level (parts,
  // then runs) halve by count after 12 spatial splits so both fit
  // comfortably in the bounded traversal stack even for skewed meshes.
  function split(begin, end, depth, root) {
    if (end - begin === 1) return slots[begin];
    const at = root ?? next;
    if (root === undefined) next += 8;
    let axis = 0, span = 0, middle;
    for (let d = 0; d < 3; d++) {
      let low = Infinity, high = -Infinity;
      for (let i = begin; i < end; i++) {
        const j = slots[i] + d;
        const c = nodes[j] + nodes[j + 3];
        low = Math.min(low, c);
        high = Math.max(high, c);
      }
      if (high - low > span) {
        axis = d;
        span = high - low;
        middle = (low + high) * 0.5;
      }
    }
    let pivot = begin;
    if (span && depth < 12) for (let i = begin; i < end; i++) {
      const j = slots[i] + axis;
      if (nodes[j] + nodes[j + 3] < middle) {
        const temp = slots[pivot];
        slots[pivot++] = slots[i];
        slots[i] = temp;
      }
    }
    if (pivot === begin || pivot === end) pivot = (begin + end) >>> 1;
    const a = split(begin, pivot, depth + 1), b = split(pivot, end, depth + 1);
    nodes[at + 6] = a;
    nodes[at + 7] = b;
    for (let i = 0; i < 3; i++) {
      nodes[at + i] = Math.min(nodes[a + i], nodes[b + i]);
      nodes[at + i + 3] = Math.max(nodes[a + i + 3], nodes[b + i + 3]);
    }
    return at;
  }

  function fill(node, id) {
    const { part, polygons, center, first, end } = pages[node / 8];
    pages[node / 8] = undefined;
    const solid = part.kind === 'solid';
    for (let f = first; f < end; f++) {
      const p = solid ? polygons[f] : polygons[f].points;
      for (let corner = 1; corner + 1 < p.length; corner++, id++) {
        for (let i = 0; i < 3; i++) {
          const v = p[0][i] + center[i];
          data[id * 9 + i] = v;
          data[id * 9 + 3 + i] = p[corner][i] + center[i] - v;
          data[id * 9 + 6 + i] = p[corner + 1][i] + center[i] - v;
        }
        order[id] = id;
        parts[id] = part;
        faceIds[id] = f;
        corners[id] = corner;
      }
    }
  }
  return { nodes, order, data, parts, corners, faceIds, expand, fill };
}

// Column-major object-to-world rotation. A pose's residual quaternion is
// applied before the separately recorded yaw, exactly as in the stage player.
function rotation(spin, yaw) {
  const a = yaw * Math.PI / 360;
  const s = Math.sin(a), c = Math.cos(a);
  const [i, j, k, r] = spin ?? [0, 0, 0, 1];
  const x = c * i + s * k, y = c * j + s * r, z = c * k - s * i, w = c * r - s * j;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
  ];
}

export function rotate(m, x, y, z) {
  return [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];
}

export function trianglePoint(instance, index, u, v) {
  const { mesh: { data }, axes, scale, position } = instance;
  const i = 9 * index;
  const point = rotate(axes,
    data[i] + data[i + 3] * u + data[i + 6] * v,
    data[i + 1] + data[i + 4] * u + data[i + 7] * v,
    data[i + 2] + data[i + 5] * u + data[i + 8] * v);
  for (let axis = 0; axis < 3; axis++) point[axis] = position[axis] + point[axis] * scale;
  return point;
}

export function areaVector(instance, index) {
  const { mesh: { data }, scale, axes } = instance;
  const i = 9 * index + 3;
  const a = data[i], b = data[i + 1], c = data[i + 2];
  const d = data[i + 3], e = data[i + 4], f = data[i + 5];
  const magnitude = scale * scale / 2;
  return rotate(axes, (b * f - c * e) * magnitude, (c * d - a * f) * magnitude, (a * e - b * d) * magnitude);
}

// Return the nearest point on a slab interval. Parallel rays use a large
// finite reciprocal to keep an origin on a face from producing 0 * Infinity.
function entry(nodes, at, x, y, z, ix, iy, iz, near, far) {
  const a = (nodes[at] - x) * ix, b = (nodes[at + 3] - x) * ix;
  near = Math.max(near, Math.min(a, b));
  far = Math.min(far, Math.max(a, b));
  if (near > far) return Infinity;
  const c = (nodes[at + 1] - y) * iy, d = (nodes[at + 4] - y) * iy;
  near = Math.max(near, Math.min(c, d));
  far = Math.min(far, Math.max(c, d));
  if (near > far) return Infinity;
  const e = (nodes[at + 2] - z) * iz, f = (nodes[at + 5] - z) * iz;
  near = Math.max(near, Math.min(e, f));
  return near <= Math.min(far, Math.max(e, f)) ? near : Infinity;
}

// Non-shading queries can supply a position-only hierarchy for moving skins.
export function rayInstances(objects, indexOf, kernelFactory, lazy = false) {
  const instances = [];
  const limits = [];
  for (const object of objects) {
    const { position, yaw, scale } = object;
    const mesh = indexOf(object);
    if (!mesh.load && !mesh.order.length) continue;
    const axes = rotation(object.instance?.spin, yaw);
    const { nodes } = mesh;
    const bounds = [...position, ...position];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const a = axes[3 * j + i] * scale;
      bounds[i] += a * nodes[a >= 0 ? j : j + 3];
      bounds[i + 3] += a * nodes[a >= 0 ? j + 3 : j];
    }
    limits.push(...bounds);
    instances.push({ id: object.id, position, scale, axes, mesh,
      translated: !object.instance?.spin && yaw === 0 && scale === 1 });
  }
  const scene = tree(limits, lazy ? 1 : leafSize);
  // Depth-first traversal keeps one pending sibling per tree level.
  const outer = new Uint32Array(50), inner = new Uint32Array(50);
  const outerDistance = new Float64Array(50), innerDistance = new Float64Array(50);

  function local(begin, end, x, y, z, dx, dy, dz, near, far, hit) {
    for (let i = begin; i < end; i++) {
      const item = instances[scene.order[i]];
      const m = item.axes, p = item.position, inv = 1 / item.scale;
      const u = x - p[0], v = y - p[1], w = z - p[2];
      const distance = item.translated ?
        visit(item.mesh, item, u, v, w, dx, dy, dz, near, far, hit) :
        visit(item.mesh, item,
          (m[0] * u + m[1] * v + m[2] * w) * inv,
          (m[3] * u + m[4] * v + m[5] * w) * inv,
          (m[6] * u + m[7] * v + m[8] * w) * inv,
          (m[0] * dx + m[1] * dy + m[2] * dz) * inv,
          (m[3] * dx + m[4] * dy + m[5] * dz) * inv,
          (m[6] * dx + m[7] * dy + m[8] * dz) * inv, near, far, hit);
      if (!hit && distance < far) return distance;
      far = distance;
    }
    return far;
  }

  function visit(index, instance, x, y, z, dx, dy, dz, near, far, hit) {
    const stack = instance ? inner : outer, distances = instance ? innerDistance : outerDistance;
    const ix = dx ? 1 / dx : 1e300, iy = dy ? 1 / dy : 1e300, iz = dz ? 1 / dz : 1e300;
    if (entry(index.nodes, 0, x, y, z, ix, iy, iz, near, far) >= far) return far;
    if (lazy && index.load) index = instance.mesh = index.load();
    const { nodes, order, data } = index;
    let size = 1;
    stack[0] = 0;
    distances[0] = near;
    while (size) {
      const node = stack[--size];
      if (distances[size] >= far) continue;
      if (lazy && nodes[node + 7] === 0) index.expand(node);
      const a = nodes[node + 6], b = nodes[node + 7];
      if (b > 0) {
        const left = entry(nodes, a, x, y, z, ix, iy, iz, near, far);
        const right = entry(nodes, b, x, y, z, ix, iy, iz, near, far);
        if (left < far && right < far) {
          stack[size] = left < right ? b : a;
          distances[size++] = Math.max(left, right);
        }
        if (left < far || right < far) {
          stack[size] = left < right ? a : b;
          distances[size++] = Math.min(left, right);
        }
        continue;
      }
      if (!instance) {
        const distance = local(a, a - b, x, y, z, dx, dy, dz, near, far, hit);
        if (!hit && distance < far) return distance;
        far = distance;
        continue;
      }
      if (lazy && index.fill && !index.parts[a]) index.fill(node, a);
      for (let i = a; i < a - b; i++) {
        // Two-sided Möller–Trumbore. A tiny barycentric allowance keeps
        // adjacent triangles joined along shared edges after rotation.
        const triangle = order[i], at = 9 * triangle;
        const ax = data[at + 3], ay = data[at + 4], az = data[at + 5];
        const bx = data[at + 6], by = data[at + 7], bz = data[at + 8];
        const px = dy * bz - dz * by, py = dz * bx - dx * bz, pz = dx * by - dy * bx;
        const det = ax * px + ay * py + az * pz;
        if (det === 0) continue;
        const tx = x - data[at], ty = y - data[at + 1], tz = z - data[at + 2];
        const inverse = 1 / det;
        const u = (tx * px + ty * py + tz * pz) * inverse;
        if (u < -1e-10 || u > 1.0000000001) continue;
        const qx = ty * az - tz * ay, qy = tz * ax - tx * az, qz = tx * ay - ty * ax;
        const v = (dx * qx + dy * qy + dz * qz) * inverse;
        if (v < -1e-10 || u + v > 1.0000000001) continue;
        const distance = (bx * qx + by * qy + bz * qz) * inverse;
        if (!(distance >= near && distance < far)) continue;
        if (!hit) return distance;
        far = distance;
        hit.triangle = triangle;
        hit.instance = instance;
        hit.u = u;
        hit.v = v;
        hit.front = det > 0;
      }
    }
    return far;
  }

  // A missing hit record is an occlusion query, allowed to stop at the first
  // blocker. A miss leaves the record untouched and returns the upper bound.
  function cast(origin, direction, near, far, hit) {
    if (!instances.length) return far;
    // A single leaf has no ordering to do. Each local tree already
    // rejects rays outside its root box.
    if (scene.nodes[7] < 0) {
      return local(0, instances.length, origin[0], origin[1], origin[2], direction[0], direction[1], direction[2], near, far, hit);
    }
    return visit(scene, null, origin[0], origin[1], origin[2], direction[0], direction[1], direction[2], near, far, hit);
  }
  const kernel = kernelFactory?.(scene, instances);
  return { cast: kernel || cast, instances, accelerated: Boolean(kernel) };
}

// Camera and picking queries need triangle positions but no shaded vertices.
// Bind a hierarchy once per rest mesh, skin unique points, then refit bounds
// bottom up. A new pose never mutates a hierarchy still used by another query.

// A shape moves a point in bind space. The rest hierarchy, fan indices
// and skin weights survive even a large move across a joint boundary.
// Corners sharing a position can differ in any of the displacement fields.
function bind(mesh, faces, details, shaped = false) {
  const { nodes, order, parts: materials, polygons, corners } = rayGeometry(mesh, faces);
  const surface = details && { parts: materials, polygons, corners };
  const points = [], weights = [], indices = new Uint32Array(order.length * 3), parts = [];
  const unique = new Map();
  let cursor = 0;
  for (const part of mesh) {
    const shapes = shaped && part.shapes;
    const first = points.length;
    const offsets = shapes && new Map(shapes.map(s => [s.name, []]));
    if (shaped) unique.clear();
    for (const [face, polygon] of faces(part).entries()) {
      const corners = polygon.points.map((point, corner) => {
        const links = part.bind?.[face][corner];
        let key = point.join(',') + '/' + (links?.join(',') ?? '');
        if (shapes) for (const shape of shapes) key += '/' + shape.moves[face][corner].join(',');
        if (!unique.has(key)) {
          unique.set(key, points.length);
          points.push(point);
          weights.push(links);
          if (shapes) for (const shape of shapes) offsets.get(shape.name).push(shape.moves[face][corner]);
        }
        return unique.get(key);
      });
      for (let i = 1; i + 1 < corners.length; i++) {
        indices[cursor++] = corners[0];
        indices[cursor++] = corners[i];
        indices[cursor++] = corners[i + 1];
      }
    }
    if (shapes) parts.push({ first, end: points.length, offsets });
  }
  return { nodes, order, points, weights, indices, parts, surface };
}

function movedPoints({ points, parts }, amounts) {
  const out = points.slice();
  for (const { first, end, offsets } of parts) {
    const active = [];
    for (const [name, amount] of amounts) if (amount && offsets.has(name)) active.push([offsets.get(name), amount]);
    if (!active.length) continue;
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (let i = first; i < end; i++) {
      const p = out[i] = points[i].slice();
      for (let k = 0; k < active.length; k++) {
        const change = active[k][0][i - first], weight = active[k][1];
        for (let axis = 0; axis < 3; axis++) p[axis] += change[axis] * weight;
      }
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis], p[axis]);
        high[axis] = Math.max(high[axis], p[axis]);
      }
    }
    // Match solid()'s local coordinates and rounding before skinning.
    // Let the ordinary mesh builder report its own dimension diagnostic.
    for (let axis = 0; axis < 3; axis++) {
      const center = (high[axis] + low[axis]) / 2;
      if (!(high[axis] - low[axis] <= 1000 && Math.abs(center) <= 10000)) return;
      for (let i = first; i < end; i++) out[i][axis] = (out[i][axis] - center) + center;
    }
  }
  return out;
}

function refit(rest, transforms, skinPoint, points = rest.points) {
  const { order, indices, weights } = rest;
  const vertices = transforms ? points.map((point, i) => skinPoint(point, weights[i], transforms)) : points;
  const data = new Float64Array(9 * order.length);
  const nodes = rest.nodes.slice();
  // The builder writes every parent before both children.
  for (let node = nodes.length - 8; node >= 0; node -= 8) {
    const left = nodes[node + 6], right = nodes[node + 7];
    if (right >= 0) {
      for (let axis = 0; axis < 3; axis++) {
        nodes[node + axis] = Math.min(nodes[left + axis], nodes[right + axis]);
        nodes[node + axis + 3] = Math.max(nodes[left + axis + 3], nodes[right + axis + 3]);
      }
      continue;
    }
    nodes.fill(Infinity, node, node + 3);
    nodes.fill(-Infinity, node + 3, node + 6);
    for (let i = left; i < left - right; i++) {
      const at = 3 * order[i];
      const a = vertices[indices[at]], b = vertices[indices[at + 1]], c = vertices[indices[at + 2]];
      for (let axis = 0; axis < 3; axis++) {
        const x = a[axis], y = b[axis], z = c[axis];
        data[3 * at + axis] = x;
        data[3 * at + axis + 3] = y - x;
        data[3 * at + axis + 6] = z - x;
        nodes[node + axis] = Math.min(nodes[node + axis], x, y, z);
        nodes[node + axis + 3] = Math.max(nodes[node + axis + 3], x, y, z);
      }
    }
    for (let i = node; i < node + 3; i++) {
      const guard = 1e-11 * (1 + Math.max(Math.abs(nodes[i]), Math.abs(nodes[i + 3])));
      nodes[i] -= guard;
      nodes[i + 3] += guard;
    }
  }
  return { data, nodes, order, ...rest.surface };
}

export function poseIndex(faces, skinPoint, details = false, triangleCount) {
  const meshes = new WeakMap(), binds = new WeakMap(), poses = new WeakMap();
  const targets = new WeakMap();
  function indexOf(object) {
    const { actor, morph } = object;
    if (morph && !morph.rest.some(part => part.mirror)) {
      const pose = actor?.drawPose;
      const geometry = pose?.geometry ?? morph.rest;
      let rest = targets.get(geometry);
      if (!rest) {
        rest = bind(geometry, faces, details, true);
        rest.limit = Math.max(1, Math.min(64, Math.floor(65536 / rest.order.length)));
        rest.poses = new Map();
        targets.set(geometry, rest);
      }
      const id = JSON.stringify(morph.amounts);
      const saved = rest.poses.get(id);
      if (saved && saved.pose === pose) return saved.index;
      const points = movedPoints(rest, morph.amounts);
      if (points) {
        const index = refit(rest, pose?.transforms, skinPoint, points);
        if (rest.poses.size >= rest.limit) rest.poses.delete(rest.poses.keys().next().value);
        rest.poses.set(id, { pose, index });
        return index;
      }
    }
    if (actor && !actor.mirror) {
      const { pose } = actor;
      if (!poses.has(pose)) {
        const { geometry, transforms } = pose;
        if (!binds.has(geometry)) binds.set(geometry, bind(geometry, faces, details));
        poses.set(pose, refit(binds.get(geometry), transforms, skinPoint));
      }
      return poses.get(pose);
    }
    const source = object.instance?.mesh ?? object.mesh;
    if (!meshes.has(source)) {
      const count = triangleCount?.(source);
      meshes.set(source, count ? pickBounds(source, faces, count, triangleCount) : rayGeometry(source, faces));
    }
    return meshes.get(source);
  }
  return objects => rayInstances(objects, indexOf, undefined, Boolean(triangleCount));
}
