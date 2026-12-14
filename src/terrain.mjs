// The first texel sits at (-width/2, -depth/2), the last at (+width/2, +depth/2).
// A texture may drive several landscapes. Decode once, without putting a second copy in a game or a take.
const samples = new WeakMap();
function levels(image) {
  if (image.heights) return image.heights;
  if (!samples.has(image)) {
    const bytes = atob(image.rgba);
    const values = new Float64Array(image.width * image.height);
    for (let i = 0; i < values.length; i++) {
      const at = i * 4;
      values[i] = (2126 * bytes.charCodeAt(at) + 7152 * bytes.charCodeAt(at + 1) + 722 * bytes.charCodeAt(at + 2)) / 2550000;
    }
    samples.set(image, values);
  }
  return samples.get(image);
}

// Evaluate at the vertices, including both ends. Texture bakes use pixel
// centres and sRGB encoding, neither of which belongs in a height sample.
export function fieldGrid(read, columns, rows, width, depth, time) {
  const heights = new Float32Array(columns * rows);
  const normal = [0, 1, 0], position = [0, 0, 0];
  for (let row = 0; row < rows; row++) {
    const v = row / (rows - 1);
    position[2] = (v - 0.5) * depth;
    for (let col = 0; col < columns; col++) {
      const u = col / (columns - 1);
      position[0] = (u - 0.5) * width;
      heights[row * columns + col] = read(u, v, time, position, normal).color[0];
    }
  }
  return { width: columns, height: rows, heights };
}

// Use the same diagonal as the mesh, including on the last row and column. Bilinear interpolation
// would put a foot above or below the visible ground where all four points are not coplanar.
function interpolate(data, stride, a, du, dv) {
  const b = a + stride;
  return du + dv <= 1
    ? data[a] * (1 - du - dv) + data[b] * dv + data[a + 1] * du
    : data[b + 1] * (du + dv - 1) + data[b] * (1 - du) + data[a + 1] * (1 - dv);
}

// The height and normal come from the same triangle. The vertex normals
// used to soften a render aren't contact normals.
function sample(field, x, z, hitDistance) {
  const { image, width, depth, height, origin = center } = field;
  const data = levels(image);
  const across = image.width - 1, along = image.height - 1;
  const s = Math.max(-width / 2, Math.min(width / 2, x - origin[0]));
  const t = Math.max(-depth / 2, Math.min(depth / 2, z - origin[2]));
  const u = (s / width + 0.5) * across;
  const v = (t / depth + 0.5) * along;
  const column = Math.min(across - 1, Math.floor(u));
  const row = Math.min(along - 1, Math.floor(v));
  const du = u - column, dv = v - row;
  const a = row * image.width + column, b = a + image.width;
  const first = du + dv <= 1;
  const y = origin[1] + height * interpolate(data, image.width, a, du, dv);
  if (hitDistance === undefined) return y;
  const gx = (first ? data[a + 1] - data[a] : data[b + 1] - data[b]) * height * across / width;
  const gz = (first ? data[b] - data[a] : data[b + 1] - data[a + 1]) * height * along / depth;
  const inverse = 1 / Math.hypot(gx, 1, gz);
  return { at: { x: origin[0] + s, y, z: origin[2] + t }, distance: hitDistance,
    normalX: -gx * inverse || 0, normalY: inverse, normalZ: -gz * inverse || 0,
    slope: Math.atan(Math.hypot(gx, gz)) * 180 / Math.PI };
}

const center = [0, 0, 0];
export function heightAt(field, x, z) {
  return sample(field, x, z);
}

export function terrainSurface(field, x, z) {
  return sample(field, x, z, 0);
}

