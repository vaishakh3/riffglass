// AssemblyScript. The JavaScript host passes immutable BVH data through
// linear memory. All arithmetic and stored mesh coordinates are binary64.
// One traversal can nest one local mesh traversal. Neither allocates.
const HIT: usize = 4096;
const WORLD: usize = 4160;
const OUTER_STACK: usize = 4608;
const INNER_STACK: usize = 5632;

@inline
function read(p: usize): f64 { return load<f64>(p); }

// Choose the near and far planes once per ray according to the sign of
// its reciprocal direction. The choices are invariant across all boxes.
@inline
function entry(node: usize, x: f64, y: f64, z: f64, ix: f64, iy: f64, iz: f64,
    tx: usize, ty: usize, tz: usize, near: f64, far: f64): f64 {
  const a = (read(node + tx) - x) * ix;
  const b = (read(node + 24 - tx) - x) * ix;
  near = near > a ? near : a;
  far = far < b ? far : b;
  if (near > far) return Infinity;
  const c = (read(node + 8 + ty) - y) * iy;
  const d = (read(node + 32 - ty) - y) * iy;
  near = near > c ? near : c;
  far = far < d ? far : d;
  if (near > far) return Infinity;
  const e = (read(node + 16 + tz) - z) * iz;
  const f = (read(node + 40 - tz) - z) * iz;
  near = near > e ? near : e;
  far = far < f ? far : f;
  return near <= far ? near : Infinity;
}

function local(start: i32, end: i32, x: f64, y: f64, z: f64, dx: f64, dy: f64, dz: f64, near: f64, far: f64, record: bool): f64 {
  const order = load<usize>(WORLD + 108);
  const instances = load<usize>(WORLD + 112);
  for (let i = start; i < end; i++) {
    const index = load<usize>(order + i * 4);
    const item = instances + index * 128;
    const u = x - read(item), v = y - read(item + 8), w = z - read(item + 16);
    const inv = read(item + 24);
    const distance = load<i32>(item + 116) != 0 ?
      visit(item, u, v, w, dx, dy, dz, near, far, record) :
      visit(item,
        (u * read(item + 32) + v * read(item + 40) + w * read(item + 48)) * inv,
        (u * read(item + 56) + v * read(item + 64) + w * read(item + 72)) * inv,
        (u * read(item + 80) + v * read(item + 88) + w * read(item + 96)) * inv,
        (dx * read(item + 32) + dy * read(item + 40) + dz * read(item + 48)) * inv,
        (dx * read(item + 56) + dy * read(item + 64) + dz * read(item + 72)) * inv,
        (dx * read(item + 80) + dy * read(item + 88) + dz * read(item + 96)) * inv, near, far, record);
    if (distance < far) {
      if (!record) return distance;
      store<u32>(HIT, index);
      far = distance;
    }
  }
  return far;
}

function visit(item: usize, x: f64, y: f64, z: f64, dx: f64, dy: f64, dz: f64, near: f64, far: f64, record: bool): f64 {
  const nodes = load<usize>(item + 104);
  const order = load<usize>(item + 108);
  const data = load<usize>(item + 112);
  const stack = item == WORLD ? OUTER_STACK : INNER_STACK;
  const ix = dx == 0.0 ? 1e300 : 1.0 / dx;
  const iy = dy == 0.0 ? 1e300 : 1.0 / dy;
  const iz = dz == 0.0 ? 1e300 : 1.0 / dz;
  const tx: usize = ix < 0.0 ? 24 : 0, ty: usize = iy < 0.0 ? 24 : 0, tz: usize = iz < 0.0 ? 24 : 0;
  if (entry(nodes, x, y, z, ix, iy, iz, tx, ty, tz, near, far) >= far) return far;
  let top = stack, node = nodes;
  while (true) {
    const a = i32(read(node + 48)), b = i32(read(node + 56));
    if (b > 0) {
      const l = nodes + a * 8, r = nodes + b * 8;
      const left = entry(l, x, y, z, ix, iy, iz, tx, ty, tz, near, far);
      const right = entry(r, x, y, z, ix, iy, iz, tx, ty, tz, near, far);
      if (left < far && right < far) {
        store<usize>(top, left < right ? r : l);
        store<f64>(top + 8, left < right ? right : left);
        top += 16;
      }
      if (left < far || right < far) {
        node = left < right ? l : r;
        continue;
      }
    } else if (item == WORLD) {
      const distance = local(a, a - b, x, y, z, dx, dy, dz, near, far, record);
      if (!record && distance < far) return distance;
      far = distance;
    } else {
      for (let i = a; i < a - b; i++) {
        const triangle = load<u32>(order + i * 4);
        const at = data + triangle * 72;
        const ax = read(at + 24), ay = read(at + 32), az = read(at + 40);
        const bx = read(at + 48), by = read(at + 56), bz = read(at + 64);
        const px = dy * bz - dz * by, py = dz * bx - dx * bz, pz = dx * by - dy * bx;
        const det = ax * px + ay * py + az * pz;
        if (det == 0.0) continue;
        const ux = x - read(at), uy = y - read(at + 8), uz = z - read(at + 16);
        const inverse = 1.0 / det;
        const u = (ux * px + uy * py + uz * pz) * inverse;
        if (u < -1e-10 || u > 1.0000000001) continue;
        const qx = uy * az - uz * ay, qy = uz * ax - ux * az, qz = ux * ay - uy * ax;
        const v = (dx * qx + dy * qy + dz * qz) * inverse;
        if (v < -1e-10 || u + v > 1.0000000001) continue;
        const distance = (bx * qx + by * qy + bz * qz) * inverse;
        if (!(distance >= near && distance < far)) continue;
        if (!record) return distance;
        far = distance;
        store<u32>(HIT + 4, triangle);
        store<i32>(HIT + 8, det > 0.0 ? 1 : 0);
        store<f64>(HIT + 16, u);
        store<f64>(HIT + 24, v);
      }
    }
    // A closer triangle may have pruned several deferred siblings.
    do {
      if (top == stack) return far;
      top -= 16;
    } while (read(top + 8) >= far);
    node = load<usize>(top);
  }
  return far;
}

export function cast(x: f64, y: f64, z: f64, dx: f64, dy: f64, dz: f64, near: f64, far: f64, record: bool): f64 {
  const nodes = load<usize>(WORLD + 104);
  const count = i32(read(nodes + 56));
  if (count < 0) return local(0, -count, x, y, z, dx, dy, dz, near, far, record);
  return visit(WORLD, x, y, z, dx, dy, dz, near, far, record);
}
