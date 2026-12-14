// Fit a linearly transformed cosine (Heitz et al., 2016) to Riffglass's
// height-correlated GGX model. This generator needs only Node. The generated
// table is independent of any renderer, vendor fit, training set or image.
import { writeFileSync } from 'node:fs';
import { reflection } from '../src/path-sampling.mjs';

const size = 32;
const samples = 4096;
const normal = [0, 0, 1];
const slope = Math.SQRT2 - 1;

// Deterministic visible-normal sampling. Accumulate the integrated white
// response and the Schlick edge term separately, using the throughput
// divided by the visible-normal PDF. Keep samples above the real horizon.
function distribution(view, alpha) {
  const eye = [Math.sqrt(1 - view * view), 0, view];
  const a2 = alpha * alpha;
  const v = Math.sqrt(a2 + (1 - a2) * view * view);
  const data = new Float64Array(5 * samples);
  let count = 0, energy = 0, edge = 0;
  for (let i = 0; i < samples; i++) {
    const [x, y, z] = reflection(normal, eye, alpha, (i + 0.5) / samples, ((i + 1) * slope) % 1);
    if (z <= 0) continue;
    const l = Math.sqrt(a2 + (1 - a2) * z * z);
    const weight = z * (view + v) / (z * v + view * l);
    const vh = Math.sqrt(Math.max(1e-20, 0.5 * (1 + eye[0] * x + view * z)));
    const nh = Math.min(1, (view + z) / (2 * vh));
    const shape = 1 + (a2 - 1) * nh * nh;
    const invPdfPi = 2 * (view + v) * shape * shape / a2;
    energy += weight;
    edge += weight * (1 - vh) ** 5;
    data[count++] = x;
    data[count++] = z;
    data[count++] = y * y;
    data[count++] = weight;
    data[count++] = invPdfPi;
  }
  energy /= samples;
  edge /= samples;
  for (let i = 3; i < count; i += 5) data[i] /= energy;
  const theta = Math.acos(view);
  // The symmetric triangular discrimination integral is bounded. Using
  // 1 - 2∫fg/(f+g) avoids dividing by a small lobe in the opposite tail.
  function error([lx, lz, tilt, skew]) {
    const sx = Math.exp(lx), sz = 2 * alpha * Math.exp(lz);
    if (Math.max(Math.abs(lx), Math.abs(lz), Math.abs(tilt), Math.abs(skew)) > 9) return 1;
    const phi = theta + 2 * alpha * tilt;
    const c = Math.cos(phi), s = Math.sin(phi);
    const det = sx * sx * sz;
    let same = 0;
    for (let i = 0; i < count; i += 5) {
      const x = data[i], z = data[i + 1];
      const across = sx * (c * x + s * z);
      const out = sx * sz * (-s * x + c * z) + skew * across;
      if (out <= 0) continue;
      const norm = across * across + data[i + 2] + out * out;
      const g = det * out * data[i + 4] / (norm * norm);
      const f = data[i + 3];
      same += g * f / (g + f);
    }
    return 1 - (2 / samples) * same;
  }
  return { error, energy, edge };
}

// Four-dimensional Nelder-Mead search. Use a separate symmetric fit for
// normal incidence, where the view tangent has no defined direction.
function optimize(error, seed, symmetry) {
  const axes = symmetry ? [1] : [0, 1, 2, 3];
  const n = axes.length;
  const at = x => ({ x, loss: error(x) });
  const order = (a, b) => a.loss - b.loss;
  const simplex = [at(seed), ...axes.map(j => at(seed.map((v, i) => i === j ? v + 0.12 : v)))];
  for (let k = 0; k < 170; k++) {
    simplex.sort(order);
    const first = simplex[0], last = simplex[n];
    if (last.loss - first.loss < 1e-11) break;
    const middle = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) for (const j of axes) middle[j] += simplex[i].x[j] / n;
    const candidate = step => at(middle.map((v, i) => v + step * (v - last.x[i])));
    const reflected = candidate(1);
    if (reflected.loss < first.loss) {
      const expand = candidate(2);
      simplex[n] = expand.loss < reflected.loss ? expand : reflected;
    } else if (reflected.loss < simplex[n - 1].loss) {
      simplex[n] = reflected;
    } else {
      const contract = candidate(reflected.loss < last.loss ? 0.5 : -0.5);
      if (contract.loss <= Math.min(last.loss, reflected.loss)) simplex[n] = contract;
      else for (let i = 1; i <= n; i++) simplex[i] = at(simplex[i].x.map((v, j) => (v + first.x[j]) / 2));
    }
  }
  return simplex.sort(order)[0];
}

const fits = [];
for (let y = 0; y < size; y++) {
  const view = Math.max(1e-5, (1 - (y / (size - 1)) ** 2) ** 2);
  let previous;
  for (let x = size - 1; x >= 0; x--) {
    const roughness = 0.045 + 0.955 * x / (size - 1);
    const alpha = roughness * roughness;
    const { error, energy, edge } = distribution(view, alpha);
    const analytic = y === 0 ? [0, -Math.log1p(alpha), 0, 0] :
      [Math.log(Math.hypot(view, alpha * Math.sqrt(1 - view * view))), -Math.log1p(alpha), -alpha * Math.acos(view) / 2, 0];
    const seed = previous && error(previous) < error(analytic) ? previous : analytic;
    let fit = optimize(error, seed, y === 0);
    if (fit.loss > 0.03 && previous && y !== 0) {
      const other = optimize(error, seed === previous ? analytic : previous, false);
      if (other.loss < fit.loss) fit = other;
    }
    previous = fit.x;
    const [lx, lz, tilt, skew] = fit.x;
    fits[y * size + x] = [Math.exp(lx), Math.exp(lz), tilt, skew, energy, edge, fit.loss];
  }
}
// The matrix uses four bounded parameters instead of independent entries.
// Storing the difference from the reflected axis in lobe widths preserves
// sub-degree highlights under bilinear interpolation. A 32-square array
// fits in a single minimum-size WebGL2 uniform block after row alignment.
const table = Buffer.alloc(size * size * 12);
for (const [i, [sx, sz, tilt, skew, energy, edge]] of fits.entries()) {
  const params = [sx / 1.1, sz / 1.25, (tilt + 1.5) / 1.6, skew + 0.125, energy, edge];
  for (const [j, value] of params.entries()) {
    if (!(value >= 0 && value <= 1)) throw new Error(`Unrepresentable fit at ${i} component ${j}`);
    table.writeUInt16LE(Math.round(65535 * value), (i * 6 + j) * 2);
  }
}
const rows = table.toString('base64').match(/.{1,128}/g);
const generated = '// Generated by node scripts/fit-area.mjs. Riffglass GGX, 32 × 32 × 6 UNORM16.\n' +
  'export const panelFit =\n  ' + rows.map(value => "'" + value + "'").join(' +\n  ') + ';\n';
writeFileSync(new URL('../src/panel-fit.mjs', import.meta.url), generated);
const errors = fits.map(row => row[6]).sort((a, b) => a - b);
console.log('GGX fit divergence', { median: errors[512], p95: errors[972], maximum: errors.at(-1) });
