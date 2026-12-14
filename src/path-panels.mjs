import { dot, length, scale, unitVector } from './path-sampling.mjs';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const slope = s => s / Math.sqrt(Math.max(0, 1 - s * s));

// Each point on the panel subtends d / r³ steradians per square metre.
// Integrating that density from y0 to y1 and then in x gives this CDF
// (before shifting and normalizing). Its analytic inverse works on both
// sides of the projected centre. It avoids rejection at grazing angles.
function integral(x, d, y0, y1) {
  const base = d * d + x * x;
  return Math.atan2(x * y1, d * Math.sqrt(base + y1 * y1)) -
    Math.atan2(x * y0, d * Math.sqrt(base + y0 * y0));
}

function bounds(a, b, d, w, h) {
  const lo = integral(a - w, d, b - h, b + h);
  return { lo, omega: integral(a + w, d, b - h, b + h) - lo };
}

function coordinate(t, d, y0, y1) {
  const a = y1 / Math.sqrt(d * d + y1 * y1);
  const b = y0 / Math.sqrt(d * d + y0 * y0);
  // sin(t) / s = sqrt(a² + b² - 2ab cos(t)), s = x / sqrt(x² + d²).
  // Half angles keep precision at both ends of a nearly hemispherical panel.
  const norm = a * b >= 0 ? (a - b) ** 2 + 4 * a * b * Math.sin(t / 2) ** 2 :
    (a + b) ** 2 - 4 * a * b * Math.cos(t / 2) ** 2;
  return d * slope(Math.sin(t) / Math.sqrt(norm));
}

export function panelLight({ at, right, up, color, strength, radiance: energy }, tools) {
  const w = length(right), h = length(up);
  const X = scale(right, 1 / w), Y = scale(up, 1 / h);
  const B = unitVector([X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]]);
  const radiance = energy ?? tools.rgba(color).slice(0, 3).map(value => strength * tools.linear[value]);
  const offset = p => [at[0] - p[0], at[1] - p[1], at[2] - p[2]];
  // Extremely small solid angles are more accurate in area coordinates.
  const pdf = (d, distance, omega) => omega > 1e-7 ? 1 / omega : distance ** 3 / (4 * w * h * d);

  function sample(p, u, v) {
    const center = offset(p), d = dot(center, B);
    if (d <= 0) return;
    const a = dot(center, X), b = dot(center, Y);
    const { lo, omega } = bounds(a, b, d, w, h);
    let x, y;
    if (omega > 1e-7) {
      const y0 = b - h, y1 = b + h;
      x = clamp(coordinate(lo + omega * u, d, y0, y1), a - w, a + w);
      const base = d * d + x * x;
      const low = y0 / Math.sqrt(base + y0 * y0);
      const high = y1 / Math.sqrt(base + y1 * y1);
      y = clamp(Math.sqrt(base) * slope(low + v * (high - low)), y0, y1);
    } else {
      x = a + w * (2 * u - 1);
      y = b + h * (2 * v - 1);
    }
    const direction = [
      x * X[0] + y * Y[0] + d * B[0],
      x * X[1] + y * Y[1] + d * B[1],
      x * X[2] + y * Y[2] + d * B[2],
    ];
    const distance = length(direction);
    return { direction: scale(direction, 1 / distance), distance, radiance, pdf: pdf(d, distance, omega) };
  }

  function hit(p, direction, near, far) {
    const cosine = dot(direction, B);
    if (cosine <= 0) return;
    const center = offset(p), d = dot(center, B);
    const distance = d / cosine;
    if (!(distance > near && distance < far)) return;
    const a = dot(center, X), b = dot(center, Y);
    if (Math.abs(distance * dot(direction, X) - a) > w || Math.abs(distance * dot(direction, Y) - b) > h) return;
    return { radiance, distance, pdf: pdf(d, distance, bounds(a, b, d, w, h).omega) };
  }
  return { hit, sample };
}
