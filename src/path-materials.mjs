import { createAnisotropy } from './anisotropy.mjs';
import { thinFilm } from './thin-film.mjs';
import { areaVector, rotate, trianglePoint } from './ray-scene.mjs';
import { cosine, dot, luminance, reflection, scale, unitVector } from './path-sampling.mjs';

const brushing = createAnisotropy();
const black = [0, 0, 0];
const colors = new WeakMap();
const tangentFrames = new WeakMap();
const fifth = x => x * x * x * x * x;

function base(part, tools) {
  if (!colors.has(part)) {
    const albedo = tools.rgba(part.color).slice(0, 3).map(code => tools.linear[code]);
    const glow = part.material ? tools.emitted(part.material) : black;
    colors.set(part, { albedo, glow });
  }
  return colors.get(part);
}
// A procedural emitter may be dark at the center or vary over time. Give
// it a positive sampling weight. Both MIS paths use the same density.
export const power = (part, tools) => (part.fields?.out[5] >= 0 ? 1 : luminance(base(part, tools).glow)) * (part.opacity ?? 1);

function interpolate(values, corner, u, v, channel) {
  return values[0][channel] * (1 - u - v) + values[corner][channel] * u + values[corner + 1][channel] * v;
}
function sample(texel, name, part, face, corner, u, v, tools) {
  const layout = face.channels?.[name] ?? face.uvs;
  tools.sample(texel, part[name], interpolate(layout, corner, u, v, 0), interpolate(layout, corner, u, v, 1), part, name);
}
function mapColor(color, name, part, face, corner, u, v, tools) {
  const texel = [0, 0, 0];
  sample(texel, name, part, face, corner, u, v, tools);
  return [color[0] * tools.toLinear(texel[0]), color[1] * tools.toLinear(texel[1]), color[2] * tools.toLinear(texel[2])];
}

function fieldAt(instance, triangle, u, v, tools, normal, facing) {
  const { parts, polygons, corners } = instance.mesh;
  const { uvs } = polygons[triangle];
  const corner = corners[triangle];
  return tools.fields.forPart(parts[triangle])(
    interpolate(uvs, corner, u, v, 0), interpolate(uvs, corner, u, v, 1),
    tools.fieldTime, trianglePoint(instance, triangle, u, v), normal, facing);
}

// Read the actual emission at the sampled point. The area distribution may
// overestimate a dim texel, but the estimator uses this value, not the bound.
export function emission(instance, triangle, u, v, tools) {
  const { mesh } = instance;
  const part = mesh.parts[triangle];
  const glow = part.fields?.out[5] >= 0 ? fieldAt(instance, triangle, u, v, tools).emission : base(part, tools).glow;
  const { uvs } = mesh.polygons[triangle];
  if (!part.glowMap || !uvs) return glow;
  const corner = mesh.corners[triangle];
  return mapColor(glow, 'glowMap', part, mesh.polygons[triangle], corner, u, v, tools);
}

