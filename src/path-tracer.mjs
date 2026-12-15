// Offline, deterministic light transport for Riffglass scene and take clips.
// The index and material tables hold immutable rest meshes weakly. Camera,
// world placements, light sources and sample accumulators belong to a frame.
import { caustics } from './path-caustics.mjs';
import { rayScene } from './ray-scene.mjs';
import { along, camera, dot, length, luminance, samples, scale, sunDisk } from './path-sampling.mjs';
import { attenuate, crossGlass, shadowBoundary } from './path-glass.mjs';
import { finish, materialAt, response, scatter } from './path-materials.mjs';
import { panelLight } from './path-panels.mjs';
import { emitters, environment, weight } from './path-lights.mjs';
import { denoise, guideBuffer, record } from './path-filter.mjs';

// Included in the video cache fingerprint and the static playground.
export const pathFiles = ['path-tracer.mjs', 'path-materials.mjs', 'path-sampling.mjs', 'path-glass.mjs', 'path-caustics.mjs', 'path-lights.mjs', 'path-panels.mjs', 'path-filter.mjs', 'ray-scene.mjs', 'ray-wasm.mjs', 'ray-kernel.mjs'];

const geometry = new WeakMap();
const margin = p => 1e-7 + 1e-12 * Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
const black = [0, 0, 0];

function accumulate(result, throughput, source, f, gain) {
  for (let i = 0; i < 3; i++) result[i] += throughput[i] * source[i] * (f ? f[i] : 1) * gain;
}

