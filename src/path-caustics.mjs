// Light tracing for focused sunlight. Shoot only into the projected area of
// transmitting geometry. Camera paths still find the sky and area emitters.
import { areaVector, trianglePoint } from './ray-scene.mjs';
import { along, dot, hash32, length, scale } from './path-sampling.mjs';
import { attenuate, crossGlass } from './path-glass.mjs';
import { materialAt } from './path-materials.mjs';

// Reconstruct irradiance on the receiver itself. Each surface has six
// projections. Choose the largest face of its normal's unit cube and
// account for the projected area. A bilinear splat and gather both sum to
// one. The lattice is world fixed, so it never follows the camera.
function receiverGrid(paths, pitch) {
  // A photon touches at most four sites. Collision checks use all four
  // coordinates. Far apart or stacked surfaces cannot share a bucket's flux.
  const capacity = paths * 4 + 1;
  const heads = new Uint32Array(2 ** Math.ceil(Math.log2(paths * 2)));
  const next = new Uint32Array(capacity);
  const sites = new Int32Array(capacity * 4);
  const values = new Float32Array(capacity * 3);
  const keys = new WeakMap();
  let count = 0, parts = 0;
  function apply(instance, part, point, normal, flux, write) {
    let set = keys.get(instance);
    let key = set?.get(part);
    if (!key) {
      if (!write) return;
      if (!set) keys.set(instance, set = new WeakMap());
      set.set(part, key = ++parts);
    }
    let d = Math.abs(normal[0]) > Math.abs(normal[1]) ? 0 : 1;
    if (Math.abs(normal[2]) > Math.abs(normal[d])) d = 2;
    const u = (d + 1) % 3, v = (d + 2) % 3;
    const plane = key * 6 + 2 * d + Number(normal[d] < 0);
    const x = point[u] / pitch, y = point[v] / pitch, z = point[d] / pitch;
    if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > 2e9) return;
    const left = Math.floor(x), low = Math.floor(y);
    for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) {
      const a = left + dx, b = low + dy;
      const weight = (1 - Math.abs(a - x)) * (1 - Math.abs(b - y));
      if (!weight) continue;
      const h = Math.round(z + ((x - a) * normal[u] + (y - b) * normal[v]) / normal[d] + 1e-8);
      const hash = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(h, 83492791) ^ Math.imul(plane, 0x9e3779b9);
      const slot = hash32(hash) & (heads.length - 1);
      let site = heads[slot];
      while (site && (sites[4 * site] !== a || sites[4 * site + 1] !== b ||
        sites[4 * site + 2] !== h || sites[4 * site + 3] !== plane)) site = next[site];
      if (write) {
        if (!site) {
          site = ++count;
          next[site] = heads[slot];
          heads[slot] = site;
          sites[4 * site] = a;
          sites[4 * site + 1] = b;
          sites[4 * site + 2] = h;
          sites[4 * site + 3] = plane;
        }
        const share = weight * Math.abs(normal[d]) / (pitch * pitch);
        for (let c = 0; c < 3; c++) values[site * 3 + c] += flux[c] * share;
      } else if (site) {
        for (let c = 0; c < 3; c++) flux[c] += weight * values[site * 3 + c];
      }
    }
  }
  const gathered = [0, 0, 0];
  return {
    deposit(hit, point, surface, flux) {
      apply(hit.instance, hit.instance.mesh.parts[hit.triangle], point, surface.geometric, flux, true);
    },
    add(result, throughput, hit, point, s) {
      if (s.metal === 1 || !keys.has(hit.instance)) return;
      gathered.fill(0);
      apply(hit.instance, hit.instance.mesh.parts[hit.triangle], point, s.geometric, gathered, false);
      if (!gathered[0] && !gathered[1] && !gathered[2]) return;
      // Incident flux already includes the surface cosine. The sun's
      // irradiance factor pi cancels the Lambertian factor 1/pi.
      let gain = 1 - s.metal;
      if (s.alpha) gain *= (1 - s.f0) * (1 - (1 - s.view) ** 5) * (21 / 20);
      if (s.coat) gain *= 1 - s.coat * (0.04 + 0.96 * (1 - s.coatView) ** 5);
      for (let c = 0; c < 3; c++) result[c] += throughput[c] * gathered[c] * gain * s.albedo[c];
    },
  };
}

const unit = 1 / 4294967296;
const fract = x => x - Math.floor(x);