// Cache the conservative vertical extent of each patch of cells, including
// its shared boundary vertices. The cache is normalized; independent fields
// may share one texture and even use opposite signs of relief.
const bounds = new WeakMap();
const tile = 4;
function ranges(image, data) {
  let list = bounds.get(image);
  if (list) return list;
  const columns = Math.ceil((image.width - 1) / tile);
  const rows = Math.ceil((image.height - 1) / tile);
  list = new Float64Array(columns * rows * 2);
  let at = 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
    const lastRow = Math.min((j + 1) * tile, image.height - 1);
    const lastCol = Math.min((i + 1) * tile, image.width - 1);
    let low = Infinity, high = -Infinity;
    for (let v = j * tile; v <= lastRow; v++) {
      const start = v * image.width;
      for (let u = i * tile; u <= lastCol; u++) {
        low = Math.min(low, data[start + u]);
        high = Math.max(high, data[start + u]);
      }
    }
    list[at++] = low;
    list[at++] = high;
  }
  bounds.set(image, list);
  return list;
}

// The sign of the vertical scale only changes which endpoint is higher.
function candidates(image, data, u, v, du, dv, y, dy, lo, hi, visit, charge) {
  const table = ranges(image, data);
  const columns = Math.ceil((image.width - 1) / tile);
  const rows = Math.ceil((image.height - 1) / tile);
  const sx = Math.sign(du), sz = Math.sign(dv);
  const index = (a, delta, count) => {
    const entry = (a + delta * lo) / tile;
    return Math.min(count - 1, Math.max(0, delta < 0 ? Math.ceil(entry) - 1 : Math.floor(entry)));
  };
  let i = index(u, du, columns), j = index(v, dv, rows);
  let nextX = du ? ((i + (du > 0 ? 1 : 0)) * tile - u) / du : Infinity;
  let nextZ = dv ? ((j + (dv > 0 ? 1 : 0)) * tile - v) / dv : Infinity;
  const stepX = tile / Math.abs(du), stepZ = tile / Math.abs(dv);
  let from = lo, a = y + dy * from;
  while (i >= 0 && j >= 0 && i < columns && j < rows) {
    charge?.(1);
    const to = Math.min(hi, nextX, nextZ);
    const b = y + dy * to;
    const k = (j * columns + i) * 2;
    if (Math.max(a, b) >= table[k] - 1e-6 && Math.min(a, b) <= table[k + 1] + 1e-6) {
      if (visit(from, to) === false) return;
    }
    if (to === hi) return;
    if (to === nextX) { i += sx; nextX += stepX; }
    if (to === nextZ) { j += sz; nextZ += stepZ; }
    from = to;
    a = b;
  }
}

// Visit only the intervals in which the ground is linear. Vertical,
// horizontal and diagonal triangle edges all lie on integer levels of
// u, v or u+v. The next of three crossings gives the next endpoint.
// A grid corner may advance all three counters. Each is bounded by
// the number of texels, even along a grid line or in the reverse direction.
export function terrainSpans(field, x, z, dx, dz, visit, rayY, rayDy, charge) {
  const { image, width, depth, origin = center } = field;
  const ax = x - origin[0], az = z - origin[2];
  let lo = 0, hi = 1;
  function clip(a, delta, size) {
    if (!delta) return Math.abs(a) <= size / 2;
    const edge = delta > 0 ? -size / 2 : size / 2;
    lo = Math.max(lo, (edge - a) / delta);
    hi = Math.min(hi, (-edge - a) / delta);
    return lo <= hi;
  }
  if (!clip(ax, dx, width) || !clip(az, dz, depth)) return;
  const u = (ax / width + 0.5) * (image.width - 1);
  const v = (az / depth + 0.5) * (image.height - 1);
  const du = dx / width * (image.width - 1);
  const dv = dz / depth * (image.height - 1);
  const data = levels(image);
  const across = image.width - 1, along = image.height - 1;
  const value = t => {
    const s = Math.min(across, Math.max(0, u + du * t));
    const r = Math.min(along, Math.max(0, v + dv * t));
    const col = Math.min(across - 1, Math.floor(s)), row = Math.min(along - 1, Math.floor(r));
    return origin[1] + field.height * interpolate(data, image.width, row * image.width + col, s - col, r - row);
  };
  const stepU = 1 / Math.abs(du), stepV = 1 / Math.abs(dv), stepD = 1 / Math.abs(du + dv);
  const limit = 2 * (image.width + image.height) + 4;
  function walk(start, finish) {
    const grid = (a, delta) => {
      if (!delta) return Infinity;
      const value = a + delta * start;
      return ((delta > 0 ? Math.floor(value) + 1 : Math.ceil(value) - 1) - a) / delta;
    };
    let nextU = grid(u, du), nextV = grid(v, dv), nextD = grid(u + v, du + dv);
    let from = start, a = value(start);
    for (let n = 0; n < limit; n++) {
      const to = Math.max(from, Math.min(finish, nextU, nextV, nextD));
      if (from < to || to === finish) {
        const b = value(to);
        if (visit(from, to, a, b) === false) return false;
        if (to === finish) return;
        a = b;
      }
      if (nextU <= to) nextU += stepU;
      if (nextV <= to) nextV += stepV;
      if (nextD <= to) nextD += stepD;
      from = to;
    }
  }
  if (rayY !== undefined && (Math.abs(du) + Math.abs(dv)) * (hi - lo) > 12) {
    candidates(image, data, u, v, du, dv, (rayY - origin[1]) / field.height, rayDy / field.height, lo, hi, walk, charge);
  } else {
    walk(lo, hi);
  }
}