function integrator(scene, tools, forward, sequence, total) {
  const { light, tracing } = scene;
  const index = rayScene(scene.objects, tools.faces, geometry, tools.accelerate);
  const { cast, instances } = index;
  const panes = instances.some(({ mesh }) => mesh.parts.some(part => part.opacity < 1));
  const selective = instances.some(({ mesh }) => mesh.parts.some(part => part.noShadow));
  const glass = instances.some(({ mesh }) => mesh.parts.some(part => part.material?.glass));
  const { rays } = tools.shader;
  const ambient = environment(rays, light);
  const disk = light.sunStrength > 0 && tracing.sunAngle ? sunDisk(light.toSun, tracing.sunAngle, rays.sun) : undefined;
  const focus = glass && caustics(scene, index, tools, margin, disk);
  const area = emitters(instances, tools);
  // When a tracked panel fades to zero, keep the other panels on their
  // original random dimensions at every bounce. With stochastic opacity,
  // even a dark panel's shadow rays advance the shared coverage sequence.
  const panelStride = light.panels?.length ?? 0;
  const panels = light.panels?.flatMap((p, slot) =>
    p.strength > 0 || panes ? [{ ...panelLight(p, tools), slot }] : []);
  const panelLane = (tracing.bounces + 1) * (tracing.sunAngle ? 6 : 5) + 2;
  const blockers = {}, hit = {};
  let extra;

  // A stochastic cover test lets the same opacity affect camera, indirect
  // and shadow rays without an exponential tree of reflected paths.
  function intersect(origin, direction, near, far, out, directLight = false) {
    if (!panes && !(selective && directLight)) return cast(origin, direction, near, far, out);
    const record = out ?? blockers;
    while (near < far) {
      const distance = cast(origin, direction, near, far, record);
      if (distance >= far) return far;
      const part = record.instance.mesh.parts[record.triangle];
      if (!(directLight && part.noShadow) && (part.opacity === undefined || sequence.extra(extra++) < part.opacity)) return distance;
      near = distance + margin(origin);
    }
    return far;
  }

  // Finite-area lights and the sky are already reachable by sampling a
  // reflected path through glass. Reserve straight-through connections for
  // delta sources, which cannot be found by that estimator.
  function passing(p, direction, near, far, incoming, media) {
    const distance = intersect(p, direction, near, far, blockers, true);
    if (distance === far && !media?.length) return incoming;
    const flux = incoming.slice();
    const stack = media?.slice() ?? [];
    const eye = scale(direction, -1);
    let at = distance, last = 0;
    for (let i = 0; i <= 16; i++) {
      if (stack.length) attenuate(flux, stack.at(-1), at - last, tools);
      if (at === far) return flux;
      if (!blockers.instance.mesh.parts[blockers.triangle].material?.glass) return;
      const s = materialAt(blockers, eye, tools);
      shadowBoundary(s, blockers.front, direction, stack, flux);
      last = at;
      at = intersect(p, direction, last + near, far, blockers, true);
    }
  }

  // In Riffglass one unit of sun or lamp makes a white, normal-facing
  // Lambertian reflector return one unit. Its incident irradiance is pi.
  function direct(result, throughput, s, p, epsilon, direction, radiance, reach, gain, pdf, media) {
    const f = response(s, direction);
    if (!f || !(reach > epsilon)) return;
    const far = reach - epsilon;
    const sunlight = radiance === rays.sun || radiance === disk?.radiance;
    if (glass && (pdf === undefined || sunlight) && !(focus && sunlight)) {
      radiance = passing(p, direction, epsilon, far, radiance, media);
      if (!radiance) return;
    } else if (intersect(p, direction, epsilon, far, undefined, pdf === undefined || sunlight) < far) return;
    if (sunlight && rays.water) radiance = rays.water.sunlight(radiance, p);
    if (pdf !== undefined) gain *= weight(pdf, f[3]) / pdf;
    accumulate(result, throughput, radiance, f, gain);
  }

  const white = [1, 1, 1];
  function transmission(point, direction, reach) {
    const far = reach - 1e-6;
    if (!glass) return +(intersect(point, direction, 1e-6, far, undefined, true) === far);
    const light = passing(point, direction, 1e-6, far, white);
    return light ? luminance(light) : 0;
  }

  function integrate(ray, guide) {
    let { origin, direction } = ray;
    let near = 0.05 / dot(direction, forward);
    let far = 50000 / dot(direction, forward);
    let previousPdf = 0, openness = 1;
    const result = [0, 0, 0], throughput = [1, 1, 1];
    extra = 1;
    let depth = 0, optics;
    for (;;) {
      const distance = intersect(origin, direction, near, far, hit);
      // A studio panel lights the scene without blocking a camera, the sky
      // or another light. A reflected or refracted ray can still find it.
      if (panels && (depth || optics)) for (const panel of panels) {
        const found = panel.hit(origin, direction, near, distance);
        if (!found) continue;
        const medium = optics?.media.at(-1);
        const incoming = medium ? found.radiance.slice() : found.radiance;
        if (medium) attenuate(incoming, medium, found.distance, tools);
        const share = previousPdf ? weight(previousPdf, found.pdf) : 1;
        accumulate(result, throughput, incoming, undefined, share);
      }
      if (distance === far) {
        const solar = disk?.contains(direction);
        if (!depth && !optics) {
          if (!light.image?.shown) return solar ? disk.radiance.slice() : undefined;
          const background = ambient.backdrop(direction);
          if (solar) accumulate(background, throughput, disk.radiance, undefined, 1);
          return background;
        }
        // Direct sun through a dielectric after diffuse scattering was
        // already accounted for by the shadow connection or photon pass.
        if (solar && (previousPdf || !depth)) {
          const share = previousPdf ? weight(previousPdf, disk.pdf) : 1;
          accumulate(result, throughput, disk.radiance, undefined, share);
        }
        if (ambient.active) {
          const share = previousPdf ? weight(previousPdf, ambient.density(direction)) : 1;
          accumulate(result, throughput, ambient.radiance(direction), undefined, share * openness);
        }
        break;
      }
      const medium = optics?.media.at(-1);
      if (medium) attenuate(throughput, medium, distance, tools);
      if (area) accumulate(result, throughput, area.hit(hit, direction, distance, previousPdf), undefined, 1);
      // Even the last vertex connects a BSDF sample to the environment or
      // an emitter. No extra reflected light is evaluated after this test.
      if (depth > tracing.bounces) break;
      const eye = scale(direction, -1);
      let s = materialAt(hit, eye, tools);
      const p = along(origin, direction, distance);
      if (!depth && !optics) {
        guide.depth = distance * dot(direction, forward);
        guide.normal = s.normal;
        guide.albedo = s.albedo;
        guide.object = hit.instance.id;
        if (rays.water || rays.scatter) {
          guide.point = p;
          guide.toward = eye;
          guide.travel = distance;
        }
      }
      const epsilon = margin(p);
      if (s.glass && sequence.extra(-1000 - depth * 32 - (optics?.crossings ?? 0)) < s.glass.amount * (1 - s.metal)) {
        // Index changes are separate from diffuse bounces. A straight pane
        // can pass a direct ray even at a zero indirect-light budget.
        optics ??= { crossings: 0, media: [] };
        if (optics.crossings >= 16) break;
        direction = crossGlass(optics, s, hit.front, direction, throughput, sequence, total);
        origin = p;
        near = epsilon;
        far = Infinity;
        previousPdf = 0;
        openness = 1;
        continue;
      }
      // The glass branch has consumed a fraction of the dielectric.
      // Keep exactly the original metallic energy in the residual branch.
      if (s.glass && s.metal > 0) s = finish({ ...s, metal: s.metal / (1 - (1 - s.metal) * s.glass.amount) });
      if (s.dark) break;
      if (focus) focus.add(result, throughput, hit, p, s);
      const lane = depth * 5 + 2;
      if (disk) {
        const [u, v] = sequence.pair((tracing.bounces + 1) * 5 + 2 + depth);
        direct(result, throughput, s, p, epsilon, disk.sample(u, v), disk.radiance, Infinity, 1, disk.pdf, optics?.media);
      } else if (light.sunStrength > 0) {
        direct(result, throughput, s, p, epsilon, light.toSun, rays.sun, Infinity, Math.PI, undefined, optics?.media);
      }
      for (const lamp of rays.lamps) {
        const share = rays.lampLight(lamp, p);
        if (share > 0) {
          const reach = length([lamp.at[0] - p[0], lamp.at[1] - p[1], lamp.at[2] - p[2]]);
          direct(result, throughput, s, p, epsilon, rays.toLamp, lamp.light, reach, Math.PI * share, undefined, optics?.media);
        }
      }
      if (panels) for (const panel of panels) {
        const [u, v] = sequence.pair(panelLane + depth * panelStride + panel.slot);
        const source = panel.sample(p, u, v);
        if (source) direct(result, throughput, s, p, epsilon, source.direction, source.radiance, source.distance, 1, source.pdf);
      }
      if (!ambient.active && !area && !disk && !panels?.length && depth === tracing.bounces) break;
      const [whichLight, whichSky] = sequence.pair(lane);
      if (area) {
        const [a, b] = sequence.pair(lane + 1);
        const source = area.sample(p, whichLight, a, b);
        if (source?.pdf > 0) direct(result, throughput, s, p, epsilon, source.direction, source.radiance, source.distance, 1, source.pdf);
      }
      if (ambient.active && ambient.sample && s.open) {
        const [a, b] = sequence.pair(lane + 2);
        const source = ambient.sample(whichSky, a, b);
        if (source.pdf > 0) direct(result, throughput, s, p, epsilon, source.direction, source.radiance, Infinity, s.open, source.pdf);
      }
      const [choice, roulette] = sequence.pair(lane + 3);
      const [u, v] = sequence.pair(lane + 4);
      direction = scatter(s, choice, u, v);
      const f = response(s, direction);
      if (!f || !(f[3] > 0)) break;
      previousPdf = f[3];
      openness = s.open;
      for (let channel = 0; channel < 3; channel++) throughput[channel] *= f[channel] / previousPdf;
      if (depth >= 3) {
        const survive = Math.min(0.95, Math.max(throughput[0], throughput[1], throughput[2]));
        if (roulette >= survive) break;
        for (let channel = 0; channel < 3; channel++) throughput[channel] /= survive;
      }
      depth++;
      origin = p;
      near = epsilon;
      far = Infinity;
    }
    return result;
  }
  return { integrate, transmission };
}

