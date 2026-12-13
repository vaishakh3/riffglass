import { along, dot, unitVector, visibleNormal } from './path-sampling.mjs';

// Exact, unpolarized dielectric Fresnel and Snell's law. The normal faces
// the incident medium. A missing refracted direction means total reflection.
export function boundary(direction, normal, from, to) {
  if (from === to) return { reflectance: 0, transmitted: direction };
  const incident = Math.min(1, Math.max(0, -dot(direction, normal)));
  const eta = from / to;
  const square = 1 - eta * eta * (1 - incident * incident);
  if (square <= 0) return { reflectance: 1 };
  const outgoing = Math.sqrt(square);
  const s = (from * incident - to * outgoing) / (from * incident + to * outgoing);
  const p = (to * incident - from * outgoing) / (to * incident + from * outgoing);
  const bend = eta * incident - outgoing;
  return {
    reflectance: 0.5 * (s * s + p * p),
    transmitted: unitVector([direction[0] * eta + normal[0] * bend, direction[1] * eta + normal[1] * bend, direction[2] * eta + normal[2] * bend]),
  };
}

const coefficients = new WeakMap();
export function attenuate(throughput, glass, distance, tools) {
  if (!glass.distance || glass.tint === '#ffffff' || !(distance > 0)) return;
  if (!coefficients.has(glass)) {
    const spectrum = tools.rgba(glass.tint).slice(0, 3).map(v => Math.log(tools.linear[v]) / glass.distance);
    coefficients.set(glass, spectrum);
  }
  const falloff = coefficients.get(glass);
  for (let c = 0; c < 3; c++) if (falloff[c]) throughput[c] *= Math.exp(falloff[c] * distance);
}

const refractiveIndex = (g, channel) => g.ior + (channel - 1) * (g.ior - 1) * g.dispersion * 0.025;
const reflect = (direction, normal) => along(direction, normal, -2 * dot(direction, normal));

// A shadow connection to a point or directional source has exactly one
// direction. Passing it straight through the pane approximates the missing
// caustic. Use external Fresnel on both faces to preserve reciprocity even
// when the approximating straight line is past the internal critical angle.
export function shadowBoundary(s, front, direction, stack, flux) {
  const { glass } = s;
  const thin = glass.thickness === 0;
  const a = stack.at(-1) ?? (!front && !thin ? glass : undefined);
  const b = front || thin ? glass : stack.at(-2);
  const from = a?.ior ?? 1, to = b?.ior ?? 1;
  const { reflectance: f } = boundary(direction, s.normal, Math.min(from, to), Math.max(from, to));
  let pass = (1 - f) / (thin ? 1 + f : 1);
  if (s.coat) pass *= 1 - s.coat * (0.04 + 0.96 * (1 - s.coatView) ** 5);
  if (front || thin) pass *= glass.amount * (1 - s.metal);
  for (let c = 0; c < 3; c++) flux[c] *= pass * (front || thin ? s.albedo[c] : 1);
  if (!thin) {
    if (front) stack.push(glass);
    else stack.pop();
  }
}

// A stack tracks nested closed volumes. Absorption uses the true distance
// travelled between intersections. Authored thickness is only the proxy
// used by rasterizers and the flag distinguishing a shell from a film.
export function crossGlass(state, s, front, direction, throughput, sequence, samples, radiance = true) {
  const { glass } = s;
  const lane = -4 * ++state.crossings;
  if (glass.dispersion && state.channel === undefined && samples >= 3) {
    // Follow one of three spectral bands at a time. Uneven sample counts
    // are normalized per band so a flat white spectrum stays neutral.
    const { channel, gain } = sequence.band();
    state.channel = channel;
    for (let i = 0; i < 3; i++) throughput[i] *= i === channel ? gain : 0;
  }
  if (s.coat && sequence.extra(lane - 3) < s.coat * (0.04 + 0.96 * (1 - s.coatView) ** 5)) {
    const coat = visibleNormal(s.coatNormal, s.eye, s.coatAlpha, sequence.extra(lane), sequence.extra(lane - 1));
    const reflected = reflect(direction, coat);
    return dot(reflected, s.geometric) > 0 ? reflected : reflect(direction, s.geometric);
  }
  const channel = state.channel ?? 1;
  const stack = state.media;
  const thin = glass.thickness === 0;
  const a = stack.at(-1) ?? (!front && !thin ? glass : undefined);
  const b = front || thin ? glass : stack.at(-2);
  const from = a ? refractiveIndex(a, channel) : 1, to = b ? refractiveIndex(b, channel) : 1;
  let normal = s.normal;
  if (s.glassAlpha > 0) normal = visibleNormal(normal, s.eye, s.glassAlpha, sequence.extra(lane), sequence.extra(lane - 1));
  let { reflectance, transmitted } = boundary(direction, normal, from, to);
  if (transmitted && dot(transmitted, s.geometric) >= 0) {
    // A smoothed normal near a silhouette may try to leave the ray on
    // the wrong side of the geometric surface.
    normal = s.geometric;
    ({ reflectance, transmitted } = boundary(direction, normal, from, to));
  }
  if (thin) reflectance = 2 * reflectance / (1 + reflectance);
  if (!transmitted || sequence.extra(lane - 2) < reflectance) {
    const reflected = reflect(direction, normal);
    return dot(reflected, s.geometric) > 0 ? reflected : reflect(direction, s.geometric);
  }
  if (thin || front) for (let c = 0; c < 3; c++) throughput[c] *= s.albedo[c];
  if (thin) return direction;
  if (front) stack.push(glass);
  else stack.pop();
  // Radiance at a refractive boundary scales by the squared ratio. The
  // factors cancel when a ray returns to its original medium.
  if (radiance) for (let c = 0; c < 3; c++) throughput[c] *= (from / to) ** 2;
  return transmitted;
}
