// Bakes how much of the surroundings each point of a mesh can see into an image laid out by the mesh's own UVs.
export const bakeFaceLimit = 20_000;
const rays = 64;

// A fixed set of directions around +z, denser near it, so a clear point averages to exactly 1.
const directions = Array.from({ length: rays }, (_, index) => {
  let reversed = 0;
  for (let bits = index, share = 0.5; bits; bits >>= 1, share /= 2) if (bits & 1) reversed += share;
  const radius = Math.sqrt((index + 0.5) / rays);
  const angle = 2 * Math.PI * reversed;
  return [radius * Math.cos(angle), radius * Math.sin(angle), Math.sqrt(1 - radius * radius)];
});

function tree(triangles) {
  const order = triangles.map((_, index) => index);
  const middle = triangles.map(([a, b, c]) => [0, 1, 2].map(axis => (a[axis] + b[axis] + c[axis]) / 3));
  const build = (from, to) => {
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (let at = from; at < to; at++) for (const point of triangles[order[at]]) for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.min(low[axis], point[axis]);
      high[axis] = Math.max(high[axis], point[axis]);
    }
    if (to - from <= 4) return { low, high, from, to };
    const axis = [0, 1, 2].reduce((best, next) => high[next] - low[next] > high[best] - low[best] ? next : best);
    const part = order.slice(from, to).sort((a, b) => middle[a][axis] - middle[b][axis] || a - b);
    for (let at = from; at < to; at++) order[at] = part[at - from];
    const half = (from + to) >> 1;
    return { low, high, near: build(from, half), far: build(half, to) };
  };
  return { root: build(0, triangles.length), order };
}

// Whether anything lies along the ray within `reach`.
function blocked({ root, order }, triangles, origin, direction, reach) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    let enter = 0;
    let leave = reach;
    for (let axis = 0; axis < 3 && enter <= leave; axis++) {
      if (direction[axis] === 0) {
        if (origin[axis] < node.low[axis] || origin[axis] > node.high[axis]) enter = Infinity;
        continue;
      }
      const a = (node.low[axis] - origin[axis]) / direction[axis];
      const b = (node.high[axis] - origin[axis]) / direction[axis];
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (!(enter <= leave)) continue;
    if (node.near) { stack.push(node.near, node.far); continue; }
    for (let at = node.from; at < node.to; at++) {
      const [a, b, c] = triangles[order[at]];
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const p = [direction[1] * e2[2] - direction[2] * e2[1], direction[2] * e2[0] - direction[0] * e2[2], direction[0] * e2[1] - direction[1] * e2[0]];
      const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
      if (Math.abs(det) < 1e-18) continue;
      const s = [origin[0] - a[0], origin[1] - a[1], origin[2] - a[2]];
      const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
      if (u < 0 || u > 1) continue;
      const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
      const v = (direction[0] * q[0] + direction[1] * q[1] + direction[2] * q[2]) / det;
      if (v < 0 || u + v > 1) continue;
      const distance = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
      if (distance > 0 && distance < reach) return true;
    }
  }
  return false;
}

// Raster and material bakes use the same texel centers and thin-face rule.
// Negative entries in seen are unoccupied.
export function coverUvTriangle(uv, size, thin, seen, write) {
  const [[u0, v0], [u1, v1], [u2, v2]] = uv.map(([u, v]) => [u * size, v * size]);
  const area = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
  if (Math.abs(area) < 1e-12) return;
  const columns = [Math.max(0, Math.floor(Math.min(u0, u1, u2) - 0.5)), Math.min(size - 1, Math.ceil(Math.max(u0, u1, u2) - 0.5))];
  const rows = [Math.max(0, Math.floor(Math.min(v0, v1, v2) - 0.5)), Math.min(size - 1, Math.ceil(Math.max(v0, v1, v2) - 0.5))];
  for (let row = rows[0]; row <= rows[1]; row++) for (let column = columns[0]; column <= columns[1]; column++) {
    const [u, v] = [column + 0.5, row + 0.5];
    let b = ((u - u0) * (v2 - v0) - (u2 - u0) * (v - v0)) / area;
    let c = ((u1 - u0) * (v - v0) - (u - u0) * (v1 - v0)) / area;
    let a = 1 - b - c;
    const outside = a < -1e-9 || b < -1e-9 || c < -1e-9;
    if (outside !== thin || thin && seen[row * size + column] >= 0) continue;
    if (thin) {
      [a, b, c] = [Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)];
      const sum = a + b + c;
      [a, b, c] = [a / sum, b / sum, c / sum];
      if (Math.hypot(u0 * a + u1 * b + u2 * c - u, v0 * a + v1 * b + v2 * c - v) > 0.75) continue;
    }
    write(a, b, c, row, column);
  }
}