const floats = size => new Float32Array(size);
export function pathBuffer(scene, count, allocate = floats) {
  return {
    rgb: allocate(count * 3), coverage: allocate(count),
    guides: scene.tracing.denoise ? guideBuffer(count, allocate, scene.view.lens) : undefined,
    displayFog: scene.light.fog?.space === 'display' ? allocate(count) : undefined,
  };
}

// Build the index once for the frame, then process any disjoint set of
// pixels. Index-based randomness preserves the exact sequence for a tile.
// An exposure can span several poses. Carry sums and the guide statistics
// in the same buffers across shutter slots. Normalise only after the last
// slot so bright lights, glow and the tone curve resolve once per exposure.
export function pathSampler(scene, width, height, tools, { rgb, coverage, guides, displayFog, passes }, slot = 0, slots = 1) {
  const { view, tracing, light } = scene;
  const basis = tools.cameraBasis(view);
  const total = tracing.samples * slots;
  const offset = slot * tracing.samples;
  const sequence = samples({ ...tracing, samples: total, panels: light.panels?.length });
  const primary = camera(view, basis, width, height);
  const { integrate, transmission } = integrator(scene, tools, basis.forward, sequence, total);
  const { haze, fogAmount, water, scatter } = tools.shader.rays;
  const background = scatter && tools.rgba(scene.background).slice(0, 3).map(code => tools.linear[code]);
  const guide = {};
  return function sample(first, last) {
    for (let i = first; i < last; i++) {
      const x = i % width, y = Math.floor(i / width);
      let hits = slot ? coverage[i] : 0;
      for (let k = 0; k < tracing.samples; k++) {
        sequence.begin(i, offset + k);
        guide.depth = 0;
        const ray = primary(x, y, sequence, total === 1);
        const color = integrate(ray, guide) ?? (scatter && background.slice());
        if (!color) continue;
        hits++;
        if (tracing.clamp) {
          const brightest = Math.max(color[0], color[1], color[2]);
          if (brightest > tracing.clamp) for (let c = 0; c < 3; c++) color[c] *= tracing.clamp / brightest;
        }
        if (water && guide.depth) water.sight(color, guide.point, guide.toward, guide.travel);
        if (scatter) scatter(color, ray.origin, ray.direction, guide.depth ? guide.travel : 50_000, undefined, transmission, x, y, offset + k);
        if (haze && guide.depth) {
          const amount = fogAmount(guide.depth);
          if (displayFog) displayFog[i] += amount;
          else if (light.fog.space === 'srgb') {
            for (let c = 0; c < 3; c++) color[c] = tools.toLinear(tools.srgb(color[c]) * (1 - amount) + haze[c] * amount);
          } else for (let c = 0; c < 3; c++) color[c] += (haze[c] - color[c]) * amount;
        }
        for (let c = 0; c < 3; c++) rgb[3 * i + c] += color[c];
        if (guides) record(guides, i, guide, luminance(color), hits);
        if (passes && guide.depth) passes.add(i, guide);
      }
      if (slot + 1 < slots) {
        coverage[i] = hits;
        continue;
      }
      coverage[i] = hits / total;
      if (!hits) continue;
      if (displayFog) displayFog[i] /= hits;
      for (let c = 0; c < 3; c++) rgb[3 * i + c] /= hits;
    }
  };
}

