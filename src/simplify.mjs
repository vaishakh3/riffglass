// Mesh simplification by edge collapse, ordered by quadric error (Garland and Heckbert, 1997).
// Points closer than a micrometre are one vertex. A collapse is refused when it would turn a face over, leave an edge
// with more than two faces, or open a closed surface, so a closed solid stays closed. Everything is ordered by vertex
// number, so the same input always gives the same triangles.

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// A plane's squared-distance form as the ten distinct entries of a symmetric 4×4 matrix.
function planeQuadric([a, b, c], d, weight) {
  return [a * a, a * b, a * c, a * d, b * b, b * c, b * d, c * c, c * d, d * d].map(value => value * weight);
}

function errorAt(q, [x, y, z]) {
  return q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
}

// The point that minimizes a quadric, or nothing when its 3×3 part is close to singular.
function best(q) {
  const [a, b, c, d, e, f, g, h, i] = [q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7], q[8]];
  const det = a * (e * h - f * f) - b * (b * h - f * c) + c * (b * f - e * c);
  const size = Math.abs(a) + Math.abs(e) + Math.abs(h);
  if (Math.abs(det) < 1e-9 * size * size * size || !size) return;
  const [rx, ry, rz] = [-d, -g, -i];
  return [
    (rx * (e * h - f * f) - b * (ry * h - f * rz) + c * (ry * f - e * rz)) / det,
    (a * (ry * h - f * rz) - rx * (b * h - f * c) + c * (b * rz - ry * c)) / det,
    (a * (e * rz - ry * f) - b * (b * rz - ry * c) + rx * (b * f - e * c)) / det,
  ];
}

