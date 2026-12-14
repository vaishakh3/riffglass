// A randomized Hammersley set per pair of dimensions. Each pixel gets a new
// digital shift and rotation. Permuting sample order independently per pair
// breaks correlations between (say) the lens and a soft shadow. Time and
// worker order are deliberately absent from the key.
const unit = 1 / 4294967296;
export function hash32(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}
function reverse(x) {
  x = (x << 16) | (x >>> 16);
  x = ((x & 0x00ff00ff) << 8) | ((x >>> 8) & 0x00ff00ff);
  x = ((x & 0x0f0f0f0f) << 4) | ((x >>> 4) & 0x0f0f0f0f);
  x = ((x & 0x33333333) << 2) | ((x >>> 2) & 0x33333333);
  return ((x & 0x55555555) << 1) | ((x >>> 1) & 0x55555555);
}

export function samples({ seed, samples: count, bounces, sunAngle, panels = 0 }) {
  const pairs = (bounces + 1) * ((sunAngle ? 6 : 5) + panels) + 2;
  const order = new Uint16Array(count * pairs);
  for (let pair = 0; pair < pairs; pair++) {
    const offset = pair * count;
    for (let i = 0; i < count; i++) {
      const j = Math.floor(hash32(seed ^ (offset + i)) * unit * (i + 1));
      order[offset + i] = order[offset + j];
      order[offset + j] = i;
    }
  }
  let key, index;
  return {
    begin(pixel, i) {
      key = hash32(seed ^ hash32(pixel));
      index = i;
    },
    pair(lane) {
      const i = order[lane * count + index];
      const shift = hash32(key + Math.imul(0x9e3779b9, lane * 2));
      const turn = hash32(key + Math.imul(0x9e3779b9, lane * 2 + 1));
      const x = i / count + (shift + 0.5) * unit;
      const y = (((reverse(i) ^ turn) >>> 0) + 0.5) * unit;
      return [x >= 1 ? x - 1 : x, y];
    },
    band() {
      const slot = index % 3;
      return { channel: (slot + key) % 3, gain: count / Math.ceil((count - slot) / 3) };
    },
    // Use a distinct stream for paths that cross a variable number of panes.
    extra(lane) {
      return (hash32(key ^ hash32(Math.imul(lane, 0xd1b54a35) + index)) + 0.5) * unit;
    },
  };
}

const tau = Math.PI * 2;
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const length = a => Math.sqrt(dot(a, a));
export function unitVector(a) {
  const size = length(a);
  if (size > 0) { a[0] /= size; a[1] /= size; a[2] /= size; }
  return a;
}
export const luminance = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const along = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];

export function camera(view, basis, width, height) {
  const { eye, lens } = view;
  const { right, up, forward } = basis;
  const perspective = view.mode === 'perspective';
  const step = (perspective ? 2 * Math.tan(view.size * Math.PI / 360) : view.size) / height;
  return (x, y, sequence, single) => {
    const jitter = single ? [0.5, 0.5] : sequence.pair(0);
    let across = (x + jitter[0] - width / 2) * step - (view.shift?.[0] ?? 0);
    let high = (height / 2 - y - jitter[1]) * step - (view.shift?.[1] ?? 0);
    if (!perspective) return { origin: along(along(eye, right, across), up, high), direction: forward };
    let origin = eye;
    if (lens) {
      const [u, v] = sequence.pair(1);
      const radius = 0.5 * lens.aperture * Math.sqrt(u);
      let dx, dy;
      if (!lens.blades) {
        dx = radius * Math.cos(tau * v);
        dy = radius * Math.sin(tau * v);
      } else {
        const sector = v * lens.blades, blade = Math.floor(sector);
        const a = blade * tau / lens.blades, b = (blade + 1) * tau / lens.blades, t = sector - blade;
        dx = radius * ((1 - t) * Math.cos(a) + t * Math.cos(b));
        dy = radius * ((1 - t) * Math.sin(a) + t * Math.sin(b));
      }
      origin = along(along(eye, right, dx), up, dy);
      across -= dx / lens.focus;
      high -= dy / lens.focus;
    }
    return { origin, direction: unitVector(along(along(forward, right, across), up, high)) };
  };
}

// Orthonormal basis without a singularity at the poles (Duff et al., 2017).
function basis(n) {
  const sign = n[2] >= 0 ? 1 : -1;
  const a = -1 / (sign + n[2]);
  const b = n[0] * n[1] * a;
  return [[1 + sign * n[0] * n[0] * a, sign * b, -sign * n[0]], [b, sign + n[1] * n[1] * a, -n[1]]];
}
// A uniformly bright angular disk. Keep incident power on a surface
// facing the center unchanged: mean cosine over a cap is (1 + cos r)/2.
export function sunDisk(axis, diameter, sun) {
  const [x, y] = basis(axis);
  const half = diameter * Math.PI / 360;
  const rim = Math.cos(half), edge = Math.sin(half);
  const pdf = 1 / (tau * (1 - rim));
  const gain = 2 / (1 + rim);
  return {
    pdf, gain, edge, radiance: scale(sun, Math.PI * pdf * gain),
    contains: direction => dot(axis, direction) >= rim,
    sample(u, v) {
      const c = 1 - u * (1 - rim), radius = Math.sqrt(Math.max(0, 1 - c * c));
      return along(along(scale(axis, c), x, radius * Math.cos(tau * v)), y, radius * Math.sin(tau * v));
    },
  };
}

export function cosine(n, u, v) {
  const [x, y] = basis(n);
  const radius = Math.sqrt(u);
  return along(along(scale(n, Math.sqrt(1 - u)), x, radius * Math.cos(tau * v)), y, radius * Math.sin(tau * v));
}

// Sample the GGX distribution of *visible* normals (Heitz, 2018). Stretch the
// eye to a hemisphere, sample its projected disk, then undo the stretch.
export function visibleNormal(n, eye, alpha, u, v, grain) {
  const [x, y] = grain ? [grain.x, grain.y] : basis(n);
  const ax = grain?.ax ?? alpha, ay = grain?.ay ?? alpha;
  const h = unitVector([ax * dot(x, eye), ay * dot(y, eye), Math.max(0, dot(n, eye))]);
  const r = Math.sqrt(h[0] * h[0] + h[1] * h[1]);
  const tx = r > 0 ? -h[1] / r : 1, ty = r > 0 ? h[0] / r : 0;
  const a = Math.sqrt(u) * Math.cos(tau * v);
  const s = 0.5 + 0.5 * h[2];
  const b = (1 - s) * Math.sqrt(Math.max(0, 1 - a * a)) + s * Math.sqrt(u) * Math.sin(tau * v);
  const c = Math.sqrt(Math.max(0, 1 - a * a - b * b));
  const mx = ax * (a * tx - b * h[2] * ty + c * h[0]);
  const my = ay * (a * ty + b * h[2] * tx + c * h[1]);
  const mz = Math.max(0, b * r + c * h[2]);
  return unitVector(along(along(scale(n, mz), x, mx), y, my));
}

export function reflection(n, eye, alpha, u, v, grain) {
  const m = visibleNormal(n, eye, alpha, u, v, grain);
  return along(scale(eye, -1), m, 2 * dot(eye, m));
}
