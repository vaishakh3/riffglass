// Light below a horizontal interface. The sun points toward its position
// as seen in the water. Project onto the interface along that same axis,
// so a shaft crosses every object at the same world position.
// This factory also runs verbatim inside a standalone player.
export function createUnderwater() {
  const extinction = [2.4, 1, 0.75];
  function uniforms(light, clock, linear) {
    const { surface, visibility, scatter, scale, speed, shafts, caustics } = light.water;
    const [x, y, z] = light.toSun;
    const slope = 1 / Math.max(0.12, y);
    const rgb = [1, 3, 5].map(i => linear[Number.parseInt(scatter.slice(i, i + 2), 16)]);
    return [...rgb, 1 / visibility, surface, 1 / scale, (clock ?? 0) * speed, y > 0 ? caustics : 0,
      x * slope, z * slope, slope, y > 0 ? shafts : 0];
  }

  // Periodic ribbons with a cubic profile and unit mean. Its integral
  // advances by one per repeat. The two endpoints give the exact average
  // along any segment, even a ray crossing hundreds of narrow shafts.
  function primitive(x, width) {
    const cycle = Math.floor(x + 0.5);
    const v = x - cycle;
    const u = Math.min(1, Math.abs(v) / width);
    return cycle + Math.sign(v) * (u - u ** 3 + 0.5 * u ** 4);
  }
  function ribbon(a, b, width) {
    if (Math.abs(b - a) < 0.004) {
      const x = (a + b) * 0.5;
      const u = Math.min(1, Math.abs(x - Math.floor(x + 0.5)) / width);
      return (1 - u * u * (3 - 2 * u)) / width;
    }
    return (primitive(b, width) - primitive(a, width)) / (b - a);
  }

  // A single bright fold has profile 1 / (1 + 125 sin² phase).
  // Integrate its locally linear phase across a pixel. Subtracting
  // atan(sqrt(126) tan p) at the two edges gives the atan2 below,
  // without a discontinuity when a fold lies on either side of pi/2.
  // At a full period fall back to the exact mean, 1 / sqrt(126).
  const root = Math.sqrt(126);
  function fold(phase, width) {
    if (width >= Math.PI) return 1 / root;
    const value = 1 + 125 * Math.sin(phase) ** 2;
    if (width < 0.001) return 1 / value;
    return Math.atan2(root * Math.sin(width), value - 127 * Math.sin(width * 0.5) ** 2) / (root * width);
  }
  // Each family of folds follows a warped wave. Its first derivatives
  // in screen space give its own footprint, even on a tilted surface.
  function folds(x, z, clock, xx, xz, yx, yz) {
    const a = 7.5 * x + 3.9 * z;
    const b = 8.3 * z - 2.7 * x;
    const c = 6.9 * x - 6.1 * z;
    const ax = 7.5 * xx + 3.9 * xz, ay = 7.5 * yx + 3.9 * yz;
    const bx = 8.3 * xz - 2.7 * xx, by = 8.3 * yz - 2.7 * yx;
    const cx = 6.9 * xx - 6.1 * xz, cy = 6.9 * yx - 6.1 * yz;
    const i = b + 0.71 * clock, j = 1.51 * c - clock;
    const k = c - 0.61 * clock, l = 1.38 * a + clock;
    const m = a + 0.83 * clock, n = 1.64 * b - clock;
    const du = 1.6 * Math.cos(i), dv = 1.0117 * Math.cos(j);
    const eu = 1.7 * Math.cos(k), ev = 0.8418 * Math.cos(l);
    const fu = 1.4 * Math.cos(m), fv = 1.1808 * Math.cos(n);
    return fold(a + 1.6 * Math.sin(i) + 0.67 * Math.sin(j), Math.hypot(ax + du * bx + dv * cx, ay + du * by + dv * cy))
      + fold(b + 1.7 * Math.sin(k) + 0.61 * Math.sin(l), Math.hypot(bx + eu * cx + ev * ax, by + eu * cy + ev * ay))
      + fold(c + 1.4 * Math.sin(m) + 0.72 * Math.sin(n), Math.hypot(cx + fu * ax + fv * bx, cy + fu * ay + fv * by));
  }

  function prepare(light, clock, linear, sun) {
    const values = uniforms(light, clock, linear);
    const base = values.slice(0, 3);
    const [density, level, size, time, caustics, x, z, slope, shafts] = values.slice(3);
    const [dx, dy, dz] = light.toSun;
    const lift = base.map((v, i) => Math.sqrt(v) * sun[i] * shafts * 0.14);
    const drift = [0.057 * time, 0.28 - 0.036 * time, 0.61 + 0.085 * time];

    function sunlight(incoming, point, pixel = 0, axis, toward, right, up) {
      const h = level - point[1];
      if (h <= 0) return incoming;
      const k = h * slope * density;
      let gain = 1;
      if (caustics > 0) {
        let xx = 0, xz = 0, yx = 0, yz = 0;
        if (pixel) {
          // Intersect adjacent camera rays with the tangent plane, then
          // project the two differentials back to the water surface.
          const facing = axis[0] * toward[0] + axis[1] * toward[1] + axis[2] * toward[2];
          const inverse = 1 / (Math.sign(facing || 1) * Math.max(0.001, Math.abs(facing)));
          const rx = (axis[0] * right[0] + axis[1] * right[1] + axis[2] * right[2]) * inverse;
          const ry = (axis[0] * up[0] + axis[1] * up[1] + axis[2] * up[2]) * inverse;
          const tx = toward[0] - toward[1] * x, tz = toward[2] - toward[1] * z;
          xx = (right[0] - right[1] * x - tx * rx) * pixel * size;
          xz = (right[2] - right[1] * z - tz * rx) * pixel * size;
          yx = (up[0] - up[1] * x - tx * ry) * pixel * size;
          yz = (up[2] - up[1] * z - tz * ry) * pixel * size;
        }
        const cell = folds((point[0] + h * x) * size, (point[2] + h * z) * size, time, xx, xz, yx, yz);
        const change = caustics * Math.min(1, h * size * 2) * Math.exp(-k * 0.48);
        gain = Math.max(0, 1 + change * 1.6 * (cell - 3 / root));
      }
      return incoming.map((value, i) => value * gain * Math.exp(-extinction[i] * k));
    }

    // point + toEye * distance is the eye (or the orthographic ray origin).
    // Integrate only the submerged section. Use the mean depth for the
    // attenuation between the surface and the shaft, and the full optical
    // distance for the camera's per-channel Beer–Lambert transmission.
    function sight(color, point, toEye, distance) {
      const end = level - point[1], start = end - toEye[1] * distance;
      if (end <= 0 && start <= 0) return color;
      const near = start < 0 ? end / toEye[1] : distance;
      const far = end < 0 ? end / toEye[1] : 0;
      const depth = (near - far) * density;
      let light = 0;
      if (shafts > 0) {
        const h0 = Math.max(0, start), h1 = Math.max(0, end);
        const ax = (point[0] + toEye[0] * near + h0 * x) * size;
        const az = (point[2] + toEye[2] * near + h0 * z) * size;
        const bx = (point[0] + toEye[0] * far + h1 * x) * size;
        const bz = (point[2] + toEye[2] * far + h1 * z) * size;
        const beams =
          0.47 * ribbon(0.51 * ax + 0.26 * az + drift[0], 0.51 * bx + 0.26 * bz + drift[0], 0.16) +
          0.31 * ribbon(0.84 * ax - 0.61 * az + drift[1], 0.84 * bx - 0.61 * bz + drift[1], 0.094) +
          0.22 * ribbon(1.47 * ax + 0.57 * az + drift[2], 1.47 * bx + 0.57 * bz + drift[2], 0.064);
        const phase = 1.42 + 0.98 * (dx * toEye[0] + dy * toEye[1] + dz * toEye[2]);
        light = beams * Math.exp(-0.5 * (h0 + h1) * slope * density) / (phase * Math.sqrt(phase));
      }
      for (let i = 0; i < 3; i++) {
        const scatter = base[i] + lift[i] * light;
        color[i] = scatter + (color[i] - scatter) * Math.exp(-extinction[i] * depth);
      }
      return color;
    }
    return { sunlight, sight };
  }


  // Share the expressions across GLSL and WGSL. Only declarations,
  // vector constructors and uniform binding syntax differ here.
  function shader(language) {
    const gpu = language === 'wgsl';
    const type = { f: gpu ? 'f32' : 'float', v2: gpu ? 'vec2f' : 'vec2', v3: gpu ? 'vec3f' : 'vec3' };
    const F = gpu ? 'let' : type.f, V2 = gpu ? 'let' : type.v2, V3 = gpu ? 'let' : type.v3;
    const vec2 = type.v2, vec3 = type.v3;
    const fn = (result, name, args) => {
      const params = Object.entries(args).map(([key, t]) => gpu ? key + ': ' + type[t] : type[t] + ' ' + key).join(', ');
      return gpu ? 'fn ' + name + '(' + params + ') -> ' + type[result] : type[result] + ' ' + name + '(' + params + ')';
    };
    const sea = gpu ? 'frame.sea' : 'sea', swell = gpu ? 'frame.swell' : 'swell', shaft = gpu ? 'frame.shaft' : 'shaft';
    const sun = gpu ? 'frame.sun.xyz' : 'sunLight', direction = gpu ? 'frame.toSun.xyz' : 'toSun';
    const loss = vec3 + '(2.4, 1.0, 0.75)';
    return `
${gpu ? '' : 'uniform vec4 sea, swell, shaft; uniform vec3 waterFrame; uniform float waterPixel;'}
// Snapping projected vertices for coverage can shift interpolated world
// coordinates on very large triangles. Recover the exact camera ray at
// the pixel centre and intersect it with the local geometric plane.
${fn('v3', 'waterPoint', { p: 'v3', screen: 'v2' })} {
  ${V3} normal = cross(${gpu ? 'dpdx(p), dpdy(p)' : 'dFdx(p), dFdy(p)'});
  ${V3} origin = ${gpu ? 'frame.eye.xyz' : 'eye'};
  ${V3} front = ${gpu ? 'frame.forward.xyz' : 'forward'};
  ${V3} horizontal = ${gpu ? 'frame.right.xyz' : 'right'};
  ${V3} vertical = ${gpu ? 'frame.up.xyz' : 'up'};
  ${V2} coord = ${gpu ? '(screen / frame.display.xy * 2.0 - 1.0) * vec2f(1,-1) / frame.projection.xy' :
    '((screen - vec2(waterFrame.z, 0.0)) / waterFrame.xy * 2.0 - 1.0) / projection'};
  ${gpu ? 'var' : 'vec3'} ray = front;
  ${gpu ? 'var' : 'vec3'} start = origin;
  if (${gpu ? 'frame.eye.w > 0.0' : 'perspective'}) {
    ${V2} offset = coord - ${gpu ? 'frame.projection.zw' : 'lensShift'};
    ray += horizontal * offset.x + vertical * offset.y;
  } else {
    start += horizontal * coord.x + vertical * coord.y;
  }
  ${F} divisor = dot(normal, ray);
  if (abs(divisor) <= 0.001 * length(normal)) { return p; }
  ${F} along = dot(p - start, normal) / divisor;
  if (along <= 0.0 || abs(along - dot(p - start, front)) > 0.05 * along) { return p; }
  return start + along * ray;
}
${fn('f', 'ribbonArea', { x: 'f', width: 'f' })} {
  ${F} cycle = floor(x + 0.5);
  ${F} v = x - cycle;
  ${F} u = min(1.0, abs(v) / width);
  return cycle + sign(v) * (u - u * u * u + 0.5 * u * u * u * u);
}
${fn('f', 'ribbon', { a: 'f', b: 'f', width: 'f' })} {
  if (abs(b - a) < 0.004) {
    ${F} x = (a + b) * 0.5;
    ${F} u = min(1.0, abs(x - floor(x + 0.5)) / width);
    return (1.0 - u * u * (3.0 - 2.0 * u)) / width;
  }
  return (ribbonArea(b, width) - ribbonArea(a, width)) / (b - a);
}
${fn('f', 'waterFold', { phase: 'f', width: 'f' })} {
  if (width >= 3.14159265) { return 1.0 / ${root}; }
  ${F} s = sin(phase);
  ${F} peak = 1.0 + 125.0 * s * s;
  if (width < 0.001) { return 1.0 / peak; }
  ${F} h = sin(0.5 * width);
  return ${gpu ? 'atan2' : 'atan'}(${root} * sin(width), peak - 127.0 * h * h) / (${root} * width);
}
${fn('v3', 'waterSun', { incoming: 'v3', p: 'v3', pixel: 'f', axis: 'v3', toward: 'v3' })} {
  ${F} h = ${swell}.x - p.y;
  if (h <= 0.0) { return incoming; }
  ${F} k = h * ${shaft}.z * ${sea}.w;
  ${V3} reached = incoming * exp(-${loss} * k);
  if (${swell}.w == 0.0) { return reached; }
  ${V2} q = (p.xz + h * ${shaft}.xy) * ${swell}.y;
  ${F} t = ${swell}.z;
  ${F} a = 7.5 * q.x + 3.9 * q.y;
  ${F} b = 8.3 * q.y - 2.7 * q.x;
  ${F} c = 6.9 * q.x - 6.1 * q.y;
  ${V3} across = ${gpu ? 'frame.right.xyz' : 'right'};
  ${V3} vertical = ${gpu ? 'frame.up.xyz' : 'up'};
  ${F} cosine = dot(axis, toward);
  ${gpu ? 'var' : 'float'} inv = 1.0 / max(0.001, abs(cosine));
  if (cosine < 0.0) { inv = -inv; }
  ${V2} tilt = toward.xz - toward.y * ${shaft}.xy;
  ${V2} dx = (across.xz - across.y * ${shaft}.xy - tilt * (dot(axis, across) * inv)) * (pixel * ${swell}.y);
  ${V2} dy = (vertical.xz - vertical.y * ${shaft}.xy - tilt * (dot(axis, vertical) * inv)) * (pixel * ${swell}.y);
  ${V2} gx = ${vec2}(dx.x, dy.x);
  ${V2} gz = ${vec2}(dx.y, dy.y);
  ${V2} da = 7.5 * gx + 3.9 * gz;
  ${V2} db = 8.3 * gz - 2.7 * gx;
  ${V2} dc = 6.9 * gx - 6.1 * gz;
  ${V3} i = ${vec3}(b + 0.71 * t, c - 0.61 * t, a + 0.83 * t);
  ${V3} j = ${vec3}(1.51 * c - t, 1.38 * a + t, 1.64 * b - t);
  ${V3} u = ${vec3}(a,b,c) + ${vec3}(1.6,1.7,1.4) * sin(i) + ${vec3}(0.67,0.61,0.72) * sin(j);
  ${V3} di = ${vec3}(1.6,1.7,1.4) * cos(i);
  ${V3} dj = ${vec3}(1.0117,0.8418,1.1808) * cos(j);
  ${F} cell = waterFold(u.x, length(da + di.x * db + dj.x * dc))
    + waterFold(u.y, length(db + di.y * dc + dj.y * da))
    + waterFold(u.z, length(dc + di.z * da + dj.z * db));
  ${F} change = ${swell}.w * min(1.0, h * ${swell}.y * 2.0) * exp(-k * 0.48);
  return reached * max(0.0, 1.0 + change * 1.6 * (cell - 3.0 / ${root}));
}
${fn('v3', 'waterSight', { radiance: 'v3', p: 'v3', toward: 'v3', travel: 'f' })} {
  ${F} endH = ${swell}.x - p.y;
  ${F} startH = endH - toward.y * travel;
  if (endH <= 0.0 && startH <= 0.0) { return radiance; }
  ${gpu ? 'var' : 'float'} d0 = travel;
  ${gpu ? 'var' : 'float'} d1 = 0.0;
  if (startH < 0.0) { d0 = endH / toward.y; }
  if (endH < 0.0) { d1 = endH / toward.y; }
  ${V3} passed = exp(-${loss} * ((d0 - d1) * ${sea}.w));
  ${gpu ? 'var' : 'vec3'} scatter = ${sea}.xyz;
  if (${shaft}.w > 0.0) {
    ${F} h0 = max(0.0, startH);
    ${F} h1 = max(0.0, endH);
    ${V2} a = (p.xz + toward.xz * d0 + h0 * ${shaft}.xy) * ${swell}.y;
    ${V2} b = (p.xz + toward.xz * d1 + h1 * ${shaft}.xy) * ${swell}.y;
    ${V3} shift = ${vec3}(0.057, -0.036, 0.085) * ${swell}.z + ${vec3}(0.0, 0.28, 0.61);
    ${F} beams =
      0.47 * ribbon(0.51 * a.x + 0.26 * a.y + shift.x, 0.51 * b.x + 0.26 * b.y + shift.x, 0.16) +
      0.31 * ribbon(0.84 * a.x - 0.61 * a.y + shift.y, 0.84 * b.x - 0.61 * b.y + shift.y, 0.094) +
      0.22 * ribbon(1.47 * a.x + 0.57 * a.y + shift.z, 1.47 * b.x + 0.57 * b.y + shift.z, 0.064);
    ${F} phase = 1.42 + 0.98 * dot(toward, ${direction});
    ${F} lit = beams * exp(-0.5 * (h0 + h1) * ${shaft}.z * ${sea}.w) / (phase * sqrt(phase));
    scatter += sqrt(${sea}.xyz) * ${sun} * (0.14 * ${shaft}.w * lit);
  }
  return scatter + (radiance - scatter) * passed;
}
`;
  }
  return { uniforms, prepare, shader };
}