// `parts` is a list of { polygons, uvs } in the same shape. Returns size × size RGBA bytes: gray 255 where a point
// sees all of its surroundings, darker where the mesh itself is in the way within `reach`.
export function bakeOcclusion(parts, size, reach) {
  const triangles = [];
  const charted = [];
  for (const { polygons, uvs } of parts) polygons.forEach((points, index) => {
    const normal = [0, 0, 0];
    for (let at = 0; at < points.length; at++) {
      const [a, b] = [points[at], points[(at + 1) % points.length]];
      normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
      normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
      normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const length = Math.hypot(...normal);
    for (let at = 1; at + 1 < points.length; at++) {
      triangles.push([points[0], points[at], points[at + 1]]);
      if (length > 1e-12) charted.push({ corners: [points[0], points[at], points[at + 1]], uv: [uvs[index][0], uvs[index][at], uvs[index][at + 1]], normal: normal.map(value => value / length) });
    }
  });
  const index = tree(triangles);
  const low = index.root.low;
  const lift = 1e-4 * Math.max(1e-6, Math.hypot(...index.root.high.map((value, axis) => value - low[axis])));
  const seen = new Float64Array(size * size).fill(-1);
  const direction = [0, 0, 0];
  // Texel centers inside a face come first; then a face too thin to hold a center claims the texels it touches.
  for (const thin of [false, true]) for (const { corners, uv, normal } of charted) {
    // Any two directions square to the normal turn the fixed set to face along it.
    const axis = Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const side = [axis[1] * normal[2] - axis[2] * normal[1], axis[2] * normal[0] - axis[0] * normal[2], axis[0] * normal[1] - axis[1] * normal[0]];
    const sideLength = Math.hypot(...side);
    const right = side.map(value => value / sideLength);
    const up = [normal[1] * right[2] - normal[2] * right[1], normal[2] * right[0] - normal[0] * right[2], normal[0] * right[1] - normal[1] * right[0]];
    coverUvTriangle(uv, size, thin, seen, (a, b, c, row, column) => {
      const origin = [0, 1, 2].map(at => corners[0][at] * a + corners[1][at] * b + corners[2][at] * c + normal[at] * lift);
      // Each texel turns the set by its own angle, which trades the outline of every direction for fine grain.
      const mixed = 0.06711056 * column + 0.00583715 * row;
      const spun = 52.9829189 * (mixed - Math.floor(mixed));
      const angle = 2 * Math.PI * (spun - Math.floor(spun));
      const [cosine, sine] = [Math.cos(angle), Math.sin(angle)];
      let clear = 0;
      for (const [x, y, z] of directions) {
        const [across, along] = [x * cosine - y * sine, x * sine + y * cosine];
        for (let at = 0; at < 3; at++) direction[at] = right[at] * across + up[at] * along + normal[at] * z;
        if (!blocked(index, triangles, origin, direction, reach)) clear++;
      }
      seen[row * size + column] = clear / rays;
    });
  }
  // Texels between regions take the mean of their filled neighbors, so a lookup at a region's edge stays inside it.
  for (let pass = 0; pass < 4; pass++) {
    const before = seen.slice();
    for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
      if (before[row * size + column] >= 0) continue;
      let sum = 0;
      let count = 0;
      for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const [c, r] = [column + x, row + y];
        if (c < 0 || r < 0 || c >= size || r >= size || before[r * size + c] < 0) continue;
        sum += before[r * size + c];
        count++;
      }
      if (count) seen[row * size + column] = sum / count;
    }
  }
  const pixels = new Uint8Array(size * size * 4).fill(255);
  for (let at = 0; at < seen.length; at++) if (seen[at] >= 0) pixels.fill(Math.round(seen[at] * 255), at * 4, at * 4 + 3);
  return pixels;
}