function sequential(scene, width, height, tools) {
  const target = pathBuffer(scene, width * height);
  const poses = scene.shutter ?? [scene];
  for (let i = 0; i < poses.length; i++) {
    const lighting = i ? tools.forScene(poses[i]) : tools;
    pathSampler(poses[i], width, height, lighting, target, i, poses.length)(0, width * height);
  }
  return target;
}

export function traceScene({ width, height, pixels }, scene, tools, render = sequential) {
  const { light } = scene;
  const { rgb: raw, coverage, displayFog, guides } = render(scene, width, height, tools);
  const rgb = guides ? denoise(raw, guides, coverage, width, height) : raw;
  const background = tools.rgba(scene.background).slice(0, 3).map(code => tools.linear[code]);
  const exposure = light.exposure ?? 1;
  const glare = light.bloom && new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i++) {
    rgb[i] *= exposure;
    if (glare) glare[i] = rgb[i] * coverage[Math.floor(i / 3)];
  }
  const spill = glare && tools.bloom(glare, width, height, light.bloom.threshold);
  const fog = displayFog && tools.shader.rays.haze.map(tools.srgb);
  for (let i = 0; i < width * height; i++) {
    const j = 3 * i;
    const added = spill ? scale([spill[j], spill[j + 1], spill[j + 2]], light.bloom.strength) : black;
    const color = tools.shader.tone([rgb[j] + added[0], rgb[j + 1] + added[1], rgb[j + 2] + added[2]]);
    for (let c = 0; c < 3; c++) {
      let lit = color[c];
      if (displayFog) lit = tools.toLinear(tools.srgb(lit) * (1 - displayFog[i]) + fog[c] * displayFog[i]);
      const value = lit * coverage[i] + (background[c] + added[c]) * (1 - coverage[i]);
      pixels[4 * i + c] = Math.round(Math.min(255, Math.max(0, tools.srgb(value))));
    }
    pixels[4 * i + 3] = 255;
  }
}
