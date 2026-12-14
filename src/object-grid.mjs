// Immutable XZ index for authored scenes. Cell membership depends only
// on the pivot. The bucket entries reference original placements, so all
// their geometry, detail levels and animation clips stay shared.
export function makeObjectGrid(nodes, cellSize, fail) {
  if (!(cellSize >= 1 && cellSize <= 1000)) fail('Choose an object cell size from 1m to 1000m.');
  if (nodes.length > 4096) fail('An object grid holds up to 4,096 objects.');
  const ids = new Set(), cells = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node.mesh || node.parent || node.keys || node.float) {
      fail(`An object grid needs independent objects with fixed pivots. Check "${node.id}".`);
    }
    if (ids.has(node.id)) fail(`Duplicate object grid ID "${node.id}".`);
    ids.add(node.id);
    const [x, , z] = node.pose.position;
    if (!(Math.abs(x) <= 10000 && Math.abs(z) <= 10000)) fail('Keep object grid pivots within ±10,000m in X and Z.');
    // Size >= 1m and the coordinate bound keep keys unique and exact.
    const key = Math.floor(x / cellSize) * 32768 + Math.floor(z / cellSize);
    let bucket = cells.get(key);
    if (!bucket) cells.set(key, bucket = []);
    bucket.push(i);
  }
  return { cells, nodes, cellSize, count: nodes.length };
}

// A disc is just a corridor with coincident endpoints. Query inclusive
// boundaries and restore declaration order after collecting candidates.
export function gridObjects(grid, from, to, radius, charge, fail) {
  if (!(radius >= 0 && radius <= 10000)) fail('An object grid radius must be from 0m to 10,000m.');
  if (![from.x, from.z, to.x, to.z].every(n => Math.abs(n) <= 10000)) {
    fail('Keep object grid queries within ±10,000m in X and Z.');
  }
  const { cells, cellSize, count, nodes } = grid;
  const dx = to.x - from.x, dz = to.z - from.z;
  const length2 = dx * dx + dz * dz, threshold = radius * radius;
  const matches = [];
  function visit(i) {
    const [x, , z] = nodes[i].pose.position;
    const sx = x - from.x, sz = z - from.z;
    const t = length2 ? (sx * dx + sz * dz) / length2 : 0;
    let distance2;
    if (t <= 0) distance2 = sx * sx + sz * sz;
    else if (t >= 1) distance2 = (x - to.x) ** 2 + (z - to.z) ** 2;
    else distance2 = (sx * dz - sz * dx) ** 2 / length2;
    if (distance2 <= threshold) matches.push(i);
  }
  const first = (a, b) => Math.floor(Math.max(-10000, Math.min(a, b) - radius) / cellSize);
  const last = (a, b) => Math.floor(Math.min(10000, Math.max(a, b) + radius) / cellSize);
  const x0 = first(from.x, to.x), x1 = last(from.x, to.x);
  const z0 = first(from.z, to.z), z1 = last(from.z, to.z);
  const area = (x1 - x0 + 1) * (z1 - z0 + 1);
  // A very large query in a sparse map must never enumerate empty space
  // proportional to the dimensions of the entire world.
  if (area >= count) {
    charge(count);
    for (let i = 0; i < count; i++) visit(i);
  } else {
    charge(area);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const bucket = cells.get(x * 32768 + z);
      if (!bucket) continue;
      charge(bucket.length);
      for (const i of bucket) visit(i);
    }
    matches.sort((a, b) => a - b);
  }
  return matches.map(i => nodes[i]);
}