// A lattice value in 0..1 from whole numbers only, so every host makes the same image.
function latticeValue(x, y, seed) {
  let mixed = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x2c1b3c6d);
  mixed = Math.imul(mixed ^ (mixed >>> 12), 0x297a2d39);
  return ((mixed ^ (mixed >>> 15)) >>> 0) / 0xffffffff;
}

// Returns size × size RGBA bytes of a repeating pattern between two colors, each [red, green, blue] in 0..255.
// `count` is cells per side for a checker and noise, bands for stripes, rows for bricks. Every pattern tiles.
// Noise with `layers` above 1 adds finer layers, each with twice the cells and half the weight of the one before.
// The value noise() paints at a place in its image, from 0 to 1, with (u, v) each a share of the image's side:
// bakePattern() below at any place, not only at a pixel.
export function noiseShare(u, v, count, seed = 0, layers = 1, ridged = false) {
  let [sum, weights] = [0, 0];
  [u, v] = [u - Math.floor(u), v - Math.floor(v)];
  for (let layer = 0; layer < layers; layer++) {
    const [cells, weight] = [count << layer, 1 / (1 << layer)];
    const [column, row] = [Math.floor(u * cells), Math.floor(v * cells)];
    const [across, down] = [u * cells - column, v * cells - row];
    const [easeX, easeY] = [across * across * (3 - 2 * across), down * down * (3 - 2 * down)];
    const corner = (dx, dy) => latticeValue((column + dx) % cells, (row + dy) % cells, seed + layer);
    const top = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * easeX;
    const bottom = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * easeX;
    const value = top + (bottom - top) * easeY;
    // Ridged, a layer is how far it stands from its middle: creased valleys where it crosses, as land has.
    sum += (ridged ? Math.abs(2 * value - 1) : value) * weight;
    weights += weight;
  }
  return sum / weights;
}

export function bakePattern(kind, size, count, first, second, seed = 0, layers = 1, ridged = false) {
  const pixels = new Uint8Array(size * size * 4);
  const cell = size / count;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let share;
      if (kind === 'checker') share = (Math.floor(x / cell) + Math.floor(y / cell)) & 1;
      else if (kind === 'stripes') share = Math.floor(y / cell) & 1;
      else if (kind === 'bricks') {
        // A brick is two rows wide; every other row is shifted by half a brick. The joint is an eighth of a row.
        const row = Math.floor(y / cell);
        const along = (x + (row & 1) * cell) % (cell * 2);
        const joint = Math.max(1, cell / 8);
        share = y - row * cell < joint || along < joint ? 1 : 0;
      } else {
        let [sum, weights] = [0, 0];
        for (let layer = 0; layer < layers; layer++) {
          const [cells, weight] = [count << layer, 1 / (1 << layer)];
          const side = size / cells;
          const [column, row] = [Math.floor(x / side), Math.floor(y / side)];
          const [across, down] = [x / side - column, y / side - row];
          const [easeX, easeY] = [across * across * (3 - 2 * across), down * down * (3 - 2 * down)];
          const corner = (dx, dy) => latticeValue((column + dx) % cells, (row + dy) % cells, seed + layer);
          const top = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * easeX;
          const bottom = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * easeX;
          const value = top + (bottom - top) * easeY;
          sum += (ridged ? Math.abs(2 * value - 1) : value) * weight;
          weights += weight;
        }
        share = sum / weights;
      }
      const at = (y * size + x) * 4;
      for (let channel = 0; channel < 3; channel++) pixels[at + channel] = Math.round(first[channel] + (second[channel] - first[channel]) * share);
      pixels[at + 3] = 255;
    }
  }
  return pixels;
}

