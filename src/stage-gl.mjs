// This factory is serialized into web and offline players.
export function createStageRenderer(canvas, graphics, { preserveDrawingBuffer = false } = {}) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, preserveDrawingBuffer });
  if (!gl) return undefined;

  const vertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec3 tint;
    layout(location=3) in vec3 origin;
    layout(location=4) in vec2 rotation;
    layout(location=5) in float scale;
    layout(location=6) in vec2 uv;
    layout(location=7) in vec3 surface;
    layout(location=8) in vec3 glow;
    uniform vec3 eye;
    uniform vec3 forward;
    uniform vec3 right;
    uniform vec3 up;
    uniform vec2 projection;
    uniform bool perspective;
    uniform bool lit;
    flat out vec3 baseTint;
    flat out float lighting;
    flat out vec3 surfaceValues;
    flat out vec3 glowLight;
    flat out vec3 faceNormal;
    out vec3 worldNormal;
    out vec3 worldPoint;
    out float viewDepth;
    out vec2 texcoord;
    uniform vec2 tiling;

    void main() {
      mat2 yaw = mat2(rotation.x, -rotation.y, rotation.y, rotation.x);
      vec2 rotatedPosition = yaw * position.xz;
      vec3 world = vec3(rotatedPosition.x, position.y, rotatedPosition.y) * scale + origin;
      vec2 rotated = yaw * normal.xz;
      vec3 n = vec3(rotated.x, normal.y, rotated.y);
      baseTint = tint;
      lighting = 0.48 + 0.48 * max(0.0, dot(n, vec3(-0.34, 0.78, 0.49)));
      surfaceValues = surface;
      glowLight = glow;
      worldNormal = n;
      faceNormal = n;
      worldPoint = world;
      texcoord = uv * tiling;
      vec3 delta = world - eye;
      vec2 xy = vec2(dot(right, delta), dot(up, delta)) * projection;
      float depth = dot(forward, delta);
      viewDepth = depth;
      float near = 0.05;
      float far = 50000.0;
      if (perspective) {
        gl_Position = vec4(xy, ((far + near) * depth - 2.0 * near * far) / (far - near), depth);
      } else {
        gl_Position = vec4(xy, 2.0 * (depth - near) / (far - near) - 1.0, 1.0);
      }
    }
  `;
  const conversions = `
    vec3 toLinear(vec3 s) {
      return mix(s / 12.92, pow((s + 0.055) / 1.055, vec3(2.4)), greaterThan(s, vec3(0.04045)));
    }
    vec3 toSRGB(vec3 s) {
      return mix(s * 12.92, 1.055 * pow(s, vec3(1.0 / 2.4)) - 0.055, greaterThan(s, vec3(0.0031308)));
    }
  `;
  // The tone curve for light already scaled by the exposure.
  const toneCurve = `
    uniform int tone;
    vec3 fit(vec3 v) {
      return (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
    }
    vec3 toneMap(vec3 c) {
      if (tone == 1) {
        // Rows of the ACES input and output matrices (Hill's fit, as in Three.js).
        vec3 v = fit(vec3(dot(vec3(0.59719, 0.35458, 0.04823), c), dot(vec3(0.07600, 0.90834, 0.01566), c), dot(vec3(0.02840, 0.13383, 0.83777), c)) / 0.6);
        return clamp(vec3(dot(vec3(1.60475, -0.53108, -0.07367), v), dot(vec3(-0.10208, 1.10813, -0.00605), v), dot(vec3(-0.00327, -0.07276, 1.07602), v)), 0.0, 1.0);
      }
      if (tone == 2) {
        float low = min(c.r, min(c.g, c.b));
        c -= low < 0.08 ? low - 6.25 * low * low : 0.04;
        float peak = max(c.r, max(c.g, c.b));
        if (peak < 0.76) return c;
        float reduced = 1.0 - 0.24 * 0.24 / (peak + 0.24 - 0.76);
        float gray = 1.0 - 1.0 / (0.15 * (peak - reduced) + 1.0);
        return mix(c * reduced / peak, vec3(reduced), gray);
      }
      return c;
    }
  `;
  // Mirrors surfaceShader() and shadowMap() in graphics.mjs.
  const fragment = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    flat in vec3 baseTint;
    flat in float lighting;
    flat in vec3 surfaceValues;
    flat in vec3 glowLight;
    flat in vec3 faceNormal;
    in vec3 worldNormal;
    in vec3 worldPoint;
    in float viewDepth;
    in vec2 texcoord;
    uniform bool lit;
    uniform bool perspective;
    uniform vec3 eye;
    uniform vec3 forward;
    uniform vec3 right;
    uniform vec3 up;
    uniform vec3 toSun;
    uniform vec3 sunLight;
    uniform vec3 skyLight;
    uniform float shadows;
    uniform highp sampler2DShadow shadowDepths;
    uniform vec3 shadowCenter;
    uniform vec3 shadowRight;
    uniform vec3 shadowUp;
    uniform float shadowRadius;
    uniform float shadowSize;
    uniform int lampCount;
    uniform bool shadowed;
    uniform int spotCaster;
    uniform highp sampler2DShadow spotDepths;
    uniform vec3 spotAt;
    uniform vec3 spotToward;
    uniform vec3 spotRight;
    uniform vec3 spotUp;
    // spread, reach, size, strength
    uniform vec4 spotShape;
    uniform bool foggy;
    uniform vec3 lampAt[8];
    uniform vec3 lampLight[8];
    uniform vec3 lampToward[8];
    uniform vec4 lampShape[8];
    uniform vec4 fog;
    uniform vec2 fogRange;
    uniform float exposure;
    uniform bool raw;
    uniform bool textured;
    uniform bool softMaps;
    uniform sampler2D materialMap;
    uniform sampler2D normalMap;
    uniform float normalScale;
    uniform sampler2D surfaceMap;
    uniform sampler2D glowMap;
    uniform sampler2D shadeMap;
    uniform ivec3 mapped;
    uniform sampler2D skyShine;
    out vec4 color;
${conversions}    float sunShare(vec3 point, vec3 normal) {
      vec3 offset = point + normal * (shadowRadius / shadowSize * 4.0) - shadowCenter;
      vec2 cell = (vec2(dot(offset, shadowRight), dot(offset, shadowUp)) / shadowRadius * 0.5 + 0.5) * shadowSize;
      float depth = 0.5 - dot(offset, toSun) / shadowRadius * 0.5;
      vec2 base = floor(cell);
      // The depth texture compares in the sampler: a nearest-filtered lookup returns 1 where depth - 1 / shadowSize
      // is at or in front of the stored depth, the same test as a fetch and compare, in one step.
      float reference = depth - 1.0 / shadowSize;
      float open = 0.0;
      if (base.x >= 1.0 && base.y >= 1.0 && base.x < shadowSize - 1.0 && base.y < shadowSize - 1.0) {
        vec2 at = (base + 0.5) / shadowSize;
        float texel = 1.0 / shadowSize;
        for (int dy = -1; dy <= 1; dy++) {
          for (int dx = -1; dx <= 1; dx++) open += texture(shadowDepths, vec3(at + vec2(dx, dy) * texel, reference));
        }
        return open / 9.0;
      }
      for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
          vec2 at = base + vec2(dx, dy);
          if (at.x < 0.0 || at.y < 0.0 || at.x >= shadowSize || at.y >= shadowSize) open += 1.0;
          else open += texture(shadowDepths, vec3((at + 0.5) / shadowSize, reference));
        }
      }
      return open / 9.0;
    }
    // Mirrors spotShadowMap() in graphics.mjs: how much of lamp i's light is left at a point after the spot's shadows.
    float spotOpen(int i, vec3 point, vec3 normal) {
      if (i != spotCaster) return 1.0;
      float size = spotShape.z;
      float near = spotShape.y / 1000.0;
      float first = dot(point - spotAt, spotToward);
      if (first <= near) return 1.0;
      vec3 offset = point + normal * (first * spotShape.x / size * 4.0) - spotAt;
      float along = dot(offset, spotToward);
      if (along <= near) return 1.0;
      vec2 base = floor((vec2(dot(offset, spotRight), dot(offset, spotUp)) / (along * spotShape.x) * 0.5 + 0.5) * size);
      float reference = along / spotShape.y * (1.0 - 1.0 / size);
      float open = 0.0;
      if (base.x >= 1.0 && base.y >= 1.0 && base.x < size - 1.0 && base.y < size - 1.0) {
        vec2 middle = (base + 0.5) / size;
        for (int dy = -1; dy <= 1; dy++) {
          for (int dx = -1; dx <= 1; dx++) open += texture(spotDepths, vec3(middle + vec2(dx, dy) / size, reference));
        }
        return 1.0 - spotShape.w * (1.0 - open / 9.0);
      }
      for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
          vec2 at = base + vec2(dx, dy);
          if (at.x < 0.0 || at.y < 0.0 || at.x >= size || at.y >= size) open += 1.0;
          else open += texture(spotDepths, vec3((at + 0.5) / size, reference));
        }
      }
      return 1.0 - spotShape.w * (1.0 - open / 9.0);
    }
${toneCurve}    // Mirrors lampLight() in graphics.mjs. lampShape is reach, cone cosine, inner cosine, 1 for a spot.
    float lampShare(int i, vec3 toLamp, float distance) {
      vec4 shape = lampShape[i];
      if (distance >= shape.x) return 0.0;
      float edge = max(0.0, 1.0 - pow(distance / shape.x, 4.0));
      float share = edge * edge / max(distance * distance, 0.01);
      if (shape.w > 0.0) {
        float t = clamp((-dot(toLamp, lampToward[i]) - shape.y) / max(1e-6, shape.z - shape.y), 0.0, 1.0);
        share *= t * t * (3.0 - 2.0 * t);
      }
      return share;
    }
    vec3 direct(vec3 n, vec3 toEye, vec3 from, float cosine, float view, float roughness, vec3 matte, vec3 base, vec3 regain) {
      vec3 h = normalize(toEye + from);
      float alpha = roughness * roughness;
      float alpha2 = alpha * alpha;
      float peak = max(0.0, dot(n, h));
      float spread = peak * peak * (alpha2 - 1.0) + 1.0;
      float visible = 0.5 / max(1e-6, cosine * sqrt(alpha2 + (1.0 - alpha2) * view * view) + view * sqrt(alpha2 + (1.0 - alpha2) * cosine * cosine));
      float lobe = alpha2 / (spread * spread) * visible;
      float turn = max(0.0, dot(toEye, h));
      vec3 shine = base + (1.0 - base) * exp2((-5.55473 * turn - 6.98316) * turn);
      return matte * (1.0 - shine) + lobe * shine * regain;
    }
    // Mirrors texelSpread() and readTexel() in graphics.mjs: the level that fits the pixel's short side, and up to 8
    // reads along its long side.
    vec4 read(sampler2D map, vec2 sx, vec2 sy) {
      if (!softMaps) return texture(map, texcoord);
      vec2 size = vec2(textureSize(map, 0));
      vec2 px = sx * size, py = sy * size;
      float across = dot(px, px), down = dot(py, py);
      float wide = sqrt(max(across, down));
      if (!(wide > 1.0)) return textureLod(map, texcoord, 0.0);
      float ratio = min(8.0, wide / max(1e-6, sqrt(min(across, down))));
      float level = max(0.0, log2(wide / ratio));
      int taps = int(ceil(ratio - 1e-3));
      vec2 stretch = across >= down ? sx : sy;
      vec4 sum = vec4(0.0);
      for (int tap = 0; tap < taps; tap++) sum += textureLod(map, texcoord + stretch * ((float(tap) + 0.5) / float(taps) - 0.5), level);
      return sum / float(taps);
    }
    void main() {
      vec2 sx = dFdx(texcoord), sy = dFdy(texcoord);
      if (!lit) {
        vec3 tint = textured ? toSRGB(toLinear(read(materialMap, sx, sy).rgb) * toLinear(baseTint)) : baseTint;
        color = vec4(tint * lighting, 1.0);
        return;
      }
      vec3 albedo = toLinear(baseTint);
      if (textured) albedo *= toLinear(read(materialMap, sx, sy).rgb);
      vec3 n = normalize(worldNormal);
      vec3 plain = n;
      if (normalScale > 0.0) {
        // Mirrors bend() in graphics.mjs: the texture's axes across the surface come from screen-space changes.
        vec3 dx = dFdx(worldPoint), dy = dFdy(worldPoint);
        vec3 crossY = cross(dy, n), crossX = cross(n, dx);
        vec3 tangent = crossY * sx.x + crossX * sy.x;
        vec3 other = crossY * sx.y + crossX * sy.y;
        float size = max(dot(tangent, tangent), dot(other, other));
        if (size > 0.0) {
          vec3 value = read(normalMap, sx, sy).xyz * 2.0 - 1.0;
          float scale = inversesqrt(size);
          n = normalize(tangent * scale * value.x * normalScale - other * scale * value.y * normalScale + n * value.z);
        }
      }
      vec3 toEye = perspective ? normalize(eye - worldPoint) : -forward;
      float cosine = dot(n, toSun);
      float sunlit = shadowed && cosine > 0.0 ? 1.0 - shadows * (1.0 - sunShare(worldPoint, faceNormal)) : 1.0;
      float facing = max(0.0, cosine) * sunlit;
      vec3 result;
      vec3 openSky = mapped.z > 0 ? skyLight * read(shadeMap, sx, sy).r : skyLight;
      if (surfaceValues.x < 0.0) {
        result = albedo * (openSky + sunLight * facing);
        for (int i = 0; i < lampCount; i++) {
          vec3 toLamp = lampAt[i] - worldPoint;
          float distance = length(toLamp);
          toLamp /= distance;
          float reaching = lampShare(i, toLamp, distance) * max(0.0, dot(n, toLamp));
          if (reaching > 0.0) result += albedo * lampLight[i] * reaching * spotOpen(i, worldPoint, faceNormal);
        }
      } else {
        vec2 scaled = mapped.x > 0 ? read(surfaceMap, sx, sy).bg : vec2(1.0);
        float metallic = surfaceValues.x * scaled.x;
        // Measured along the camera's axes, as graphics.mjs and Three.js measure it.
        mat3 toView = transpose(mat3(right, up, forward));
        vec3 bend3 = max(abs(toView * dFdx(plain)), abs(toView * dFdy(plain)));
        float roughness = min(1.0, max(surfaceValues.y * scaled.y, 0.045) + max(max(bend3.x, bend3.y), bend3.z));
        float view = max(1e-4, dot(n, toEye));
        vec3 base = mix(vec3(0.04), albedo, metallic);
        vec2 fitted = texture(skyShine, vec2(roughness, view)).rg;
        vec3 matte = albedo * (1.0 - metallic);
        vec3 regain = 1.0 + base * (1.0 / (fitted.x + fitted.y) - 1.0);
        float lost = 1.0 - fitted.x - fitted.y;
        vec4 start = vec4(albedo, 0.04);
        vec4 once = start * fitted.x + fitted.y;
        vec4 mean = start + (1.0 - start) / 21.0;
        vec4 bounced = once + once * mean / (1.0 - lost * mean) * lost;
        result = (matte * (1.0 - bounced.a) + mix(bounced.aaa, bounced.rgb, metallic)) * openSky + (mapped.y > 0 ? glowLight * toLinear(read(glowMap, sx, sy).rgb) : glowLight);
        if (facing > 0.0) result += direct(n, toEye, toSun, cosine, view, roughness, matte, base, regain) * sunLight * facing;
        for (int i = 0; i < lampCount; i++) {
          vec3 toLamp = lampAt[i] - worldPoint;
          float distance = length(toLamp);
          toLamp /= distance;
          float lampCosine = dot(n, toLamp);
          float reaching = lampShare(i, toLamp, distance);
          if (reaching > 0.0 && lampCosine > 0.0) reaching *= spotOpen(i, worldPoint, faceNormal);
          if (reaching > 0.0 && lampCosine > 0.0) {
            result += direct(n, toEye, toLamp, lampCosine, view, roughness, matte, base, regain) * lampLight[i] * reaching * lampCosine;
          }
        }
      }
      if (foggy) result = mix(result, fog.rgb, clamp((viewDepth - fogRange.x) / (fogRange.y - fogRange.x), 0.0, 1.0));
      color = raw ? vec4(result * exposure, 1.0) : vec4(toSRGB(toneMap(result * exposure)), 1.0);
    }
  `;
  const shadowVertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=3) in vec3 origin;
    layout(location=4) in vec2 rotation;
    layout(location=5) in float scale;
    uniform vec3 toSun;
    uniform vec3 shadowCenter;
    uniform vec3 shadowRight;
    uniform vec3 shadowUp;
    uniform float shadowRadius;
    void main() {
      mat2 yaw = mat2(rotation.x, -rotation.y, rotation.y, rotation.x);
      vec2 rotated = yaw * position.xz;
      vec3 offset = vec3(rotated.x, position.y, rotated.y) * scale + origin - shadowCenter;
      gl_Position = vec4(dot(offset, shadowRight) / shadowRadius, dot(offset, shadowUp) / shadowRadius, -dot(offset, toSun) / shadowRadius, 1.0);
    }
  `;
  const shadowFragment = `#version 300 es
    void main() {}
  `;
  // A spot's view down its aim. The stored depth is distance along the aim as a share of reach, written per pixel.
  const spotVertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=3) in vec3 origin;
    layout(location=4) in vec2 rotation;
    layout(location=5) in float scale;
    uniform vec3 spotAt;
    uniform vec3 spotToward;
    uniform vec3 spotRight;
    uniform vec3 spotUp;
    uniform vec4 spotShape;
    out float along;
    void main() {
      mat2 yaw = mat2(rotation.x, -rotation.y, rotation.y, rotation.x);
      vec2 rotated = yaw * position.xz;
      vec3 offset = vec3(rotated.x, position.y, rotated.y) * scale + origin - spotAt;
      along = dot(offset, spotToward);
      float near = spotShape.y / 1000.0;
      float far = spotShape.y * 1000.0;
      gl_Position = vec4(dot(offset, spotRight) / spotShape.x, dot(offset, spotUp) / spotShape.x, (far + near) / (far - near) * along - 2.0 * far * near / (far - near), along);
    }
  `;
  const spotFragment = `#version 300 es
    precision highp float;
    uniform vec4 spotShape;
    in float along;
    void main() { gl_FragDepth = min(1.0, along / spotShape.y); }
  `;

  function compile(kind, source) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const reason = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(reason);
    }
    return shader;
  }

  const programs = [];
  function link(vertexSource, fragmentSource, names) {
    const linked = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
      const shader = compile(kind, source);
      gl.attachShader(linked, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(linked);
    if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) {
      const reason = gl.getProgramInfoLog(linked);
      gl.deleteProgram(linked);
      throw new Error(reason);
    }
    programs.push(linked);
    return [linked, Object.fromEntries(names.map(name => [name, gl.getUniformLocation(linked, name)]))];
  }
  // Bloom passes; each mirrors a step of bloom() in graphics.mjs.
  const screenVertex = `#version 300 es
    void main() {
      gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
    }
  `;
  const halveFragment = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D source;
    uniform float threshold;
    out vec4 color;
    vec3 kept(ivec2 at) {
      vec4 texel = texelFetch(source, at, 0);
      if (threshold < 0.0) return texel.rgb;
      float bright = dot(texel.rgb, vec3(0.2126, 0.7152, 0.0722));
      return bright > threshold ? texel.rgb * (bright - threshold) / bright : vec3(0.0);
    }
    void main() {
      ivec2 last = textureSize(source, 0) - 1;
      ivec2 at = ivec2(gl_FragCoord.xy) * 2;
      color = vec4((kept(min(at, last)) + kept(min(at + ivec2(1, 0), last)) + kept(min(at + ivec2(0, 1), last)) + kept(min(at + 1, last))) / 4.0, 1.0);
    }
  `;
  const spreadFragment = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D source;
    uniform ivec2 direction;
    out vec4 color;
    void main() {
      float weights[9] = float[9](1.0, 8.0, 28.0, 56.0, 70.0, 56.0, 28.0, 8.0, 1.0);
      ivec2 last = textureSize(source, 0) - 1;
      vec3 sum = vec3(0.0);
      for (int tap = -4; tap <= 4; tap++) sum += texelFetch(source, clamp(ivec2(gl_FragCoord.xy) + direction * tap, ivec2(0), last), 0).rgb * weights[tap + 4];
      color = vec4(sum / 256.0, 1.0);
    }
  `;
  const joinFragment = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D scene;
    uniform sampler2D levels[5];
    uniform float strength;
    uniform vec3 backdrop;
    out vec4 color;
    ${conversions}
    ${toneCurve}
    vec3 spill(sampler2D level, float size) {
      vec2 last = vec2(textureSize(level, 0) - 1);
      vec2 at = clamp(gl_FragCoord.xy / size - 0.5, vec2(0.0), last);
      vec2 corner = max(vec2(0.0), min(last - 1.0, floor(at)));
      vec2 part = at - corner;
      ivec2 a = ivec2(corner);
      ivec2 b = min(a + 1, ivec2(last));
      return mix(mix(texelFetch(level, a, 0).rgb, texelFetch(level, ivec2(b.x, a.y), 0).rgb, part.x),
        mix(texelFetch(level, ivec2(a.x, b.y), 0).rgb, texelFetch(level, b, 0).rgb, part.x), part.y);
    }
    void main() {
      vec3 added = (spill(levels[0], 2.0) + spill(levels[1], 4.0) + spill(levels[2], 8.0) + spill(levels[3], 16.0) + spill(levels[4], 32.0)) / 5.0 * strength;
      vec4 lit = texelFetch(scene, ivec2(gl_FragCoord.xy), 0);
      vec3 covered = lit.a > 0.0 ? toneMap(lit.rgb / lit.a + added) : vec3(0.0);
      color = vec4(toSRGB(clamp(mix(backdrop + toneMap(added), covered, lit.a), 0.0, 1.0)), 1.0);
    }
  `;
  const frameNames = ['toSun', 'shadowCenter', 'shadowRight', 'shadowUp', 'shadowRadius'];
  const spotNames = ['spotAt', 'spotToward', 'spotRight', 'spotUp', 'spotShape'];
  const names = ['eye', 'forward', 'right', 'up', 'projection', 'perspective', 'textured', 'softMaps', 'tiling', 'lit',
    'sunLight', 'skyLight', 'shadows', 'shadowDepths', 'shadowSize', 'fog', 'fogRange', 'exposure', 'tone', 'raw', 'materialMap', 'normalMap', 'normalScale', 'surfaceMap', 'glowMap', 'shadeMap', 'mapped', 'skyShine', 'lampCount', 'lampAt', 'lampLight', 'lampToward', 'lampShape', 'spotDepths', ...spotNames, ...frameNames];
  // The switches that hold for a whole frame are written into the shader as constants, one linked program per
  // combination met, so the compiler drops the branches a scene does not take instead of testing them per pixel.
  const variants = new Map();
  let program;
  let uniforms;
  function choose(lit, perspective, raw, tone, lamps, shadowed, foggy, spot) {
    const key = [lit, perspective, raw, tone, lamps, shadowed, foggy, spot].join();
    let variant = variants.get(key);
    if (!variant) {
      const fixed = source => source.replace('uniform bool lit;', `const bool lit = ${lit};`)
        .replace('uniform bool perspective;', `const bool perspective = ${perspective};`)
        .replace('uniform bool raw;', `const bool raw = ${raw};`)
        .replace('uniform int tone;', `const int tone = ${tone};`)
        .replace('uniform int lampCount;', `const int lampCount = ${lamps};`)
        .replace('uniform bool shadowed;', `const bool shadowed = ${shadowed};`)
        .replace('uniform int spotCaster;', `const int spotCaster = ${spot};`)
        .replace('uniform bool foggy;', `const bool foggy = ${foggy};`);
      variant = link(fixed(vertex), fixed(fragment), names);
      gl.useProgram(variant[0]);
      gl.uniform1i(variant[1].materialMap, 0);
      gl.uniform1i(variant[1].shadowDepths, 1);
      gl.uniform1i(variant[1].spotDepths, 11);
      gl.uniform1i(variant[1].skyShine, 7);
      gl.uniform1i(variant[1].normalMap, 6);
      gl.uniform1i(variant[1].surfaceMap, 8);
      gl.uniform1i(variant[1].glowMap, 9);
      gl.uniform1i(variant[1].shadeMap, 10);
      variants.set(key, variant);
    }
    [program, uniforms] = variant;
    gl.useProgram(program);
  }
  // Programs only some scenes use are linked when a frame first needs them, so a page opens without waiting on them.
  const later = make => {
    let made;
    return () => made ??= make();
  };
  const shadowPass = later(() => link(shadowVertex, shadowFragment, frameNames));
  const spotPass = later(() => link(spotVertex, spotFragment, spotNames));
  const floats = Boolean(gl.getExtension('EXT_color_buffer_float'));
  const bloomPasses = later(() => {
    const passes = [link(screenVertex, halveFragment, ['source', 'threshold']),
      link(screenVertex, spreadFragment, ['source', 'direction']),
      link(screenVertex, joinFragment, ['scene', 'levels', 'strength', 'backdrop', 'tone'])];
    gl.useProgram(passes[2][0]);
    gl.uniform1i(passes[2][1].scene, 0);
    gl.uniform1iv(passes[2][1].levels, [2, 3, 4, 5, 6]);
    return passes;
  });
  let glare;
  function floatTarget(width, height) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, frame, width, height };
  }
  function discardGlare() {
    if (!glare) return;
    for (const { texture, frame } of [glare.resolved, ...glare.levels.flat()]) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(frame);
    }
    gl.deleteFramebuffer(glare.frame);
    gl.deleteRenderbuffer(glare.colors);
    gl.deleteRenderbuffer(glare.depths);
    glare = undefined;
  }
  // A multisampled floating-point scene target, its resolved copy and three targets for each halving.
  function glareBuffers(width, height) {
    if (glare?.width === width && glare.height === height) return glare;
    discardGlare();
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const frame = gl.createFramebuffer();
    const [colors, depths] = [gl.createRenderbuffer(), gl.createRenderbuffer()];
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    for (const [buffer, format, attachment] of [[colors, gl.RGBA16F, gl.COLOR_ATTACHMENT0], [depths, gl.DEPTH_COMPONENT32F, gl.DEPTH_ATTACHMENT]]) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
    }
    const resolved = floatTarget(width, height);
    const levels = [];
    let [wide, tall] = [width, height];
    for (let step = 0; step < 5; step++) {
      [wide, tall] = [Math.ceil(wide / 2), Math.ceil(tall / 2)];
      levels.push([floatTarget(wide, tall), floatTarget(wide, tall), floatTarget(wide, tall)]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    glare = { width, height, frame, colors, depths, resolved, levels };
    return glare;
  }
  const shadowTargets = new Map();
  function shadowBuffer(size, unit = gl.TEXTURE1) {
    if (shadowTargets.has(unit)) return shadowTargets.get(unit);
    const depths = gl.createTexture();
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, depths);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT32F, size, size);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    gl.activeTexture(gl.TEXTURE0);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depths, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    shadowTargets.set(unit, { size, depths, frame });
    return shadowTargets.get(unit);
  }
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.depthFunc(gl.LESS);

  const cache = new Map();
  const maps = new Map();
  const rgb = hex => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  // The table of skyReflectance() in graphics.mjs, read with linear filtering on unit 7.
  const shine = gl.createTexture();
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_2D, shine);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, 16, 16, 0, gl.RG, gl.FLOAT, graphics.skyReflectance());
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
  gl.activeTexture(gl.TEXTURE0);
  const white = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, white);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, Uint8Array.of(255, 255, 255, 255));

  function discard({ vao, vertices, index, instances }) {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(vertices);
    gl.deleteBuffer(index);
    gl.deleteBuffer(instances);
  }

  // `color` says the image holds color, whose half-size copies are averaged as light.
  // One GPU texture per image, filter and wrap: a part with repeatTextures() reads past the edge into the image again.
  let wraps = false;
  function bindMap(map, soft, color = false) {
    const id = (soft ? `${map.id}:soft${color ? ':color' : ''}` : map.id) + (wraps ? ':wrap' : '');
    let texture = maps.get(id);
    if (texture) {
      maps.delete(id);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    } else {
      if (maps.size >= 32) {
        const oldest = maps.keys().next().value;
        gl.deleteTexture(maps.get(oldest));
        maps.delete(oldest);
      }
      texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, soft ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, soft ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wraps ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wraps ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      for (const [level, { width, height, pixels }] of (soft ? graphics.mipLevels(map, color) : [{ ...map, pixels: graphics.texturePixels(map) }]).entries()) {
        gl.texImage2D(gl.TEXTURE_2D, level, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      }
    }
    maps.set(id, texture);
  }

  function geometry(mesh) {
    if (cache.has(mesh)) {
      const value = cache.get(mesh);
      cache.delete(mesh);
      cache.set(mesh, value);
      return value;
    }
    if (cache.size >= 64) {
      const oldest = cache.keys().next().value;
      discard(cache.get(oldest));
      cache.delete(oldest);
    }
    const { vertices: packed, indices, ranges, stride, textured } = graphics.stageGeometry(mesh);
    const vao = gl.createVertexArray();
    const vertices = gl.createBuffer();
    const index = gl.createBuffer();
    const instances = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, packed, gl.STATIC_DRAW);
    for (let attribute = 0; attribute < 3; attribute++) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, 3, gl.FLOAT, false, stride * 4, attribute * 12);
    }
    for (const [attribute, offset] of [[7, 36], [8, 48]]) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, 3, gl.FLOAT, false, stride * 4, offset);
    }
    if (textured) {
      gl.enableVertexAttribArray(6);
      gl.vertexAttribPointer(6, 2, gl.FLOAT, false, stride * 4, 60);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    for (const [attribute, size, offset] of [[3, 3, 0], [4, 2, 12], [5, 1, 20]]) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, 24, offset);
      gl.vertexAttribDivisor(attribute, 1);
    }
    const result = { vao, vertices, index, instances, ranges, transforms: new Float32Array(0) };
    cache.set(mesh, result);
    return result;
  }

  let metrics;
  function render(scene) {
    const { view, objects, background, light } = scene;
    const { forward, right, up } = graphics.cameraBasis(view);
    const perspective = view.mode === 'perspective';
    const focal = perspective ? 1 / Math.tan(view.size * Math.PI / 360) : 2 / view.size;
    const toLinear = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    const glow = light?.bloom && floats ? glareBuffers(canvas.width, canvas.height) : undefined;
    const sceneFrame = glow?.frame ?? null;
    choose(Boolean(light), perspective, Boolean(glow), light ? ['none', 'aces', 'neutral'].indexOf(light.tone ?? 'none') : 0, light?.lamps?.length ?? 0,
      light?.shadows > 0, Boolean(light?.fog), light?.lamps?.findIndex(lamp => lamp.shadows > 0) ?? -1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFrame);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(...(glow ? [0, 0, 0, 0] : [...rgb(background), 1]));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform3fv(uniforms.eye, view.eye);
    gl.uniform3fv(uniforms.forward, forward);
    gl.uniform3fv(uniforms.right, right);
    gl.uniform3fv(uniforms.up, up);
    gl.uniform2f(uniforms.projection, focal * canvas.height / canvas.width, focal);
    if (light) {
      gl.uniform3fv(uniforms.toSun, light.toSun);
      gl.uniform3fv(uniforms.sunLight, rgb(light.sun).map(value => toLinear(value) * light.sunStrength));
      gl.uniform3fv(uniforms.skyLight, rgb(light.sky).map(value => toLinear(value) * light.skyStrength));
      gl.uniform1f(uniforms.shadows, light.shadows ?? 0);
      gl.uniform4f(uniforms.fog, ...(light.fog ? rgb(light.fog.color).map(toLinear) : [0, 0, 0]), light.fog ? 1 : 0);
      gl.uniform2f(uniforms.fogRange, light.fog?.start ?? 0, light.fog?.end ?? 1);
      gl.uniform1f(uniforms.exposure, light.exposure ?? 1);
      const lamps = light.lamps ?? [];
      if (lamps.length) {
        const radians = Math.PI / 180;
        gl.uniform3fv(uniforms.lampAt, lamps.flatMap(lamp => lamp.at));
        gl.uniform3fv(uniforms.lampLight, lamps.flatMap(lamp => rgb(lamp.color).map(value => toLinear(value) * lamp.strength)));
        gl.uniform3fv(uniforms.lampToward, lamps.flatMap(lamp => lamp.toward ?? [0, -1, 0]));
        gl.uniform4fv(uniforms.lampShape, lamps.flatMap(lamp => lamp.toward
          ? [lamp.reach, Math.cos(lamp.angle * radians), Math.cos(lamp.angle * (1 - lamp.soft) * radians), 1] : [lamp.reach, 0, 0, 0]));
      }
    }
    const groups = Map.groupBy(objects, object => object.mesh);
    const batches = [];
    for (const [mesh, poses] of groups) {
      const batch = geometry(mesh);
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.instances);
      const components = poses.length * 6;
      if (batch.transforms.length < components) {
        batch.transforms = new Float32Array(components);
        gl.bufferData(gl.ARRAY_BUFFER, batch.transforms.byteLength, gl.STREAM_DRAW);
      }
      graphics.stageInstances(poses, batch.transforms);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.transforms, 0, components);
      batches.push([batch, poses.length]);
    }
    let triangles = 0;
    let calls = 0;
    if (light?.shadows > 0) {
      const frame = graphics.shadowFrame(scene);
      const target = shadowBuffer(frame.size);
      const place = (set, names) => {
        gl.uniform3fv(names.toSun, frame.toSun);
        gl.uniform3fv(names.shadowCenter, frame.center);
        gl.uniform3fv(names.shadowRight, frame.right);
        gl.uniform3fv(names.shadowUp, frame.up);
        gl.uniform1f(names.shadowRadius, frame.radius);
      };
      place(program, uniforms);
      gl.uniform1f(uniforms.shadowSize, frame.size);
      const [shadowProgram, shadowUniforms] = shadowPass();
      gl.useProgram(shadowProgram);
      place(shadowProgram, shadowUniforms);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      gl.viewport(0, 0, frame.size, frame.size);
      gl.clearDepth(1);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.CULL_FACE);
      for (const [{ vao, ranges }, count] of batches) {
        gl.bindVertexArray(vao);
        const last = ranges.at(-1);
        gl.drawElementsInstanced(gl.TRIANGLES, last.offset + last.count, gl.UNSIGNED_INT, 0, count);
        calls++;
      }
      gl.enable(gl.CULL_FACE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFrame);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, target.depths);
      gl.activeTexture(gl.TEXTURE0);
    }
    const caster = light?.lamps?.find(lamp => lamp.shadows > 0);
    if (caster) {
      const frame = graphics.spotFrame(caster);
      const target = shadowBuffer(frame.size, gl.TEXTURE11);
      for (const [set, names] of [[program, uniforms], spotPass()]) {
        gl.useProgram(set);
        gl.uniform3fv(names.spotAt, frame.at);
        gl.uniform3fv(names.spotToward, frame.toward);
        gl.uniform3fv(names.spotRight, frame.right);
        gl.uniform3fv(names.spotUp, frame.up);
        gl.uniform4f(names.spotShape, frame.spread, frame.reach, frame.size, caster.shadows);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      gl.viewport(0, 0, frame.size, frame.size);
      gl.clearDepth(1);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.CULL_FACE);
      for (const [{ vao, ranges }, count] of batches) {
        gl.bindVertexArray(vao);
        const last = ranges.at(-1);
        gl.drawElementsInstanced(gl.TRIANGLES, last.offset + last.count, gl.UNSIGNED_INT, 0, count);
        calls++;
      }
      gl.enable(gl.CULL_FACE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFrame);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE11);
      gl.bindTexture(gl.TEXTURE_2D, target.depths);
      gl.activeTexture(gl.TEXTURE0);
    }
    for (const [{ vao, ranges }, count] of batches) {
      gl.bindVertexArray(vao);
      for (const { offset, count: indices, texture, normalMap, normalScale, surfaceMap, glowMap, shadeMap, soft, repeat } of ranges) {
        wraps = Boolean(repeat);
        gl.uniform2f(uniforms.tiling, repeat?.[0] ?? 1, repeat?.[1] ?? 1);
        gl.uniform3i(uniforms.mapped, Number(Boolean(light && surfaceMap)), Number(Boolean(light && glowMap)), Number(Boolean(light && shadeMap)));
        for (const [unit, map] of [[8, surfaceMap], [9, glowMap], [10, shadeMap]]) {
          if (!light || !map) continue;
          gl.activeTexture(gl.TEXTURE0 + unit);
          bindMap(map, soft, unit === 9);
          gl.activeTexture(gl.TEXTURE0);
        }
        gl.uniform1i(uniforms.textured, Number(Boolean(texture)));
        gl.uniform1i(uniforms.softMaps, Number(Boolean(soft)));
        if (texture) bindMap(texture, soft, true);
        gl.uniform1f(uniforms.normalScale, light && normalMap ? normalScale : 0);
        if (light && normalMap && normalScale > 0) {
          gl.activeTexture(gl.TEXTURE6);
          bindMap(normalMap, soft);
          gl.activeTexture(gl.TEXTURE0);
        }
        gl.drawElementsInstanced(gl.TRIANGLES, indices, gl.UNSIGNED_INT, offset * 4, count);
        triangles += indices / 3 * count;
        calls++;
      }
    }
    if (glow) {
      const { width, height } = canvas;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, glow.frame);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, glow.resolved.frame);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindVertexArray(null);
      gl.disable(gl.DEPTH_TEST);
      const pass = (target, source) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target?.frame ?? null);
        gl.viewport(0, 0, target?.width ?? width, target?.height ?? height);
        gl.bindTexture(gl.TEXTURE_2D, source.texture);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        calls++;
      };
      let source = glow.resolved;
      const [[halve, halveUniforms], [spread, spreadUniforms], [join, joinUniforms]] = bloomPasses();
      glow.levels.forEach(([half, across, spreadOut], step) => {
        gl.useProgram(halve);
        gl.uniform1f(halveUniforms.threshold, step ? -1 : light.bloom.threshold);
        pass(half, source);
        gl.useProgram(spread);
        gl.uniform2i(spreadUniforms.direction, 1, 0);
        pass(across, half);
        gl.uniform2i(spreadUniforms.direction, 0, 1);
        pass(spreadOut, across);
        source = spreadOut;
      });
      gl.useProgram(join);
      glow.levels.forEach(([, , spreadOut], step) => {
        gl.activeTexture(gl.TEXTURE2 + step);
        gl.bindTexture(gl.TEXTURE_2D, spreadOut.texture);
      });
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1f(joinUniforms.strength, light.bloom.strength);
      gl.uniform3fv(joinUniforms.backdrop, rgb(background).map(toLinear));
      gl.uniform1i(joinUniforms.tone, ['none', 'aces', 'neutral'].indexOf(light.tone ?? 'none'));
      pass(null, glow.resolved);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(program);
    }
    metrics = { calls, triangles, instances: objects.length };
  }

  function dispose() {
    for (const value of cache.values()) discard(value);
    cache.clear();
    for (const texture of maps.values()) gl.deleteTexture(texture);
    maps.clear();
    gl.deleteTexture(white);
    gl.deleteTexture(shine);
    for (const linked of programs) gl.deleteProgram(linked);
    discardGlare();
    for (const target of shadowTargets.values()) {
      gl.deleteTexture(target.depths);
      gl.deleteFramebuffer(target.frame);
    }
  }

  return { gl, canvas, render, dispose, stats: () => metrics };
}
