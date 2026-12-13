import { emission, power } from './path-materials.mjs';
import { dot, length, luminance, scale, unitVector } from './path-sampling.mjs';
import { areaVector, trianglePoint } from './ray-scene.mjs';

const tau = 2 * Math.PI;
const skies = new WeakMap();
const black = [0, 0, 0];

function search(cumulative, value) {
  let a = 0, b = cumulative.length - 1;
  while (a < b) {
    const middle = (a + b) >>> 1;
    if (cumulative[middle] > value) b = middle;
    else a = middle + 1;
  }
  return a;
}

// Multiple importance sampling, one light sample and one BSDF sample.
// Both densities are with respect to solid angle at the previous hit.
export function weight(a, b) {
  if (a <= 0) return 0;
  const ratio = b / a;
  return 1 / (1 + ratio * ratio);
}

// Build a distribution proportional to luminance times solid angle. Even
// a completely dark texel can return light near an edge after filtering.
// The small uniform component keeps the density positive there.
function distribution(image, sky) {
  const key = sky.join(',');
  if (skies.get(image)?.key === key) return skies.get(image);
  const { width, height, pixels } = image;
  const edges = Float64Array.from({ length: height + 1 }, (_, i) => Math.cos(Math.PI * i / height));
  const omega = Float64Array.from({ length: height }, (_, i) => tau * (edges[i] - edges[i + 1]) / width);
  const cumulative = new Float64Array(width * height);
  let sum = 0;
  for (let i = 0; i < cumulative.length; i++) {
    const at = i * 4;
    const luminance = 0.2126 * sky[0] * pixels[at] + 0.7152 * sky[1] * pixels[at + 1] + 0.0722 * sky[2] * pixels[at + 2];
    sum += luminance * omega[Math.floor(i / width)];
    cumulative[i] = sum;
  }
  const result = { key, edges, omega, cumulative, sum };
  skies.set(image, result);
  return result;
}

export function environment({ sky, ground, image, skyAt, backgroundLevel }, light) {
  if (!image) {
    const active = luminance(sky) > 0 || (ground && luminance(ground) > 0);
    return {
      active,
      radiance(direction) {
        if (!ground) return sky;
        const w = (1 + direction[1]) * 0.5;
        return [ground[0] * (1 - w) + sky[0] * w, ground[1] * (1 - w) + sky[1] * w, ground[2] * (1 - w) + sky[2] * w];
      },
      density: () => 0,
    };
  }
  const { width, height } = image;
  const { edges, omega, cumulative, sum } = distribution(image, sky);
  const uniform = 1 / 256;
  const probability = (i, y) => sum > 0 ?
    (1 - uniform) * (cumulative[i] - (i ? cumulative[i - 1] : 0)) / (sum * omega[y]) + uniform / (2 * tau) : 0;
  const radiance = d => skyAt([0, 0, 0], d[0], d[1], d[2], 0);
  const shown = (light.image.shownAt ?? light.image.strength) / light.image.strength;
  function density(d) {
    const u = Math.atan2(d[0], -d[2]) / tau + 0.5;
    const v = Math.acos(Math.min(1, Math.max(-1, d[1]))) / Math.PI;
    const y = Math.min(height - 1, Math.floor(v * height));
    return probability(y * width + Math.min(width - 1, Math.floor(u * width)), y);
  }
  return {
    active: sum > 0, density, radiance,
    backdrop(d) {
      return scale(skyAt([0, 0, 0], d[0], d[1], d[2], backgroundLevel), shown);
    },
    sample(choice, u, v) {
      let longitude, cosine;
      if (choice < uniform) {
        longitude = tau * u;
        cosine = 1 - 2 * v;
      } else {
        const i = search(cumulative, sum * (choice - uniform) / (1 - uniform));
        const y = Math.floor(i / width);
        longitude = tau * ((i % width + u) / width - 0.5);
        cosine = edges[y] * (1 - v) + edges[y + 1] * v;
      }
      const radius = Math.sqrt(Math.max(0, 1 - cosine * cosine));
      const direction = [radius * Math.sin(longitude), cosine, -radius * Math.cos(longitude)];
      return { direction, pdf: density(direction), radiance: radiance(direction) };
    },
  };
}

// A luminous mesh is a two-sided area light. Choose a triangle by area and
// emission, then sample its area uniformly. Compute the very same density
// when a path selected by the BSDF happens to land on a light.
export function emitters(instances, tools) {
  const lights = [], cumulative = [];
  let total = 0;
  for (const instance of instances) {
    const { parts } = instance.mesh;
    for (let triangle = 0; triangle < parts.length; triangle++) {
      const part = parts[triangle];
      if (!part.material) continue;
      const intensity = power(part, tools);
      if (!intensity) continue;
      const area = areaVector(instance, triangle);
      const size = length(area);
      if (!size) continue;
      total += size * intensity;
      lights.push({ instance, triangle, normal: scale(area, 1 / size), intensity });
      cumulative.push(total);
    }
  }
  if (!total) return undefined;
  return {
    sample(point, choice, a, b) {
      const { instance, triangle, normal, intensity } = lights[search(cumulative, choice * total)];
      const u = a + b < 1 ? a : 1 - a, v = a + b < 1 ? b : 1 - b;
      const light = trianglePoint(instance, triangle, u, v);
      const delta = [light[0] - point[0], light[1] - point[1], light[2] - point[2]];
      const distance = length(delta), direction = unitVector(delta);
      const cosine = Math.abs(dot(normal, direction));
      if (!(distance > 0 && cosine > 0)) return undefined;
      const part = instance.mesh.parts[triangle];
      const radiance = emission(instance, triangle, u, v, tools);
      return { direction, distance, pdf: intensity * distance * distance / (total * cosine),
        radiance: part.opacity === undefined ? radiance : scale(radiance, part.opacity) };
    },
    hit({ instance, triangle, u, v }, direction, distance, pdf) {
      const intensity = power(instance.mesh.parts[triangle], tools);
      if (!intensity) return black;
      const radiance = emission(instance, triangle, u, v, tools);
      if (!pdf) return radiance;
      const normal = unitVector(areaVector(instance, triangle));
      const cosine = Math.abs(dot(normal, direction));
      if (!cosine) return black;
      return scale(radiance, weight(pdf, intensity * distance * distance / (total * cosine)));
    },
  };
}