// A normal map of open water's fine ripples, size × size RGBA bytes, that repeats. Five layers of crossing sine waves,
// each layer twice as fine and half as high as the one before, are each creased where they cross their middle, as
// wind ripples crest; `steep` scales the slopes, which at 1 stand about 6° from level on average.
export function bakeRipples(size, seed = 0, steep = 1) {
  const [layers, waves] = [5, 16];
  const turn = 2 * Math.PI / size;
  const heights = new Float64Array(size * size);
  const field = new Float64Array(size * size);
  let draw = 0;
  const random = () => latticeValue(draw++, 977, seed);
  for (let layer = 0; layer < layers; layer++) {
    field.fill(0);
    for (let wave = 0; wave < waves; wave++) {
      const [length, toward, phase] = [(3 << layer) * (0.7 + 0.7 * random()), 2 * Math.PI * random(), 2 * Math.PI * random()];
      // Whole numbers of waves across the image, so it repeats.
      const [across, down] = [Math.round(length * Math.cos(toward)), Math.round(length * Math.sin(toward))];
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) field[y * size + x] += Math.cos((across * x + down * y) * turn + phase);
    }
    const [even, weight] = [Math.sqrt(waves / 2), 1 / (1 << layer)];
    for (let at = 0; at < field.length; at++) heights[at] += weight * (1 - Math.abs(field[at] / even)) ** 2;
  }
  const lean = (x, y, dx, dy) => (heights[((y + dy + size) % size) * size + (x + dx + size) % size] - heights[((y - dy + size) % size) * size + (x - dx + size) % size]) / 2;
  let spread = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) spread += lean(x, y, 1, 0) ** 2 + lean(x, y, 0, 1) ** 2;
  const scale = 0.11 * steep / Math.sqrt(spread / (2 * size * size));
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [sx, sy] = [-lean(x, y, 1, 0) * scale, -lean(x, y, 0, 1) * scale];
      const long = Math.hypot(sx, sy, 1);
      pixels.set([sx / long, sy / long, 1 / long].map(value => Math.round(value * 127.5 + 127.5)), (y * size + x) * 4);
      pixels[(y * size + x) * 4 + 3] = 255;
    }
  }
  return pixels;
}

// Turns an image's brightness into a normal map of the same size: light stands up, dark lies low, edges wrap.
// `depth` is the height of full white over full black, in texels.
export function bakeRelief(source, width, height, depth) {
  const level = (x, y) => {
    const at = (((y % height) + height) % height * width + ((x % width) + width) % width) * 4;
    return (source[at] * 0.2126 + source[at + 1] * 0.7152 + source[at + 2] * 0.0722) / 255 * depth;
  };
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Image rows run down while v runs up, so the slope down the image is the slope against v.
      const [across, up] = [(level(x - 1, y) - level(x + 1, y)) / 2, (level(x, y + 1) - level(x, y - 1)) / 2];
      const length = Math.hypot(across, up, 1);
      pixels.set([Math.round((across / length * 0.5 + 0.5) * 255), Math.round((up / length * 0.5 + 0.5) * 255), Math.round((1 / length * 0.5 + 0.5) * 255), 255], (y * width + x) * 4);
    }
  }
  return pixels;
}

// Paints an image of heights as land the sun shines on, the way Three.js's terrain example bakes its light: each
// texel takes `shade` where its slope lies along the sun's rays and `light` where it faces them squarely, going on past
// `shade` toward black where it faces away, and is darkened toward low land.
// `depth` is the height of full white over full black, in texels; x runs across the image and z down its rows, as a sheet lies.
export function bakeSunlit(source, width, height, depth, sun, shade, light, low) {
  const level = (x, y) => {
    const at = (Math.min(Math.max(y, 0), height - 1) * width + Math.min(Math.max(x, 0), width - 1)) * 4;
    return (source[at] * 0.2126 + source[at + 1] * 0.7152 + source[at + 2] * 0.0722) / 255;
  };
  const [from, to] = [shade, light].map(color => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16)));
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [across, down] = [(level(x - 2, y) - level(x + 2, y)) / 4 * depth, (level(x, y - 2) - level(x, y + 2)) / 4 * depth];
      const facing = (across * sun[0] + sun[1] + down * sun[2]) / Math.hypot(across, 1, down);
      const dim = 1 - low + low * level(x, y);
      for (let channel = 0; channel < 3; channel++) pixels[(y * width + x) * 4 + channel] = Math.max(0, Math.min(255, Math.round((from[channel] + (to[channel] - from[channel]) * facing) * dim)));
      pixels[(y * width + x) * 4 + 3] = 255;
    }
  }
  return pixels;
}