// A stratified area coordinate lets us walk the sorted triangles once,
// and two independent dimensions of a shifted R2 sequence sample the face.
// A ray shot toward the sun rejects samples occluded by an earlier layer.
export function caustics({ light, tracing }, { instances, cast }, tools, margin, disk) {
  const { photons, radius, seed } = tracing;
  if (!photons || !light.sunStrength) return;
  const sun = light.toSun;
  function projected(instance, triangle) {
    const part = instance.mesh.parts[triangle], glass = part.material?.glass;
    if (!glass || part.noShadow) return 0;
    const vector = areaVector(instance, triangle);
    const area = dot(vector, sun);
    const bound = disk ? length(vector) * disk.edge : 0;
    return glass.thickness ? Math.max(0, area + bound) : Math.abs(area) + bound;
  }
  let total = 0;
  for (const instance of instances) for (let i = 0; i < instance.mesh.parts.length; i++) total += projected(instance, i);
  if (!(total > 0)) return;
  const grid = receiverGrid(photons, radius);
  const incoming = scale(sun, -1);
  const energy = scale(tools.shader.rays.sun, total / photons);
  const x = hash32(seed ^ 545) * unit, y = hash32(seed ^ 780) * unit;
  let path = 0, area = 0, key = 0;
  const extra = lane => (hash32(key ^ Math.imul(lane, 0xd1b54a35)) + 0.5) * unit;
  const sequence = { extra, band: () => ({ channel: (path + seed) % 3, gain: 3 }) };
  const hit = {};
  let lane;
  function nextHit(p, direction, direct = false) {
    const step = margin(p);
    let near = step;
    for (;;) {
      const dist = cast(p, direction, near, Infinity, hit);
      if (!Number.isFinite(dist)) return Infinity;
      const part = hit.instance.mesh.parts[hit.triangle];
      if (!(direct && part.noShadow) && (!part.opacity || extra(lane++) < part.opacity)) return dist;
      near = dist + step;
    }
  }
  function trace(instance, triangle, bound) {
    const a = Math.sqrt(fract(x + 0.7548776662466927 * (path + 0.5)));
    const b = fract(y + 0.5698402909980532 * (path + 0.5));
    const u = a * (1 - b), v = a * b;
    let p = trianglePoint(instance, triangle, u, v);
    lane = 1;
    const source = disk ? disk.sample(extra(lane++), extra(lane++)) : sun;
    const facing = dot(areaVector(instance, triangle), source);
    if (facing <= 0 && instance.mesh.parts[triangle].material.glass.thickness) return;
    if (nextHit(p, source, true) !== Infinity) return;
    const opacity = instance.mesh.parts[triangle].opacity;
    if (opacity && extra(lane++) >= opacity) return;
    let direction = disk ? scale(source, -1) : incoming;
    const state = { crossings: 0, media: [] };
    // The proposal covers all projected areas anywhere on the disk.
    // Correct its density with this ray's actual projected area.
    const incident = tools.shader.rays.water ? tools.shader.rays.water.sunlight(energy, p) : energy;
    const flux = disk ? scale(incident, disk.gain * Math.abs(facing) / bound) : incident.slice();
    Object.assign(hit, { instance, triangle, u, v, front: facing > 0 });
    for (;;) {
      const s = materialAt(hit, scale(direction, -1), tools);
      if (!s.glass || extra(lane++) >= s.glass.amount * (1 - s.metal)) {
        if (state.crossings && !s.dark && s.metal < 1) {
          if (s.alpha) for (let c = 0; c < 3; c++) flux[c] *= 1 - (1 - s.view) ** 5;
          grid.deposit(hit, p, s, flux);
        }
        return;
      }
      if (state.crossings >= 16) return;
      direction = crossGlass(state, s, hit.front, direction, flux, sequence, 3, false);
      const distance = nextHit(p, direction);
      if (distance === Infinity) return;
      if (state.media.length) attenuate(flux, state.media.at(-1), distance, tools);
      p = along(p, direction, distance);
    }
  }
  for (const instance of instances) for (let i = 0; i < instance.mesh.parts.length; i++) {
    const size = projected(instance, i);
    if (!size) continue;
    area += size;
    while (path < photons && (path + 0.5) * total < area * photons) {
      key = hash32(seed ^ hash32(path));
      trace(instance, i, size);
      path++;
    }
  }
  return grid;
}