export function materialAt({ instance, triangle, u, v, front }, eye, tools) {
  const { mesh, axes } = instance;
  const part = mesh.parts[triangle], face = mesh.polygons[triangle], corner = mesh.corners[triangle];
  const { normals, uvs } = face;
  const area = areaVector(instance, triangle);
  const geometric = unitVector(front ? area : scale(area, -1));
  const local = normals ? unitVector([
    interpolate(normals, corner, u, v, 0), interpolate(normals, corner, u, v, 1), interpolate(normals, corner, u, v, 2),
  ]) : face.normal;
  const orient = vector => {
    const sign = front ? 1 : -1;
    const result = rotate(axes, sign * vector[0], sign * vector[1], sign * vector[2]);
    // Keep the component along the surface when a smooth or mapped
    // normal grazes the view. Snapping to the face normal here makes a
    // turning highlight jump. Both half-spaces contain the visible face,
    // so the second projection preserves the first one's positive dot.
    const facing = dot(result, geometric);
    if (facing > 1e-6 && dot(result, eye) > 1e-6) return result;
    if (facing < 1e-6) {
      for (let i = 0; i < 3; i++) result[i] += (1e-6 - facing) * geometric[i];
    }
    const view = dot(result, eye);
    if (view < 1e-6) {
      for (let i = 0; i < 3; i++) result[i] += (1e-6 - view) * eye[i];
    }
    return dot(result, result) > 1e-12 ? unitVector(result) : geometric;
  };
  const coatNormal = orient(local);
  let normal = coatNormal;
  let albedo = base(part, tools).albedo;
  if (face.colors) albedo = albedo.map((value, c) => value * interpolate(face.colors, corner, u, v, c));
  const surface = part.material;
  let metal = surface?.metallic ?? 0;
  let roughness = surface?.roughness ?? 1;
  if (part.fields) {
    const sample = fieldAt(instance, triangle, u, v, tools, coatNormal, dot(coatNormal, eye));
    albedo = albedo.map((value, i) => value * sample.color[i]);
    metal = sample.metallic ?? metal;
    roughness = sample.roughness ?? roughness;
  }
  let open = 1;
  if (uvs) {
    if (part.texture) albedo = mapColor(albedo, 'texture', part, face, corner, u, v, tools);
    const texel = [0, 0, 0];
    if (part.surfaceMap) {
      sample(texel, 'surfaceMap', part, face, corner, u, v, tools);
      roughness *= texel[1] / 255;
      metal *= texel[2] / 255;
    }
    if (part.shadeMap) {
      sample(texel, 'shadeMap', part, face, corner, u, v, tools);
      open = texel[0] / 255;
    }
    if (part.normalMap && part.normalScale > 0) {
      const layout = face.channels?.normalMap ?? uvs;
      if (!tangentFrames.has(face)) tangentFrames.set(face, tools.reliefFrame(face.points, layout, part));
      const frame = tangentFrames.get(face);
      if (frame) {
        const changed = local.slice();
        const tangent = face.tangents && [0, 1, 2, 3].map(i => interpolate(face.tangents, corner, u, v, i));
        tools.relief(changed, frame, interpolate(layout, corner, u, v, 0), interpolate(layout, corner, u, v, 1), part, tangent);
        normal = orient(changed);
      }
    }
  }
  const alpha = surface ? Math.max(roughness, 0.045) ** 2 : 0;
  let grain;
  if (surface?.anisotropy && face.tangents) {
    const t = [0, 1, 2, 3].map(i => interpolate(face.tangents, corner, u, v, i));
    grain = brushing.frame(normal, [...rotate(axes, t[0], t[1], t[2]), t[3]], surface.anisotropy, alpha);
  }
  return finish({ eye, albedo, normal, coatNormal, geometric, open, metal, grain, alpha,
    iridescence: surface?.iridescence, glass: surface?.glass, glassAlpha: roughness * roughness,
    coat: surface?.clearcoat ?? 0, coatAlpha: Math.max(surface?.clearcoatRoughness ?? 0.1, 0.045) ** 2 });
}

// Trace the actual half-vector angle on each path. Diffuse light must
// pass the film in both directions. The reciprocal weights stay in
// [0,1] even when converting the spectral integral to out-of-gamut RGB.
function coatedReflection({ albedo, metal, iridescence: layer }, f0, mu) {
  const paint = metal < 1 ? thinFilm.evaluate([f0, f0, f0], mu, layer) : undefined;
  const conductor = metal ? thinFilm.evaluate(albedo, mu, layer) : undefined;
  const edge = fifth(1 - Math.min(1, Math.max(0, mu)));
  const mirror = albedo.map((color, i) => {
    const value = (1 - metal) * (paint?.[i] ?? 0) + metal * (conductor?.[i] ?? 0);
    const base = f0 + metal * (color - f0);
    const bare = base + (1 - base) * edge;
    return bare + (Math.min(value, 1) - bare) * layer.amount;
  });
  return { mirror, paint };
}

// Use the same lobe probabilities for both sampling and evaluation. Weight
// by view Fresnel so that a glancing view spends more rays on reflections.
export function finish(surface) {
  const { normal, eye, alpha, albedo, metal, coat, coatNormal } = surface;
  const view = Math.max(1e-7, dot(normal, eye));
  const coatView = Math.max(1e-7, dot(coatNormal, eye));
  const brightness = luminance(albedo);
  const f0 = surface.glass ? ((surface.glass.ior - 1) / (surface.glass.ior + 1)) ** 2 : 0.04;
  const base = f0 * (1 - metal) + metal * brightness;
  const returnAtView = surface.iridescence && coatedReflection(surface, f0, view);
  const specular = returnAtView ? Math.max(1e-5, luminance(returnAtView.mirror))
    : alpha ? base + (1 - base) * fifth(1 - view) : 0;
  const diffuse = brightness * (1 - metal) * (alpha ? 1 - f0 : 1);
  const film = coat * (0.04 + 0.96 * fifth(1 - coatView));
  const total = (diffuse + specular) * (1 - film) + film;
  const coatChance = total ? film / total : 0;
  const specChance = total ? specular * (1 - film) / total : 0;
  return { ...surface, f0, view, coatView, coatChance, specChance, returnAtView, dark: total <= 0 };
}