export function terrainRay(field, from, to, charge) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  // A vertical contact has no grid crossings. This is the common case
  // for feet, tire suspension and placing objects with gravity.
  if (dx === 0 && dz === 0) {
    const origin = field.origin ?? center;
    if (Math.abs(from.x - origin[0]) > field.width / 2 || Math.abs(from.z - origin[2]) > field.depth / 2) return;
    charge?.(1);
    const surface = terrainSurface(field, from.x, from.z);
    if (surface.at.y < Math.min(from.y, to.y) - 1e-9 || surface.at.y > Math.max(from.y, to.y) + 1e-9) return;
    surface.distance = Math.min(Math.abs(surface.at.y - from.y), Math.abs(dy));
    return surface;
  }
  let hit;
  terrainSpans(field, from.x, from.z, dx, dz, (start, end, a, b) => {
    charge?.(1);
    const low = from.y + dy * start - a, high = from.y + dy * end - b;
    // An inclusive two-sided segment. A coplanar run touches at its start.
    let t;
    if (Math.abs(low) <= 1e-9) t = start;
    else if (Math.abs(high) <= 1e-9) t = end;
    else if ((low > 0) === (high > 0)) return;
    else t = start + (end - start) * low / (low - high);
    hit = sample(field, from.x + t * dx, from.z + t * dz, t * Math.hypot(dx, dy, dz));
    return false;
  }, from.y, dy, charge);
  return hit;
}

function terrainVertices({ image, width, depth, height, origin = center }) {
  const data = levels(image);
  const [across, along] = [image.width - 1, image.height - 1];
  // Always sample gradients from the full field, including neighbors on
  // the other side of a patch border. All levels share a single UV layout.
  return function vertex(column, row) {
    const [u, v] = [column / across, row / along];
    const at = row * image.width + column;
    const [left, right] = [column > 0 ? 1 : 0, column < across ? 1 : 0];
    const [above, below] = [row > 0 ? 1 : 0, row < along ? 1 : 0];
    const nx = (data[at - left] - data[at + right]) * height * across / (width * (left + right));
    const nz = (data[at - above * image.width] - data[at + below * image.width]) * height * along / (depth * (above + below));
    const length = Math.hypot(nx, 1, nz);
    return { point: [origin[0] + (u - 0.5) * width, origin[1] + height * data[at], origin[2] + (v - 0.5) * depth], uv: [u, v],
      normal: [nx, 1, nz].map(value => Math.round(value / length * 1e5) / 1e5) };
  };
}

function terrainParts(solid, color) {
  const parts = [];
  let polygons = [], uvs = [], normals = [];
  function flush() {
    parts.push(solid(polygons, { color, uvs, normals }));
    polygons = []; uvs = []; normals = [];
  }
  function face(a, b, c) {
    polygons.push([a.point, b.point, c.point]);
    uvs.push([a.uv, b.uv, c.uv]);
    normals.push([a.normal, b.normal, c.normal]);
    if (polygons.length === 4096) flush();
  }
  function finish() {
    if (polygons.length) flush();
    return parts;
  }
  return { face, finish };
}

