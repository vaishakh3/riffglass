// KHR_materials_anisotropy. A circular distribution at strength zero
// opens along the rotated tangent as the square of the strength. The
// normal map can bend the surface, so orthogonalize after that bend.
export function createAnisotropy() {
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const square = x => x * x;
  function frame(n, tangent, layer, alpha) {
    if (!tangent || !layer?.strength || alpha === 1) return;
    const lean = dot(n, tangent);
    const t = n.map((v, k) => tangent[k] - v * lean);
    const length2 = dot(t, t);
    if (length2 < 1e-14) return;
    const b = cross(n, t);
    const c = Math.cos(layer.rotation) / Math.sqrt(length2);
    const s = Math.sin(layer.rotation) / Math.sqrt(length2) * Math.sign(tangent[3]);
    const x = t.map((v, k) => v * c + b[k] * s);
    return { x, y: cross(n, x), ax: alpha + (1 - alpha) * square(layer.strength), ay: alpha, strength: layer.strength };
  }

  // D * V, followed by the solid-angle density of a reflection sampled
  // from the visible normal distribution. Both use the same ellipse.
  function lobe({ x, y, ax, ay }, n, eye, incoming, half, view, cosine) {
    if (cosine <= 0) return [0, 0];
    const q = square(dot(x, half) / ax) + square(dot(y, half) / ay) + square(dot(n, half));
    const d = 1 / (Math.PI * ax * ay * q * q);
    const v = Math.sqrt(square(ax * dot(x, eye)) + square(ay * dot(y, eye)) + view * view);
    const l = Math.sqrt(square(ax * dot(x, incoming)) + square(ay * dot(y, incoming)) + cosine * cosine);
    return [d / (2 * (cosine * v + view * l)), d / (2 * (view + v))];
  }

  // Prefiltered skies have one roughness dimension. The bent-normal
  // approximation (Filament) steers the lookup toward the long highlight.
  function sky({ y, strength }, n, eye, roughness) {
    const across = dot(y, eye);
    const projection = eye.map((v, i) => v - across * y[i]);
    const length2 = dot(projection, projection);
    if (length2 < 1e-14) return n;
    const mix = (1 - strength * (1 - roughness)) ** 4;
    const direction = n.map((v, i) => v * mix + projection[i] / Math.sqrt(length2) * (1 - mix));
    const length = Math.sqrt(dot(direction, direction));
    return length > 1e-7 ? direction.map(v => v / length) : n;
  }

  const parameters = layer => layer ? [Math.cos(layer.rotation), Math.sin(layer.rotation), layer.strength] : [1, 0, 0];

  // Use the same equations for both browser backends. The vector
  // returned by grainAxis encodes the amount in its length.
  function shader(language) {
    const gpu = language === 'wgsl';
    const v = gpu ? 'vec3f' : 'vec3', t = gpu ? 'vec4f' : 'vec4', f = gpu ? 'f32' : 'float';
    const fn = (type, name, args, body) => {
      const signature = args.map(([kind, id]) => gpu ? id + ': ' + kind : kind + ' ' + id).join(', ');
      return (gpu ? `fn ${name}(${signature}) -> ${type}` : `${type} ${name}(${signature})`) + ' {\n' + body + '\n}\n';
    };
    const def = (type, id, value) => '  ' + (gpu ? 'let' : type) + ' ' + id + ' = ' + value + ';\n';
    const vec = (id, value) => def(v, id, value);
    const num = (id, value) => def(f, id, value);
    return fn(v, 'grainAxis', [[v, 'n'], [t, 'basis'], [v, 'grain']],
      vec('along', 'basis.xyz - dot(n, basis.xyz) * n') +
      `  if (dot(along, along) < 1e-14 || grain.z == 0.0) { return ${v}(0.0); }\n` +
      vec('t', 'normalize(along)') +
      '  return (grain.x * t + grain.y * sign(basis.w) * cross(n, t)) * grain.z;') +
      fn(v, 'grainSky', [[v, 'axis'], [v, 'n'], [v, 'eye'], [f, 'rough']],
        num('amount', 'min(1.0, length(axis))') +
        '  if (amount < 1e-7) { return n; }\n' +
        vec('side', 'cross(n, axis / amount)') +
        vec('toward', 'eye - dot(side, eye) * side') +
        '  if (dot(toward, toward) < 1e-14) { return n; }\n' +
        num('w', '1.0 - amount * (1.0 - rough)') +
        vec('bent', 'mix(normalize(toward), n, w * w * w * w)') +
        '  if (dot(bent, bent) < 1e-14) { return n; }\n  return normalize(bent);') +
      fn(f, 'grainLobe', [[v, 'axis'], [v, 'n'], [v, 'eye'], [v, 'incoming'], [v, 'h'],
        [f, 'view'], [f, 'cosine'], [f, 'alpha'], [f, 'plain']],
        num('amount2', 'min(1.0, dot(axis, axis))') +
        '  if (amount2 < 1e-14 || alpha == 1.0) { return plain; }\n' +
        vec('t', 'axis / sqrt(amount2)') + vec('b', 'cross(n, t)') +
        num('ax', 'mix(alpha, 1.0, amount2)') +
        vec('qh', `${v}(dot(t, h) / ax, dot(b, h) / alpha, dot(n, h))`) +
        vec('qv', `${v}(dot(t, eye) * ax, dot(b, eye) * alpha, view)`) +
        vec('ql', `${v}(dot(t, incoming) * ax, dot(b, incoming) * alpha, cosine)`) +
        num('q', 'dot(qh, qh)') +
        '  return 0.5 / (ax * alpha * q * q * max(1e-14, cosine * length(qv) + view * length(ql)));');
  }
  return { frame, lobe, sky, parameters, shader };
}