export function scatter(s, choice, u, v) {
  if (choice < s.coatChance) return reflection(s.coatNormal, s.eye, s.coatAlpha, u, v);
  if (choice < s.coatChance + s.specChance) return reflection(s.normal, s.eye, s.alpha, u, v, s.grain);
  return cosine(s.normal, u, v);
}

// D times height-correlated Smith masking, including the outgoing cosine,
// and the corresponding solid-angle PDF for a visible-normal sample.
function ggx(alpha, half, view, light) {
  if (light <= 0) return [0, 0];
  const a2 = alpha * alpha;
  const h = Math.min(1, Math.max(0, half));
  const shape = 1 + (a2 - 1) * h * h;
  const d = a2 / (Math.PI * shape * shape);
  const v = Math.sqrt(a2 + (1 - a2) * view * view);
  const l = Math.sqrt(a2 + (1 - a2) * light * light);
  return [d * light / (2 * (light * v + view * l)), d / (2 * (view + v))];
}

// Return f(wi,wo) * cos(theta_i) and the mixture density per steradian.
export function response(s, incoming) {
  if (dot(s.geometric, incoming) <= 0) return undefined;
  const n = s.normal;
  const cosine = Math.max(0, dot(n, incoming));
  const matte = cosine / Math.PI;
  if (!s.alpha) return cosine ? [...scale(s.albedo, matte), matte] : undefined;
  const eye = s.eye;
  const half = unitVector([eye[0] + incoming[0], eye[1] + incoming[1], eye[2] + incoming[2]]);
  const edge = fifth(1 - Math.min(1, Math.max(0, dot(eye, half))));
  const fresnel = 0.04 + 0.96 * edge;
  const [spec, density] = s.grain ? brushing.lobe(s.grain, n, eye, incoming, half, s.view, cosine)
    : ggx(s.alpha, dot(n, half), s.view, cosine);
  const shine = s.grain ? spec * cosine : spec;
  let film = 0, passed = 1;
  let pdf = matte * Math.max(0, 1 - s.specChance - s.coatChance) + density * s.specChance;
  if (s.coat) {
    const [light, coatDensity] = ggx(s.coatAlpha, dot(s.coatNormal, half), s.coatView, dot(s.coatNormal, incoming));
    film = light * s.coat * fresnel;
    // The substrate must get through the varnish in both directions.
    // A view-only weight breaks reciprocity, a half-vector weight can
    // create energy at grazing angles in a white furnace.
    passed -= s.coat * (0.04 + 0.96 * fifth(1 - Math.min(s.coatView, Math.max(0, dot(s.coatNormal, incoming)))));
    pdf += s.coatChance * coatDensity;
  }
  if (!(pdf > 0)) return undefined;
  // Normalize the transmitted Lambertian lobe by the hemispherical
  // average of 1 - Schlick, whose cosine-weighted fifth power is 1/21.
  const diffuse = (1 - s.f0) * (1 - fifth(1 - s.view)) * (1 - fifth(1 - cosine)) * (21 / 20);
  if (s.iridescence) {
    const { mirror } = coatedReflection(s, s.f0, dot(eye, half));
    const { amount } = s.iridescence;
    // Blend *coverage*, not incoming and outgoing transmissions separately.
    // This keeps zero coverage continuous with the uncoated BRDF. Only
    // the dielectric fraction scatters diffuse light below the coating.
    const enter = s.metal < 1 ? thinFilm.evaluate([s.f0, s.f0, s.f0], cosine, s.iridescence) : undefined;
    const result = mirror.map((r, i) => {
      const through = enter ? Math.max(0, 1 - s.returnAtView.paint[i]) * Math.max(0, 1 - enter[i]) : 0;
      const paint = s.albedo[i] * (1 - s.metal) * (diffuse + (through - diffuse) * amount);
      return film + passed * (matte * paint + shine * r);
    });
    return [...result, pdf];
  }
  const base = s.glass ? s.f0 + (1 - s.f0) * edge : fresnel;
  const reflected = film + passed * shine * ((1 - s.metal) * base + s.metal * edge);
  const tinted = passed * (matte * (1 - s.metal) * diffuse + shine * s.metal * (1 - edge));
  return [reflected + tinted * s.albedo[0], reflected + tinted * s.albedo[1], reflected + tinted * s.albedo[2], pdf];
}
