// The guides live only for the current frame. No history is read, including
// across cuts, so a seek and a sequential render see the same neighbourhood.
export function guideBuffer(count, allocate, lens = false) {
  return {
    normal: allocate(count * 3), albedo: allocate(count * 3),
    inverseDepth: allocate(count), mean: allocate(count), variance: allocate(count),
    ...(lens && { depthVariance: allocate(count), directionVariance: allocate(count) }),
  };
}

export function record(g, i, sample, brightness, n) {
  const change = brightness - g.mean[i];
  g.mean[i] += change / n;
  // Welford's update for the variance of the mean, as opposed to that
  // of a single path. The first path cannot supply a variance estimate.
  if (n > 1) g.variance[i] = (g.variance[i] * (n - 2) + change * (brightness - g.mean[i]) / (n - 1)) / n;
  const inv = sample.depth ? 1 / sample.depth : 0;
  const delta = inv - g.inverseDepth[i];
  g.inverseDepth[i] += delta / n;
  if (g.depthVariance && n > 1) {
    g.depthVariance[i] = (g.depthVariance[i] * (n - 2) + delta * (inv - g.inverseDepth[i]) / (n - 1)) / n;
  }
  for (let c = 0; c < 3; c++) {
    const j = i * 3 + c;
    g.normal[j] += ((inv ? sample.normal[c] : 0) - g.normal[j]) / n;
    g.albedo[j] += ((inv ? sample.albedo[c] : 0) - g.albedo[j]) / n;
  }
  if (g.directionVariance && n > 1) {
    const j = 3 * i;
    const squared = g.normal[j] ** 2 + g.normal[j + 1] ** 2 + g.normal[j + 2] ** 2;
    g.directionVariance[i] = Math.max(0, 1 - squared) / (n - 1);
  }
}

function distance(a, i, j) {
  const x = a[i] - a[j], y = a[i + 1] - a[j + 1], z = a[i + 2] - a[j + 2];
  return x * x + y * y + z * z;
}
const brightness = (a, i) => 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];

// At a wide aperture a pixel alternates between different surfaces.
// Don't interpret the sampling error of its mean normal and inverse
// depth as fine detail. On a single plane both variances approach zero.
function orientation(g, i, j, factor) {
  const variance = g.directionVariance ? g.directionVariance[i] + g.directionVariance[j] : 0;
  return factor * distance(g.normal, 3 * i, 3 * j) / (1 + 3 * factor * variance);
}

// Edge-aware à trous filtering. Keep silhouettes, normal discontinuities,
// material boundaries and bright specular details out of adjacent pixels.
export function denoise(src, g, coverage, width, height) {
  // With few paths a pixel can miss the light by chance and estimate
  // zero variance. Borrow a noise floor from a 3x3 neighbourhood of
  // similar surfaces. Averaging deviations limits the reach of outliers.
  const local = new Float32Array(coverage.length);
  for (let i = 0; i < coverage.length; i++) {
    if (!coverage[i]) continue;
    const x = i % width;
    let total = 0, deviations = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const j = i + dy * width + dx;
      if (x + dx < 0 || x + dx >= width || j < 0 || j >= coverage.length || !coverage[j]) continue;
      const spatial = (dx ? 1 : 2) * (dy ? 1 : 2);
      const weight = spatial * Math.exp(-orientation(g, i, j, 16) - 12 * distance(g.albedo, 3 * i, 3 * j));
      total += weight;
      deviations += weight * Math.sqrt(Math.max(0, g.variance[j]));
    }
    local[i] = (deviations / total) ** 2;
  }
  let dst = new Float32Array(src.length);
  for (const step of [1, 2, 4]) {
    for (let i = 0; i < coverage.length; i++) {
      if (!coverage[i]) continue;
      const x = i % width, y = Math.floor(i / width);
      const a = i * 3, depth = g.inverseDepth[i];
      const center = brightness(src, a);
      let total = 4, r = 4 * src[a], green = 4 * src[a + 1], b = 4 * src[a + 2];
      for (let dy = -step; dy <= step; dy += step) {
        if (y + dy < 0 || y + dy >= height) continue;
        for (let dx = -step; dx <= step; dx += step) {
          if ((!dx && !dy) || x + dx < 0 || x + dx >= width) continue;
          const j = i + dx + width * dy;
          if (!coverage[j]) continue;
          const d = j * 3, depthScale = Math.max(depth, g.inverseDepth[j], 1e-6);
          const depthChange = (depth - g.inverseDepth[j]) / depthScale;
          // Mixing two depths through the lens also changes mean albedo.
          // Keep the paint gate at full strength on in-focus surfaces.
          const varianceZ = g.depthVariance ? Math.max(0, g.depthVariance[i] + g.depthVariance[j]) / (depthScale * depthScale) : 0;
          const separation = orientation(g, i, j, 48) + 22 * distance(g.albedo, a, d) / (1 + 1400 * varianceZ)
            + 1200 * depthChange * depthChange / (step + 4800 * varianceZ)
            + 8 * Math.abs(coverage[j] - coverage[i]);
          if (separation > 14) continue;
          const delta = center - brightness(src, d);
          const variance = 1e-6 + (3 * g.variance[i] + 2 * g.variance[j] + 4 * local[i] + 2 * local[j]) / step;
          const weight = Math.exp(-separation - delta * delta / variance) * (dx && dy ? 1 : 2);
          r += src[d] * weight;
          green += src[d + 1] * weight;
          b += src[d + 2] * weight;
          total += weight;
        }
      }
      dst[a] = r / total;
      dst[a + 1] = green / total;
      dst[a + 2] = b / total;
    }
    [src, dst] = [dst, src];
  }
  return src;
}
