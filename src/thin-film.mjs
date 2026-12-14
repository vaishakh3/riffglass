// Two-beam orders 1 and 2 of the Airy series in the Fourier domain.
// Belcour & Barla, "A Practical Extension to Microfacet Theory for the
// Modeling of Varying Iridescence" (2017).
// The paper's Gaussian CIE sensitivity fit below is normalized here for
// optical differences in micrometers. The only phase reversals are 0 and
// pi. Fold them into the first harmonic instead of shifting every cosine.
// Serialized for the offline player, so keep all dependencies inside.
export function createThinFilm() {
  function spectral(depth, order, sign) {
    const d = depth * order, square = d * d;
    const x = sign[0] * (0.8465900023 * Math.cos(10.5620345 * d) * Math.exp(-0.1708546957 * square)
      + 0.1538683065 * Math.cos(14.07370677 * d) * Math.exp(-0.1787661706 * square));
    const y = sign[1] * 1.000221894 * Math.cos(11.28020258 * d) * Math.exp(-0.3673308844 * square);
    const z = sign[2] * 1.001122486 * Math.cos(13.87578643 * d) * Math.exp(-0.261035245 * square);
    return [3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
      -0.969266 * x + 1.8760108 * y + 0.041556 * z, 0.0556434 * x - 0.2040259 * y + 1.0572252 * z];
  }

  const even = [1, 1, 1];
  const edge = mu => 2 ** (mu * (-6.98316 - 5.55473 * mu));
  // Incoming light in air. Evaluate separately on each side of the
  // metallic workflow so fractional metalness blends two reflectances.
  function evaluate(f0, mu, { ior, thicknessNm }) {
    mu = Math.max(0, Math.min(mu, 1));
    const ratio = Math.min(thicknessNm / 0.03, 1);
    const eta = 1 + (ior - 1) * ratio * ratio * (3 - 2 * ratio);
    const inside = Math.sqrt(Math.max(0, 1 - (1 - mu * mu) / (eta * eta)));
    const depth = thicknessNm * 0.002 * eta * inside;
    const top = edge(mu) + (1 - edge(mu)) * ((eta - 1) / (eta + 1)) ** 2;
    const pass = 1 - top, tail = edge(inside);
    const signs = [], lower = [];
    for (let c = 0; c < 3; c++) {
      const r = Math.sqrt(Math.min(0.9999, Math.max(0, f0[c])));
      const q = (1 + r - eta * (1 - r)) / (1 + r + eta * (1 - r));
      signs.push(q < 0 ? 1 : -1);
      lower.push(tail + (1 - tail) * q * q);
    }
    const first = spectral(depth, 1, signs), second = spectral(depth, 2, even);
    for (let c = 0; c < 3; c++) {
      const cycle = Math.max(1e-5, Math.min(0.9999, top * lower[c]));
      const mean = pass * pass * lower[c] / (1 - cycle);
      lower[c] = Math.max(0, top + mean + 2 * (mean - pass) * (Math.sqrt(cycle) * first[c] + cycle * second[c]));
    }
    return lower;
  }

  // Recover a normal-incidence color for the split-sum IBL and area-light
  // tables. Limit the inverse where a grazing ray carries little base color.
  function incident(layer, cosine, bare, amount) {
    const edge = Math.min(0.9999, (1 - Math.min(1, cosine)) ** 5);
    return layer.map((value, c) => bare[c] + (Math.max(0, Math.min(1, (value - edge) / (1 - edge))) - bare[c]) * amount);
  }

  function shader(language) {
    const gpu = language === 'wgsl';
    const fn = (name, args, body) => {
      const signature = args.map(([type, id]) => gpu ? id + ': ' + type : type + ' ' + id).join(', ');
      return (gpu ? `fn ${name}(${signature}) -> vec3f` : `vec3 ${name}(${signature})`) + ' {\n' + body + '\n}\n';
    };
    const v = gpu ? 'vec3f' : 'vec3', f = gpu ? 'f32' : 'float';
    const def = (type, name, value) => '  ' + (gpu ? 'let' : type) + ' ' + name + ' = ' + value + ';\n';
    const scalar = (name, value) => def(f, name, value);
    const vec = (name, value) => def(v, name, value);
    // The algebra is shared between GLSL ES and WGSL. Only constructors,
    // declarations, and the boolean selection operator differ.
    return fn('filmSpectrum', [[f, 'd'], [v, 'phase']],
      scalar('dd', '-d * d') +
      vec('xyz', `phase * ${v}(
    0.8465900023 * cos(10.5620345 * d) * exp(0.1708546957 * dd) + 0.1538683065 * cos(14.07370677 * d) * exp(0.1787661706 * dd),
    1.000221894 * cos(11.28020258 * d) * exp(0.3673308844 * dd),
    1.001122486 * cos(13.87578643 * d) * exp(0.261035245 * dd))`) +
      `  return ${v}(dot(xyz, ${v}(3.2404542, -1.5371385, -0.4985314)),
    dot(xyz, ${v}(-0.969266, 1.8760108, 0.041556)), dot(xyz, ${v}(0.0556434, -0.2040259, 1.0572252)));`) +
    fn('filmReflect', [[v, 'f0'], [f, 'mu'], [v, 'layer']],
      scalar('eta', 'mix(1.0, layer.y, smoothstep(0.0, 0.03, layer.x))') +
      scalar('inside', 'sqrt(max(0.0, 1.0 - (1.0 - mu * mu) / (eta * eta)))') +
      scalar('depth', 'layer.x * 0.002 * eta * inside') +
      scalar('k', '(eta - 1.0) / (eta + 1.0)') +
      scalar('top', 'mix(k * k, 1.0, exp2(mu * (-6.98316 - 5.55473 * mu)))') +
      scalar('through', '1.0 - top') +
      scalar('tail', 'exp2(inside * (-6.98316 - 5.55473 * inside))') +
      vec('r', `sqrt(clamp(f0, ${v}(0.0), ${v}(0.9999)))`) +
      vec('q', '(1.0 + r - eta * (1.0 - r)) / (1.0 + r + eta * (1.0 - r))') +
      vec('phase', gpu ? 'select(vec3f(-1.0), vec3f(1.0), q < vec3f(0.0))' : 'mix(vec3(-1.0), vec3(1.0), lessThan(q, vec3(0.0)))') +
      vec('lower', 'tail + (1.0 - tail) * q * q') +
      vec('cycle', `clamp(top * lower, ${v}(0.00001), ${v}(0.9999))`) +
      vec('mean', 'through * through * lower / (1.0 - cycle)') +
      vec('bands', `sqrt(cycle) * filmSpectrum(depth, phase) + cycle * filmSpectrum(2.0 * depth, ${v}(1.0))`) +
      `  return max(${v}(0.0), top + mean + 2.0 * (mean - through) * bands);`) +
    fn('filmIncident', [[v, 'color'], [f, 'mu'], [v, 'bare'], [f, 'amount']],
      scalar('edge', 'min(0.9999, pow(max(0.0, 1.0 - mu), 5.0))') +
      `  return mix(bare, clamp((color - edge) / (1.0 - edge), ${v}(0.0), ${v}(1.0)), amount);`);
  }
  return { evaluate, incident, shader };
}

export const thinFilm = createThinFilm();