export function terrainMesh(field, solid, color, patch) {
  const { image } = field;
  const [across, along] = [image.width - 1, image.height - 1];
  const [leftEdge, topEdge, cellsX, cellsZ, stride] = patch ?? [0, 0, across, along, 1];
  const rightEdge = leftEdge + cellsX, bottomEdge = topEdge + cellsZ;
  const columns = Math.ceil(cellsX / stride);
  const vertex = terrainVertices(field);
  const { face, finish } = terrainParts(solid, color);
  // Retain every boundary vertex. March the two legs of this triangle
  // from the right-angle corner to the diagonal, splitting only along
  // outer edges. Adjacent patches need not know one another's stride.
  function stitch(a, b, c, col, row, vertical, horizontal) {
    const n = Math.abs(vertical), m = Math.abs(horizontal);
    const nextB = i => i === n ? b : vertex(col, row + i * Math.sign(vertical));
    const nextC = j => j === m ? c : vertex(col + j * Math.sign(horizontal), row);
    let i = 1, j = 1;
    let p = nextB(i), q = nextC(j);
    face(a, p, q);
    while (i < n || j < m) {
      if (j === m || i < n && (i + 1) * m <= (j + 1) * n) {
        const next = nextB(++i);
        face(p, next, q);
        p = next;
      } else {
        const next = nextC(++j);
        face(p, next, q);
        q = next;
      }
    }
  }
  const xAt = i => Math.min(rightEdge, leftEdge + stride * i);
  const line = row => Array.from({ length: columns + 1 }, (_, i) => vertex(xAt(i), row));
  let top = line(topEdge);
  for (let z = topEdge; z < bottomEdge; z += stride) {
    const end = Math.min(bottomEdge, z + stride);
    const bottom = line(end);
    for (let i = 0; i < columns; i++) {
      const x = xAt(i), next = xAt(i + 1);
      if (stride > 1 && (!i || z === topEdge)) {
        stitch(top[i], bottom[i], top[i + 1], x, z, i ? 1 : end - z, z === topEdge ? next - x : 1);
      } else face(top[i], bottom[i], top[i + 1]);
      if (stride > 1 && (next === rightEdge || end === bottomEdge)) {
        stitch(bottom[i + 1], top[i + 1], bottom[i], next, end, next === rightEdge ? z - end : -1, end === bottomEdge ? x - next : -1);
      } else face(bottom[i], bottom[i + 1], top[i + 1]);
    }
    top = bottom;
  }
  return finish();
}

// Build a continuous strip in XZ. Bisect turns and limit the miter when
// its inside edge would run back past the middle of an adjacent segment.
// A near hairpin narrows the marking instead of folding its triangles.
function trailEdges(points, width, field, fail) {
  const { image, origin = center } = field;
  const knots = [], sides = [];
  let distance = 0;
  for (const { x, z } of points) {
    if (!(Math.abs(x) <= 10000 && Math.abs(z) <= 10000)) fail('Keep trail points within ±10,000m in X and Z.');
    const last = knots.at(-1);
    if (last) {
      const dx = x - last.x, dz = z - last.z;
      const length = Math.hypot(dx, dz);
      if (length < 1e-7) continue;
      sides.push({ x: -dz / length, z: dx / length, length });
      distance += length;
    }
    knots.push({ x, z, distance });
  }
  if (!sides.length) fail('A trail needs at least two distinct points in X and Z.');
  return knots.map((p, index) => {
    const a = sides[index - 1] ?? sides[0], b = sides[index] ?? a;
    const cosine = a.x * b.x + a.z * b.z;
    if (cosine < -0.99999999) fail('Split a trail at a reversal or round the turn with more points.');
    const turn = Math.abs(a.x * b.z - a.z * b.x);
    const scale = Math.min(width / (2 * (1 + cosine)), turn ? 0.49 * Math.min(a.length, b.length) / turn : Infinity);
    return [0, 1].map(u => {
      const t = (2 * u - 1) * scale;
      const x = p.x + (a.x + b.x) * t, z = p.z + (a.z + b.z) * t;
      return [((x - origin[0]) / field.width + 0.5) * (image.width - 1),
        ((z - origin[2]) / field.depth + 0.5) * (image.height - 1), u, p.distance / distance];
    });
  });
}

