// The first texel sits at (-width/2, -depth/2), the last at (+width/2, +depth/2).
// A texture may drive several landscapes. Decode once, without putting a second copy in a game or a take.
const samples = new WeakMap();
function levels(image) {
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

// Use the same diagonal as the mesh, including on the last row and column. Bilinear interpolation
// would put a foot above or below the visible ground where all four points are not coplanar.
export function heightAt({ image, width, depth, height }, x, z) {
  const data = levels(image);
  const [across, along] = [image.width - 1, image.height - 1];
  const u = Math.max(0, Math.min(1, x / width + 0.5)) * across;
  const v = Math.max(0, Math.min(1, z / depth + 0.5)) * along;
  const column = Math.min(across - 1, Math.floor(u));
  const row = Math.min(along - 1, Math.floor(v));
  const [du, dv] = [u - column, v - row];
  const a = row * image.width + column;
  const b = a + image.width;
  return height * (du + dv <= 1
    ? data[a] * (1 - du - dv) + data[b] * dv + data[a + 1] * du
    : data[b + 1] * (du + dv - 1) + data[b] * (1 - du) + data[a + 1] * (1 - dv));
}

export function terrainMesh({ image, width, depth, height }, solid, color) {
  const data = levels(image);
  const [across, along] = [image.width - 1, image.height - 1];
  // Keep two rows. A vertex shared across a part boundary has the same normal on both sides.
  const line = row => Array.from({ length: image.width }, (_, column) => {
    const [u, v] = [column / across, row / along];
    const at = row * image.width + column;
    const [left, right] = [column > 0 ? 1 : 0, column < across ? 1 : 0];
    const [above, below] = [row > 0 ? 1 : 0, row < along ? 1 : 0];
    const nx = (data[at - left] - data[at + right]) * height * across / (width * (left + right));
    const nz = (data[at - above * image.width] - data[at + below * image.width]) * height * along / (depth * (above + below));
    const length = Math.hypot(nx, 1, nz);
    return { point: [(u - 0.5) * width, height * data[at], (v - 0.5) * depth], uv: [u, v],
      normal: [nx, 1, nz].map(value => Math.round(value / length * 1e5) / 1e5) };
  });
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
  let top = line(0);
  for (let row = 1; row <= along; row++) {
    const bottom = line(row);
    for (let x = 0; x < across; x++) {
      face(top[x], bottom[x], top[x + 1]);
      face(bottom[x], bottom[x + 1], top[x + 1]);
    }
    top = bottom;
  }
  if (polygons.length) flush();
  return parts;
}
