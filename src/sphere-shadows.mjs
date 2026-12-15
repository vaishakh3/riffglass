// Sphere proxies stay in world space, including when the subject is
// outside the camera frustum. A recorded subject may enter or leave a shot.
export function createSphereShadows() {
  function uniforms(spheres, objects) {
    const data = new Float32Array(spheres.length * 8);
    for (let i = 0; i < spheres.length; i++) {
      const { subject, radius, strength } = spheres[i];
      const caster = objects.find(obj => obj.id === subject);
      if (!strength || !caster) continue;
      // Reading a tilted, rigged or morphed object's mesh can bake all
      // its vertices. Shadow flags belong to the undeformed parts.
      const mesh = caster.morph?.rest ?? caster.actor?.rest ?? caster.actor?.pose?.geometry ??
        caster.waved ?? caster.instance?.mesh ?? caster.mesh;
      if (mesh.every(part => part.noShadow)) continue;
      data.set(caster.position, i * 8);
      data[i * 8 + 3] = radius * caster.scale;
      data[i * 8 + 4] = strength;
    }
    return data;
  }

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const difference = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const saturate = x => Math.min(1, Math.max(0, x));

  // Project the visible spherical cap onto the unit disk. The boundary
  // above the horizon consists of an ellipse and an arc of the disk.
  // t is sin(angular radius), c the cosine to the cap's centre.
  function coverage(t, c) {
    if (c <= -t) return 0;
    if (c >= t) return t * t * c;
    const g = Math.sqrt(1 - t * t);
    const y = Math.sqrt(t * t - c * c);
    return (Math.atan2(y, g) - g * y + t * t * c * Math.atan2(y, -g * c)) / Math.PI;
  }

  function sky(data, point, normal) {
    let open = 1;
    for (let i = 0; i < data.length; i += 8) {
      const radius = data[i + 3];
      if (!radius) continue;
      const x = data[i] - point[0], y = data[i + 1] - point[1], z = data[i + 2] - point[2];
      const distance = Math.sqrt(x * x + y * y + z * z);
      if (!distance) continue;
      const cosine = (x * normal[0] + y * normal[1] + z * normal[2]) / distance;
      open *= 1 - data[i + 4] * coverage(Math.min(1, radius / distance), cosine);
    }
    return open;
  }

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => {
    const length = Math.sqrt(dot(a, a));
    return a.map(v => v / length);
  };

  // Follow the boundary of the polygon inside the sphere's apparent disk.
  // The straight edges on the light become great circles. Gaps between
  // them follow the small circle tangent to the sphere. Integrating
  // (x dy - y dx) gives twice the projected area of either kind of arc.
  function blocked(corners, axis, t) {
    const g = Math.sqrt(1 - t * t);
    let first, last, wrap, sum = 0, inside = axis[2] >= 0;
    function rim(a, b) {
      const turn = dot(axis, cross(a, b));
      const angle = Math.atan2(turn, dot(a, b) - g * g);
      return t * t * axis[2] * (angle < 0 ? angle + 2 * Math.PI : angle) +
        g * cross(axis, difference(b, a))[2];
    }

    function edge(a, b) {
      const v = cross(a, b), span = Math.sqrt(dot(v, v));
      if (!span) return;
      const h = v.map(c => c / span);
      const m = dot(h, axis);
      if (m < 0) inside = false;
      let p = a, q = b;
      const enter = dot(a, axis) < g, leave = dot(b, axis) < g;
      if (enter || leave) {
        // Intersect the edge plane and cap plane with the unit sphere.
        // Along the oriented arc from a to b, the minus root enters.
        if (Math.abs(m) >= t) return;
        const chord = cross(h, axis);
        const w = Math.sqrt(t * t - m * m);
        const middle = cross(chord, h);
        const root = sign => middle.map((c, j) => (c * g + sign * w * chord[j]) / dot(chord, chord));
        if (enter) p = root(-1);
        if (leave) q = root(1);
        if (enter && leave && (dot(cross(a, p), h) < 0 || dot(cross(p, b), h) < 0)) return;
      }
      if (!first) { first = p; wrap = enter; }
      else if (enter) sum += rim(last, p);
      last = q;
      const turn = cross(p, q);
      sum += h[2] * Math.atan2(Math.sqrt(dot(turn, turn)), dot(p, q));
    }

    // Close any cut at the receiving surface's horizon.
    const outline = [];
    let a = corners[3];
    for (const b of corners) {
      if ((a[2] > 0) !== (b[2] > 0)) {
        outline.push(unit([a[0] * Math.abs(b[2]) + b[0] * Math.abs(a[2]), a[1] * Math.abs(b[2]) + b[1] * Math.abs(a[2]), 0]));
      }
      if (b[2] > 0) outline.push(unit(b));
      a = b;
    }
    if (!outline.length) return 0;
    a = outline.at(-1);
    for (const b of outline) { edge(a, b); a = b; }
    if (!first) return inside ? t * t * axis[2] : 0;
    if (wrap) sum += rim(last, first);
    return saturate(sum / (2 * Math.PI));
  }

  function panel(data, point, xAxis, yAxis, normal, corners, matte) {
    if (!(matte > 0)) return 1;
    const face = unit(cross(difference(corners[1], corners[0]), difference(corners[3], corners[0])));
    const depth = dot(face, corners[0]);
    const planes = corners.map((p, i) => unit(cross(p, corners[(i + 1) % 4])));
    let open = 1;
    for (let i = 0; i < data.length; i += 8) {
      const radius = data[i + 3];
      if (!radius) continue;
      const rel = [data[i] - point[0], data[i + 1] - point[1], data[i + 2] - point[2]];
      const local = [dot(rel, xAxis), dot(rel, yAxis), dot(rel, normal)];
      if (local[2] <= -radius || dot(face, local) >= depth + radius) continue;
      if (planes.some(edge => dot(edge, local) <= -radius)) continue;
      const distance = Math.sqrt(dot(local, local));
      if (!distance) continue;
      const t = Math.min(1, radius / distance);
      const axis = local.map(v => v / distance);
      open *= 1 - data[i + 4] * saturate(blocked(corners, axis, t) / matte);
    }
    return open;
  }

  function shader(language, count, panels) {
    const gpu = language === 'wgsl';
    const V = gpu ? 'let' : 'vec3', F = gpu ? 'let' : 'float';
    const vector = gpu ? 'var' : 'vec3', scalar = gpu ? 'var' : 'float';
    const flag = gpu ? 'var' : 'bool', integer = gpu ? 'var' : 'int';
    const fn = (name, args) => {
      const types = gpu ? { f: 'f32', v: 'vec3f', m: 'mat3x3f' } : { f: 'float', v: 'vec3', m: 'mat3' };
      const params = Object.entries(args).map(([k, t]) => gpu ? k + ': ' + types[t] : types[t] + ' ' + k).join(', ');
      return gpu ? 'fn ' + name + '(' + params + ') -> f32' : 'float ' + name + '(' + params + ')';
    };
    const balls = gpu ? 'frame.shadowBalls' : 'shadowBalls', angle = gpu ? 'atan2' : 'atan';
    const sky = `
${gpu ? '' : 'uniform vec4 shadowBalls[' + 2 * count + '];'}
${fn('sphereSky', { pos: 'v', n: 'v' })} {
  ${scalar} visible = 1.0;
  for (${integer} j = 0; j < ${2 * count}; j += 2) {
    ${F} radius = ${balls}[j].w;
    ${V} rel = ${balls}[j].xyz - pos;
    ${F} above = dot(rel, n);
    if (radius <= 0.0 || above <= -radius) { continue; }
    ${F} dist = length(rel);
    if (dist <= 0.0) { continue; }
    ${F} t = min(1.0, radius / dist);
    ${F} c = above / dist;
    if (c <= -t) { continue; }
    ${scalar} loss = t * t * c;
    if (abs(c) < t) {
      ${F} g = sqrt(1.0 - t * t);
      ${F} y = sqrt(t * t - c * c);
      loss = (${angle}(y, g) - g * y + loss * ${angle}(y, -g * c)) * 0.3183098861837907;
    }
    visible *= 1.0 - ${balls}[j + 1].x * clamp(loss, 0.0, 1.0);
  }
  return visible;
}
`;
    if (!panels) return sky;
    return sky + `
${fn('sphereRim', { a: 'v', b: 'v', axis: 'v', g: 'f', t: 'f' })} {
  ${V} fromA = cross(axis, a);
  ${V} toB = cross(axis, b);
  ${scalar} turn = ${angle}(dot(axis, cross(fromA, toB)), dot(fromA, toB));
  if (turn < 0.0) { turn += 6.283185307179586; }
  return (t * t * axis.z) * turn + g * (toB.z - fromA.z);
}
${fn('sphereBlocked', { c: 'v', r: 'v', u: 'v', axis: 'v', t: 'f' })} {
  // Start at the highest corner and clip the two descending edges
  // against the horizon. Duplicated vertices contribute no area.
  ${vector} x = r;
  ${vector} y = u;
  if (r.z < 0.0) { x = -r; }
  if (u.z < 0.0) { y = -u; }
  if ((r.z < 0.0) != (u.z < 0.0)) { ${V} tmp = x; x = y; y = tmp; }
  ${V} high = c + x + y;
  ${V} low = c - x - y;
  ${vector} l = c - x + y;
  ${vector} d = c + x - y;
  ${vector} e = low;
  ${vector} f = low;
  if (low.z <= 0.0) {
    if (l.z > 0.0) { e = low * l.z - l * low.z; }
    else { l = l * high.z - high * l.z; e = l; }
    if (d.z > 0.0) { f = low * d.z - d * low.z; }
    else { d = d * high.z - high * d.z; f = d; }
  }
  ${gpu ? 'let corners = array<vec3f, 5>' : 'vec3 corners[5] = vec3[5]'}(l, e, f, d, high);
  ${F} g = sqrt(1.0 - t * t);
  ${flag} inside = axis.z >= 0.0;
  ${flag} started = false;
  ${flag} wrap = false;
  ${vector} a = normalize(high);
  ${vector} first = a;
  ${vector} last = a;
  ${scalar} sum = 0.0;
  for (${integer} k = 0; k < 5; k++) {
    ${V} b = normalize(corners[k]);
    ${V} v = cross(a, b);
    ${F} span = length(v);
    ${vector} p = a;
    ${vector} q = b;
    a = b;
    if (span < 1e-7) { continue; }
    ${V} h = v / span;
    ${F} m = dot(h, axis);
    if (m < 0.0) { inside = false; }
    ${gpu ? 'let' : 'bool'} enter = dot(p, axis) < g;
    ${gpu ? 'let' : 'bool'} leave = dot(q, axis) < g;
    if (enter || leave) {
      if (abs(m) >= t) { continue; }
      ${V} chord = cross(h, axis);
      ${F} w = sqrt(t * t - m * m);
      ${F} denom = dot(chord, chord);
      ${V} bisect = cross(chord, h) * g;
      if (enter) {
        ${V} cut = (bisect - w * chord) / denom;
        if (leave && (dot(cross(p, cut), h) < 0.0 || dot(cross(cut, q), h) < 0.0)) { continue; }
        p = cut;
      }
      if (leave) { q = (bisect + w * chord) / denom; }
    }
    if (!started) { first = p; started = true; wrap = enter; }
    else if (enter) { sum += sphereRim(last, p, axis, g, t); }
    last = q;
    sum += h.z * ${angle}(length(cross(p, q)), dot(p, q));
  }
  if (!started) {
    if (inside) { return t * t * axis.z; }
    return 0.0;
  }
  if (wrap) { sum += sphereRim(last, first, axis, g, t); }
  return clamp(sum * 0.15915494309189535, 0.0, 1.0);
}
${fn('spherePanel', { pos: 'v', orient: 'm', c: 'v', r: 'v', u: 'v', matte: 'f' })} {
  if (matte <= 0.0) { return 1.0; }
  ${V} face = cross(r, u);
  ${V} wide = cross(c, u);
  ${V} tall = cross(r, c);
  ${scalar} visible = 1.0;
  for (${integer} j = 0; j < ${2 * count}; j += 2) {
    ${F} radius = ${balls}[j].w;
    ${V} rel = orient * (${balls}[j].xyz - pos);
    // Reject spheres behind the light or outside its four edge planes.
    if (radius <= 0.0 || rel.z <= -radius || dot(face, rel - c) >= length(face) * radius ||
        dot(face + wide, rel) <= -length(face + wide) * radius ||
        dot(face - wide, rel) <= -length(face - wide) * radius ||
        dot(face + tall, rel) <= -length(face + tall) * radius ||
        dot(face - tall, rel) <= -length(face - tall) * radius) { continue; }
    ${F} dist = length(rel);
    if (dist <= 0.0) { continue; }
    ${F} loss = sphereBlocked(c, r, u, rel / dist, min(1.0, radius / dist));
    visible *= 1.0 - ${balls}[j + 1].x * min(1.0, loss / matte);
  }
  return visible;
}
`;
  }
  return { uniforms, sky, panel, shader };
}