// Interpolate the UVs at each cut, not just at the ends of the path.
// Keep points on the plane in both halves without inserting duplicates.
function clipTrail(polygon, plane, sign) {
  if (!polygon.length) return polygon;
  const out = [];
  let a = polygon.at(-1), da = plane(a) * sign;
  for (const b of polygon) {
    const db = plane(b) * sign;
    if (da * db < 0) {
      const t = da / (da - db);
      out.push(a.map((value, i) => value + (b[i] - value) * t));
    }
    if (db >= 0) out.push(b);
    a = b;
    da = db;
  }
  return out;
}

// Sweep along occupied rows before finding cells. A diagonal across a
// 512x512 grid then visits hundreds of cells, not a quarter of a million.
function trailBands(polygon, axis, count, visit) {
  const coords = polygon.map(p => p[axis]);
  const end = Math.min(count, Math.ceil(Math.max(...coords)));
  for (let i = Math.max(0, Math.floor(Math.min(...coords))); i < end; i++) {
    const strip = clipTrail(clipTrail(polygon, p => p[axis] - i, 1), p => p[axis] - (i + 1), -1);
    if (strip.length >= 3) visit(strip, i);
  }
}

// Intersect the strip with both triangles of each touched cell. Sampling
// the path at regular intervals alone would miss narrow crests and saddles.
export function terrainTrail(field, points, width, lift, solid, color, charge, fail) {
  if (points.length < 2 || points.length > 256) fail('A trail needs 2 to 256 points.');
  if (!(width >= 0.001 && width <= 1000)) fail('A trail width must be between 0.001m and 1000m.');
  if (!(lift >= 0 && lift <= 10)) fail('Trail lift must be between 0m and 10m.');
  charge(points.length);
  const edges = trailEdges(points, width, field, fail);
  const { image } = field;
  const { face, finish } = terrainParts(solid, color);
  const vertex = terrainVertices(field), corners = new Map();
  const corner = (x, z) => {
    const key = z * image.width + x;
    if (!corners.has(key)) corners.set(key, vertex(x, z));
    return corners.get(key);
  };
  let faces = 0;
  function emit(polygon, x, z, lower) {
    if (polygon.length < 3) return;
    const a = lower ? corner(x, z) : corner(x + 1, z + 1);
    const b = corner(x + 1, z), c = corner(x, z + 1);
    function surface([s, t, u, v]) {
      const wb = lower ? s - x : z + 1 - t;
      const wc = lower ? t - z : x + 1 - s;
      const wa = 1 - wb - wc;
      const mix = prop => a[prop].map((value, i) => value * wa + b[prop][i] * wb + c[prop][i] * wc);
      const point = mix('point');
      point[1] += lift;
      const normal = mix('normal');
      const length = Math.hypot(...normal);
      return { point, uv: [u, v], normal: normal.map(n => n / length) };
    }
    const first = polygon[0], start = surface(first);
    let last = surface(polygon[1]);
    for (let i = 2; i < polygon.length; i++) {
      const p = polygon[i - 1], q = polygon[i];
      const area = (p[1] - first[1]) * (q[0] - first[0]) - (p[0] - first[0]) * (q[1] - first[1]);
      const next = surface(q);
      if (area > 1e-13) {
        if (++faces > 65536) fail('A trail may cover up to 65,536 triangles. Split a long path or reduce its width.');
        face(start, last, next);
      }
      last = next;
    }
  }
  for (let i = 1; i < edges.length; i++) {
    const [left, right] = edges[i];
    const strip = [...edges[i - 1], right, left];
    trailBands(strip, 1, image.height - 1, (row, z) => {
      charge(1);
      trailBands(row, 0, image.width - 1, (cell, x) => {
        charge(1);
        const diagonal = p => p[0] + p[1] - (x + z + 1);
        emit(clipTrail(cell, diagonal, -1), x, z, true);
        emit(clipTrail(cell, diagonal, 1), x, z, false);
      });
    });
  }
  if (!faces) fail('The trail needs to cover part of the field.');
  return finish();
}
