// This factory also runs inside an offline 3D player.
export function createMist() {
  const clamp = x => Math.min(1, Math.max(0, x));
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // Integrate density exactly. In ray order there can be a constant
  // section, a linear ramp and another constant section. On a descending
  // ray the clear part comes first. Horizontal rays never cross a boundary.
  function column(origin, rise, length, level, fade, out = {}) {
    let start = 0, stop = length, first = 1, last = 1;
    if (fade) {
      if (rise !== 0) {
        const bottom = (level - origin) / rise;
        const top = (level + fade - origin) / rise;
        start = Math.min(length, Math.max(0, Math.min(bottom, top)));
        stop = Math.min(length, Math.max(0, Math.max(bottom, top)));
      }
      first = start > 0 ? +(rise > 0) : clamp(1 - (origin - level) / fade);
      last = stop < length ? +(rise < 0) : clamp(1 - (origin - level + length * rise) / fade);
    }
    out.before = rise > 0 ? start : 0;
    out.start = start;
    out.stop = stop;
    out.first = first;
    out.slope = stop > start ? (last - first) / (stop - start) : 0;
    out.through = out.before + (stop - start) * (first + last) * 0.5;
    out.total = out.through + (rise < 0 ? length - stop : 0);
    return out;
  }

  // Invert the integrated linear ramp without subtracting nearly equal
  // roots. The caller supplies a mass strictly between zero and total.
  function locate(path, mass) {
    if (mass < path.before) return mass;
    if (mass >= path.through) return path.stop + (mass - path.through);
    const area = mass - path.before;
    return path.start + 2 * area / (path.first +
      Math.sqrt(Math.max(0, path.first * path.first + 2 * path.slope * area)));
  }

  // The incident irradiance of a unit Riffglass lamp is pi. The normalized
  // Henyey-Greenstein phase function includes a factor of 1 / (4 pi).
  function phase(cosine, g) {
    const d = 1 + g * g - 2 * g * Math.max(-1, Math.min(1, cosine));
    return 0.25 * (1 - g * g) / (d * Math.sqrt(d));
  }

  const phaseOffset = sample => sample * 40503 & 65535;
  function uniforms(light, linear, sample = 0) {
    const { distance, tint, steps, level, fade, anisotropy } = light.mist;
    const rgb = color => [1, 3, 5].map(i => linear[parseInt(color.slice(i, i + 2), 16)]);
    const ground = rgb(light.ground ?? light.sky);
    const ambient = rgb(light.sky).map((v, c) => 0.5 * (v + ground[c]) * light.skyStrength);
    return [...rgb(tint), distance, level, fade, anisotropy, steps, ...ambient, phaseOffset(sample)];
  }

  // A 2D low-discrepancy sequence on the pixel grid. Neighbours
  // sample different positions in their strata so thin shadows don't
  // turn into broad bands. Advance by one golden-ratio step per camera
  // sample and reset for every new output frame. Use 16 bits so
  // even the last of 64 samples stays strictly below 1 in float32.
  function jitter(x, y, sample = 0) {
    return (((49473 * x + 37349 * y + phaseOffset(sample)) & 65535) + 0.5) / 65536;
  }

  function prepare(light, linear, sun, lamps, lampLight, toLamp) {
    const data = uniforms(light, linear);
    const { level, fade, distance, steps, anisotropy: g } = light.mist;
    const path = {}, point = [0, 0, 0], incoming = [0, 0, 0];
    const litSun = light.sunStrength > 0 && light.shadows > 0;
    const direct = lamps.some(lamp => lamp.strength > 0);

    // Integrate the camera segment in equal intervals of lost transmission.
    // All the samples stay inside the mist, even when the sky is kilometres
    // away. Constant radiance integrates exactly at every step count.
    return function scatter(color, origin, ray, length, shadow, trace, x, y, sample) {
      column(origin[1], ray[1], length, level, fade, path);
      const opacity = -Math.expm1(-path.total / distance);
      if (opacity <= 0) return color;
      const gain = phase(dot(ray, light.toSun), g);
      const occlusion = litSun && (shadow || trace);
      const samples = occlusion || direct ? steps : 0;
      for (let k = 0; k < 3; k++) incoming[k] = data[8 + k] + (occlusion ? 0 : gain * sun[k]);
      const shift = samples && x !== undefined ? jitter(x, y, sample) : 0.5;
      for (let i = 0; i < samples; i++) {
        const mass = -Math.log1p(-(i + shift) * opacity / samples) * distance;
        const at = locate(path, mass);
        for (let k = 0; k < 3; k++) point[k] = origin[k] + ray[k] * at;
        if (occlusion) {
          const pass = trace ? trace(point, light.toSun, Infinity) : shadow.lit(point, light.toSun, false, true);
          const share = gain * (1 - light.shadows * (1 - pass)) / samples;
          for (let k = 0; k < 3; k++) incoming[k] += share * sun[k];
        }
        for (const lamp of lamps) {
          let reaching = lampLight(lamp, point, true);
          if (!(reaching > 0)) continue;
          if (trace && lamp.shadows) {
            const delta = Math.hypot(lamp.at[0] - point[0], lamp.at[1] - point[1], lamp.at[2] - point[2]);
            reaching *= 1 - lamp.shadows * (1 - trace(point, toLamp, delta));
          }
          const share = phase(dot(ray, toLamp), g) * reaching / samples;
          for (let k = 0; k < 3; k++) incoming[k] += share * lamp.light[k];
        }
      }
      for (let k = 0; k < 3; k++) color[k] += (data[k] * incoming[k] - color[k]) * opacity;
      return color;
    };
  }

  // Both GPU stages use the same density integral, phase and sample
  // spacing as the software camera. Attach only to passes that need it.
  function shader(language, shadowed, filtered, lamps, localShadows) {
    const gpu = language === 'wgsl';
    const f = gpu ? 'let' : 'float', F = gpu ? 'var' : 'float';
    const v = gpu ? 'let' : 'vec3', V = gpu ? 'var' : 'vec3';
    const i = gpu ? 'var' : 'int', int = gpu ? 'i32' : 'int', float = gpu ? 'f32' : 'float';
    const layer = gpu ? 'frame.mistLayer' : 'mistLayer', fog = gpu ? 'frame.mistColor' : 'mistColor';
    const sky = gpu ? 'frame.mistSky' : 'mistSky';
    const sun = gpu ? 'frame.sun.rgb' : 'sunLight', toward = gpu ? 'frame.toSun.xyz' : 'toSun';
    const visible = gpu ? 'shadow(at, vec3f(0.0), true)' + (filtered ? ' * through(at, vec3f(0.0), true)' : '') :
      'sunSolid(at, vec3(0.0), true)' + (filtered ? ' * ((veiled & 1) == 0 ? 1.0 : sunThrough(at, vec3(0.0), true))' : '');
    const spot = gpu ? 'lampOpen(lamp, at, vec3f(0.0), true)' : 'spotOpen(j, at, vec3(0.0), true)';
    return `
${gpu ? 'fn scatterPhase(mu: f32) -> f32' :
  'uniform vec4 mistColor, mistLayer, mistSky;\nfloat scatterPhase(float mu)'} {
  ${f} g = ${layer}.z;
  ${f} d = 1.0 + g * g - 2.0 * g * clamp(mu, -1.0, 1.0);
  return 0.25 * (1.0 - g * g) / (d * sqrt(d));
}
${gpu ? 'fn scatterAir(source: vec3f, start: vec3f, ray: vec3f, reach: f32, pixel: vec2f) -> vec3f' :
  'vec3 scatterAir(vec3 source, vec3 start, vec3 ray, float reach, vec2 pixel)'} {
  ${f} height = start.y - ${layer}.x;
  ${f} fade = ${layer}.y;
  ${F} nearEdge = 0.0;
  ${F} farEdge = reach;
  ${F} first = 1.0;
  ${F} last = 1.0;
  if (fade > 0.0) {
    if (ray.y != 0.0) {
      ${f} bottom = -height / ray.y;
      ${f} top = (fade - height) / ray.y;
      nearEdge = clamp(min(bottom, top), 0.0, reach);
      farEdge = clamp(max(bottom, top), 0.0, reach);
    }
    first = clamp(1.0 - height / fade, 0.0, 1.0);
    last = clamp(1.0 - (height + reach * ray.y) / fade, 0.0, 1.0);
    if (nearEdge > 0.0) { first = ${gpu ? 'select(0.0, 1.0, ray.y > 0.0)' : 'float(ray.y > 0.0)'}; }
    if (farEdge < reach) { last = ${gpu ? 'select(0.0, 1.0, ray.y < 0.0)' : 'float(ray.y < 0.0)'}; }
  }
  ${F} before = 0.0;
  ${F} after = 0.0;
  if (ray.y > 0.0) { before = nearEdge; }
  if (ray.y < 0.0) { after = reach - farEdge; }
  ${f} span = farEdge - nearEdge;
  ${f} throughRamp = before + span * (first + last) * 0.5;
  ${f} depth = (throughRamp + after) / ${fog}.w;
  if (depth <= 0.0) { return source; }
  ${F} loss = 1.0 - exp(-depth);
  if (depth < 0.001) { loss = depth * (1.0 - depth * 0.5); }
  ${v} sunlight = ${toward};
  ${v} unit = ${sun} * scatterPhase(dot(ray, sunlight));
  ${V} incoming = ${sky}.rgb${shadowed ? '' : ' + unit'};
  ${shadowed || lamps ? `${f} count = ${layer}.w;
  ${f} slope = (last - first) / max(1e-20, span);
  ${f} shift = (${float}((49473 * ${int}(pixel.x) + 37349 * ${int}(pixel.y) + ${int}(${sky}.w)) & 65535) + 0.5) / 65536.0;
  for (${i} k = 0; k < ${int}(count); k++) {
    ${f} u = (${float}(k) + shift) * loss / count;
    ${F} mass = -log(1.0 - u);
    if (u < 0.001) { mass = u * (1.0 + 0.5 * u); }
    mass *= ${fog}.w;
    ${F} travel = mass;
    if (mass >= throughRamp) {
      travel = farEdge + (mass - throughRamp);
    } else if (mass >= before) {
      ${f} a = mass - before;
      travel = nearEdge + 2.0 * a / max(1e-20, first + sqrt(max(0.0, first * first + 2.0 * a * slope)));
    }
    ${v} at = start + ray * travel;
    ${shadowed ? `${f} openSun = ${visible};
    incoming += unit * ((1.0 - ${gpu ? 'frame.toSun.w' : 'shadows'} * (1.0 - openSun)) / count);` : ''}
    ${lamps ? `for (${i} j = 0; j < ${lamps}; j++) {
      ${gpu ? 'let lamp = frame.lamps[j];' : ''}
      ${v} offset = ${gpu ? 'lamp.at.xyz' : 'lampAt[j]'} - at;
      ${f} rangeTo = length(offset);
      if (rangeTo < 1e-6) { continue; }
      ${v} towards = offset / rangeTo;
      ${f} strength = ${gpu ? 'attending(lamp' : 'lampShare(j'}, towards, rangeTo);
      if (strength > 0.0) {
        ${f} share = scatterPhase(dot(ray, towards)) * strength / count;
        incoming += ${gpu ? 'lamp.energy.rgb' : 'lampLight[j]'} * share${localShadows ? ' * ' + spot : ''};
      }
    }` : ''}
  }` : ''}
  return mix(source, ${fog}.rgb * incoming, loss);
}
`;
  }

  // The horizon uses the same frame program and shadow maps as the
  // geometry. A far triangle covers only samples with no opaque hit.
  const skyVertex = `uniform bool mistHorizon;
    void main() {
      if (mistHorizon) {
        gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 1.0, 1.0);
        return;
      }`;
  const skyFragment = `uniform bool mistHorizon;
    uniform vec4 mistBackdrop;
    uniform vec3 mistDisplay;
    void main() {
      if (mistHorizon) {
        vec2 xy = (gl_FragCoord.xy / mistDisplay.xy * 2.0 - 1.0) / projection;
        if (perspective) xy -= lensShift;
        vec3 shift = right * xy.x + up * xy.y;
        vec3 start = perspective ? eye : eye + shift;
        vec3 ray = perspective ? normalize(forward + shift) : forward;
        vec3 base = mistBackdrop.xyz;
        if (imaged && mistBackdrop.w >= 0.0) base = skyAt(ray, shineLevel(mistDisplay.z)) * mistBackdrop.w;
        vec3 seen = scatterAir(base, start, ray, 50000.0, vec2(gl_FragCoord.x, mistDisplay.y - gl_FragCoord.y)) * exposure;
        color = vec4(raw ? seen : toSRGB(toneMap(seen)), 1.0);
        return;
      }`;
  const names = ['mistColor', 'mistLayer', 'mistSky', 'mistHorizon', 'mistBackdrop', 'mistDisplay'];
  function bind(gl, slots, light, background, linear, sample) {
    const data = uniforms(light, linear, sample);
    gl.uniform4fv(slots.mistColor, data.slice(0, 4));
    gl.uniform4fv(slots.mistLayer, data.slice(4, 8));
    gl.uniform4fv(slots.mistSky, data.slice(8, 12));
    const sky = light.image;
    gl.uniform4f(slots.mistBackdrop, ...background, sky?.shown ? (sky.shownAt ?? sky.strength) / sky.strength : -1);
    gl.uniform3f(slots.mistDisplay, gl.drawingBufferWidth, gl.drawingBufferHeight, sky?.blur ?? 0);
  }
  function draw(gl, slots) {
    gl.bindVertexArray(null);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.uniform1i(slots.mistHorizon, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.uniform1i(slots.mistHorizon, 0);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
  }

  function horizon(imaged) {
    return `
@fragment fn skyFS(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let xy = ((position.xy / frame.display.xy) * 2.0 - 1.0) * vec2f(1, -1) / frame.projection.xy;
  let perspective = frame.eye.w > 0.0;
  let uv = select(xy, xy - frame.projection.zw, perspective);
  let offset = frame.right.xyz * uv.x + frame.up.xyz * uv.y;
  let start = select(frame.eye.xyz + offset, frame.eye.xyz, perspective);
  let direction = select(frame.forward.xyz, normalize(frame.forward.xyz + offset), perspective);
  let color = ${imaged ? 'skyAt(direction, frame.display.z) * frame.display.w' : 'frame.background.xyz'};
  return outputColor(scatterAir(color, start, direction, 50000.0, position.xy), 50000.0);
}
`;
  }

  return { uniforms, prepare, phase, column, locate, jitter, shader, skyVertex, skyFragment, names, bind, draw, horizon };
}