// Returns the triangles left after collapsing edges until at most `target` faces remain or no edge can go. A collapse
// is also refused when its new point would lie further than `tolerance`, as a root mean square, from the planes of the
// original faces gathered at the two ends.
export function simplify(polygons, target, tolerance = Infinity) {
  const points = [];
  const numbers = new Map();
  const number = point => {
    const key = point.map(value => Math.round(value * 1e6)).join(',');
    if (!numbers.has(key)) {
      numbers.set(key, points.length);
      points.push([...point]);
    }
    return numbers.get(key);
  };
  // faces[f] is three vertex numbers, or undefined once removed.
  const faces = [];
  for (const polygon of polygons) {
    const ids = polygon.map(number);
    for (let index = 1; index + 1 < ids.length; index++) {
      const face = [ids[0], ids[index], ids[index + 1]];
      if (face[0] !== face[1] && face[1] !== face[2] && face[0] !== face[2]) faces.push(face);
    }
  }
  const around = points.map(() => new Set());
  faces.forEach((face, index) => face.forEach(vertex => around[vertex].add(index)));
  const normal = face => cross(sub(points[face[1]], points[face[0]]), sub(points[face[2]], points[face[0]]));

  const quadrics = points.map(() => new Array(10).fill(0));
  // The same planes unweighted, with their number, give a distance in metres.
  const plain = points.map(() => new Array(11).fill(0));
  const add = (vertex, q, weight) => {
    q.forEach((value, index) => {
      quadrics[vertex][index] += value * weight;
      plain[vertex][index] += value;
    });
    plain[vertex][10]++;
  };
  const sharing = (a, b) => [...around[a]].filter(index => around[b].has(index));
  faces.forEach(face => {
    const n = normal(face);
    const area = Math.hypot(...n);
    if (!area) return;
    const unit = n.map(value => value / area);
    const q = planeQuadric(unit, -dot(unit, points[face[0]]), 1);
    face.forEach(vertex => add(vertex, q, area));
    // An edge with one face is a border: a plane through it, square to the face, holds the outline in place.
    face.forEach((from, corner) => {
      const to = face[(corner + 1) % 3];
      if (sharing(from, to).length !== 1) return;
      const along = sub(points[to], points[from]);
      const wall = cross(along, unit);
      const length = Math.hypot(...wall);
      if (!length) return;
      const side = wall.map(value => value / length);
      const border = planeQuadric(side, -dot(side, points[from]), 1);
      add(from, border, dot(along, along) * 10);
      add(to, border, dot(along, along) * 10);
    });
  });

  const version = points.map(() => 0);
  const heap = [];
  const before = (a, b) => a.cost < b.cost || (a.cost === b.cost && (a.from < b.from || (a.from === b.from && a.to < b.to)));
  const push = entry => {
    let at = heap.push(entry) - 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (!before(heap[at], heap[parent])) break;
      [heap[at], heap[parent]] = [heap[parent], heap[at]];
      at = parent;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let at = 0; ;) {
        let least = at;
        for (const child of [2 * at + 1, 2 * at + 2]) if (child < heap.length && before(heap[child], heap[least])) least = child;
        if (least === at) break;
        [heap[at], heap[least]] = [heap[least], heap[at]];
        at = least;
      }
    }
    return top;
  };
  const offer = (a, b) => {
    const [from, to] = a < b ? [a, b] : [b, a];
    const q = quadrics[from].map((value, index) => value + quadrics[to][index]);
    const candidates = [points[from], points[to], points[from].map((value, axis) => (value + points[to][axis]) / 2)];
    const solved = best(q);
    // A solved point far from the edge is the result of a nearly flat system; the edge's own points are safer.
    if (solved && Math.hypot(...sub(solved, candidates[2])) <= Math.hypot(...sub(points[from], points[to]))) candidates.push(solved);
    let cost = Infinity;
    let place;
    for (const candidate of candidates) {
      const value = Math.max(0, errorAt(q, candidate));
      if (value < cost) [cost, place] = [value, candidate];
    }
    const far = plain[from].map((value, index) => value + plain[to][index]);
    if (Math.sqrt(Math.max(0, errorAt(far, place)) / far[10]) > tolerance) return;
    push({ cost, from, to, place, versions: [version[from], version[to]] });
  };
  const neighbors = vertex => {
    const found = new Set();
    for (const index of around[vertex]) for (const other of faces[index]) if (other !== vertex) found.add(other);
    return found;
  };
  for (let vertex = 0; vertex < points.length; vertex++) for (const other of neighbors(vertex)) if (other > vertex) offer(vertex, other);

  let left = faces.length;
  while (left > target && heap.length) {
    const { from, to, place, versions } = pop();
    if (version[from] !== versions[0] || version[to] !== versions[1]) continue;
    const shared = sharing(from, to);
    if (!shared.length || shared.length > 2) continue;
    // The two ends may share only the corners opposite this edge; any other shared neighbor would pinch the surface.
    const near = neighbors(to);
    const common = [...neighbors(from)].filter(vertex => near.has(vertex));
    if (common.length !== shared.length) continue;
    // A border vertex may only slide along the border, so an inner edge between two border vertices stays.
    const onBorder = vertex => [...neighbors(vertex)].some(other => sharing(vertex, other).length === 1);
    if (shared.length === 2 && onBorder(from) && onBorder(to)) continue;
    let turned = false;
    for (const vertex of [from, to]) {
      for (const index of around[vertex]) {
        if (shared.includes(index)) continue;
        const face = faces[index];
        const old = normal(face);
        const moved = face.map(corner => corner === vertex ? place : points[corner]);
        const now = cross(sub(moved[1], moved[0]), sub(moved[2], moved[0]));
        const [oldLength, nowLength] = [Math.hypot(...old), Math.hypot(...now)];
        if (nowLength < 1e-12 || (oldLength > 0 && dot(old, now) < 0.2 * oldLength * nowLength)) turned = true;
      }
    }
    if (turned) continue;
    for (const index of shared) {
      faces[index].forEach(vertex => around[vertex].delete(index));
      faces[index] = undefined;
      left--;
    }
    for (const index of around[to]) {
      faces[index] = faces[index].map(vertex => vertex === to ? from : vertex);
      around[from].add(index);
    }
    around[to].clear();
    points[from] = place;
    quadrics[from] = quadrics[from].map((value, index) => value + quadrics[to][index]);
    plain[from] = plain[from].map((value, index) => value + plain[to][index]);
    version[from]++;
    version[to]++;
    // Only the edges at the kept vertex have a new price.
    for (const other of neighbors(from)) offer(from, other);
  }
  return faces.filter(Boolean).map(face => face.map(vertex => points[vertex]));
}
