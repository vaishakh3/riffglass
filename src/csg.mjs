// Boolean operations on closed solids made of planar convex polygons, by binary space partitioning.
// Points closer than `weld` are one vertex; results are triangles whose edges pair up exactly.
const epsilon = 1e-6;
const weld = 1e-5;
export const booleanFaceLimit = 20_000;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Newell's method gives a stable normal for any planar polygon.
function plane(points) {
  const normal = [0, 0, 0];
  for (let index = 0; index < points.length; index++) {
    const [a, b] = [points[index], points[(index + 1) % points.length]];
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const length = Math.hypot(...normal);
  if (!(length > 1e-12)) return undefined;
  const unit = normal.map(value => value / length);
  return { normal: unit, w: dot(unit, points[0]) };
}
const polygon = (points, shared) => {
  const support = shared ?? plane(points);
  return support && { points, plane: support };
};
const flipped = ({ points, plane: { normal, w } }) =>
  ({ points: points.toReversed(), plane: { normal: normal.map(value => -value), w: -w } });

function split(divider, item, coplanarFront, coplanarBack, front, back) {
  const sides = item.points.map(point => {
    const distance = dot(divider.normal, point) - divider.w;
    return distance < -epsilon ? 2 : distance > epsilon ? 1 : 0;
  });
  const kind = sides.reduce((all, side) => all | side, 0);
  if (kind === 0) (dot(divider.normal, item.plane.normal) > 0 ? coplanarFront : coplanarBack).push(item);
  else if (kind === 1) front.push(item);
  else if (kind === 2) back.push(item);
  else {
    const ahead = [];
    const behind = [];
    for (let index = 0; index < item.points.length; index++) {
      const next = (index + 1) % item.points.length;
      const [a, b] = [item.points[index], item.points[next]];
      if (sides[index] !== 2) ahead.push(a);
      if (sides[index] !== 1) behind.push(a);
      if ((sides[index] | sides[next]) === 3) {
        // Interpolate from the front point so both polygons sharing this edge get the same vertex.
        const [from, to] = sides[index] === 1 ? [a, b] : [b, a];
        const direction = sub(to, from);
        const amount = (divider.w - dot(divider.normal, from)) / dot(divider.normal, direction);
        const point = from.map((value, axis) => value + direction[axis] * amount);
        ahead.push(point);
        behind.push(point);
      }
    }
    if (ahead.length >= 3) front.push({ points: ahead, plane: item.plane });
    if (behind.length >= 3) back.push({ points: behind, plane: item.plane });
  }
}

// Trees are built and walked with explicit stacks: a convex solid makes a tree as deep as its face count.
function build(polygons, root = { plane: undefined, polygons: [], front: undefined, back: undefined }) {
  const work = [[root, polygons]];
  while (work.length) {
    const [node, list] = work.pop();
    if (!list.length) continue;
    node.plane ??= list[0].plane;
    const front = [];
    const back = [];
    for (const item of list) split(node.plane, item, node.polygons, node.polygons, front, back);
    if (front.length) work.push([node.front ??= { plane: undefined, polygons: [], front: undefined, back: undefined }, front]);
    if (back.length) work.push([node.back ??= { plane: undefined, polygons: [], front: undefined, back: undefined }, back]);
  }
  return root;
}
function nodes(root) {
  const found = [];
  const work = [root];
  while (work.length) {
    const node = work.pop();
    found.push(node);
    if (node.front) work.push(node.front);
    if (node.back) work.push(node.back);
  }
  return found;
}
function invert(root) {
  for (const node of nodes(root)) {
    node.polygons = node.polygons.map(flipped);
    if (node.plane) node.plane = { normal: node.plane.normal.map(value => -value), w: -node.plane.w };
    [node.front, node.back] = [node.back, node.front];
  }
}
const all = root => nodes(root).flatMap(node => node.polygons);
// Removes the parts of `polygons` inside the solid described by `root`.
function clipped(root, polygons) {
  const kept = [];
  const work = [[root, polygons]];
  while (work.length) {
    const [node, list] = work.pop();
    if (!node.plane) { kept.push(...list); continue; }
    const front = [];
    const back = [];
    for (const item of list) split(node.plane, item, front, back, front, back);
    if (front.length) node.front ? work.push([node.front, front]) : kept.push(...front);
    if (back.length && node.back) work.push([node.back, back]);
  }
  return kept;
}
function clipTo(root, other) {
  for (const node of nodes(root)) node.polygons = clipped(other, node.polygons);
}

function combine(operation, first, second) {
  const a = build(first);
  const b = build(second);
  if (operation === 'union') {
    clipTo(a, b); clipTo(b, a); invert(b); clipTo(b, a); invert(b);
    return [...all(a), ...all(b)];
  }
  if (operation === 'subtract') {
    invert(a); clipTo(a, b); clipTo(b, a); invert(b); clipTo(b, a); invert(b);
    build(all(b), a); invert(a);
    return all(a);
  }
  invert(a); clipTo(b, a); invert(b); clipTo(a, b); clipTo(b, a);
  build(all(b), a); invert(a);
  return all(a);
}

// Splitting leaves many fragments of one flat face. Neighbours on the same plane are joined
// again wherever the joined outline stays convex, and points left on a straight edge are removed.
function merge(loops, vertices) {
  const groups = new Map();
  for (const item of loops) {
    const { normal } = item;
    const key = [...normal.map(value => Math.round(value * 1e6)), Math.round(dot(normal, vertices[item.loop[0]]) * 1e4)].join(',');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  loops.length = 0;
  for (const group of groups.values()) {
    const { normal } = group[0];
    const turn = (a, b, c) => dot(cross(sub(vertices[b], vertices[a]), sub(vertices[c], vertices[b])), normal);
    // Returns the ring without points on straight runs, or nothing if it is not convex.
    const convex = ring => {
      const kept = ring.filter((at, index) => Math.abs(turn(ring.at(index - 1), at, ring[(index + 1) % ring.length])) > 1e-10);
      if (kept.length < 3 || new Set(kept).size !== kept.length) return undefined;
      return kept.every((at, index) => turn(kept.at(index - 1), at, kept[(index + 1) % kept.length]) > 0) ? kept : undefined;
    };
    const rings = group.map(item => item.loop);
    const owner = new Map();
    const claim = (ring, id) => ring.forEach((at, index) => owner.set(`${at}>${ring[(index + 1) % ring.length]}`, id));
    const release = ring => ring.forEach((at, index) => owner.delete(`${at}>${ring[(index + 1) % ring.length]}`));
    rings.forEach(claim);
    const queue = rings.map((_, id) => id);
    while (queue.length) {
      const id = queue.pop();
      const ring = rings[id];
      if (!ring) continue;
      for (let index = 0; index < ring.length; index++) {
        const [from, to] = [ring[index], ring[(index + 1) % ring.length]];
        const other = owner.get(`${to}>${from}`);
        if (other === undefined || other === id) continue;
        const next = rings[other];
        const start = next.indexOf(from);
        if (next[(start - 1 + next.length) % next.length] !== to) continue;
        // ring: … from [to …]; next: … to from … . Walk ring from `to` round to `from`, then next from after `from` round to before `to`.
        const joined = [];
        for (let step = 1; step < ring.length; step++) joined.push(ring[(index + step) % ring.length]);
        joined.push(from);
        for (let step = 1; step < next.length - 1; step++) joined.push(next[(start + step) % next.length]);
        const result = convex(joined);
        if (!result) continue;
        release(ring);
        release(next);
        rings[other] = undefined;
        rings[id] = result;
        claim(result, id);
        queue.push(id);
        break;
      }
    }
    for (const ring of rings) if (ring) loops.push({ loop: ring, normal });
  }
}

// Welds near-equal points, puts every vertex that lies on another polygon's edge into that edge,
// and cuts each polygon into triangles with area.
function triangles(polygons) {
  const cells = new Map();
  const vertices = [];
  const cell = value => Math.floor(value / weld);
  function vertex(point) {
    const [x, y, z] = point.map(cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const index of cells.get(`${x + dx},${y + dy},${z + dz}`) ?? []) {
        const other = vertices[index];
        if (Math.abs(other[0] - point[0]) <= weld && Math.abs(other[1] - point[1]) <= weld && Math.abs(other[2] - point[2]) <= weld) return index;
      }
    }
    const key = `${x},${y},${z}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(vertices.length);
    return vertices.push(point) - 1;
  }
  const loops = [];
  for (const item of polygons) {
    const loop = [];
    for (const point of item.points) {
      const index = vertex(point);
      if (loop.at(-1) !== index) loop.push(index);
    }
    if (loop.length > 1 && loop[0] === loop.at(-1)) loop.pop();
    if (loop.length >= 3) loops.push({ loop, normal: item.plane.normal });
  }
  merge(loops, vertices);
  const result = [];
  const order = [...new Set(loops.flatMap(item => item.loop))];
  for (const { loop, normal } of loops) {
    const filled = [];
    for (let index = 0; index < loop.length; index++) {
      const [from, to] = [loop[index], loop[(index + 1) % loop.length]];
      const [a, b] = [vertices[from], vertices[to]];
      const direction = sub(b, a);
      const length = Math.hypot(...direction);
      filled.push(from);
      const between = [];
      for (const candidate of order) {
        if (candidate === from || candidate === to) continue;
        const offset = sub(vertices[candidate], a);
        const along = dot(offset, direction) / length;
        if (along <= 0 || along >= length) continue;
        if (Math.hypot(...cross(offset, direction)) / length <= weld) between.push([along, candidate]);
      }
      between.sort((left, right) => left[0] - right[0]);
      for (const [, candidate] of between) filled.push(candidate);
    }
    // Clip corners with area; points along a straight edge wait until a corner reaches them.
    const ring = filled;
    const area = (a, b, c) => dot(cross(sub(vertices[b], vertices[a]), sub(vertices[c], vertices[a])), normal);
    while (ring.length >= 3) {
      let best = -1;
      let most = 1e-12;
      for (let index = 0; index < ring.length; index++) {
        const [before, corner, after] = [ring.at(index - 1), ring[index], ring[(index + 1) % ring.length]];
        const size = area(before, corner, after);
        if (size <= most) continue;
        // A corner whose cut would pass through another vertex has to wait, or that vertex would be left on an edge.
        const tolerance = 1e-12;
        if (ring.some(other => other !== before && other !== corner && other !== after
          && area(before, corner, other) >= -tolerance && area(corner, after, other) >= -tolerance && area(after, before, other) >= -tolerance)) continue;
        most = size;
        best = index;
      }
      if (best < 0) {
        // What is left is a sliver thinner than the weld distance; keep it so every edge stays paired.
        for (let index = 1; index + 1 < ring.length; index++) {
          if (Math.abs(area(ring[0], ring[index], ring[index + 1])) > 1e-18) result.push([ring[0], ring[index], ring[index + 1]].map(at => vertices[at]));
        }
        break;
      }
      result.push([ring.at(best - 1), ring[best], ring[(best + 1) % ring.length]].map(index => vertices[index]));
      ring.splice(best, 1);
    }
  }
  return result;
}

// Each argument is a list of convex planar polygons (arrays of [x, y, z]) forming a closed solid.
export function boolean(operation, first, second) {
  const prepared = list => list.map(points => polygon(points)).filter(Boolean);
  const pieces = combine(operation, prepared(first), prepared(second));
  if (pieces.length > booleanFaceLimit) return { tooMany: true, triangles: [] };
  return { triangles: triangles(pieces) };
}
