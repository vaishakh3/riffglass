// Move each point of a subdivided cube onto a sphere, then add the
// appropriate corner of an inset box. The duplicate zero samples connect
// adjacent corners by flat faces and quarter cylinders. Exact normals keep
// broad surfaces flat even next to a very narrow polished edge.
export function roundedBoxGeometry(size, radius, steps) {
  const inset = size.map(length => length / 2 - radius);
  const divisions = 2 * steps + 1;
  const coordinate = i => {
    const k = i <= steps ? i - steps : i - steps - 1;
    return Math.abs(k) === steps ? Math.sign(k) : Math.tan(k * (Math.PI / 4) / steps);
  };
  const polygons = [], normals = [], uvs = [];
  for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const corner = (x, y) => {
      const n = [], center = [];
      n[axis] = sign;
      n[u] = coordinate(x);
      n[v] = coordinate(y);
      center[axis] = sign * inset[axis];
      center[u] = x <= steps ? -inset[u] : inset[u];
      center[v] = y <= steps ? -inset[v] : inset[v];
      const length = Math.hypot(...n);
      const normal = n.map(t => t / length);
      const point = normal.map((t, i) => center[i] + t * radius);
      const uv = [0.5 + sign * point[u] / size[u], 0.5 - point[v] / size[v]];
      return { point, normal, uv };
    };
    const square = Array.from({ length: divisions + 1 }, (_, y) =>
      Array.from({ length: divisions + 1 }, (_, x) => corner(x, y)));
    function triangle(p, q, r) {
      const corners = sign > 0 ? [p, q, r] : [p, r, q];
      polygons.push(corners.map(c => c.point));
      normals.push(corners.map(c => c.normal));
      uvs.push(corners.map(c => c.uv));
    }
    for (let y = 0; y < divisions; y++) for (let x = 0; x < divisions; x++) {
      if ((x === steps && !inset[u]) || (y === steps && !inset[v])) continue;
      const a = square[y][x], b = square[y][x + 1], c = square[y + 1][x + 1], d = square[y + 1][x];
      // Mirror the diagonal in each quarter of the rounded corner.
      if ((x < steps) === (y < steps)) {
        triangle(a, b, d);
        triangle(b, c, d);
      } else {
        triangle(a, b, c);
        triangle(a, c, d);
      }
    }
  }
  return { polygons, normals, uvs };
}
