import { panelFit } from './panel-fit.mjs';
export { panelFit };
export const panelTools = createPanels(panelFit);

// Serialized with the browser player only for projects that use withPanel.
// The fit packs six normalized values into three words. One column of
// padding per cell keeps a 32×32 table within a 16 KiB uniform block.
export function createPanels(encoded) {
  let table;
  function data() {
    if (table) return table;
    const bytes = atob(encoded);
    table = new Uint32Array(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i++) for (let j = 0; j < 3; j++) {
      const k = i * 12 + j * 4;
      table[i * 4 + j] = bytes.charCodeAt(k) | bytes.charCodeAt(k + 1) << 8 |
        bytes.charCodeAt(k + 2) << 16 | bytes.charCodeAt(k + 3) << 24;
    }
    return table;
  }

  function uniforms(panels, linear) {
    const result = [];
    for (const { at, right, up, color, strength, radiance } of panels) {
      const energy = radiance ?? [1, 3, 5].map(i => linear[parseInt(color.slice(i, i + 2), 16)] * strength);
      result.push(...at, 0, ...right, 0, ...up, 0, ...energy, 0);
    }
    return result;
  }

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function cross(a, b, out = [0, 0, 0]) {
    out[0] = a[1] * b[2] - a[2] * b[1];
    out[1] = a[2] * b[0] - a[0] * b[2];
    out[2] = a[0] * b[1] - a[1] * b[0];
    return out;
  }
  const saturated = x => Math.max(0, Math.min(x, 1));

  function coefficients(roughness, view, fit = []) {
    const d = data();
    const x = 31 * saturated((roughness - 0.045) / 0.955);
    const y = 31 * Math.sqrt(1 - Math.sqrt(saturated(view)));
    const u = Math.min(30, Math.floor(x)), v = Math.min(30, Math.floor(y));
    const fx = x - u, fy = y - v;
    const base = 4 * (32 * v + u);
    for (let i = 0; i < 6; i++) {
      const offset = base + (i >> 1);
      const shift = (i & 1) * 16;
      const a = (d[offset] >>> shift) & 65535, b = (d[offset + 4] >>> shift) & 65535;
      const c = (d[offset + 128] >>> shift) & 65535, e = (d[offset + 132] >>> shift) & 65535;
      fit[i] = ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy) / 65535;
    }
    return fit;
  }

  // Integrate a cosine over a spherical polygon by the oriented great-circle
  // arcs of its boundary. Intersect with the upper hemisphere, closing the
  // polygon along the horizon even when just one corner is above it.
  function arc(a, b) {
    const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
    const length = Math.sqrt(x * x + y * y + z * z);
    return length ? z * Math.atan2(length, dot(a, b)) / length : 0;
  }
  // Only the last crossing in each direction is needed to close the
  // horizon. Neither coordinate escapes an integral or reaches a callback.
  const entering = [0, 0, 0], leaving = [0, 0, 0];
  function integral(corners) {
    let first, last, sum = 0, a = corners[3];
    for (let i = 0; i < corners.length; i++) {
      const b = corners[i];
      if (a[2] > 0 && b[2] > 0) sum += arc(a, b);
      else if (a[2] > 0 || b[2] > 0) {
        const h = a[2] > 0 ? leaving : entering;
        h[0] = a[0] * Math.abs(b[2]) + b[0] * Math.abs(a[2]);
        h[1] = a[1] * Math.abs(b[2]) + b[1] * Math.abs(a[2]);
        if (a[2] > 0) { sum += arc(a, h); last = h; }
        else { sum += arc(h, b); first = h; }
      }
      a = b;
    }
    if (last) sum += arc(last, first);
    return saturated(sum / (2 * Math.PI));
  }

  // A brushed reflector has different widths on the two sides of its
  // tangent frame. Take the projected profile of each circular fit along
  // its own axis, normalized by the depth scale so the rows can share one
  // horizon. The two rows turn together, preserving the polygon winding.
  function profile(alpha, view, p, q) {
    const fit = coefficients(Math.sqrt(alpha), view);
    const phi = Math.acos(view) + 2 * alpha * (1.6 * fit[2] - 1.5);
    const sx = 1.1 * fit[0], sz = sx * 2 * alpha * 1.25 * fit[1];
    const c = Math.cos(phi), s = Math.sin(phi), skew = fit[3] - 0.125;
    const x = sx * c / sz, z = sx * s / sz;
    return [[p * x, q / sz, p * z], [skew * x - s, 0, skew * z + c]];
  }
  function ellipse({ x, ax, ay }, view, xAxis, yAxis) {
    const p = dot(x, xAxis), q = dot(x, yAxis);
    const [along, a] = profile(ax, view, p, q);
    const [across, b] = profile(ay, view, -q, p);
    // Reduce excess widening of the long axis at oblique views.
    const taper = 1 + (1 - view) * (ax - ay);
    const horizon = a.map((v, i) => v * p * p + b[i] * q * q);
    const rows = [along.map(v => v * taper), across, horizon];

    // Match the GGX masking term with a circular lobe of the same
    // mean squared width. The Fresnel fraction follows the width along
    // the eye direction. Both estimates agree at equal widths.
    const rms = Math.sqrt(0.5 * (ax * ax + ay * ay));
    const eye = Math.hypot(ax * p, ay * q);
    const nv = view / Math.hypot(view, Math.sqrt(1 - view * view) * eye / rms);
    const energy = coefficients(Math.sqrt(rms), nv)[4];
    const fresnel = coefficients(Math.sqrt(eye), view);
    return { rows, energy, edge: energy * fresnel[5] / fresnel[4] };
  }

  function prepare(panels, linear, visibility) {
    const values = uniforms(panels, linear);
    const sources = panels.map(({ at, right, up }, i) => {
      const corner = (u, v) => at.map((a, k) => a + u * right[k] + v * up[k]);
      return { at, face: cross(right, up), radiance: values.slice(i * 16 + 12, i * 16 + 15),
        corners: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)] };
    });
    // Reuse local coordinates and the fitted coefficients across pixels.
    const quad = () => [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const projected = quad(), fitValues = new Float64Array(6);
    const tangent = [0, 0, 0], bitangent = [0, 0, 0], gloss = [0, 0, 0];
    // The inverse LTC maps incoming directions to the cosine hemisphere.
    // Align the tangent to the view, then rotate the fitted reflection axis
    // to +Z. A material's coat can have its own normal and lobe width.
    return function contribute(color, point, normal, eye, diffuse, base, rough, grain) {
      const cosine = dot(normal, eye), view = saturated(cosine);
      // A visibility callback can retain either axis or evaluate another
      // sample recursively. Only the uninterrupted pass shares vectors.
      const xAxis = visibility ? [0, 0, 0] : tangent;
      const shine = visibility ? [0, 0, 0] : gloss;
      for (let i = 0; i < 3; i++) xAxis[i] = eye[i] - cosine * normal[i];
      if (dot(xAxis, xAxis) < 1e-10) cross(Math.abs(normal[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0], normal, xAxis);
      const inv = 1 / Math.sqrt(dot(xAxis, xAxis));
      for (let i = 0; i < 3; i++) xAxis[i] *= inv;
      const yAxis = cross(normal, xAxis, visibility ? undefined : bitangent);
      let sx, sz, c, s, skew, rows;
      if (base && grain) {
        const fit = ellipse(grain, view, xAxis, yAxis);
        rows = fit.rows;
        for (let i = 0; i < 3; i++) shine[i] = base[i] * fit.energy + (1 - base[i]) * fit.edge;
      } else if (base) {
        const fit = coefficients(rough, view, fitValues);
        const width = 2 * rough * rough;
        const phi = Math.acos(view) + width * (1.6 * fit[2] - 1.5);
        sx = 1.1 * fit[0];
        sz = sx * width * 1.25 * fit[1];
        skew = fit[3] - 0.125;
        c = Math.cos(phi);
        s = Math.sin(phi);
        for (let i = 0; i < 3; i++) shine[i] = base[i] * fit[4] + (1 - base[i]) * fit[5];
      }
      for (let k = 0; k < sources.length; k++) {
        const { at, face, radiance, corners } = sources[k];
        if (dot(face, at) <= dot(face, point)) continue;
        const local = visibility ? quad() : projected;
        let above = false;
        for (let i = 0; i < 4; i++) {
          const corner = corners[i], dir = local[i];
          const x = corner[0] - point[0], y = corner[1] - point[1], z = corner[2] - point[2];
          dir[0] = x * xAxis[0] + y * xAxis[1] + z * xAxis[2];
          dir[1] = x * yAxis[0] + y * yAxis[1] + z * yAxis[2];
          dir[2] = x * normal[0] + y * normal[1] + z * normal[2];
          if (!(dir[2] <= 0)) above = true;
        }
        if (!above) continue;
        const matte = diffuse || visibility ? integral(local) : 0;
        const open = visibility ? visibility(point, xAxis, yAxis, normal, local, matte) : 1;
        let spec = 0;
        if (base) {
          for (let i = 0; i < 4; i++) {
            const dir = local[i], out = projected[i];
            if (rows) {
              const a = dot(rows[0], dir), b = dot(rows[1], dir), d = dot(rows[2], dir);
              out[0] = a; out[1] = b; out[2] = d;
            } else {
              const x = dir[0], y = dir[1], z = dir[2];
              const across = sx * (c * x + s * z);
              out[0] = across;
              out[1] = y;
              out[2] = sz * (-s * x + c * z) + skew * across;
            }
          }
          spec = integral(projected);
        }
        for (let i = 0; i < 3; i++) color[i] += open * radiance[i] * ((diffuse ? diffuse[i] * matte : 0) + (base ? shine[i] * spec : 0));
      }
    };
  }

  // The same clipped spherical integral serves the GLSL and WGSL stages.
  // The block is distinct from material textures. A scene can keep all
  // sixteen WebGL2 texture units in use while lighting those textures.
  function shader(language, count, spheres) {
    const gpu = language === 'wgsl';
    const types = gpu ? { f: 'f32', i: 'i32', v: 'vec3f', pair: 'vec2f', flag: 'bool' } :
      { f: 'float', i: 'int', v: 'vec3', pair: 'vec2', flag: 'bool' };
    const { v, pair } = types, m = gpu ? 'mat3x3f' : 'mat3';
    const F = gpu ? 'let' : 'float', V = gpu ? 'let' : v, P = gpu ? 'let' : pair;
    const M = gpu ? 'let' : m;
    types.matrix = m;
    const vector = gpu ? 'var' : v, scalar = gpu ? 'var' : 'float';
    const fn = (result, name, args) => {
      const params = Object.entries(args).map(([key, t]) => gpu ? key + ': ' + types[t] : types[t] + ' ' + key).join(', ');
      return gpu ? 'fn ' + name + '(' + params + ') -> ' + types[result] : types[result] + ' ' + name + '(' + params + ')';
    };
    const source = gpu ? 'frame.panels' : 'panelSource';
    return `
${gpu ? '@group(0) @binding(17) var<uniform> panelFit: array<vec4u, 1024>;' :
  'layout(std140) uniform PanelFit { highp uvec4 panelFit[1024]; }; uniform vec4 panelSource[16];'}
${fn('pair', 'panelTexel', { cell: 'i', part: 'i' })} {
  return ${gpu ? 'unpack2x16unorm' : 'unpackUnorm2x16'}(panelFit[cell][part]);
}
${fn('pair', 'panelPair', { cell: 'i', part: 'i', f: 'pair' })} {
  return mix(mix(panelTexel(cell, part), panelTexel(cell + 1, part), f.x),
    mix(panelTexel(cell + 32, part), panelTexel(cell + 33, part), f.x), f.y);
}
${fn('f', 'panelArc', { a: 'v', b: 'v' })} {
  ${V} turn = cross(a, b);
  ${F} span = length(turn);
  if (span == 0.0) { return 0.0; }
  return (turn.z / span) * ${gpu ? 'atan2' : 'atan'}(span, dot(a, b));
}
${fn('f', 'panelIntegral', { c: 'v', r: 'v', u: 'v' })} {
  // Choose the highest corner and its opposite. The two intermediate
  // corners may be on either side of the horizon. Reversing one axis
  // changes the winding, which we undo after summing the signed arcs.
  ${F} sx = ${gpu ? 'select(1.0, -1.0, r.z < 0.0)' : 'r.z < 0.0 ? -1.0 : 1.0'};
  ${F} sy = ${gpu ? 'select(1.0, -1.0, u.z < 0.0)' : 'u.z < 0.0 ? -1.0 : 1.0'};
  ${V} diagonal = sx * r + sy * u;
  ${V} across = sy * u - sx * r;
  ${V} a = c + diagonal;
  if (a.z <= 0.0) { return 0.0; }
  ${V} b = c + across;
  ${V} d = c - across;
  ${V} e = c - diagonal;
  ${vector} p = b;
  ${vector} q = e;
  ${vector} s = e;
  ${vector} t = d;
  if (e.z <= 0.0) {
    if (b.z > 0.0) {
      q = ${v}(e.xy * b.z - b.xy * e.z, 0.0);
    } else {
      p = ${v}(b.xy * a.z - a.xy * b.z, 0.0);
      q = p;
    }
    if (d.z > 0.0) {
      s = ${v}(e.xy * d.z - d.xy * e.z, 0.0);
    } else {
      t = ${v}(d.xy * a.z - a.xy * d.z, 0.0);
      s = t;
    }
  }
  ${F} sum = panelArc(a, p) + panelArc(p, q) + panelArc(q, s) + panelArc(s, t) + panelArc(t, a);
  return clamp(sum * (sx * sy * 0.15915494309189535), 0.0, 1.0);
}
${fn('pair', 'panelValue', { rough: 'f', nv: 'f', part: 'i' })} {
  ${P} uv = ${pair}(clamp((rough - 0.045) / 0.955, 0.0, 1.0), sqrt(max(0.0, 1.0 - sqrt(nv)))) * 31.0;
  ${P} loc = min(floor(uv), ${pair}(30.0));
  return panelPair(${types.i}(loc.y * 32.0 + loc.x), part, uv - loc);
}
${fn('matrix', 'panelProfile', { rough: 'f', nv: 'f', size: 'pair' })} {
  ${P} shape = panelValue(rough, nv, 1);
  ${F} width = 2.0 * rough * rough;
  ${F} phi = acos(nv) + width * (1.6 * shape.x - 1.5);
  ${F} sx = size.x * 1.1;
  ${F} sz = sx * width * 1.25 * size.y;
  ${F} skew = shape.y - 0.125;
  ${F} cp = cos(phi);
  ${F} sp = sin(phi);
  return ${m}(${v}(sx * cp, 0.0, skew * sx * cp - sz * sp),
    ${v}(0.0, 1.0, 0.0), ${v}(sx * sp, 0.0, skew * sx * sp + sz * cp));
}
${fn('v', 'panelLight', { pos: 'v', n: 'v', eyeRay: 'v', diffuse: 'v', f0: 'v', rough: 'f', glossy: 'flag', grain: 'v' })} {
  ${F} nv = clamp(dot(n, eyeRay), 0.0, 1.0);
  ${vector} tangent = eyeRay - n * dot(n, eyeRay);
  if (dot(tangent, tangent) < 1e-10) {
    tangent = cross(${v}(0.0, 1.0, 0.0), n);
    if (abs(n.y) >= 0.99) { tangent = cross(${v}(1.0, 0.0, 0.0), n); }
  }
  ${V} tx = normalize(tangent);
  ${M} orient = transpose(${m}(tx, cross(n, tx), n));
  ${vector} shine = ${v}(0.0);
  ${gpu ? 'var' : m} fit = ${m}(${v}(0.0), ${v}(0.0), ${v}(0.0));
  if (glossy) {
    ${F} amt = min(1.0, dot(grain, grain));
    ${gpu ? 'var' : pair} energy = ${pair}(0.0);
    if (amt > 1e-14 && rough < 1.0) {
      ${P} dir = (orient * normalize(grain)).xy;
      ${F} p = dir.x;
      ${F} q = dir.y;
      ${F} ay = rough * rough;
      ${F} ax = mix(ay, 1.0, amt);
      ${P} sizeA = panelValue(sqrt(ax), nv, 0);
      ${P} sizeB = panelValue(rough, nv, 0);
      ${M} a = panelProfile(sqrt(ax), nv, sizeA);
      ${M} b = panelProfile(rough, nv, sizeB);
      ${F} szA = ax * 2.75 * sizeA.x * sizeA.y;
      ${F} szB = ay * 2.75 * sizeB.x * sizeB.y;
      ${F} taper = 1.0 + (1.0 - nv) * (ax - ay);
      ${V} along = ${v}(p, q, 0.0) * a * (taper / szA);
      ${V} across = ${v}(-q, p, 0.0) * b * (1.0 / szB);
      ${V} horizon = ${v}(0.0, 0.0, 1.0) * (a * (p * p / szA) + b * (q * q / szB));
      fit = transpose(${m}(along, across, horizon));
      ${F} rms = sqrt(0.5 * (ax * ax + ay * ay));
      ${F} eye = length(dir * ${pair}(ax, ay));
      ${F} view = nv / length(${pair}(nv, sqrt(1.0 - nv * nv) * eye / rms));
      ${F} white = panelValue(sqrt(rms), view, 2).x;
      ${P} edge = panelValue(sqrt(eye), nv, 2);
      energy = ${pair}(white, white * edge.y / edge.x);
    } else {
      fit = panelProfile(rough, nv, panelValue(rough, nv, 0));
      energy = panelValue(rough, nv, 2);
    }
    shine = f0 * energy.x + (${v}(1.0) - f0) * energy.y;
  }
  ${vector} sum = ${v}(0.0);
  for (${gpu ? 'var' : 'int'} k = 0; k < ${4 * count}; k += 4) {
    ${V} delta = ${source}[k].xyz - pos;
    ${V} east = ${source}[k + 1].xyz;
    ${V} north = ${source}[k + 2].xyz;
    if (dot(cross(east, north), delta) <= 0.0) { continue; }
    ${V} c = orient * delta;
    ${V} r = orient * east;
    ${V} u = orient * north;
    if (c.z + abs(r.z) + abs(u.z) <= 0.0) { continue; }
    ${vector} color = ${v}(0.0);
    ${spheres ? F + ' matte = panelIntegral(c, r, u); color = diffuse * matte;' :
      'if (dot(diffuse, diffuse) > 0.0) { color = diffuse * panelIntegral(c, r, u); }'}
    if (glossy) { color += shine * panelIntegral(fit * c, fit * r, fit * u); }
    sum += color * ${source}[k + 3].rgb${spheres ? ' * spherePanel(pos, orient, c, r, u, matte)' : ''};
  }
  return sum;
}
`;
  }
  return { data, prepare, uniforms, shader };
}
