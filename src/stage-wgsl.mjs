// WGSL for the instanced stage. This factory is serialized with the
// renderer. Keep color, shadow and BRDF equations paired with stage-gl.
export function stageWGSL({ textured, tangentData, channelData, skinned, morphed = false, morphAxes = 0, morphGroups = 0, rigid = false, compact = false, maps = [], linearFilter = false, isotropic = false, field = '', shadow = false,
  medium = '', air = '', horizon = '', sphereProgram = '', panelProgram = '', filmProgram = '', grainProgram = '', doubleSided = false, vertexColors = false, coated = true, fogged = true, toned = true, dielectricOnly = false,
  capture = '', mirror = false, drift = false, glass = false, raw = false, linearDisplay = false, compactColor = false, veil = false, filtered = false, mirrorBlur, bloomStep, composite = false, vertexLight = false, spinning = true, imaged = false, backdrop = false, lit = true, shadowed = false, localShadows = false, faceted = false, matte = false, lamps = 0 } = {}) {
  if (mirrorBlur) return `
@group(0) @binding(0) var<uniform> taps: array<vec4f, 25>;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var dest: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var linearRead: sampler;
@compute @workgroup_size(8, 8)
fn soften(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(dest);
  if (any(id.xy >= size)) { return; }
  let pixel = vec2f(1) / vec2f(size);
  let uv = (vec2f(id.xy) + 0.5) * pixel;
  let direction = ${mirrorBlur === 'x' ? 'vec2f(pixel.x, 0)' : 'vec2f(0, pixel.y)'};
  var color = textureSampleLevel(source, linearRead, uv, 0) * taps[0].y;
  for (var i = 1; i <= i32(taps[0].z); i++) {
    let delta = direction * taps[i].x;
    color += (textureSampleLevel(source, linearRead, uv - delta, 0)
      + textureSampleLevel(source, linearRead, uv + delta, 0)) * taps[i].y;
  }
  textureStore(dest, id.xy, color);
}
`;
  const prepare = skinned ? 'let v = deform(corner);' : 'let v = corner;';
  const common = `
struct Lamp {
  at: vec4f, energy: vec4f, toward: vec4f, shape: vec4f,
}
struct LampView {
  eye: vec4f, aim: vec4f, right: vec4f, up: vec4f,
}
struct Frame {
  eye: vec4f, forward: vec4f, right: vec4f, up: vec4f, projection: vec4f,
  toSun: vec4f, sun: vec4f, sky: vec4f, ground: vec4f, fog: vec4f, fogRange: vec4f,
  lightX: vec4f, lightY: vec4f, area: array<vec4f, 3>, deep: vec4f,
  lamps: array<Lamp, 8>,
  display: vec4f, levels: array<vec4f, 5>, background: vec4f, effects: vec4f,
  water: vec4f, lens: vec4f, views: array<LampView, 16>,
  sea: vec4f, swell: vec4f, shaft: vec4f,
  panels: array<vec4f, 16>,
  mirrorPlane: vec4f,
  mistColor: vec4f, mistLayer: vec4f, mistSky: vec4f,
  shadowBalls: array<vec4f, 16>,
}
@group(0) @binding(0) var<uniform> frame: Frame;
struct Corner {
  ${morphed ? '@builtin(vertex_index) vertex: u32,' : ''}
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  ${compact ? '' : `@location(2) tint: vec3f,
  @location(3) surface: vec3f,
  @location(4) glow: vec3f,`}
  ${textured ? '@location(5) uv: vec2f,' : ''}
  ${tangentData ? '@location(6) tangent: vec4f,' : ''}
  ${channelData ? '@location(7) normalSurface: vec4f, @location(8) glowShade: vec4f,' : ''}
  @location(9) origin: vec3f,
  @location(10) yawScale: vec3f,
  @location(11) spin: vec4f,
  ${skinned && !rigid ? `@location(12) joints: ${compact ? 'vec4u' : 'vec4f'}, @location(13) weights: vec4f,` : ''}
  ${skinned ? '@location(14) base: f32,' : ''}
}
${skinned ? `
// Each mat3x4 holds three affine rows. A row vector on the left
// performs the three dot products without a transpose.
@group(0) @binding(16) var<storage, read> palette: array<mat3x4f>;
fn direction(m: mat3x4f, source: vec3f) -> vec3f {
  let turned = vec4f(source, 0.0) * m;
  return select(source, normalize(turned), dot(turned, turned) > 1e-14);
}
${morphed ? `
fn changedAxis(base: vec3f, shift: vec3f) -> vec3f {
  let axis = base + shift;
  return select(base, normalize(axis), dot(axis, axis) > 1e-24);
}
` : ''}
fn deform(c: Corner) -> Corner {
  var v = c;
  ${morphed ? `let base = u32(-c.base) - 1u;
  let info = palette[base - 1u];
  var shift: mat3x4f;
  ${morphAxes ? `let first = u32(info[2].x) + c.vertex * ${morphAxes * morphGroups}u;
  ${Array.from({ length: morphAxes }, (_, axis) => {
    const terms = Array.from({ length: morphGroups }, (_, group) =>
      `info[${group}] * palette[first + ${group * morphAxes + axis}u]`);
    return `shift[${axis}] = vec4f(${terms.join(' + ')}, 0.0);`;
  }).join('\n  ')}` : `let count = u32(info[2].y);
  let first = u32(info[2].x) + c.vertex * count;
  for (var i = 0u; i < count; i++) {
    let weight = info[i >> 2u][i & 3u];
    if (weight != 0.0) { shift += palette[first + i] * weight; }
  }`}
  v.position += shift[0].xyz;
  v.normal = changedAxis(c.normal, shift[1].xyz);
  ${tangentData ? 'v.tangent = vec4f(changedAxis(c.tangent.xyz, shift[2].xyz), c.tangent.w);' : ''}`
  : 'let base = u32(c.base) - 1u;'}
  ${rigid ? '' : `let j = vec4u(c.joints) + vec4u(base);
  var w = palette[j.x] * c.weights.x;
  w += palette[j.y] * c.weights.y;
  w += palette[j.z] * c.weights.z;
  w += palette[j.w] * c.weights.w;
  v.position = vec4f(v.position, 1.0) * w;
  v.normal = direction(w, v.normal);
  ${tangentData ? 'v.tangent = vec4f(direction(w, v.tangent.xyz), c.tangent.w);' : ''}`}
  return v;
}
` : ''}
fn rotate(q: vec4f, r: vec3f, p: vec3f) -> vec3f {
  let local = ${spinning ? 'p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p)' : 'p'};
  return vec3f(r.x * local.x + r.y * local.z, local.y, r.x * local.z - r.y * local.x);
}
fn placed(v: Corner) -> vec3f {
  return rotate(v.spin, v.yawScale, v.position) * v.yawScale.z + v.origin;
}
`;
  if (bloomStep) {
    const down = bloomStep === 'first' || bloomStep === 'half';
    const along = bloomStep === 'horizontal' ? 'vec2f(1, 0)' : 'vec2f(0, 1)';
    // The symmetric nine-tap binomial filter is separable. A bilinear
    // sample on each pair of taps gives the 1,8,28,56,70,... weights.
    return common + `
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var targetImage: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var bilinear: sampler;
fn kept(pixel: vec2u, last: vec2u) -> vec3f {
  let light = textureLoad(source, min(pixel, last), 0).rgb;
  ${bloomStep === 'first' ? `let y = dot(light, vec3f(0.2126, 0.7152, 0.0722));
  return light * (max(0.0, y - frame.effects.x) / max(y, 1e-12));` : 'return light;'}
}
@compute @workgroup_size(8, 8)
fn bloom(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(targetImage);
  if (any(id.xy >= size)) { return; }
  ${down ? `let at = id.xy * 2u;
  let last = textureDimensions(source) - 1u;
  let result = (kept(at, last) + kept(at + vec2u(1, 0), last) +
    kept(at + vec2u(0, 1), last) + kept(at + 1u, last)) * 0.25;` : `let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  let step = ${along} / vec2f(size);
  let close = step * (4.0 / 3.0);
  let far = step * (28.0 / 9.0);
  let result = (textureLoad(source, id.xy, 0).rgb * 70.0 +
    (textureSampleLevel(source, bilinear, uv - close, 0.0).rgb + textureSampleLevel(source, bilinear, uv + close, 0.0).rgb) * 84.0 +
    (textureSampleLevel(source, bilinear, uv - far, 0.0).rgb + textureSampleLevel(source, bilinear, uv + far, 0.0).rgb) * 9.0) / 256.0;`}
  textureStore(targetImage, id.xy, vec4f(result, 1.0));
}
`;
  }
  const pane = veil ? `struct Passage { controls: vec4f, layoutUv: vec4f, finish: vec4f }
@group(1) @binding(0) var<uniform> surface: Passage;` : '';
  if (shadow === 'local') return common + pane + `
@group(0) @binding(5) var<uniform> layer: vec4u;
@vertex fn vs(corner: Corner) -> @builtin(position) vec4f {
  ${prepare}
  let view = frame.views[layer.x];
  let delta = placed(v) - view.eye.xyz;
  let xy = vec2f(dot(delta, view.right.xyz), -dot(delta, view.up.xyz)) / view.eye.w;
  let along = dot(delta, view.aim.xyz);
  let near = view.aim.w * 0.001;
  let far = view.aim.w * 1000.0;
  return vec4f(xy, (along - near) * far / (far - near), along);
}
struct Occluder {
  @builtin(frag_depth) depth: f32,
  ${veil ? '@location(0) transmission: f32,' : ''}
}
@fragment fn fs(@builtin(position) p: vec4f) -> Occluder {
  var o: Occluder;
  // Use reciprocal clip w even when one vertex is behind the light.
  o.depth = min(1.0, 1.0 / (p.w * frame.views[layer.x].aim.w));
  ${veil ? 'o.transmission = surface.finish.z;' : ''}
  return o;
}
`;
  if (shadow) return common + pane + `
@group(0) @binding(5) var<uniform> layer: vec4u;
@vertex fn vs(corner: Corner) -> @builtin(position) vec4f {
  ${prepare}
  let area = frame.area[layer.x];
  let delta = placed(v) - area.xyz;
  let xy = vec2f(dot(delta, frame.lightX.xyz), -dot(delta, frame.lightY.xyz)) / area.w;
  return vec4f(xy, 0.5 - dot(delta, frame.toSun.xyz) * 0.5 / frame.deep[layer.x], 1.0);
}
${veil ? `@fragment fn fs() -> @location(0) f32 { return surface.finish.z; }` : ''}
`;
  const [paint, normals, surface, glow, shade] = maps;
  const mapped = maps.map((present, i) => present ? `
@group(1) @binding(${1 + 2 * i}) var image${i}: texture_2d<f32>;
@group(1) @binding(${2 + 2 * i}) var read${i}: sampler;` : '').join('');
  const sample = (i, uv) => isotropic
    ? `textureSample(image${i}, read${i}, ${uv}).rgb`
    : `texel(image${i}, read${i}, ${uv}, material.finish.x)`;
  const colorSample = (i, uv) => linearFilter ? sample(i, uv) : 'linear(' + sample(i, uv) + ')';
  const bindings = `
struct Material {
  controls: vec4f, layoutUv: vec4f, finish: vec4f, extra: vec4f,
  values: array<vec4f, 24>, extinction: vec4f, pool: vec4f, glitter: vec4f,
  ${compact ? 'paint: vec4f, glow: vec4f, tint: vec4f,' : ''}
  ${filmProgram ? 'film: vec4f,' : ''}
  ${grainProgram ? 'grain: vec4f,' : ''}
}
@group(0) @binding(1) var brdf: texture_2d<f32>;
@group(0) @binding(2) var smoothRead: sampler;
@group(0) @binding(3) var depths: texture_depth_2d_array;
@group(0) @binding(4) var compareDepth: sampler_comparison;
@group(0) @binding(8) var veilDepth: texture_depth_2d_array;
@group(0) @binding(9) var veilPass: texture_2d_array<f32>;
@group(1) @binding(0) var<uniform> material: Material;
${mapped}
${field}
`;
  const casts = shadowed || localShadows;
  const baseColor = compact ? (lit ? 'material.paint.xyz' : 'material.tint.xyz') : 'v.base.xyz';
  const flatTint = vertexColors ? '' : '@interpolate(flat) ';
  const coords = slot => channelData ? `select(v.uv, v.${slot}, separate)` : 'v.uv';
  const varyings = `
struct Varying {
  @builtin(position) projected: vec4f,
  @location(0) point: vec3f,
  ${casts ? `@location(1) @interpolate(perspective, centroid) covered: vec3f,
  @location(3) @interpolate(flat) axis: vec3f,` : ''}
  @location(2) normal: vec3f,
  ${compact ? '' : `@location(4) ${flatTint}base: vec4f,
  @location(5) @interpolate(flat) surface: vec3f,
  @location(6) @interpolate(flat) glow: vec3f,`}
  ${textured ? '@location(7) uv: vec2f,' : ''}
  ${tangentData ? '@location(8) tangent: vec4f,' : ''}
  ${channelData ? '@location(9) normalSurface: vec4f, @location(10) glowShade: vec4f,' : ''}
  @location(11) depth: f32,
  ${glass ? '@location(12) @interpolate(flat) scale: f32,' : ''}
}
`;
  const transfer = `
fn linear(s: vec3f) -> vec3f {
  return select(s / 12.92, pow((s + 0.055) / 1.055, vec3f(2.4)), s > vec3f(0.04045));
}
fn srgb(s: vec3f) -> vec3f {
  return select(s * 12.92, 1.055 * pow(max(s, vec3f(0)), vec3f(1.0 / 2.4)) - 0.055, s > vec3f(0.0031308));
}
fn toneMap(c: vec3f) -> vec3f {
  if (frame.sun.w == 1.0) {
    let p = vec3f(dot(vec3f(0.59719, 0.35458, 0.04823), c), dot(vec3f(0.07600, 0.90834, 0.01566), c),
      dot(vec3f(0.02840, 0.13383, 0.83777), c)) / 0.6;
    let v = (p * (p + 0.0245786) - 0.000090537) / (p * (0.983729 * p + 0.432951) + 0.238081);
    return saturate(vec3f(dot(vec3f(1.60475, -0.53108, -0.07367), v), dot(vec3f(-0.10208, 1.10813, -0.00605), v),
      dot(vec3f(-0.00327, -0.07276, 1.07602), v)));
  }
  if (frame.sun.w == 2.0) {
    let low = min(c.r, min(c.g, c.b));
    let adjusted = c - select(0.04, low - 6.25 * low * low, low < 0.08);
    let peak = max(adjusted.r, max(adjusted.g, adjusted.b));
    if (peak < 0.76) { return adjusted; }
    let reduced = 1.0 - 0.0576 / (peak - 0.52);
    let gray = 1.0 - 1.0 / (0.15 * (peak - reduced) + 1.0);
    return mix(adjusted * reduced / peak, vec3f(reduced), gray);
  }
  return c;
}
`;
  const panorama = imaged || backdrop || composite ? `
@group(0) @binding(5) var radiance: texture_2d<f32>;
@group(0) @binding(6) var irradiance: texture_2d<f32>;
@group(0) @binding(7) var skySampler: sampler;
fn directionUv(d: vec3f) -> vec2f {
  let across = select(atan2(d.x, -d.z) / 6.283185307179586 + 0.5, 0.5, abs(d.x) + abs(d.z) < 1e-6);
  return vec2f(across, acos(clamp(d.y, -1.0, 1.0)) / 3.141592653589793);
}
fn levelAt(i: u32) -> f32 { return frame.levels[i >> 2u][i & 3u]; }
fn skyLevel(rough: f32) -> f32 {
  let at = saturate(rough) * 16.0;
  let i = min(15u, u32(at));
  return mix(levelAt(i), levelAt(i + 1u), at - f32(i));
}
fn skyAt(ray: vec3f, rough: f32) -> vec3f {
  return frame.sky.xyz * textureSampleLevel(radiance, skySampler, directionUv(ray), skyLevel(rough)).rgb;
}
fn shown(position: vec2f) -> vec3f {
  let xy = ((position / frame.display.xy) * 2.0 - 1.0) * vec2f(1, -1) / frame.projection.xy - frame.projection.zw;
  let ray = select(frame.forward.xyz, normalize(frame.forward.xyz + frame.right.xyz * xy.x + frame.up.xyz * xy.y), frame.eye.w > 0.0);
  return skyAt(ray, frame.display.z) * (frame.sky.w * frame.display.w);
}
` : '';
  const screen = `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1.0, 3.0, i == 1u), select(-1.0, 3.0, i == 2u), 1.0, 1.0);
}
`;
  if (composite === 'linear' || composite === 'opaque') return common + transfer + panorama + screen + `
@group(1) @binding(0) var picture: ${composite === 'opaque' ? 'texture_multisampled_2d' : 'texture_2d'}<f32>;
@fragment fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let p = vec2u(position.xy);
  ${composite === 'opaque' ? `let a = textureLoad(picture, p, 0);
  let b = textureLoad(picture, p, 1);
  let c = textureLoad(picture, p, 2);
  let d = textureLoad(picture, p, 3);
  // Samples hold sqrt(light / 4) and binary coverage. Squaring
  // recovers each sample's contribution to the linear average.
  let sum = a * a + b * b + c * c + d * d;
  let lit = vec4f(sum.rgb, 0.25 * sum.a);` : 'let lit = textureLoad(picture, p, 0);'}
  var backdrop = frame.background.xyz;
  ${backdrop ? 'if (frame.display.w >= 0.0 && lit.a < 1.0) { backdrop = saturate(toneMap(shown(position.xy))); }' : ''}
  // Premultiplied by coverage, already tone mapped. Fill the uncovered
  // area in linear light, then encode the finished pixel once.
  return vec4f(srgb(saturate(lit.rgb + backdrop * (1.0 - lit.a))), 1.0);
}
`;
  if (composite) return common + transfer + panorama + screen + `
@group(0) @binding(2) var smoothRead: sampler;
@group(1) @binding(0) var picture: texture_2d<f32>;
${Array.from({ length: 5 }, (_, i) => `@group(1) @binding(${i + 1}) var blur${i}: texture_2d<f32>;`).join('\n')}
fn spill(image: texture_2d<f32>, pixel: vec2f) -> vec3f {
  return textureSampleLevel(image, smoothRead, pixel / vec2f(textureDimensions(image)), 0.0).rgb;
}
@fragment fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let lit = textureLoad(picture, vec2u(position.xy), 0);
  let glow = (spill(blur0, position.xy / 2.0) + spill(blur1, position.xy / 4.0) +
    spill(blur2, position.xy / 8.0) + spill(blur3, position.xy / 16.0) + spill(blur4, position.xy / 32.0)) * (frame.effects.y / 5.0);
  var backdrop = frame.background.xyz;
  if (frame.display.w >= 0.0 && lit.a < 1.0) { backdrop = saturate(toneMap(shown(position.xy))); }
  let covered = toneMap(lit.rgb / max(1e-6, lit.a) + glow);
  return vec4f(srgb(saturate(mix(backdrop + toneMap(glow), covered, lit.a))), 1.0);
}
`;
  if (backdrop) return common + transfer + panorama + screen + `
@fragment fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return vec4f(srgb(toneMap(shown(position.xy))), 1.0);
}
`;
  // The two layers share the camera projection. The reflection flips
  // the world about the waterline, the lower view stores light and the
  // fraction transmitted along the unbent ray (see graphics.waterLens).
  const clip = capture === 'reflection' ? 'if (dot(v.point, frame.mirrorPlane.xyz) < frame.mirrorPlane.w) { discard; }'
    : capture === 'below' ? 'if (v.point.y > waterTop()) { discard; }' : '';
  const under = capture === 'below' ? `
@group(0) @binding(12) var<storage, read> lens: array<f32>;
// A computed sheet stores curvature and height in local units.
fn waterTop() -> f32 {
  if (frame.effects.w > 0.0) { return frame.water.x + lens[16384u] * frame.effects.w; }
  return frame.water.z;
}
fn curvature(p: vec2i, size: i32) -> f32 {
  let at = clamp(p, vec2i(0), vec2i(size - 1));
  return lens[at.x + at.y * size] / select(1.0, frame.effects.w, frame.effects.w > 0.0);
}
fn lensLight(point: vec3f, toSun: vec3f) -> f32 {
  let deep = frame.water.x - point.y;
  let size = frame.water.w;
  if (size == 0.0 || deep <= 0.0) { return 1.0; }
  let lean = length(toSun.xz) * 0.75;
  let along = deep * 0.75 / sqrt(1.0 - lean * lean);
  let uv = (point.xz + toSun.xz * along - frame.lens.xy) / frame.lens.zw * size - 0.5;
  if (any(uv < vec2f(-0.5)) || any(uv > vec2f(size - 0.5))) { return 1.0; }
  let cell = vec2i(floor(uv));
  let amount = fract(uv);
  let edge = i32(size);
  let change = mix(
    mix(curvature(cell, edge), curvature(cell + vec2i(1, 0), edge), amount.x),
    mix(curvature(cell + vec2i(0, 1), edge), curvature(cell + 1, edge), amount.x), amount.y);
  return 1.0 / max(0.25, abs(1.0 + deep * 0.25 * change));
}
` : '';
  const water = mirror ? `
@group(0) @binding(11) var pool: texture_2d_array<f32>;
fn inPool(p: vec2f, layer: i32) -> vec4f {
  return textureLoad(pool, clamp(vec2i(floor(p)), vec2i(0), vec2i(frame.display.xy) - 1), layer, 0);
}
fn atPixel(point: vec3f) -> vec2f {
  let delta = point - frame.eye.xyz;
  let depth = select(1.0, max(dot(delta, frame.forward.xyz), 0.05), frame.eye.w > 0.0);
  let plane = vec2f(dot(delta, frame.right.xyz), dot(delta, frame.up.xyz)) / depth + frame.projection.zw;
  return (plane * frame.projection.xy * vec2f(0.5, -0.5) + 0.5) * frame.display.xy;
}
fn atLevel(v: Varying) -> vec2f {
  let rise = v.point.y - frame.water.x;
  if (rise <= 1e-6) { return v.projected.xy; }
  let sight = select(frame.forward.xyz, v.point - frame.eye.xyz, frame.eye.w > 0.0);
  let back = rise / min(sight.y, -0.05 * length(sight));
  return atPixel(vec3f(v.point.x + sight.x * back, frame.water.x, v.point.z + sight.z * back));
}
fn distortion(v: Varying) -> f32 {
  return (0.001 + 1.0 / select(v.depth, distance(v.point, frame.eye.xyz), frame.eye.w > 0.0)) * material.pool.x;
}
fn reflected(v: Varying, n: vec3f) -> vec4f {
  if (material.pool.z > 0.0) { return inPool(v.projected.xy, 0); }
  let base = atLevel(v);
  let delta = n.xz * distortion(v) * frame.display.xy;
  // Search back towards the original pixel at silhouette gaps.
  for (var i = 0; i < 5; i++) {
    let p = base + delta * max(1.0 - 0.5 * f32(i), 0.0) + vec2f(0.0, f32(max(0, i - 2)));
    let held = inPool(p, 0);
    if (held.a > 0.0) { return held; }
  }
  return vec4f(0.0);
}
fn below(point: vec3f, ray: vec3f, deep: f32) -> vec4f {
  let along = max(0.0, point.y - frame.water.x + deep) / max(-ray.y, 0.05);
  return inPool(atPixel(point + ray * along), 1);
}
fn throughWater(v: Varying, n: vec3f, toEye: vec3f) -> vec4f {
  if (material.pool.y <= 0.0) { return vec4f(0.0); }
  var held = inPool(v.projected.xy, 1);
  let cosine = saturate(dot(toEye, n));
  if (held.a > 0.0) {
    let turned = -0.75 * toEye + (0.75 * cosine - sqrt(1.0 - 0.5625 * (1.0 - cosine * cosine))) * n;
    let steep = material.pool.y * max(abs(toEye.y), 0.05);
    let deep = -log(max(held.a, 1e-4)) * steep;
    var bent = below(v.point, turned, deep);
    let shallow = -log(max(bent.a, 1e-4)) * steep;
    if (bent.a > 0.0 && shallow < deep * 0.6) { bent = below(v.point, turned, shallow); }
    if (bent.a > 0.0) { held = bent; }
  }
  return held * (0.98 - 0.98 * pow(1.0 - cosine, 5.0));
}
` : '';
  // Use exactly the same four drifting ground coordinates as the
  // software and WebGL renderers, with the image's first row at the bottom.
  const glints = drift ? `
fn rippleAt(uv: vec2f) -> vec3f {
  return texel(image1, read1, uv * vec2f(1.0, -1.0), 8.0);
}
fn drifted(v: Varying, axis: vec3f, toEye: vec3f, albedo: vec3f) -> vec3f {
  let time = frame.effects.z * material.glitter.w;
  let uv = v.point.xz;
  let noise = rippleAt(uv / 103.0 + time / vec2f(17.0, 29.0))
    + rippleAt(uv / 107.0 - time / vec2f(-19.0, 31.0))
    + rippleAt(uv / vec2f(8907.0, 9803.0) + time / vec2f(101.0, 97.0))
    + rippleAt(uv / vec2f(1091.0, 1027.0) - time / vec2f(109.0, -113.0));
  let sn = normalize((noise.xzy * 0.5 - 1.0) * vec3f(1.5, 1.0, 1.5) + axis - vec3f(0.0, 1.0, 0.0));
  let delta = sn.xz * distortion(v);
  let held = inPool(atLevel(v) + delta * frame.display.xy, 0);
  ${imaged ? `let offset = 2.0 * delta / frame.projection.xy;
  var ray = select(frame.forward.xyz, (v.point - frame.eye.xyz) / v.depth + frame.right.xyz * offset.x - frame.up.xyz * offset.y, frame.eye.w > 0.0);
  ray.y = abs(ray.y);
  let gleam = skyAt(normalize(ray), 0.0);` : 'let gleam = frame.sky.xyz;'}
  let light = mix(gleam, held.rgb / frame.sky.w, held.a);
  let spark = pow(max(0.0, dot(toEye, reflect(-frame.toSun.xyz, sn))), 100.0) * 2.0;
  let matte = max(dot(frame.toSun.xyz, sn), 0.0) * 0.15;
  let theta = saturate(dot(toEye, sn));
  let mirrored = 0.02 + 0.98 * pow(1.0 - theta, 5.0);
  return mix(material.glitter.rgb * matte + theta * albedo, light + material.glitter.rgb * spark, mirrored);
}
` : '';
  const finish = `
@fragment fn cover(${capture ? 'v: Varying' : ''}) -> @location(0) vec4f { ${clip} return vec4f(0); }
fn outputColor(c: vec3f, depth: f32${mirror ? ', beyond: vec3f' : ''}) -> vec4f {
  let f = frame.fogRange;
  var amount = 0.0;
  var result = c;
  if (${fogged ? 'frame.fog.w > 0.0' : 'false'}) {
    let through = f.x * depth;
    amount = 1.0 - exp(-through * through);
    if (f.y > 0.0) { amount = saturate((depth - f.x) / (f.y - f.x)); }
    if (f.z > 0.0) { amount = amount * amount * (3.0 - 2.0 * amount); }
    if (frame.fog.w == 1.0) { result = mix(c, frame.fog.xyz, amount); }
    if (frame.fog.w == 2.0) { result = linear(mix(srgb(c), frame.fog.xyz, amount)); }
  }
  let exposed = result * frame.sky.w${mirror ? ' + beyond' : ''};
  // Outside bloom, refraction reads the tone-mapped opaque picture.
  // Keep that picture in linear light until after the MSAA resolve.
  var code = ${linearDisplay ? (toned ? 'toneMap(exposed)' : 'exposed') :
    raw ? 'exposed' : toned ? 'srgb(toneMap(exposed))' : 'srgb(exposed)'};
  if (${fogged ? 'frame.fog.w == 3.0' : 'false'}) {
    code = ${linearDisplay ? 'linear(mix(srgb(code), frame.fog.xyz, amount))' :
      raw ? 'mix(code, linear(frame.fog.xyz), amount)' : 'mix(code, frame.fog.xyz, amount)'};
  }
  ${compactColor ? `// A single sample at or above 4 saturates even an otherwise dark
  // pixel. Preserve that headroom and give shadows more precision.
  return vec4f(sqrt(saturate(code * 0.25)), 1.0);` :
    `return vec4f(code, ${horizon ? '1.0' : capture ? '1.0 - material.finish.z' : 'material.finish.y'});`}
}
`;
  const project = `
  let delta = point - frame.eye.xyz;
  let xy = vec2f(dot(delta, frame.right.xyz), dot(delta, frame.up.xyz)) * frame.projection.xy;
  let depth = dot(delta, frame.forward.xyz);
  o.depth = depth;
  let near = 0.05;
  let far = 50000.0;
  if (frame.eye.w > 0.0) {
    o.projected = vec4f(xy + frame.projection.zw * frame.projection.xy * depth, (depth - near) * far / (far - near), depth);
  } else {
    o.projected = vec4f(xy, (depth - near) / (far - near), 1.0);
  }
`;
  const filter = `
fn nine(source: texture_depth_2d_array, cell: vec2f, size: f32, reference: f32, i: i32) -> f32 {
  // Four bilinear comparisons form an equally weighted 3 by 3 kernel.
  let u = vec4f(cell - 1.0 / 6.0, cell + 7.0 / 6.0) / size;
  return 0.25 * (textureSampleCompareLevel(source, compareDepth, u.xy, i, reference) +
    textureSampleCompareLevel(source, compareDepth, u.zy, i, reference) +
    textureSampleCompareLevel(source, compareDepth, u.xw, i, reference) +
    textureSampleCompareLevel(source, compareDepth, u.zw, i, reference));
}
fn boundary(cell: vec2f, size: f32, reference: f32, i: i32) -> f32 {
  var open = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let at = cell + vec2f(f32(x), f32(y));
      if (any(at < vec2f(0)) || any(at >= vec2f(size))) { open += 1.0; }
      else { open += textureSampleCompareLevel(depths, compareDepth, (at + 0.5) / size, i, reference); }
    }
  }
  return open / 9.0;
}
`;
  // Match the normal lift for the 3x3 sun filter in stage-gl.mjs.
  const sunLift = 'clamp(4.25 * sqrt(max(1.0 - facing * facing, 0.0)) - 2.0 * abs(facing) * steep, 0.5, 4.0)';
  // For a planar matte surface under the sun and hemisphere, only
  // visibility and fog change per pixel. Project the single sun map
  // at the vertices and interpolate its coordinates at covered samples.
  if (vertexLight) return common + bindings + transfer + finish + filter + `
struct Flat {
  @builtin(position) projected: vec4f,
  @location(0) ${flatTint}base: vec3f,
  @location(1) depth: f32,
  ${shadowed ? '@location(2) @interpolate(flat) direct: vec3f, @location(3) @interpolate(perspective, centroid) sun: vec3f,' : ''}
}
@vertex fn vs(corner: Corner) -> Flat {
  ${prepare}
  var o: Flat;
  let point = placed(v);
  let n = rotate(v.spin, v.yawScale, v.normal);
  let unit = normalize(n);
  let sky = mix(frame.ground.xyz, frame.sky.xyz, saturate(0.5 + 0.5 * unit.y));
  let toSun = frame.toSun.xyz;
  let direct = v.glow * frame.sun.xyz * max(0.0, dot(unit, toSun));
  o.base = v.glow * sky + direct;
  ${shadowed ? `let size = frame.lightX.w;
  let area = frame.area[0];
  let deep = frame.deep.x;
  let facing = dot(n, toSun);
  o.direct = direct * frame.toSun.w * saturate(facing * 5.0);
  let steep = 1.0 + 1.5 * min(10.0, sqrt(max(0.0, 1.0 - facing * facing)) / max(abs(facing), 1e-6));
  let offset = point + n * (area.w / size * ${sunLift}) - area.xyz;
  let uv = (vec2f(dot(offset, frame.lightX.xyz), dot(offset, frame.lightY.xyz)) / area.w * 0.5 + 0.5) * size;
  o.sun = vec3f(uv, 0.5 - dot(offset, toSun) / deep * 0.5 - steep * area.w / deep / size);` : ''}
  ${project}
  return o;
}
@fragment fn fs(v: Flat) -> @location(0) vec4f {
  var result = v.base;
  ${shadowed ? `if (any(v.direct > vec3f(0))) {
    let cell = floor(v.sun.xy);
    let size = frame.lightX.w;
    var open: f32;
    if (all(cell >= vec2f(1)) && all(cell < vec2f(size - 1.0))) {
      open = nine(depths, cell, size, v.sun.z, 0);
    } else { open = boundary(cell, size, v.sun.z, 0); }
    result -= v.direct * (1.0 - open);
  }` : ''}
  return outputColor(result, v.depth);
}
`;
  // Each refracted ray reads the same opaque picture, before panes.
  // Without bloom this picture already includes the sky and tone curve.
  const optics = glass ? `
@group(0) @binding(10) var backdropImage: texture_2d<f32>;
fn backdropAt(p: vec2i) -> vec3f {
  let at = clamp(p, vec2i(0), vec2i(frame.display.xy) - 1);
  let pixel = textureLoad(backdropImage, at, 0);
  ${raw ? `var sky = frame.background.xyz;
  ${imaged ? 'if (pixel.a < 1.0 && frame.display.w >= 0.0) { sky = saturate(toneMap(shown(vec2f(at) + 0.5))); }' : ''}
  return pixel.rgb + (1.0 - pixel.a) * sky;` : 'return linear(pixel.rgb);'}
}
fn backdropRead(p: vec2f) -> vec3f {
  let i = vec2i(floor(p));
  let f = fract(p);
  return mix(mix(backdropAt(i), backdropAt(i + vec2i(1, 0)), f.x),
    mix(backdropAt(i + vec2i(0, 1)), backdropAt(i + 1), f.x), f.y);
}
fn transmittedBand(v: Varying, n: vec3f, toEye: vec3f, cosine: f32, rough: f32, ior: f32) -> vec3f {
  let outgoing = sqrt(max(0.0, 1.0 - (1.0 - cosine * cosine) / (ior * ior)));
  let distance = v.scale * material.extra.z / max(0.05, outgoing);
  let delta = v.point - frame.eye.xyz + distance * (-toEye / ior + (cosine / ior - outgoing) * n);
  let depth = select(1.0, max(dot(delta, frame.forward.xyz), 0.05), frame.eye.w > 0.0);
  let projected = vec2f(dot(delta, frame.right.xyz), dot(delta, frame.up.xyz)) / depth + frame.projection.zw;
  let uv = projected * frame.projection.xy * vec2f(0.5, -0.5) + 0.5;
  let p = uv * frame.display.xy - 0.5;
  var held = backdropRead(p);
  let blur = min(12.0, rough * rough * 0.5 * frame.projection.y * frame.display.y * distance / depth);
  if (blur > 0.25) {
    let du = vec2f(blur, 0.0);
    held = (held * 2.0 + backdropRead(p - du) + backdropRead(p + du) + backdropRead(p - du.yx) + backdropRead(p + du.yx)) / 6.0;
  }
  let ratio = (ior - 1.0) / (ior + 1.0);
  let passed = select((1.0 - ratio * ratio) * (1.0 - pow(1.0 - cosine, 5.0)), 1.0, ior == 1.0);
  let tint = material.extinction;
  if (distance * tint.a > 0.0) { held *= pow(tint.rgb, vec3f(distance * tint.a)); }
  return held * passed;
}
fn transmit(v: Varying, n: vec3f, toEye: vec3f, rough: f32) -> vec3f {
  let cosine = saturate(dot(n, toEye));
  let ior = material.extra.y;
  var passed = transmittedBand(v, n, toEye, cosine, rough, ior);
  if (material.extra.w > 0.0) {
    let by = (ior - 1.0) * 0.025 * material.extra.w;
    passed.r = transmittedBand(v, n, toEye, cosine, rough, ior - by).r;
    passed.b = transmittedBand(v, n, toEye, cosine, rough, ior + by).b;
  }
  return passed;
}
` : '';
  // An omnidirectional lamp uses the six cardinal directions. The
  // dominant component picks the same layer at ties as graphics.lampFace.
  const localLight = localShadows ? `
@group(0) @binding(13) var lampDepth: texture_depth_2d_array;
@group(0) @binding(14) var lampScreens: texture_depth_2d_array;
@group(0) @binding(15) var lampPass: texture_2d_array<f32>;

fn lampLayer(lamp: Lamp, delta: vec3f) -> i32 {
  let first = i32(lamp.at.w);
  if (lamp.shape.w > 0.0) { return first; }
  let a = abs(delta);
  if (a.x >= a.y && a.x >= a.z) { return first + select(1, 0, delta.x > 0.0); }
  if (a.y >= a.z) { return first + select(3, 2, delta.y > 0.0); }
  return first + select(5, 4, delta.z > 0.0);
}

// A perspective plane has constant slope in reciprocal distance. Use
// two steps on each side to distinguish its slope from a discontinuity.
// This is the same nine-cell test as the WebGL and software paths.
fn lampEdge(cell: vec2i, size: i32, reference: f32, face: i32, volume: bool) -> f32 {
  var stored: array<f32, 49>;
  let last = vec2i(size - 1);
  for (var y = 0; y < 7; y++) {
    for (var x = 0; x < 7; x++) {
      let at = clamp(cell + vec2i(x, y) - 3, vec2i(0), last);
      stored[y * 7 + x] = 1.0 / textureLoad(lampDepth, at, face, 0);
    }
  }
  var open = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let at = cell + vec2i(x, y);
      if (any(at < vec2i(0)) || any(at > last)) { open += 1.0; continue; }
      let i = (y + 3) * 7 + x + 3;
      let here = stored[i];
      if (volume) { open += select(0.0, 1.0, 1.0 / reference >= here); continue; }
      let left = min(abs(stored[i-1] - here), abs(stored[i-2] - stored[i-1]));
      let right = min(abs(stored[i+1] - here), abs(stored[i+2] - stored[i+1]));
      let bottom = min(abs(stored[i-7] - here), abs(stored[i-14] - stored[i-7]));
      let top = min(abs(stored[i+7] - here), abs(stored[i+14] - stored[i+7]));
      let same = (f32(abs(x)) + 0.5) * max(left, right) + (f32(abs(y)) + 0.5) * max(bottom, top);
      if (1.0 / reference >= here - same) { open += 1.0; }
    }
  }
  return open / 9.0;
}
fn lampOpen(lamp: Lamp, point: vec3f, normal: vec3f, volume: bool) -> f32 {
  if (lamp.toward.w <= 0.0) { return 1.0; }
  let delta = point - lamp.at.xyz;
  let face = lampLayer(lamp, delta);
  let view = frame.views[face];
  let spread = view.eye.w;
  let reach = view.aim.w;
  let size = view.right.w;
  let first = dot(delta, view.aim.xyz);
  if (first <= reach * 0.001) { return 1.0; }
  let offset = delta + normal * (first * spread / size * 4.0);
  let along = dot(offset, view.aim.xyz);
  if (along <= reach * 0.001) { return 1.0; }
  let plane = vec2f(dot(offset, view.right.xyz), dot(offset, view.up.xyz)) / (along * spread);
  let cell = floor((plane * 0.5 + 0.5) * size);
  let reference = along / reach * select(1.0 - 1.0 / size, 1.0, volume);
  let inside = all(cell >= vec2f(1.0)) && all(cell < vec2f(size - 1.0));
  var open = 1.0;
  if (volume && inside) {
    open = nine(lampDepth, cell, size, reference, face);
  } else if (!inside || nine(lampDepth, cell, size, reference, face) <= 0.999) {
    if (inside && nine(lampDepth, cell, size, reference * 0.95, face) < 0.001) { return 1.0 - lamp.toward.w; }
    open = lampEdge(vec2i(cell), i32(size), reference, face, volume);
  }
  ${filtered ? `if (open > 0.0) {
    open *= shadeThrough(lampScreens, lampPass, vec2i(cell), i32(size), along / reach * select(1.0 - 2.0 / size, 1.0, volume), face);
  }` : ''}
  return 1.0 - lamp.toward.w * (1.0 - open);
}
` : '';
  return common + bindings + varyings + transfer + panorama + finish + filter + optics + water + under + glints + localLight + medium + sphereProgram + panelProgram + filmProgram + grainProgram + `
// Visible opaque surfaces can also lie behind the nearest translucent
// caster. Keep its transmission separately so it cannot shade itself.
fn shadeThrough(z: texture_depth_2d_array, passMap: texture_2d_array<f32>, cell: vec2i, size: i32, reference: f32, i: i32) -> f32 {
  var open = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let at = cell + vec2i(x, y);
      if (any(at < vec2i(0)) || any(at >= vec2i(size)) || reference <= textureLoad(z, at, i, 0)) {
        open += 1.0;
      } else { open += textureLoad(passMap, at, i, 0).r; }
    }
  }
  return open / 9.0;
}
fn through(point: vec3f, n: vec3f, volume: bool) -> f32 {
  let size = frame.lightX.w;
  for (var i = 0; i < i32(frame.lightY.w); i++) {
    let area = frame.area[i];
    let delta = point + n * (area.w / size * 0.5) - area.xyz;
    let cell = floor((vec2f(dot(delta, frame.lightX.xyz), dot(delta, frame.lightY.xyz)) / area.w * 0.5 + 0.5) * size);
    if (i + 1 < i32(frame.lightY.w) && (any(cell < vec2f(1.0)) || any(cell >= vec2f(size - 1.0)))) { continue; }
    let reference = 0.5 - dot(delta, frame.toSun.xyz) / frame.deep[i] * 0.5 - select(2.0 * area.w / frame.deep[i] / size, 0.0, volume);
    return shadeThrough(veilDepth, veilPass, vec2i(cell), i32(size), reference, i);
  }
  return 1.0;
}
fn shadow(point: vec3f, n: vec3f, volume: bool) -> f32 {
  let size = frame.lightX.w;
  let facing = abs(dot(n, frame.toSun.xyz));
  let steep = select(1.0 + 1.5 * min(10.0, sqrt(max(0.0, 1.0 - facing * facing)) / max(facing, 1e-6)), 0.0, volume);
  for (var i = 0; i < i32(frame.lightY.w); i++) {
    let area = frame.area[i];
    let delta = point + n * (area.w / size * ${sunLift}) - area.xyz;
    let cell = floor((vec2f(dot(delta, frame.lightX.xyz), dot(delta, frame.lightY.xyz)) / area.w * 0.5 + 0.5) * size);
    let reference = 0.5 - dot(delta, frame.toSun.xyz) / frame.deep[i] * 0.5 - steep * area.w / frame.deep[i] / size;
    if (all(cell >= vec2f(1)) && all(cell < vec2f(size - 1.0))) {
      return nine(depths, cell, size, reference, i);
    }
    if (i + 1 == i32(frame.lightY.w)) { return boundary(cell, size, reference, i); }
  }
  return 1.0;
}
@vertex fn vs(corner: Corner) -> Varying {
  ${prepare}
  var o: Varying;
  o.point = placed(v);
  let n = rotate(v.spin, v.yawScale, v.normal);
  o.normal = n;
  ${casts ? 'o.covered = o.point; o.axis = n;' : ''}
  ${compact ? '' : `o.surface = v.surface;
  o.glow = v.glow;
  o.base = vec4f(${lit || vertexColors ? 'select(linear(v.tint), v.glow, v.surface.x < 0.0)' : 'v.tint'},
    0.48 + 0.48 * max(0.0, dot(n, vec3f(-0.34, 0.78, 0.49))));`}
  ${glass ? 'o.scale = v.yawScale.z;' : ''}
  ${textured ? 'o.uv = v.uv * material.layoutUv.xy;' : ''}
  ${tangentData ? 'o.tangent = vec4f(rotate(v.spin, v.yawScale, v.tangent.xyz), v.tangent.w);' : ''}
  ${channelData ? 'o.normalSurface = v.normalSurface; o.glowShade = v.glowShade;' : ''}
  let point = o.point;
  ${project}
  return o;
}
// Both backends choose a mip for the short axis and up to eight taps
// on the long one. Derivatives are evaluated before any divergent test.
fn texel(image: texture_2d<f32>, texSampler: sampler, uv: vec2f, anisotropy: f32) -> vec3f {
  let sx = dpdx(uv);
  let sy = dpdy(uv);
  let size = vec2f(textureDimensions(image));
  let px = sx * size;
  let py = sy * size;
  let across = dot(px, px);
  let down = dot(py, py);
  let wide = sqrt(max(across, down));
  if (anisotropy == 0.0 || wide <= 1.0) { return textureSampleLevel(image, texSampler, uv, 0.0).rgb; }
  let ratio = min(anisotropy, wide / max(1e-6, sqrt(min(across, down))));
  let level = max(0.0, log2(wide / ratio));
  let taps = u32(ceil(ratio - 0.001));
  let stretch = select(sy, sx, across >= down);
  var sum = vec3f(0.0);
  for (var j = 0u; j < taps; j++) {
    let at = uv + stretch * ((f32(j) + 0.5) / f32(taps) - 0.5);
    sum += textureSampleLevel(image, texSampler, at, level).rgb;
  }
  return sum / f32(taps);
}
fn mappedNormal(v: Varying, n: vec3f, uv: vec2f, relief: vec3f) -> vec3f {
  let dx = dpdx(v.point);
  let dy = dpdy(v.point);
  let du = dpdx(uv);
  let dv = dpdy(uv);
  var tangent = cross(dy, n) * du.x + cross(n, dx) * dv.x;
  var other = -cross(dy, n) * du.y - cross(n, dx) * dv.y;
  ${tangentData ? `if (dot(v.tangent.xyz, v.tangent.xyz) > 0.0) {
    tangent = v.tangent.xyz - n * dot(n, v.tangent.xyz);
    other = cross(n, tangent) * sign(v.tangent.w);
  }` : ''}
  let size = max(dot(tangent, tangent), dot(other, other));
  if (size < 1e-16) { return n; }
  let bump = relief * 2.0 - 1.0;
  return normalize((tangent * bump.x + other * bump.y) * inverseSqrt(size) * material.controls.w + n * bump.z);
}

fn fresnel(cosine: f32) -> f32 {
  return exp2((-5.55473 * cosine - 6.98316) * cosine);
}
fn direct(n: vec3f, eye: vec3f, direction: vec3f, cosine: f32, view: f32, rough: f32, dull: vec3f, base: vec3f, regain: vec3f, filmSpec: vec4f, grain: vec3f) -> vec3f {
  let h = normalize(eye + direction);
  let a2 = rough * rough * rough * rough;
  let peak = max(0.0, dot(n, h));
  let spread = peak * peak * (a2 - 1.0) + 1.0;
  let g = 0.5 / max(1e-6, cosine * sqrt(a2 + (1.0 - a2) * view * view) + view * sqrt(a2 + (1.0 - a2) * cosine * cosine));
  let edge = fresnel(max(0.0, dot(eye, h)));
  let shine = mix(base + (1.0 - base) * edge, filmSpec.rgb, filmSpec.a);
  let plain = a2 / (spread * spread) * g;
  let lobe = ${grainProgram ? 'grainLobe(grain, n, eye, direction, h, view, cosine, rough * rough, plain)' : 'plain'};
  return dull * (0.96 - 0.96 * edge) + lobe * shine * regain;
}
fn sky(y: f32) -> vec3f {
  return mix(frame.ground.xyz, frame.sky.xyz, saturate(0.5 + 0.5 * y));
}
fn reflectance(rough: f32, view: f32) -> vec2f {
  return textureSampleLevel(brdf, smoothRead, vec2f(rough, view), 0.0).rg;
}
fn environment(ray: vec3f, n: vec3f, rough: f32) -> vec3f {
  ${imaged ? `let alpha = rough * rough;
  return skyAt(normalize(mix(ray, n, alpha * alpha)), rough);` : 'return sky(clamp(ray.y / max(rough, 0.05), -1.0, 1.0));'}
}
fn attending(lamp: Lamp, toward: vec3f, distance: f32) -> f32 {
  let range = lamp.shape;
  let t = distance / range.x;
  let edge = max(0.0, 1.0 - t * t * t * t);
  let fall = edge * edge / max(distance * distance, 0.01);
  if (range.w <= 0.0) { return fall; }
  let f = saturate((-dot(toward, lamp.toward.xyz) - range.y) / max(1e-6, range.z - range.y));
  return fall * f * f * (3.0 - 2.0 * f);
}

${air}
${horizon ? screen.replace('fn vs(', 'fn skyVS(') + horizon : ''}
@fragment fn fs(v: Varying${doubleSided ? ', @builtin(front_facing) showingFront: bool' : ''}) -> @location(0) vec4f {
  let side = ${doubleSided ? 'select(-1.0, 1.0, showingFront)' : '1.0'};
  let tex = ${paint ? colorSample(0, 'v.uv') : 'vec3f(1.0)'};
  if (!${lit}) {
    let color = ${vertexColors ? 'srgb(' + baseColor + ' * tex)' : paint ? 'srgb(linear(' + baseColor + ') * tex)' : baseColor};
    ${faceted && !compact ? doubleSided ?
      'let flatLight = 0.48 + 0.48 * max(0.0, dot(v.normal * side, vec3f(-0.34, 0.78, 0.49)));' :
      'let flatLight = v.base.w;' : `let face = normalize(cross(dpdy(v.point), dpdx(v.point)));
    let flatLight = 0.48 + 0.48 * max(0.0, dot(face, vec3f(-0.34, 0.78, 0.49)));`}
    return vec4f(color * flatLight, material.finish.y);
  }
  ${medium ? `let sampleAt = waterPoint(v.point, v.projected.xy);
  let sightLine = select(-frame.forward.xyz, normalize(frame.eye.xyz - sampleAt), frame.eye.w > 0.0);
  let rayDepth = dot(sampleAt - frame.eye.xyz, frame.forward.xyz);` : ''}
  let original = normalize(v.normal);
  let axis = original * side;
  let toEye = select(-frame.forward.xyz, normalize(frame.eye.xyz - v.point), frame.eye.w > 0.0);
  var albedo = ${baseColor} * tex;
  var factors = ${compact ? 'vec2f(material.paint.w, material.glow.w)' : 'v.surface.xy'};
  var emission = ${compact ? 'material.glow.rgb' : 'v.glow'};
  ${field ? `let shading = fieldAt(u32(material.controls.z), v.uv, v.point, axis, dot(axis, toEye), frame.up.w, factors, emission, material.values);
  albedo *= shading.color;
  factors = shading.factors;
  emission = shading.emission;` : ''}
  let separate = material.layoutUv.w > 0.0;
  ${normals && !drift ? `let normalUv = ${coords('normalSurface.xy')};
  let relief = ${sample(1, 'normalUv * material.layoutUv.z')};
  let n = mappedNormal(v, original, normalUv, relief) * side;` : 'let n = axis;'}
  ${surface ? 'factors *= ' + sample(2, coords('normalSurface.zw')) + '.bg;' : ''}
  ${glow ? 'emission *= ' + colorSample(3, coords('glowShade.xy')) + ';' : ''}
  let seen = ${shade ? sample(4, coords('glowShade.zw')) + '.r' : '1.0'}${sphereProgram ? ' * sphereSky(v.point, n)' : ''};
  ${mirror ? `let beyond = throughWater(v, n, toEye);
  albedo *= 1.0 - beyond.a;` : ''}
  ${drift ? 'let moving = drifted(v, axis, toEye, albedo);' : ''}
  let diffuse = ${imaged ? 'frame.sky.xyz * textureSampleLevel(irradiance, skySampler, directionUv(n), 0.0).rgb' : 'sky(n.y)'} * seen;
  let toSun = frame.toSun.xyz;
  let facing = dot(n, toSun);
  let outer = dot(axis, toSun);
  let coat = ${coated ? 'material.controls.x' : '0.0'};
  var sunlit = 1.0;
  let toView = transpose(mat3x3f(frame.right.xyz, frame.up.xyz, frame.forward.xyz));
  let d = max(abs(toView * dpdx(axis)), abs(toView * dpdy(axis)));
  let curve = max(d.x, max(d.y, d.z));
  ${shadowed ? `var normal = v.axis * side;
  ${faceted ? '' : `let geometric = cross(dpdx(v.point), dpdy(v.point));
  if (dot(geometric, geometric) > 0.0) { normal = normalize(geometric) * select(1.0, -1.0, dot(geometric, normal) < 0.0); }`}
  let edge = dot(normal, toSun);
  if (edge > 0.0 && (facing > 0.0 || (coat > 0.0 && outer > 0.0))) {
    sunlit = 1.0 - frame.toSun.w * min(1.0, edge * 5.0) * (1.0 - shadow(v.covered, normal, false)${filtered ? ' * through(v.covered, normal, false)' : ''});
  }` : ''}
  ${clip}
  ${capture === 'below' ? 'sunlit *= lensLight(v.point, toSun);' : ''}
  let isMatte = ${compact ? 'false' : matte ? 'true' : 'v.surface.x < 0.0'};
  let view = max(1e-4, dot(n, toEye));
  let coatView = max(1e-4, dot(axis, toEye));
  let rough = min(1.0, max(factors.y, 0.045) + curve);
  let coatRough = min(1.0, max(material.controls.y, 0.045) + curve);
  let metal = ${dielectricOnly ? '0.0' : 'factors.x'};
  ${glass ? `let ior = material.extra.y;
  let ratio = (ior - 1.0) / (ior + 1.0);
  let dielectric = ratio * ratio;
  let optical = material.extra.x;
  let transmitted = transmit(v, n, toEye, factors.y) * albedo * optical * (1.0 - metal) *
    (1.0 - coat * (0.04 + 0.96 * pow(max(0.0, 1.0 - coatView), 5.0)));` : 'let dielectric = 0.04; let optical = 0.0;'}
  let base = ${dielectricOnly ? 'vec3f(dielectric)' : 'mix(vec3f(dielectric), albedo, metal)'};
  let dull = albedo * (1.0 - metal) * (1.0 - optical);
  var filmSpec = vec4f(0.0);
  let grain = ${grainProgram ? 'grainAxis(n, v.tangent, material.grain.xyz)' : 'vec3f(0.0)'};
  var panelBase = base;
  var regain = vec3f(1.0);
  var result = vec3f(0.0);
  var top = vec3f(0.0);
  let directSun = ${medium ? 'waterSun(frame.sun.rgb, sampleAt, 2.0 * select(1.0, rayDepth, frame.eye.w > 0.0) / (frame.projection.y * frame.display.y), axis, sightLine)' : 'frame.sun.rgb'};
  if (isMatte) {
    result = albedo * (diffuse + directSun * (max(facing, 0.0) * sunlit));
  } else {
    let fit = reflectance(rough, view);
    regain = 1.0 + base * (1.0 / (fit.x + fit.y) - 1.0);
    let lost = 1.0 - fit.x - fit.y;
    ${filmProgram ? `let bare = vec3f(dielectric);
    let layer = material.film.xyz;
    let lower = filmReflect(bare, view, layer);
    let upper = ${dielectricOnly ? 'lower' : 'filmReflect(albedo, view, layer)'};
    filmSpec = vec4f(mix(lower, upper, metal), layer.z);
    let paint = filmIncident(lower, view, bare, layer.z);
    let start = filmIncident(upper, view, albedo, layer.z);
    panelBase = mix(paint, start, metal);
    let a = paint * fit.x + fit.y;
    let b = paint + (1.0 - paint) / 21.0;
    let clear = a + a * b / (1.0 - lost * b) * lost;` :
    `let start = ${dielectricOnly ? 'dielectric' : 'vec4f(albedo, dielectric)'};`}
    let once = start * fit.x + fit.y;
    let mean = start + (1.0 - start) / 21.0;
    let bounced = once + once * mean / (1.0 - lost * mean) * lost;
    let skyNormal = ${grainProgram ? 'grainSky(grain, n, toEye, rough)' : 'n'};
    var shine = environment(reflect(-toEye, skyNormal), skyNormal, rough) * seen;
    ${mirror && !drift ? `let held = reflected(v, n);
    let bounce = held.rgb * (seen / frame.sky.w);
    shine = select(mix(shine, bounce, held.a), shine * (1.0 - held.a) + bounce, material.pool.z > 0.0);` : ''}
    result = ${filmProgram ? 'dull * (1.0 - clear) * diffuse + mix(clear, bounced, metal) * shine' :
      dielectricOnly ? 'dull * (1.0 - bounced) * diffuse + bounced * shine' :
      'dull * (1.0 - bounced.a) * diffuse + mix(bounced.aaa, bounced.rgb, metal) * shine'} + emission;
    if (facing > 0.0) { result += direct(n, toEye, toSun, facing, view, rough, dull, base, regain, filmSpec, grain) * directSun * (facing * sunlit); }
    if (coat > 0.0) {
      let fitted = reflectance(coatRough, coatView);
      top = environment(reflect(-toEye, axis), axis, coatRough) * (0.04 * fitted.x + fitted.y) * seen;
      if (outer > 0.0) {
        top += direct(axis, toEye, toSun, outer, coatView, coatRough, vec3f(0.0), vec3f(0.04), vec3f(1.0), vec4f(0.0), vec3f(0.0)) * directSun * (outer * sunlit);
      }
    }
  }
  ${drift ? 'result = moving;' : ''}
  for (var i = 0; i < ${lamps}; i++) {
    let lamp = frame.lamps[i];
    let delta = lamp.at.xyz - v.point;
    let lengthToLamp = max(1e-7, length(delta));
    let toward = delta / lengthToLamp;
    let cosine = dot(n, toward);
    let front = dot(axis, toward);
    let share = attending(lamp, toward, lengthToLamp);
    if (share <= 0.0 || (cosine <= 0.0 && (coat <= 0.0 || front <= 0.0))) { continue; }
    let light = lamp.energy.rgb * share${localShadows ? ' * lampOpen(lamp, v.covered, v.axis * side, false)' : ''};
    if (cosine > 0.0) {
      if (isMatte) { result += albedo * light * cosine; }
      else { result += direct(n, toEye, toward, cosine, view, rough, dull, base, regain, filmSpec, grain) * light * cosine; }
    }
    if (coat > 0.0 && front > 0.0) {
      top += direct(axis, toEye, toward, front, coatView, coatRough, vec3f(0.0), vec3f(0.04), vec3f(1.0), vec4f(0.0), vec3f(0.0)) * light * front;
    }
  }
  ${panelProgram ? `result += panelLight(v.point, n, toEye, select(dull, albedo, isMatte), panelBase, rough, !isMatte, grain);
  if (coat > 0.0) { top += panelLight(v.point, axis, toEye, vec3f(0.0), vec3f(0.04), coatRough, true, vec3f(0.0)); }` : ''}
  if (coat > 0.0) {
    result = result * (1.0 - coat * (0.04 + 0.96 * fresnel(coatView))) + top * coat;
  }
  ${medium ? 'result = waterSight(result, sampleAt, sightLine, select(rayDepth, length(frame.eye.xyz - sampleAt), frame.eye.w > 0.0));' : ''}
  ${air ? `let airLength = select(v.depth, length(frame.eye.xyz - v.point), frame.eye.w > 0.0);
  let airOrigin = select(v.point - frame.forward.xyz * v.depth, frame.eye.xyz, frame.eye.w > 0.0);
  result = scatterAir(result, airOrigin, -toEye, airLength, v.projected.xy);` : ''}
  let color = outputColor(result, v.depth${mirror ? ', beyond.rgb' : ''});
  ${capture === 'below' ? `let distanceToSurface = max(0.0, frame.water.x - v.point.y) / max(abs(toEye.y), 0.05);
  let left = exp(-distanceToSurface / frame.water.y);
  if (color.a < 1.0) { return vec4f(color.rgb, color.a * left); }
  return vec4f(color.rgb * left, left);` : ''}
  ${capture === 'below' ? '' : glass ? `return vec4f(${raw ? 'color.rgb + transmitted' : 'srgb(linear(color.rgb) + transmitted)'}, color.a);` : 'return color;'}
}
`;
}
