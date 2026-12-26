// This factory is serialized into web and offline players.
export function createStageRenderer(canvas, graphics, { preserveDrawingBuffer = false, antialias = true, exclusiveContext = false } = {}) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias, preserveDrawingBuffer });
  if (!gl) return undefined;

  // The farthest corner of a 3x3 PCF footprint is 1.5 * sqrt(2)
  // cells from the receiver. Subtract the depth slope allowance along
  // its normal and lift only what remains. One cell spans two radius
  // units here, so the diagonal coefficient rounds up to 4.25.
  const sunLift = 'clamp(4.25 * sqrt(max(1.0 - facing * facing, 0.0)) - 2.0 * abs(facing) * steep, 0.5, 4.0)';
  // Attribute 9 is disabled on compact yaw-only batches. Its default (0,0,0,1) is the identity.
  const spinVertex = `
    #ifdef SKIN
    layout(location=13) in vec4 joints;
    layout(location=14) in vec4 weights;
    layout(location=15) in float jointBase;
    uniform highp sampler2D palette;
    mat3x4 rows(int joint) {
      ivec2 cell = ivec2((joint & 255) * 3, joint >> 8);
      return mat3x4(texelFetch(palette, cell, 0), texelFetch(palette, cell + ivec2(1, 0), 0),
                     texelFetch(palette, cell + ivec2(2, 0), 0));
    }
    #ifdef MORPH
    mat3x4 blendTargets(out bool jointed) {
      mat3x4 info = rows(-int(jointBase) - 2);
      jointed = info[2].z == 0.0;
      int count = int(info[2].y);
      int axes = int(info[2].w);
      mat3x4 shift = mat3x4(0.0);
      if (axes > 0) {
        int groups = (count + 3) >> 2;
        int address = int(info[2].x) + gl_VertexID * axes * groups;
        shift[0].xyz = info[0] * rows(address);
        if (axes > 1) shift[1].xyz = info[0] * rows(address + 1);
        if (axes > 2) shift[2].xyz = info[0] * rows(address + 2);
        if (groups > 1) {
          address += axes;
          shift[0].xyz += info[1] * rows(address);
          if (axes > 1) shift[1].xyz += info[1] * rows(address + 1);
          if (axes > 2) shift[2].xyz += info[1] * rows(address + 2);
        }
        return shift;
      }
      int first = int(info[2].x) + gl_VertexID * count;
      for (int i = 0; i < count; i++) {
        float weight = info[i >> 2][i & 3];
        if (weight != 0.0) shift += rows(first + i) * weight;
      }
      return shift;
    }
    vec3 changedAxis(vec3 base, vec3 shift) {
      vec3 axis = base + shift;
      return dot(axis, axis) > 1e-24 ? normalize(axis) : base;
    }
    #endif
    mat3x4 skinMatrix() {
      ivec4 j = ivec4(joints) + int(abs(jointBase)) - 1;
      // Empty slots use joint zero with zero weight. Unconditional fetches
      // keep adjacent vertices on the same control path.
      mat3x4 w = rows(j.x) * weights.x;
      w += rows(j.y) * weights.y;
      w += rows(j.z) * weights.z;
      w += rows(j.w) * weights.w;
      return w;
    }
    vec3 skinAxis(mat3x4 m, vec3 source) {
      vec3 rotated = vec4(source, 0.0) * m;
      return dot(rotated, rotated) > 1e-14 ? normalize(rotated) : source;
    }
    #endif
    layout(location=9) in vec4 spin;
    vec3 turn(vec3 p) { return p + 2.0 * cross(spin.xyz, cross(spin.xyz, p) + spin.w * p); }
  `;
  const vertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec3 tint;
    layout(location=3) in vec3 origin;
    layout(location=4) in vec2 rotation;
    layout(location=5) in float scale;
    ${spinVertex}
    layout(location=6) in vec2 uv;
    layout(location=7) in vec3 surface;
    layout(location=8) in vec3 glow;
    layout(location=10) in vec4 basis;
    layout(location=11) in vec4 normalSurface;
    layout(location=12) in vec4 glowShade;
    uniform vec3 eye;
    uniform vec3 forward;
    uniform vec3 right;
    uniform vec3 up;
    uniform vec2 projection;
    uniform vec2 lensShift;
    uniform bool perspective;
    uniform bool lit;
    uniform bool spinning;
    uniform bool vertexLight;
    uniform bool grounded;
    uniform bool shadowed;
    uniform vec3 toSun;
    uniform vec3 skyLight;
    uniform vec3 groundLight;
    uniform vec3 sunLight;
    uniform float shadows;
    uniform vec3 shadowCenter;
    uniform vec3 shadowRight;
    uniform vec3 shadowUp;
    uniform float shadowRadius;
    uniform float shadowDeep;
    uniform float shadowSize;
    flat out vec3 baseTint;
    flat out float lighting;
    flat out float modelScale;
    flat out vec3 surfaceValues;
    flat out vec3 glowLight;
    flat out vec3 faceNormal;
    out vec3 worldNormal;
    out vec4 worldTangent;
    out vec3 worldPoint;
    // The same point, taken inside the part of the pixel the triangle covers: at a triangle's edge the plain one can
    // lie beyond it, behind a neighbouring face, in that face's shadow.
    centroid out vec3 coveredPoint;
    out float viewDepth;
    out vec2 texcoord;
    out vec4 normalSurfaceUv;
    out vec4 glowShadeUv;
    uniform vec2 tiling;

    void main() {
      mat2 yaw = mat2(rotation.x, -rotation.y, rotation.y, rotation.x);
      vec3 placed = position;
      vec3 localNormal = normal;
      vec3 along = basis.xyz;
      #ifdef SKIN
      if (jointBase != 0.0) {
        bool jointed = true;
        #ifdef MORPH
        if (jointBase < 0.0) {
          mat3x4 shift = blendTargets(jointed);
          placed += shift[0].xyz;
          localNormal = changedAxis(localNormal, shift[1].xyz);
          along = changedAxis(along, shift[2].xyz);
        }
        #endif
        if (jointed) {
          mat3x4 bind = skinMatrix();
          placed = vec4(placed, 1.0) * bind;
          localNormal = skinAxis(bind, localNormal);
          along = skinAxis(bind, along);
        }
      }
      #endif
      if (spinning) {
        placed = turn(placed);
        localNormal = turn(localNormal);
        along = turn(along);
      }
      vec2 rotatedPosition = yaw * placed.xz;
      vec3 world = vec3(rotatedPosition.x, placed.y, rotatedPosition.y) * scale + origin;
      vec2 rotated = yaw * localNormal.xz;
      vec3 n = vec3(rotated.x, localNormal.y, rotated.y);
      // Matte geometry already carries linear paint in the glow attribute.
      baseTint = !lit ? tint : surface.x < 0.0 ? glow :
        mix(tint / 12.92, pow((tint + 0.055) / 1.055, vec3(2.4)), greaterThan(tint, vec3(0.04045)));
      lighting = 0.48 + 0.48 * max(0.0, dot(n, vec3(-0.34, 0.78, 0.49)));
      surfaceValues = surface;
      modelScale = scale;
      glowLight = glow;
      worldNormal = n;
      vec2 tangent = yaw * along.xz;
      worldTangent = vec4(tangent.x, along.y, tangent.y, basis.w);
      faceNormal = n;
      worldPoint = world;
      coveredPoint = world;
      if (vertexLight) {
        // On faceted diffuse geometry every point on a face sees the same lighting
        // apart from shadow visibility. Interpolate the projected shadow coordinates.
        vec3 unit = normalize(n);
        vec3 sky = grounded ? mix(groundLight, skyLight, 0.5 + 0.5 * unit.y) : skyLight;
        float facing = dot(n, toSun);
        vec3 direct = baseTint * sunLight * max(0.0, dot(unit, toSun));
        baseTint = baseTint * sky + direct;
        if (shadowed) {
          glowLight = direct * shadows * clamp(facing * 5.0, 0.0, 1.0);
          float steep = 1.0 + 1.5 * min(10.0, sqrt(1.0 - min(1.0, facing * facing)) / max(abs(facing), 1e-6));
          vec3 offset = world + n * (shadowRadius / shadowSize * ${sunLift}) - shadowCenter;
          coveredPoint.xy = (vec2(dot(offset, shadowRight), dot(offset, shadowUp)) / shadowRadius * 0.5 + 0.5) * shadowSize;
          coveredPoint.z = 0.5 - dot(offset, toSun) / shadowDeep * 0.5 - steep * shadowRadius / shadowDeep / shadowSize;
        }
      }
      texcoord = uv * tiling;
      normalSurfaceUv = normalSurface;
      glowShadeUv = glowShade;
      vec3 delta = world - eye;
      vec2 xy = vec2(dot(right, delta), dot(up, delta)) * projection;
      float depth = dot(forward, delta);
      viewDepth = depth;
      float near = 0.05;
      float far = 50000.0;
      if (perspective) {
        gl_Position = vec4(xy + lensShift * projection * depth, ((far + near) * depth - 2.0 * near * far) / (far - near), depth);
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
  const fragmentBase = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    // FIELD_PROGRAM
    flat in vec3 baseTint;
    flat in float lighting;
    flat in float modelScale;
    flat in vec3 surfaceValues;
    flat in vec3 glowLight;
    flat in vec3 faceNormal;
    in vec3 worldNormal;
    in vec4 worldTangent;
    in vec3 worldPoint;
    centroid in vec3 coveredPoint;
    in float viewDepth;
    in vec2 texcoord;
    in vec4 normalSurfaceUv;
    in vec4 glowShadeUv;
    uniform bool independentMaps;
    uniform bool lit;
    uniform bool perspective;
    // 0: no mirror. 1: this is a mirror's picture, and nothing below its level is drawn. 2: mirroring parts read that picture.
    // 3: this is the picture of what shows through water, and nothing above its level is drawn. 4: as 2, with that
    // picture too, which lies to the right of the mirror's in the same image.
    uniform float sight;
    // The water's lens (waterLens() in graphics.mjs): its top, its rectangle's corner and size, its grid's size (0: none).
    uniform float lensTop;
    uniform vec4 lensBox;
    uniform float lensSize;
    // On the mirror picture's unit: no pass reads both.
    uniform sampler2D lens;
    uniform float seeInto;
    uniform int glassy;
    uniform float mirrorLevel;
    uniform vec4 mirrorPlane;
    uniform float mirrorRipple;
    uniform sampler2D mirrorPicture;
    uniform vec2 projection;
    uniform vec2 lensShift;
    // A drifting mirror: its glitter's light, and its ripples' time (below 0 where the part has none).
    uniform vec4 drift;
    uniform vec3 eye;
    uniform vec3 forward;
    uniform vec3 right;
    uniform vec3 up;
    uniform vec3 toSun;
    uniform vec3 sunLight;
    uniform vec3 skyLight;
    uniform vec3 groundLight;
    uniform bool grounded;
    uniform bool imaged;
    uniform sampler2D skyImage;
    uniform sampler2D skyMatte;
    uniform float skyRough[17];
    uniform float shadows;
    uniform highp sampler2DShadow shadowDepths;
    uniform vec3 shadowCenter;
    uniform vec3 shadowRight;
    uniform vec3 shadowUp;
    uniform float shadowRadius;
    uniform float shadowDeep;
    uniform float shadowSize;
    uniform bool focused;
    uniform highp sampler2DShadow focusDepths;
    uniform vec3 focusCenter;
    uniform vec2 focusShape;
    uniform bool surrounded;
    uniform highp sampler2DShadow aroundDepths;
    uniform vec3 aroundCenter;
    uniform vec2 aroundShape;
    uniform int lampCount;
    uniform bool shadowed;
    uniform highp sampler2DShadow spotDepths;
    // The same texture read as plain depths, cell by cell.
    uniform highp sampler2D spotCells;
    // Where see-through parts stand before the sun (three maps side by side) and before the spots and lamps: each
    // cell's nearest such part, its depth in the first three channels and the share of light it lets by in the last.
    uniform highp sampler2D sunVeil;
    uniform highp sampler2D spotVeil;
    uniform int veiled;
    uniform bool varyingNormals;
    const bool twoSides = false;
    uniform bool vertexLight;
    // One entry for each spot that casts shadows. Their depths share one texture, in a grid of spotGrid by spotGrid.
    uniform vec3 spotAt[16];
    uniform vec3 spotToward[16];
    uniform vec3 spotRight[16];
    uniform vec3 spotUp[16];
    // spread, reach, size, strength
    uniform vec4 spotShape[16];
    uniform int spotCaster;
    uniform int fogMode;
    uniform vec3 lampAt[8];
    uniform vec3 lampLight[8];
    uniform vec3 lampToward[8];
    uniform vec4 lampShape[8];
    uniform vec4 fog;
    uniform vec3 fogRange;
    uniform float exposure;
    uniform bool raw;
    uniform float opacity;
    uniform vec4 optical;
    uniform vec4 extinction;
    uniform vec3 glassBackdrop;
    uniform vec2 glassSky;
    uniform bool textured;
    uniform float anisotropy;
    uniform bool linearMaps;
    uniform vec2 coat;
    uniform sampler2D materialMap;
    uniform sampler2D normalMap;
    uniform float normalScale;
    uniform float normalTiling;
    uniform sampler2D surfaceMap;
    uniform sampler2D glowMap;
    uniform sampler2D shadeMap;
    uniform ivec3 mapped;
    uniform sampler2D skyShine;
    out vec4 color;
${conversions}    // The even share of the nine texels around one, in four lookups: each is placed a third of the way into
    // the middle texel, so the blend counts the middle row and column once between two lookups.
    float nine(highp sampler2DShadow depths, vec2 base, float size, float reference) {
      vec4 at = vec4(base - 1.0 / 6.0, base + 7.0 / 6.0) / size;
      return 0.25 * (texture(depths, vec3(at.xy, reference)) + texture(depths, vec3(at.zy, reference))
        + texture(depths, vec3(at.xw, reference)) + texture(depths, vec3(at.zw, reference)));
    }
    // The light nine cells of a veil let by to a point at this depth; cells outside the map let all of it by.
    float veilNine(highp sampler2D veil, ivec2 corner, ivec2 cell, int size, float reference) {
      float sum = 0.0;
      for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
          ivec2 at = cell + ivec2(dx, dy);
          if (any(lessThan(at, ivec2(0))) || any(greaterThanEqual(at, ivec2(size)))) {
            sum += 1.0;
            continue;
          }
          vec4 stored = texelFetch(veil, corner + at, 0);
          sum += reference <= dot(stored.rgb, vec3(1.0, 1.0 / 255.0, 1.0 / 65025.0)) ? 1.0 : stored.a;
        }
      }
      return sum / 9.0;
    }
    // Mirrors the veil in shadowMap() in graphics.mjs: the finest map that has all nine cells answers.
    float sunThrough(vec3 point, vec3 normal, bool volume) {
      int size = int(shadowSize);
      for (int map = 0; map < 3; map++) {
        if (map == 0 && !focused || map == 1 && !surrounded) continue;
        vec3 center = map == 0 ? focusCenter : map == 1 ? aroundCenter : shadowCenter;
        vec2 shape = map == 0 ? focusShape : map == 1 ? aroundShape : vec2(shadowRadius, shadowDeep);
        vec3 offset = point + normal * (shape.x / shadowSize * 0.5) - center;
        ivec2 cell = ivec2(floor((vec2(dot(offset, shadowRight), dot(offset, shadowUp)) / shape.x * 0.5 + 0.5) * shadowSize));
        if (map < 2 && (any(lessThan(cell, ivec2(1))) || any(greaterThanEqual(cell, ivec2(size - 1))))) continue;
        float reference = 0.5 - dot(offset, toSun) / shape.y * 0.5 - (volume ? 0.0 : 2.0 * shape.x / shape.y / shadowSize);
        return veilNine(sunVeil, ivec2(map == 2 ? 0 : (map + 1) * size, 0), cell, size, reference);
      }
      return 1.0;
    }
    float wholeSun(vec2 base, float reference);
    float sunSolid(vec3 point, vec3 normal, bool volume);
    float sunShare(vec3 point, vec3 normal) {
      float open = sunSolid(point, normal, false);
      // A see-through surface takes solid shadows only: its own veil would mark it.
      return (veiled & 1) != 0 && open > 0.0 && opacity == 1.0 && optical.x == 0.0 ? open * sunThrough(point, normal, false) : open;
    }
    float sunSolid(vec3 point, vec3 normal, bool volume) {
      // As in shadowMap(): the allowance grows with the surface's slope to the sun, up to 10 to 1.
      float facing = abs(dot(normal, toSun));
      float steep = volume ? 0.0 : 1.0 + 1.5 * min(10.0, sqrt(1.0 - min(1.0, facing * facing)) / max(facing, 1e-6));
      float lift = ${sunLift};
      // A finer map's shape is its radius and depth range; the finest that has all nine texels answers.
      if (focused) {
        vec3 offset = point + normal * (focusShape.x / shadowSize * lift) - focusCenter;
        vec2 base = floor((vec2(dot(offset, shadowRight), dot(offset, shadowUp)) / focusShape.x * 0.5 + 0.5) * shadowSize);
        if (all(greaterThanEqual(base, vec2(1.0))) && all(lessThan(base, vec2(shadowSize - 1.0))))
          return nine(focusDepths, base, shadowSize, 0.5 - dot(offset, toSun) / focusShape.y * 0.5 - steep * focusShape.x / focusShape.y / shadowSize);
      }
      if (surrounded) {
        vec3 offset = point + normal * (aroundShape.x / shadowSize * lift) - aroundCenter;
        vec2 base = floor((vec2(dot(offset, shadowRight), dot(offset, shadowUp)) / aroundShape.x * 0.5 + 0.5) * shadowSize);
        if (all(greaterThanEqual(base, vec2(1.0))) && all(lessThan(base, vec2(shadowSize - 1.0))))
          return nine(aroundDepths, base, shadowSize, 0.5 - dot(offset, toSun) / aroundShape.y * 0.5 - steep * aroundShape.x / aroundShape.y / shadowSize);
      }
      vec3 offset = point + normal * (shadowRadius / shadowSize * lift) - shadowCenter;
      vec2 cell = (vec2(dot(offset, shadowRight), dot(offset, shadowUp)) / shadowRadius * 0.5 + 0.5) * shadowSize;
      float depth = 0.5 - dot(offset, toSun) / shadowDeep * 0.5;
      vec2 base = floor(cell);
      // The depth texture compares in the sampler: a lookup returns 1 where the depth less one texel's width is at
      // or in front of the stored depth, and blends the four texels around it.
      float reference = depth - steep * shadowRadius / shadowDeep / shadowSize;
      return wholeSun(base, reference);
    }
    float wholeSun(vec2 base, float reference) {
      if (all(greaterThanEqual(base, vec2(1.0))) && all(lessThan(base, vec2(shadowSize - 1.0)))) return nine(shadowDepths, base, shadowSize, reference);
      float open = 0.0;
      for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
          vec2 at = base + vec2(dx, dy);
          bool outside = any(lessThan(at, vec2(0.0))) || any(greaterThanEqual(at, vec2(shadowSize)));
          open += outside ? 1.0 : texture(shadowDepths, vec3((at + 0.5) / shadowSize, reference));
        }
      }
      return open / 9.0;
    }
    // Mirrors shineLevel() in graphics.mjs: the blurred level of the sky image that a surface of this roughness reads.
    float shineLevel(float roughness) {
      float at = clamp(roughness, 0.0, 1.0) * 16.0;
      int step = int(min(floor(at), 15.0));
      return mix(skyRough[step], skyRough[step + 1], at - float(step));
    }
    // Mirrors skyAt() in graphics.mjs: the sky image's light from a direction, level half-size copies down.
    vec3 skyAt(vec3 d, float level) {
      vec2 at = vec2(abs(d.x) + abs(d.z) < 1e-6 ? 0.5 : atan(d.x, -d.z) / 6.283185307179586 + 0.5, acos(clamp(d.y, -1.0, 1.0)) / 3.141592653589793);
      return skyLight * (level < 0.0 ? textureLod(skyMatte, at, 0.0).rgb : textureLod(skyImage, at, level).rgb);
    }
    vec3 environment(vec3 ray, vec3 n, float roughness) {
      float alpha = roughness * roughness;
      return skyAt(normalize(mix(ray, n, alpha * alpha)), shineLevel(roughness));
    }
    // Mirrors spotShadowMap() in graphics.mjs: how much of lamp i's light is left at a point after the spot's shadows.
    float spotSolid(int i, vec3 point, vec3 normal, bool volume);
    float spotOpen(int i, vec3 point, vec3 normal, bool volume) {
      float left = spotSolid(i, point, normal, volume);
      if ((veiled & 2) == 0 || (!volume && (opacity < 1.0 || optical.x > 0.0))) return left;
      int slot = spotSlot(i, point);
      if (slot < 0) return left;
      vec4 shape = spotShape[slot];
      float open = shape.w > 0.0 ? 1.0 - (1.0 - left) / shape.w : 1.0;
      if (!(open > 0.0)) return left;
      // Mirrors through() in spotShadowMap() in graphics.mjs.
      float near = shape.y / 1000.0;
      float first = dot(point - spotAt[slot], spotToward[slot]);
      if (first <= near) return left;
      vec3 offset = point + normal * (first * shape.x / shape.z * 4.0) - spotAt[slot];
      float along = dot(offset, spotToward[slot]);
      if (along <= near) return left;
      int size = int(shape.z);
      int grid = max(spotGrid, 1);
      ivec2 cell = ivec2(floor((vec2(dot(offset, spotRight[slot]), dot(offset, spotUp[slot])) / (along * shape.x) * 0.5 + 0.5) * shape.z));
      float through = veilNine(spotVeil, ivec2(slot % grid, slot / grid) * size, cell, size, along / shape.y * (volume ? 1.0 : 1.0 - 2.0 / shape.z));
      return 1.0 - shape.w * (1.0 - open * through);
    }
    float spotSolid(int i, vec3 point, vec3 normal, bool volume) {
      int slot = spotSlot(i, point);
      if (slot < 0) return 1.0;
      vec4 shape = spotShape[slot];
      float size = shape.z;
      float near = shape.y / 1000.0;
      float first = dot(point - spotAt[slot], spotToward[slot]);
      if (first <= near) return 1.0;
      vec3 offset = point + normal * (first * shape.x / size * 4.0) - spotAt[slot];
      float along = dot(offset, spotToward[slot]);
      if (along <= near) return 1.0;
      vec2 base = floor((vec2(dot(offset, spotRight[slot]), dot(offset, spotUp[slot])) / (along * shape.x) * 0.5 + 0.5) * size);
      float reference = along / shape.y * (volume ? 1.0 : 1.0 - 1.0 / size);
      int grid = max(spotGrid, 1);
      vec2 corner = vec2(slot % grid, slot / grid) * size;
      // Where all nine cells are behind the point, as the card's own comparison finds them, nothing more is needed.
      bool inside = all(greaterThanEqual(base, vec2(1.0))) && all(lessThan(base, vec2(size - 1.0)));
      if (volume && inside) return 1.0 - shape.w * (1.0 - nine(spotDepths, base + corner, size * float(grid), reference));
      if (inside && nine(spotDepths, base + corner, size * float(grid), reference) > 0.999) return 1.0;
      // And where all nine are nearer the light by a twentieth of the distance or more, they are another object's:
      // no join between faces stands that far in front of a point on it, unless seen from the light at under 2 degrees.
      if (inside && nine(spotDepths, base + corner, size * float(grid), reference * 0.95) < 0.001) return 1.0 - shape.w;
      // The 49 cells around the point's own, kept inside this view's part of the texture, as 1 / depth: that changes
      // by equal steps from cell to cell across a flat surface.
      ivec2 cell = ivec2(base);
      ivec2 last = ivec2(int(size) - 1);
      float stored[49];
      for (int row = 0; row < 7; row++) {
        for (int column = 0; column < 7; column++) {
          stored[row * 7 + column] = 1.0 / texelFetch(spotCells, ivec2(corner) + clamp(cell + ivec2(column - 3, row - 3), ivec2(0), last), 0).r;
        }
      }
      float open = 0.0;
      for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
          ivec2 at = cell + ivec2(dx, dy);
          if (any(lessThan(at, ivec2(0))) || any(greaterThan(at, last))) {
            open += 1.0;
            continue;
          }
          int index = (dy + 3) * 7 + dx + 3;
          float here = stored[index];
          if (volume) { open += float(1.0 / reference >= here); continue; }
          // As in graphics.mjs: a step counts on a side as far as the step after it agrees, and the steeper side's
          // step is the one that counts; that much in front is the same flat surface, seen at this cell's centre.
          float left = min(abs(stored[index - 1] - here), abs(stored[index - 2] - stored[index - 1]));
          float right = min(abs(stored[index + 1] - here), abs(stored[index + 2] - stored[index + 1]));
          float down = min(abs(stored[index - 7] - here), abs(stored[index - 14] - stored[index - 7]));
          float up = min(abs(stored[index + 7] - here), abs(stored[index + 14] - stored[index + 7]));
          float same = (abs(float(dx)) + 0.5) * max(left, right) + (abs(float(dy)) + 0.5) * max(down, up);
          if (1.0 / reference >= here - same) open += 1.0;
        }
      }
      return 1.0 - shape.w * (1.0 - open / 9.0);
    }
${toneCurve}    // Mirrors lampLight() in graphics.mjs. lampShape is reach, cone cosine, inner cosine, 1 for a spot.
    float lampShare(int i, vec3 toLamp, float distance) {
      vec4 shape = lampShape[i];
      if (distance >= shape.x) return 0.0;
      float near = distance / shape.x;
      near *= near;
      float edge = max(0.0, 1.0 - near * near);
      float share = edge * edge / max(distance * distance, 0.01);
      if (shape.w > 0.0) {
        float t = clamp((-dot(toLamp, lampToward[i]) - shape.y) / max(1e-6, shape.z - shape.y), 0.0, 1.0);
        share *= t * t * (3.0 - 2.0 * t);
      }
      return share;
    }
    // GRAIN_PROGRAM
    vec3 direct(vec3 n, vec3 toEye, vec3 from, float cosine, float view, float roughness, vec3 matte, vec3 base, vec3 regain, vec4 filmSpec, vec3 grain) {
      vec3 h = normalize(toEye + from);
      float alpha = roughness * roughness;
      float alpha2 = alpha * alpha;
      float peak = max(0.0, dot(n, h));
      float spread = peak * peak * (alpha2 - 1.0) + 1.0;
      float visible = 0.5 / max(1e-6, cosine * sqrt(alpha2 + (1.0 - alpha2) * view * view) + view * sqrt(alpha2 + (1.0 - alpha2) * cosine * cosine));
      float lobe = alpha2 / (spread * spread) * visible;
      #ifdef BRUSHED
      lobe = grainLobe(grain, n, toEye, from, h, view, cosine, alpha, lobe);
      #endif
      float turn = max(0.0, dot(toEye, h));
      float edge = exp2((-5.55473 * turn - 6.98316) * turn);
      vec3 shine = mix(base + (1.0 - base) * edge, filmSpec.rgb, filmSpec.a);
      // The paint under a part-metal surface loses only what bare paint reflects (glTF's mix of the two).
      return matte * (0.96 - 0.96 * edge) + lobe * shine * regain;
    }
    // Mirrors texelSpread() and readTexel() in graphics.mjs: the level that fits the pixel's short side, and up to 8
    // reads along its long side.
    vec4 readAt(sampler2D map, vec2 texcoord, vec2 sx, vec2 sy) {
      if (anisotropy <= 1.0) return texture(map, texcoord);
      vec2 size = vec2(textureSize(map, 0));
      vec2 px = sx * size, py = sy * size;
      float across = dot(px, px), down = dot(py, py);
      float wide = sqrt(max(across, down));
      if (!(wide > 1.0)) return textureLod(map, texcoord, 0.0);
      float ratio = min(anisotropy, wide / max(1e-6, sqrt(min(across, down))));
      float level = max(0.0, log2(wide / ratio));
      int taps = int(ceil(ratio - 1e-3));
      vec2 stretch = across >= down ? sx : sy;
      vec4 sum = vec4(0.0);
      for (int tap = 0; tap < taps; tap++) sum += textureLod(map, texcoord + stretch * ((float(tap) + 0.5) / float(taps) - 0.5), level);
      return sum / float(taps);
    }
    vec3 mapColor(vec3 value) { return linearMaps ? value : toLinear(value); }
    vec4 read(sampler2D map, vec2 sx, vec2 sy) { return readAt(map, texcoord, sx, sy); }
    vec4 readDetail(sampler2D map, vec2 layoutUv, vec2 sx, vec2 sy) {
      if (independentMaps) return readAt(map, layoutUv, dFdx(layoutUv), dFdy(layoutUv));
      return read(map, sx, sy);
    }
    // One of a drifting mirror's four reads of its normal image, at a place on the ground; mirrors the drifting read in
    // drawScene3d() in graphics.mjs. Three.js holds an image's first row at the bottom, so the image is read turned over.
    vec4 drifted(vec2 at, vec2 sx, vec2 sy) {
      at.y = -at.y; sx.y = -sx.y; sy.y = -sy.y;
      vec2 size = vec2(textureSize(normalMap, 0));
      vec2 px = sx * size, py = sy * size;
      float across = dot(px, px), down = dot(py, py);
      float wide = sqrt(max(across, down));
      if (!(wide > 1.0)) return textureLod(normalMap, at, 0.0);
      float ratio = min(8.0, wide / max(1e-6, sqrt(min(across, down))));
      float level = max(0.0, log2(wide / ratio));
      int taps = int(ceil(ratio - 1e-3));
      vec2 stretch = across >= down ? sx : sy;
      vec4 sum = vec4(0.0);
      for (int tap = 0; tap < taps; tap++) sum += textureLod(normalMap, at + stretch * ((float(tap) + 0.5) / float(taps) - 0.5), level);
      return sum / float(taps);
    }
    // Mirrors seen() in drawScene3d(): where the place deep under the water's level on a bent line of sight is seen in the picture of what lies under.
    ivec2 seenUnder(vec3 turned, float deep, ivec2 size) {
      float reach = max(0.0, worldPoint.y - mirrorLevel + deep) / max(-turned.y, 0.05);
      vec3 delta = worldPoint + turned * reach - eye;
      vec2 spot = (vec2(dot(right, delta), dot(up, delta)) / (perspective ? max(dot(forward, delta), 0.05) : 1.0) + lensShift) * projection;
      return ivec2(size.x + clamp(int(floor((spot.x * 0.5 + 0.5) * float(size.x))), 0, size.x - 1), size.y - 1 - clamp(int(floor((0.5 - spot.y * 0.5) * float(size.y))), 0, size.y - 1));
    }
    // Mirrors the mirror read in drawScene3d() in graphics.mjs: where this pixel's place is seen in the level mirror's picture, in pixels from its left and top.
    vec2 seenMirrored(ivec2 size) {
      float rise = dot(mirrorPlane.xyz, mirrorPlane.xyz) > 0.5 ? 0.0 : worldPoint.y - mirrorLevel;
      if (rise <= 1e-6) return vec2(gl_FragCoord.x, float(size.y) - gl_FragCoord.y);
      vec3 sight = perspective ? worldPoint - eye : forward;
      float back = rise / min(sight.y, -0.05 * length(sight));
      vec3 delta = vec3(worldPoint.x + sight.x * back, mirrorLevel, worldPoint.z + sight.z * back) - eye;
      vec2 spot = (vec2(dot(right, delta), dot(up, delta)) / (perspective ? max(dot(forward, delta), 0.05) : 1.0) + lensShift) * projection;
      return vec2(spot.x * 0.5 + 0.5, 0.5 - spot.y * 0.5) * vec2(size);
    }
    // One immutable opaque image per frame. Resolve bloom's exposed
    // values before refraction and keep them linear until the final pass.
    vec3 backdropAt(ivec2 p, ivec2 size) {
      p = clamp(p, ivec2(0), size - 1);
      vec4 pixel = texelFetch(mirrorPicture, p, 0);
      if (!raw) return toLinear(pixel.rgb);
      vec3 sky = glassBackdrop;
      if (imaged && glassSky.y >= 0.0 && pixel.a < 1.0) {
        vec2 across = ((vec2(p) + 0.5) / vec2(size) * 2.0 - 1.0) / projection - lensShift;
        vec3 ray = perspective ? normalize(forward + right * across.x + up * across.y) : forward;
        sky = clamp(toneMap(skyAt(ray, shineLevel(glassSky.x)) * exposure * glassSky.y), 0.0, 1.0);
      }
      return pixel.rgb + (1.0 - pixel.a) * sky;
    }
    vec3 backdropRead(vec2 p, ivec2 size) {
      ivec2 at = ivec2(floor(p));
      vec2 f = fract(p);
      return mix(mix(backdropAt(at, size), backdropAt(at + ivec2(1, 0), size), f.x),
        mix(backdropAt(at + ivec2(0, 1), size), backdropAt(at + ivec2(1, 1), size), f.x), f.y);
    }
    // Mirrors throughGlass() in graphics.mjs. With no dispersion, all
    // wavelengths need the same read, even for a rough surface.
    vec3 transmittedBand(vec3 n, vec3 toEye, float cosine, float rough, float ior) {
      float outgoing = sqrt(max(0.0, 1.0 - (1.0 - cosine * cosine) / (ior * ior)));
      float distanceInGlass = modelScale * optical.z / max(0.05, outgoing);
      vec3 delta = worldPoint - eye + distanceInGlass * (-toEye / ior + (cosine / ior - outgoing) * n);
      float depth = perspective ? max(dot(delta, forward), 0.05) : 1.0;
      ivec2 size = textureSize(mirrorPicture, 0);
      vec2 uv = (vec2(dot(delta, right), dot(delta, up)) / depth + lensShift) * projection * 0.5 + 0.5;
      vec2 p = uv * vec2(size) - 0.5;
      vec3 held = backdropRead(p, size);
      float blur = min(12.0, rough * rough * 0.5 * projection.y * float(size.y) * distanceInGlass / depth);
      if (blur > 0.25) {
        vec2 du = vec2(blur, 0.0);
        held = (held * 2.0 + backdropRead(p + du, size) + backdropRead(p - du, size)
          + backdropRead(p + du.yx, size) + backdropRead(p - du.yx, size)) / 6.0;
      }
      float ratio = (ior - 1.0) / (ior + 1.0);
      float passed = ior == 1.0 ? 1.0 : (1.0 - ratio * ratio) * (1.0 - pow(1.0 - cosine, 5.0));
      if (distanceInGlass * extinction.a > 0.0) held *= pow(extinction.rgb, vec3(distanceInGlass * extinction.a));
      return held * passed;
    }
    vec3 transmit(vec3 n, vec3 toEye, float rough) {
      float cosine = clamp(dot(n, toEye), 0.0, 1.0);
      vec3 passed = transmittedBand(n, toEye, cosine, rough, optical.y);
      if (optical.w > 0.0) {
        float by = (optical.y - 1.0) * 0.025 * optical.w;
        passed.r = transmittedBand(n, toEye, cosine, rough, optical.y - by).r;
        passed.b = transmittedBand(n, toEye, cosine, rough, optical.y + by).b;
      }
      return passed;
    }
    // FILM_PROGRAM
    // PANEL_PROGRAM
    // MIST_PROGRAM
    // WATER_PROGRAM
    // Smooth normals lean toward adjacent faces. The unlit shading
    // and the shadow bias both need the triangle's own orientation.
    vec3 triangleNormal() {
      if (!varyingNormals) return faceNormal;
      vec3 geometric = cross(dFdx(worldPoint), dFdy(worldPoint));
      if (dot(geometric, geometric) == 0.0) return faceNormal;
      return normalize(geometric) * (dot(geometric, faceNormal) < 0.0 ? -1.0 : 1.0);
    }
    // Measure the normal's bend in camera space, like graphics.mjs.
    float normalCurve(vec3 plain) {
      mat3 toView = transpose(mat3(right, up, forward));
      vec3 bend3 = max(abs(toView * dFdx(plain)), abs(toView * dFdy(plain)));
      return max(max(bend3.x, bend3.y), bend3.z);
    }
    vec4 skyBounce(vec4 start, vec2 fitted, float lost) {
      vec4 once = start * fitted.x + fitted.y;
      vec4 mean = start + (1.0 - start) / 21.0;
      return once + once * mean / (1.0 - lost * mean) * lost;
    }
    vec3 groundShine(vec3 n, vec3 toEye, float roughness) {
      float y = 2.0 * dot(n, toEye) * n.y - toEye.y;
      return mix(groundLight, skyLight, 0.5 + 0.5 * clamp(y / max(roughness, 0.05), -1.0, 1.0));
    }
    void finishColor(vec3 result, vec3 through) {
      // A range that ends at 0 is haze: its start is the density.
      float amount = 0.0;
      if (fogMode > 0) {
        amount = fogRange.y == 0.0 ? 1.0 - exp(-(fogRange.x * viewDepth) * (fogRange.x * viewDepth)) : clamp((viewDepth - fogRange.x) / (fogRange.y - fogRange.x), 0.0, 1.0);
        if (fogRange.z > 0.0) amount = amount * amount * (3.0 - 2.0 * amount);
        if (fogMode == 1) result = mix(result, fog.rgb, amount);
        if (fogMode == 2) result = toLinear(mix(toSRGB(result), fog.rgb, amount));
      }
      color = raw ? vec4(result * exposure + through, opacity) : vec4(toSRGB(toneMap(result * exposure + through)), opacity);
      if (fogMode == 3) color.rgb = mix(color.rgb, raw ? toLinear(fog.rgb) : fog.rgb, amount);
    }
  `;
  const daylight = fragmentBase + `
    // Opaque dielectrics lit by the sun and a constant or two-colour sky.
    // Only the dielectric term survives the metallic mix. Read its scalar
    // share of the same multiple-scattering fit used by the layered shader.
    void main() {
      vec3 albedo = baseTint;
      if (textured) albedo *= mapColor(read(materialMap, dFdx(texcoord), dFdy(texcoord)).rgb);
      vec3 n = varyingNormals ? normalize(worldNormal) : normalize(faceNormal);
      if (twoSides && !gl_FrontFacing) n = -n;
      vec3 toEye = perspective ? normalize(eye - worldPoint) : -forward;
      float view = max(1e-4, dot(n, toEye));
      float roughness = min(1.0, max(surfaceValues.y, 0.045) + normalCurve(n));
      vec2 fitted = texture(skyShine, vec2(roughness, view)).rg;
      float paint = skyBounce(vec4(0.04), fitted, 1.0 - fitted.x - fitted.y).a;
      vec3 sky = grounded ? mix(groundLight, skyLight, 0.5 + 0.5 * n.y) : skyLight;
      vec3 shine = grounded ? groundShine(n, toEye, roughness) : sky;
      vec3 result = albedo * (1.0 - paint) * sky + paint * shine + glowLight;
      float cosine = dot(n, toSun);
      if (cosine > 0.0) {
        vec3 base = vec3(0.04);
        vec3 regain = 1.0 + base * (1.0 / (fitted.x + fitted.y) - 1.0);
        result += direct(n, toEye, toSun, cosine, view, roughness, albedo, base, regain, vec4(0.0), vec3(0.0)) * sunLight * cosine;
      }
      finishColor(result, vec3(0.0));
    }
  `;
  const fragment = fragmentBase + `
    void main() {
      bool plane = dot(mirrorPlane.xyz, mirrorPlane.xyz) > 0.5;
      if (glassy == 1 && (plane ? dot(worldPoint, mirrorPlane.xyz) < mirrorPlane.w : worldPoint.y < mirrorLevel)) discard;
      if (glassy == 3 && worldPoint.y > lensTop) discard;
      // Opacity 0 is the depth-only draw of a see-through object: mixed over the picture it changes no color.
      if (opacity == 0.0) {
        color = vec4(0.0);
        return;
      }
      vec2 sx = dFdx(texcoord), sy = dFdy(texcoord);
      vec2 wx = dFdx(worldPoint.xz), wy = dFdy(worldPoint.xz);
      if (!lit) {
        vec3 tint = textured ? toSRGB(mapColor(read(materialMap, sx, sy).rgb) * toLinear(baseTint)) : baseTint;
        bool back = twoSides && !gl_FrontFacing;
        float level = lighting;
        if (varyingNormals || back) {
          vec3 face = triangleNormal() * (back ? -1.0 : 1.0);
          level = 0.48 + 0.48 * max(0.0, dot(face, vec3(-0.34, 0.78, 0.49)));
        }
        color = vec4(tint * level, opacity);
        return;
      }
      if (vertexLight) {
        vec3 result = baseTint;
        if (shadowed && any(greaterThan(glowLight, vec3(0.0)))) {
          result -= glowLight * (1.0 - wholeSun(floor(coveredPoint.xy), coveredPoint.z));
        }
        if (textured) result *= mapColor(read(materialMap, sx, sy).rgb);
        finishColor(result, vec3(0.0));
        return;
      }
      vec3 albedo = baseTint;
      if (textured) albedo *= mapColor(read(materialMap, sx, sy).rgb);
      vec3 n = varyingNormals ? normalize(worldNormal) : normalize(faceNormal);
      vec3 plain = n;
      if (normalScale > 0.0) {
        // Mirrors bend() in graphics.mjs. Imported tangents can differ
        // from derivatives even for identical positions and UVs.
        vec3 dx = dFdx(worldPoint), dy = dFdy(worldPoint);
        vec2 layoutUv = independentMaps ? normalSurfaceUv.xy : texcoord;
        vec2 du = dFdx(layoutUv), dv = dFdy(layoutUv);
        vec3 tangent, other;
        if (dot(worldTangent.xyz, worldTangent.xyz) > 0.0) {
          tangent = worldTangent.xyz - n * dot(n, worldTangent.xyz);
          other = cross(n, tangent) * (worldTangent.w < 0.0 ? -1.0 : 1.0);
        } else {
          vec3 crossY = cross(dy, n), crossX = cross(n, dx);
          tangent = crossY * du.x + crossX * dv.x;
          other = -crossY * du.y - crossX * dv.y;
        }
        float size = max(dot(tangent, tangent), dot(other, other));
        if (size > 1e-16) {
          vec3 value = readAt(normalMap, layoutUv * normalTiling, du * normalTiling, dv * normalTiling).xyz * 2.0 - 1.0;
          float scale = inversesqrt(size);
          n = normalize(tangent * scale * value.x * normalScale + other * scale * value.y * normalScale + n * value.z);
        }
      }
      vec3 toEye = perspective ? normalize(eye - worldPoint) : -forward;
      // Flip the completed tangent frame as a unit, including imported
      // tangents. The clearcoat follows the unperturbed surface.
      float side = twoSides && !gl_FrontFacing ? -1.0 : 1.0;
      n *= side;
      plain *= side;
      vec2 factors = surfaceValues.xy;
      vec3 emission = glowLight;
      // FIELD_APPLY
      // Water to see into; mirrors the read of what lies under it in drawScene3d() in graphics.mjs.
      vec3 through = vec3(0.0);
      if (glassy == 4 && mirrorRipple >= 0.0 && seeInto > 0.0) {
        ivec2 size = textureSize(mirrorPicture, 0);
        size.x /= 2;
        ivec2 own = ivec2(size.x + int(gl_FragCoord.x), int(gl_FragCoord.y));
        vec4 held = texelFetch(mirrorPicture, own, 0);
        if (held.a > 0.0) {
          // The line of sight bent into the water by Snell's law, followed down to the depth the picture's cover tells.
          float cosine = max(0.0, dot(toEye, n));
          vec3 turned = -0.75 * toEye + (0.75 * cosine - sqrt(1.0 - 0.5625 * (1.0 - cosine * cosine))) * n;
          float steep = seeInto * max(abs(toEye.y), 0.05);
          float deep = -log(max(held.a, 1e-4)) * steep;
          vec4 bent = texelFetch(mirrorPicture, seenUnder(turned, deep, size), 0);
          // Something far shallower there stands in front of that place: the line is followed to its depth instead.
          float shallow = -log(max(bent.a, 1e-4)) * steep;
          if (bent.a > 0.0 && shallow < deep * 0.6) bent = texelFetch(mirrorPicture, seenUnder(turned, shallow, size), 0);
          if (bent.a > 0.0) held = bent;
        }
        float passed = 0.98 - 0.98 * pow(1.0 - max(0.0, dot(toEye, n)), 5.0);
        through = held.rgb * passed;
        albedo *= 1.0 - held.a * passed;
      }
      float cosine = dot(n, toSun);
      // As in graphics.mjs: no shadow on a face turned from the sun, and shadows fade out over the last stretch to edge-on.
      vec3 flatNormal = triangleNormal() * side;
      float edgeOn = dot(flatNormal, toSun);
      float sunlit = shadowed && (cosine > 0.0 || (coat.x > 0.0 && dot(plain, toSun) > 0.0)) && edgeOn > 0.0 ? 1.0 - shadows * min(1.0, edgeOn * 5.0) * (1.0 - sunShare(coveredPoint, flatNormal)) : 1.0;
      if (glassy == 3 && lensSize > 0.0 && worldPoint.y < mirrorLevel) {
        // Mirrors lensLight() in graphics.mjs.
        float deep = mirrorLevel - worldPoint.y;
        float lean = length(toSun.xz) * 0.75;
        float along = deep / sqrt(1.0 - lean * lean) * 0.75;
        vec2 uv = (worldPoint.xz + toSun.xz * along - lensBox.xy) / lensBox.zw * lensSize - 0.5;
        if (uv.x >= -0.5 && uv.y >= -0.5 && uv.x <= lensSize - 0.5 && uv.y <= lensSize - 0.5) {
          int last = int(lensSize) - 1;
          ivec2 from = clamp(ivec2(floor(uv)), ivec2(0), ivec2(last));
          ivec2 to = min(from + 1, ivec2(last));
          vec2 part = clamp(uv - vec2(from), 0.0, 1.0);
          float change = mix(mix(texelFetch(lens, from, 0).r, texelFetch(lens, ivec2(to.x, from.y), 0).r, part.x),
            mix(texelFetch(lens, ivec2(from.x, to.y), 0).r, texelFetch(lens, to, 0).r, part.x), part.y);
          sunlit *= 1.0 / max(0.25, abs(1.0 + deep * 0.25 * change));
        }
      }
      vec3 directSun = sunLight;
      float facing = max(0.0, cosine) * sunlit;
      vec3 result;
      float seen = mapped.z > 0 ? readDetail(shadeMap, glowShadeUv.zw, sx, sy).r : 1.0;
      vec3 openSky = (imaged ? skyAt(n, -1.0) : grounded ? mix(groundLight, skyLight, 0.5 + 0.5 * n.y) : skyLight) * seen;
      bool matte = surfaceValues.x < 0.0;
      float view = max(1e-4, dot(n, toEye));
      float roughness = 1.0;
      vec3 coatLight = vec3(0.0);
      float coatView = max(1e-4, dot(plain, toEye));
      float coatRough = 1.0;
      vec3 transmitted = vec3(0.0);
      vec3 dull = albedo, base = vec3(0.04), regain = vec3(1.0), panelBase = base;
      vec4 filmSpec = vec4(0.0);
      vec3 grain = vec3(0.0);
      #ifdef BRUSHED
      grain = grainAxis(n, worldTangent, grainLayer);
      #endif
      if (matte) {
        result = albedo * (openSky + directSun * facing);
      } else {
        vec2 scaled = mapped.x > 0 ? readDetail(surfaceMap, normalSurfaceUv.zw, sx, sy).bg : vec2(1.0);
        float metallic = factors.x * scaled.x;
        float curve = normalCurve(plain);
        roughness = min(1.0, max(factors.y * scaled.y, 0.045) + curve);
        if (coat.x > 0.0) {
          // The outer interface has its own roughness and is smooth over normal-mapped paint.
          coatRough = min(1.0, max(coat.y, 0.045) + curve);
          vec2 fittedCoat = texture(skyShine, vec2(coatRough, coatView)).rg;
          vec3 ray = reflect(-toEye, plain);
          vec3 env = imaged ? environment(ray, plain, coatRough) : grounded
            ? mix(groundLight, skyLight, 0.5 + 0.5 * clamp(ray.y / max(coatRough, 0.05), -1.0, 1.0)) : skyLight;
          coatLight = env * (0.04 * fittedCoat.x + fittedCoat.y) * seen;
        }
        float dielectric = 0.04;
        if (optical.x > 0.0) {
          float ratio = (optical.y - 1.0) / (optical.y + 1.0);
          dielectric = ratio * ratio;
          transmitted = transmit(n, toEye, factors.y * scaled.y) * albedo * optical.x * (1.0 - metallic);
          transmitted *= 1.0 - coat.x * (0.04 + 0.96 * pow(max(0.0, 1.0 - coatView), 5.0));
        }
        base = mix(vec3(dielectric), albedo, metallic);
        vec2 fitted = texture(skyShine, vec2(roughness, view)).rg;
        dull = albedo * (1.0 - metallic) * (1.0 - optical.x);
        regain = 1.0 + base * (1.0 / (fitted.x + fitted.y) - 1.0);
        float lost = 1.0 - fitted.x - fitted.y;
        vec4 bounced = skyBounce(vec4(albedo, dielectric), fitted, lost);
        vec3 paintSky = bounced.aaa;
        panelBase = base;
        #ifdef COLORED_FILM
        if (filmLayer.z > 0.0) {
          vec3 under = vec3(dielectric);
          vec3 lower = filmReflect(under, view, filmLayer);
          vec3 upper = metallic > 0.0 ? filmReflect(albedo, view, filmLayer) : lower;
          filmSpec = vec4(mix(lower, upper, metallic), filmLayer.z);
          vec3 paint = filmIncident(lower, view, under, filmLayer.z);
          vec3 metal = filmIncident(upper, view, albedo, filmLayer.z);
          panelBase = mix(paint, metal, metallic);
          vec3 a = paint * fitted.x + fitted.y;
          vec3 b = paint + (1.0 - paint) / 21.0;
          paintSky = a + a * b / (1.0 - lost * b) * lost;
          a = metal * fitted.x + fitted.y;
          b = metal + (1.0 - metal) / 21.0;
          bounced.rgb = a + a * b / (1.0 - lost * b) * lost;
        }
        #endif
        vec3 skyNormal = n;
        #ifdef BRUSHED
        skyNormal = grainSky(grain, n, toEye, roughness);
        #endif
        vec3 shine = imaged ? environment(reflect(-toEye, skyNormal), skyNormal, roughness) * seen : grounded ? groundShine(skyNormal, toEye, roughness) * seen : openSky;
        if ((glassy == 2 || glassy == 4) && mirrorRipple >= 0.0 && drift.w >= 0.0) {
          // Three.js's Water: four reads of one normal image, each at its own size and drift, make the fine surface;
          // the mirror's picture is read pushed aside by its lean. The mesh's own lean (its waves) is added to it.
          // Mirrors the drifting read in drawScene3d() and the water in surfaceShader() in graphics.mjs.
          float time = drift.w;
          vec2 uv = worldPoint.xz;
          vec4 noise = drifted(uv / 103.0 + vec2(time / 17.0, time / 29.0), wx / 103.0, wy / 103.0) + drifted(uv / 107.0 - vec2(time / -19.0, time / 31.0), wx / 107.0, wy / 107.0)
            + drifted(uv / vec2(8907.0, 9803.0) + vec2(time / 101.0, time / 97.0), wx / vec2(8907.0, 9803.0), wy / vec2(8907.0, 9803.0)) + drifted(uv / vec2(1091.0, 1027.0) - vec2(time / 109.0, time / -113.0), wx / vec2(1091.0, 1027.0), wy / vec2(1091.0, 1027.0));
          noise = noise * 0.5 - 1.0;
          vec3 sn = normalize(noise.xzy * vec3(1.5, 1.0, 1.5) + plain - vec3(0.0, 1.0, 0.0));
          float reach = (0.001 + 1.0 / (perspective ? length(worldPoint - eye) : viewDepth)) * mirrorRipple;
          ivec2 size = textureSize(mirrorPicture, 0);
          if (glassy == 4) size.x /= 2;
          vec2 base = seenMirrored(size);
          int column = clamp(int(floor(base.x + sn.x * reach * float(size.x))), 0, size.x - 1);
          int row = clamp(int(floor(base.y + sn.z * reach * float(size.y))), 0, size.y - 1);
          vec4 held = texelFetch(mirrorPicture, ivec2(column, size.y - 1 - row), 0);
          // Where the picture holds no surface, the sky along the mirrored line of sight shows.
          vec3 ray = perspective ? (worldPoint - eye) / viewDepth + right * (2.0 * sn.x * reach / projection.x) - up * (2.0 * sn.z * reach / projection.y) : forward;
          ray.y = abs(ray.y);
          vec3 shown = mix(imaged ? skyAt(normalize(ray), 0.0) : skyLight, held.rgb / exposure, held.a);
          float spark = pow(max(0.0, dot(toEye, reflect(-toSun, sn))), 100.0) * 2.0;
          float matte = max(dot(toSun, sn), 0.0) * 0.5;
          float theta = max(dot(toEye, sn), 0.0);
          float mirrored = 0.02 + 0.98 * pow(1.0 - theta, 5.0);
          result = mix(drift.rgb * matte * 0.3 + theta * albedo, shown + drift.rgb * spark, mirrored);
        } else {
          if ((glassy == 2 || glassy == 4) && mirrorRipple >= 0.0) {
            // Mirrors the mirror read in drawScene3d() in graphics.mjs.
            float reach = (0.001 + 1.0 / (perspective ? length(worldPoint - eye) : viewDepth)) * mirrorRipple;
            ivec2 size = textureSize(mirrorPicture, 0);
            if (glassy == 4) size.x /= 2;
            vec2 base = seenMirrored(size);
            vec4 held = vec4(0.0);
            // Mirrors drawScene3d(): a read that finds nothing is pulled halfway back to the pixel, then all the way, then one and two rows down.
            for (int pull = 0; pull < 5 && held.a == 0.0; pull++) {
              if (plane && pull > 0) break;
              float share = max(1.0 - 0.5 * float(pull), 0.0);
              int column = clamp(int(floor(base.x + n.x * reach * float(size.x) * share)), 0, size.x - 1);
              int row = clamp(int(floor(base.y + n.z * reach * float(size.y) * share)) + max(pull - 2, 0), 0, size.y - 1);
              vec4 found = texelFetch(mirrorPicture, ivec2(column, size.y - 1 - row), 0);
              if (pull == 0 || found.a > 0.0) held = found;
            }
            shine = plane ? shine * (1.0 - held.a) + held.rgb / exposure * seen
              : mix(shine, held.rgb / exposure * seen, held.a);
          }
          result = dull * (1.0 - paintSky) * openSky + mix(paintSky, bounced.rgb, metallic) * shine + (mapped.y > 0 ? emission * mapColor(readDetail(glowMap, glowShadeUv.xy, sx, sy).rgb) : emission);
          if (facing > 0.0) result += direct(n, toEye, toSun, cosine, view, roughness, dull, base, regain, filmSpec, grain) * directSun * facing;
          float outer = dot(plain, toSun);
          if (coat.x > 0.0 && outer > 0.0) coatLight += direct(plain, toEye, toSun, outer, coatView, coatRough,
            vec3(0.0), vec3(0.04), vec3(1.0), vec4(0.0), vec3(0.0)) * directSun * (outer * sunlit);
        }
      }
      // One loop for both kinds of surface, so a rasterizer that runs both sides of a branch reaches each lamp once.
      for (int i = 0; i < lampCount; i++) {
        vec3 toLamp = lampAt[i] - worldPoint;
        float distance = length(toLamp);
        toLamp /= distance;
        float lampCosine = dot(n, toLamp);
        float reaching = lampShare(i, toLamp, distance);
        float outer = coat.x > 0.0 ? dot(plain, toLamp) : 0.0;
        if (reaching > 0.0 && (lampCosine > 0.0 || outer > 0.0)) {
          float open = spotGrid == 0 ? 1.0 : spotOpen(i, coveredPoint, faceNormal * side, false);
          if (lampCosine > 0.0) {
            vec3 lampLit = lampLight[i] * (reaching * open * lampCosine);
            if (matte) result += albedo * lampLit;
            else result += direct(n, toEye, toLamp, lampCosine, view, roughness, dull, base, regain, filmSpec, grain) * lampLit;
          }
          if (outer > 0.0) coatLight += direct(plain, toEye, toLamp, outer, coatView, coatRough,
            vec3(0.0), vec3(0.04), vec3(1.0), vec4(0.0), vec3(0.0)) * lampLight[i] * (reaching * open * outer);
        }
      }
      // PANEL_LIGHT
      if (coat.x > 0.0) {
        float edge = exp2((-5.55473 * coatView - 6.98316) * coatView);
        result = result * (1.0 - coat.x * (0.04 + 0.96 * edge)) + coatLight * coat.x;
      }
      // WATER_SIGHT
      // MIST_SIGHT
      finishColor(result, through);
      if (optical.x > 0.0) color.rgb = raw ? color.rgb + transmitted : toSRGB(toLinear(color.rgb) + transmitted);
      if (glassy == 3) {
        // As in drawScene3d(): the light fades with the way through the water along the line of sight.
        float left = exp(-max(0.0, mirrorLevel - worldPoint.y) / max(perspective ? abs(toEye.y) : abs(forward.y), 0.05) / sight);
        color = opacity < 1.0 ? vec4(color.rgb, opacity * left) : vec4(color.rgb * left, left);
      }
    }
  `;
  const shadowVertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=3) in vec3 origin;
    layout(location=4) in vec2 rotation;
    layout(location=5) in float scale;
    ${spinVertex}
    uniform vec3 toSun;
    uniform vec3 shadowCenter;
    uniform vec3 shadowRight;
    uniform vec3 shadowUp;
    uniform float shadowRadius;
    uniform float shadowDeep;
    void main() {
      mat2 yaw = mat2(rotation.x, -rotation.y, rotation.y, rotation.x);
      vec3 local = position;
      #ifdef SKIN
      bool jointed = true;
      #ifdef MORPH
      if (jointBase < 0.0) local += blendTargets(jointed)[0].xyz;
      #endif
      if (jointed && jointBase != 0.0) local = vec4(local, 1.0) * skinMatrix();
      #endif
      vec3 placed = turn(local);
      vec2 rotated = yaw * placed.xz;
      vec3 offset = vec3(rotated.x, placed.y, rotated.y) * scale + origin - shadowCenter;
      gl_Position = vec4(dot(offset, shadowRight) / shadowRadius, dot(offset, shadowUp) / shadowRadius, -dot(offset, toSun) / shadowDeep, 1.0);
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
    ${spinVertex}
    uniform vec3 spotAt;
    uniform vec3 spotToward;
    uniform vec3 spotRight;
    uniform vec3 spotUp;
    uniform vec4 spotShape;
    out float along;
    void main() {
      mat2 yaw = mat2(rotation.x, -rotation.y, rotation.y, rotation.x);
      vec3 local = position;
      #ifdef SKIN
      bool jointed = true;
      #ifdef MORPH
      if (jointBase < 0.0) local += blendTargets(jointed)[0].xyz;
      #endif
      if (jointed && jointBase != 0.0) local = vec4(local, 1.0) * skinMatrix();
      #endif
      vec3 placed = turn(local);
      vec2 rotated = yaw * placed.xz;
      vec3 offset = vec3(rotated.x, placed.y, rotated.y) * scale + origin - spotAt;
      along = dot(offset, spotToward);
      float near = spotShape.y / 1000.0;
      float far = spotShape.y * 1000.0;
      gl_Position = vec4(dot(offset, spotRight) / spotShape.x, dot(offset, spotUp) / spotShape.x, (far + near) / (far - near) * along - 2.0 * far * near / (far - near), along);
    }
  `;
  const spotFragment = `#version 300 es
    precision highp float;
    uniform vec4 spotShape;
    // The distance along the aim comes from the rasterizer's own 1/w: a varying loses its precision on a
    // triangle with a corner level with the spot, where w is almost 0.
    void main() { gl_FragDepth = min(1.0, 1.0 / gl_FragCoord.w / spotShape.y); }
  `;

  // A see-through part before the sun or a spot: the same depth, kept in a color with the light the part lets by.
  const veilPack = `
    uniform float pass;
    out vec4 kept;
    void keep(float depth) {
      vec3 parts = fract(min(depth, 0.9999999) * vec3(1.0, 255.0, 65025.0));
      kept = vec4(parts - vec3(parts.yz, 0.0) / 255.0, pass);
    }`;
  const sunVeilFragment = `#version 300 es
    precision highp float;${veilPack}
    void main() { keep(gl_FragCoord.z); }
  `;
  const spotVeilFragment = `#version 300 es
    precision highp float;
    uniform vec4 spotShape;${veilPack}
    void main() {
      gl_FragDepth = min(1.0, 1.0 / gl_FragCoord.w / spotShape.y);
      keep(gl_FragDepth);
    }
  `;

  function compile(kind, source) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  }

  // Only players that own their GL state can retain it across renders.
  // Track direct passes to the default target. Effects that use other
  // targets, programs or unit-zero textures invalidate the whole record.
  let direct;
  function bindArray(vao) {
    if (direct && direct.vao === vao) return;
    gl.bindVertexArray(vao);
    if (direct) direct.vao = vao;
  }
  const programs = new Set();
  function link(vertexSource, fragmentSource, names, skinned = false, morphed = false) {
    if (morphed) vertexSource = vertexSource.replace('#version 300 es', '#version 300 es\n#define MORPH');
    if (skinned) vertexSource = vertexSource.replace('#version 300 es', '#version 300 es\n#define SKIN');
    // Queue both stages before blocking on the driver. Linking also checks
    // compilation. Only request the individual logs on a failed link.
    const linked = gl.createProgram();
    const shaders = [compile(gl.VERTEX_SHADER, vertexSource), compile(gl.FRAGMENT_SHADER, fragmentSource)];
    for (const shader of shaders) gl.attachShader(linked, shader);
    gl.linkProgram(linked);
    for (const shader of shaders) gl.deleteShader(shader); // retained while attached
    if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) {
      const reason = [gl.getProgramInfoLog(linked), ...shaders.map(shader => gl.getShaderInfoLog(shader))].filter(Boolean).join('\n');
      gl.deleteProgram(linked);
      throw new Error(reason);
    }
    if (skinned) {
      gl.useProgram(linked);
      gl.uniform1i(gl.getUniformLocation(linked, 'palette'), 16);
    }
    programs.add(linked);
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
  // Mirrors the backdrop fill in drawScene3d(): the displayed color of the sky image along this pixel's line of sight.
  const skyShown = `
    uniform sampler2D skyImage;
    uniform vec3 skyLight;
    uniform float exposure;
    uniform vec3 forward;
    uniform vec3 right;
    uniform vec3 up;
    uniform vec2 projection;
    uniform vec2 lensShift;
    uniform vec2 frame;
    uniform bool perspective;
    uniform float skyBlur;
    uniform float skyShownAt;
    vec3 skyShown() {
      vec2 across = gl_FragCoord.xy / frame * 2.0 - 1.0 - lensShift * projection;
      vec3 d = perspective ? normalize(forward + right * across.x / projection.x + up * across.y / projection.y) : forward;
      vec2 at = vec2(abs(d.x) + abs(d.z) < 1e-6 ? 0.5 : atan(d.x, -d.z) / 6.283185307179586 + 0.5, acos(clamp(d.y, -1.0, 1.0)) / 3.141592653589793);
      vec3 seen = textureLod(skyImage, at, skyBlur).rgb;
      return clamp(toneMap(skyLight * seen * exposure * skyShownAt), 0.0, 1.0);
    }
  `;
  const skyNames = ['skyImage', 'skyLight', 'exposure', 'forward', 'right', 'up', 'projection', 'lensShift', 'frame', 'perspective', 'tone', 'skyBlur', 'skyShownAt'];
  const backdropFragment = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    out vec4 color;
    ${conversions}
    ${toneCurve}
    ${skyShown}
    void main() { color = vec4(toSRGB(skyShown()), 1.0); }
  `;
  const joinFragment = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D scene;
    uniform sampler2D levels[5];
    uniform float strength;
    uniform vec3 backdrop;
    uniform bool shown;
    out vec4 color;
    ${conversions}
    ${toneCurve}
    ${skyShown}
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
      color = vec4(toSRGB(clamp(mix((shown ? skyShown() : backdrop) + toneMap(added), covered, lit.a), 0.0, 1.0)), 1.0);
    }
  `;
  const frameNames = ['toSun', 'shadowCenter', 'shadowRight', 'shadowUp', 'shadowRadius', 'shadowDeep'];
  const spotNames = ['spotAt', 'spotToward', 'spotRight', 'spotUp', 'spotShape'];
  const names = ['skinColor', 'skinFinish', 'skinGlow', 'optical', 'extinction', 'glassBackdrop', 'glassSky', 'opacity', 'eye', 'forward', 'right', 'up', 'projection', 'lensShift', 'perspective', 'textured', 'anisotropy', 'linearMaps', 'independentMaps', 'tiling', 'normalTiling', 'lit',
    'sunLight', 'skyLight', 'groundLight', 'grounded', 'skyImage', 'skyMatte', 'skyRough', 'shadows', 'shadowDepths', 'sunVeil', 'spotVeil', 'veiled', 'shadowSize', 'focusDepths', 'focusCenter', 'focusShape', 'aroundDepths', 'aroundCenter', 'aroundShape', 'fog', 'fogRange', 'exposure', 'tone', 'raw', 'coat', 'materialMap', 'normalMap', 'normalScale', 'surfaceMap', 'glowMap', 'shadeMap', 'mapped', 'skyShine', 'lampCount', 'lampAt', 'lampLight', 'lampToward', 'lampShape', 'spotDepths', 'spotCells', 'mirrorLevel', 'mirrorPlane', 'sight', 'seeInto', 'lensTop', 'lensBox', 'lensSize', 'lens', 'mirrorRipple', 'mirrorPicture', 'drift', ...spotNames, ...frameNames];
  // The switches that hold for a whole frame are written into the shader as constants, one linked program per
  // combination met, so the compiler drops the branches a scene does not take instead of testing them per pixel.
  const variants = new Map();
  let program;
  let uniforms, panelTable;
  function choose(lit, perspective, raw, tone, lamps, panels, shadowed, fogMode, spot, used, focused, surrounded, grounded, imaged, glassy, fieldShader) {
    const key = [lit, perspective, raw, tone, lamps, panels, shadowed, fogMode, spot, ...Object.values(used), focused, surrounded, grounded, imaged, glassy, fieldShader?.key].join();
    let variant = variants.get(key);
    if (!variant) {
      const vertexLight = lit && !used.spheres && !used.water && !used.mist && !lamps && !panels && !imaged && !glassy && !focused && !surrounded &&
        !used.doubleSided && !used.material && !used.normals && !used.normalMap && !used.maps && !used.transparent && !used.veils;
      const fixed = source => source.replace('uniform bool lit;', `const bool lit = ${lit};`)
        .replace('uniform bool perspective;', `const bool perspective = ${perspective};`)
        .replace('uniform bool raw;', `const bool raw = ${raw};`)
        .replace('uniform int tone;', `const int tone = ${tone};`)
        .replace('uniform int lampCount;', `const int lampCount = ${lamps};`)
        .replace('uniform bool shadowed;', `const bool shadowed = ${shadowed};`)
        // spot: the lamps that cast shadows, as indices joined by '/'. Each gets the next cell of the shared grid.
        // A lamp that shines all round is marked 'a' and takes six cells, one for each of its views.
        .replace('uniform int spotCaster;', (cells => `const int spotGrid = ${Math.ceil(Math.sqrt(cells))};
          // Mirrors lampFace() in graphics.mjs.
          int lampFace(vec3 d) {
            vec3 a = abs(d);
            return a.x >= a.y && a.x >= a.z ? d.x > 0.0 ? 0 : 1 : a.y >= a.z ? d.y > 0.0 ? 2 : 3 : d.z > 0.0 ? 4 : 5;
          }
          int spotSlot(int i, vec3 point) { return ${(slot => spot.split('/').map(lamp => {
    if (!spot) return '';
    const first = slot;
    slot += lamp.endsWith('a') ? 6 : 1;
    return `i == ${parseInt(lamp, 10)} ? ${lamp.endsWith('a') ? `${first} + lampFace(point - spotAt[${first}])` : first} : `;
  }).join(''))(0)}-1; }`)(spot ? spot.split('/').reduce((sum, lamp) => sum + (lamp.endsWith('a') ? 6 : 1), 0) : 0))
        .replace('uniform int fogMode;', `const int fogMode = ${fogMode};`)
        .replace('uniform bool focused;', `const bool focused = ${focused};`)
        .replace('uniform bool surrounded;', `const bool surrounded = ${surrounded};`)
        .replace('uniform bool grounded;', `const bool grounded = ${grounded};`)
        .replace('uniform bool imaged;', `const bool imaged = ${imaged};`)
        .replace('uniform int glassy;', `const int glassy = ${glassy};`)
        // Specialize complete passes. An offscreen transparent caster still needs a veil
        // even if every visible surface is opaque.
        .replace('uniform int veiled;', used.veils ? '$&' : 'const int veiled = 0;')
        .replace('uniform vec4 optical;', used.transmission ? '$&' : 'const vec4 optical = vec4(0.0, 1.5, 0.0, 0.0);')
        .replace('uniform float opacity;', used.transparent ? '$&' : 'const float opacity = 1.0;')
        .replace('if (jointBase != 0.0) {', used.compact || used.rigid ? '{' : '$&')
        .replace('if (jointBase < 0.0) {', used.rigid ? '{' : '$&')
        .replace('if (jointed) {', used.rigid ? 'if (false) {' : '$&')
        .replace('int axes = int(info[2].w);', used.axes ? `const int axes = ${used.axes};` : '$&')
        .replace('int groups = (count + 3) >> 2;', used.groups ? `const int groups = ${used.groups};` : '$&')
        .replace('uniform bool spinning;', `const bool spinning = ${used.spinning};`)
        .replace('uniform bool vertexLight;', `const bool vertexLight = ${vertexLight};`)
        .replace('const bool twoSides = false;', used.doubleSided ? 'const bool twoSides = true;' : '$&')
        .replace('uniform bool varyingNormals;', `const bool varyingNormals = ${used.normals};`)
        // Only painted scenes need a smooth varying. Transfer to sRGB
        // after perspective interpolation, including on unlit stages.
        .replace('flat out vec3 baseTint;', used.vertexColors ? 'out vec3 baseTint;' : '$&')
        .replace('flat in vec3 baseTint;', used.vertexColors ? 'in vec3 baseTint;' : '$&')
        .replace('!lit ? tint :', used.vertexColors ? '' : '$&')
        .replace('toLinear(baseTint)) : baseTint', used.vertexColors ? 'baseTint) : toSRGB(baseTint)' : '$&')
        .replace('surface.x < 0.0 ? glow', used.material ? '$&' : 'true ? glow')
        .replace('bool matte = surfaceValues.x < 0.0;', used.compact ? 'const bool matte = false;' : used.material ? '$&' : 'const bool matte = true;')
        .replace('flat in vec3 baseTint;', used.compact ? 'uniform vec3 skinColor;\n#define baseTint skinColor\n' : '$&')
        .replace('flat in vec3 surfaceValues;', used.compact ? 'uniform vec3 skinFinish;\n#define surfaceValues skinFinish\n' : '$&')
        .replace('flat in vec3 glowLight;', used.compact ? 'uniform vec3 skinGlow;\n#define glowLight skinGlow\n' : '$&')
        .replace('uniform bool textured;', used.texture && !used.allTextured ? '$&' : `const bool textured = ${used.texture};`)
        .replace('uniform bool independentMaps;', used.independent ? '$&' : 'const bool independentMaps = false;')
        .replace('uniform float anisotropy;', used.anisotropic ? '$&' : 'const float anisotropy = 1.0;')
        .replace('uniform bool linearMaps;', used.linear && used.encoded ? '$&' : `const bool linearMaps = ${used.linear};`)
        .replace('uniform float normalScale;', used.normalMap ? '$&' : 'const float normalScale = 0.0;')
        .replace('float metallic = factors.x * scaled.x;', used.dielectricOnly ? 'const float metallic = 0.0;' : '$&')
        .replace('uniform vec2 coat;', used.coat ? '$&' : 'const vec2 coat = vec2(0.0);')
        .replace('uniform ivec3 mapped;', used.maps ? '$&' : 'const ivec3 mapped = ivec3(0);');
      let shade = fieldShader ? fragment
        .replace('// FIELD_PROGRAM', fieldShader.source())
        .replace('// FIELD_APPLY', `FieldSample field = fieldAt(fieldIndex, texcoord, worldPoint, plain,
            dot(plain, toEye), fieldClock, factors, emission);
          albedo *= field.color;
          factors = field.factors;
          emission = field.emission;`) : fragment;
      if (lit && !used.spheres && used.dielectricOnly && !used.normalMap && !used.maps && !used.coat && !used.brushed && !used.iridescence &&
          !used.transparent && !used.transmission && !lamps && !panels && !shadowed && !imaged && !glassy && !used.water &&
          !used.mist && !fieldShader) {
        shade = daylight;
      }
      let slots = fieldShader ? [...names, 'fieldClock', 'fieldIndex', 'fieldValues'] : names;
      if (used.brushed) {
        slots = [...slots, 'grainLayer'];
        shade = shade.replace('// GRAIN_PROGRAM', `#define BRUSHED
    uniform vec3 grainLayer;
${graphics.brushing.shader('glsl')}`);
      }
      if (used.iridescence) {
        slots = [...slots, 'filmLayer'];
        shade = shade.replace('// FILM_PROGRAM', `#define COLORED_FILM
    uniform vec3 filmLayer;
${graphics.thinFilm.shader('glsl')}`);
      }
      if (used.spheres) {
        slots = [...slots, 'shadowBalls'];
        shade = shade.replace('// PANEL_PROGRAM', graphics.sphereShadows.shader('glsl', used.spheres, panels) + '\n// PANEL_PROGRAM')
          .replace('vec3 openSky =', 'seen *= sphereSky(worldPoint, n);\n      vec3 openSky =');
      }
      if (panels) {
        slots = [...slots, 'panelSource'];
        shade = shade.replace('// PANEL_PROGRAM', graphics.panels.shader('glsl', panels, used.spheres))
          .replace('// PANEL_LIGHT', `result += panelLight(worldPoint, n, toEye, dull, panelBase, roughness, !matte, grain);
            if (coat.x > 0.0) coatLight += panelLight(worldPoint, plain, toEye, vec3(0.0), vec3(0.04), coatRough, true, vec3(0.0));`);
      }
      if (used.water) shade = shade.replace('// WATER_PROGRAM', graphics.underwater.shader('glsl'))
        .replace('vec3 directSun = sunLight;', `vec3 sampleAt = waterPoint(worldPoint, gl_FragCoord.xy);
          vec3 sightLine = perspective ? normalize(eye - sampleAt) : -forward;
          float rayDepth = dot(sampleAt - eye, forward);
          vec3 directSun = waterSun(sunLight, sampleAt, waterPixel * (perspective ? rayDepth : 1.0), plain, sightLine);`)
        .replace('// WATER_SIGHT', 'result = waterSight(result, sampleAt, sightLine, perspective ? length(eye - sampleAt) : rayDepth);');
      let corners = vertex;
      if (used.mist) {
        const air = graphics.mist;
        slots = [...slots, ...air.names];
        corners = corners.replace('void main() {', air.skyVertex);
        shade = shade.replace('// MIST_PROGRAM', air.shader('glsl', shadowed, used.veils, lamps, spot))
          .replace('void main() {', air.skyFragment)
          .replace('// MIST_SIGHT', `float airLength = perspective ? length(worldPoint - eye) : viewDepth;
            result = scatterAir(result, perspective ? eye : worldPoint - forward * airLength, -toEye, airLength,
              vec2(gl_FragCoord.x, mistDisplay.y - gl_FragCoord.y));`);
      }
      if (direct) direct.program = undefined;
      variant = link(fixed(corners), fixed(shade), used.water ? [...slots, 'sea', 'swell', 'shaft', 'waterFrame', 'waterPixel'] : slots, used.skinned, used.morphed);
      gl.useProgram(variant[0]);
      if (panels) {
        const index = gl.getUniformBlockIndex(variant[0], 'PanelFit');
        if (index !== gl.INVALID_INDEX) {
          if (!panelTable) {
            panelTable = gl.createBuffer();
            gl.bindBuffer(gl.UNIFORM_BUFFER, panelTable);
            gl.bufferData(gl.UNIFORM_BUFFER, graphics.panels.data(), gl.STATIC_DRAW);
            gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, panelTable);
          }
          gl.uniformBlockBinding(variant[0], index, 1);
        }
      }
      gl.uniform1i(variant[1].materialMap, 0);
      gl.uniform1i(variant[1].shadowDepths, 1);
      gl.uniform1i(variant[1].spotDepths, 11);
      gl.uniform1i(variant[1].spotCells, 2);
      gl.uniform1i(variant[1].sunVeil, 3);
      gl.uniform1i(variant[1].spotVeil, 4);
      gl.uniform1i(variant[1].focusDepths, 12);
      gl.uniform1i(variant[1].aroundDepths, 13);
      gl.uniform1i(variant[1].skyShine, 7);
      gl.uniform1i(variant[1].skyImage, 14);
      gl.uniform1i(variant[1].skyMatte, 15);
      gl.uniform1i(variant[1].normalMap, 6);
      gl.uniform1i(variant[1].surfaceMap, 8);
      gl.uniform1i(variant[1].glowMap, 9);
      gl.uniform1i(variant[1].shadeMap, 10);
      gl.uniform1i(variant[1].mirrorPicture, 5);
      gl.uniform1i(variant[1].lens, 5);
      // Bound program memory when a shot or game changes its material graphs.
      if (variants.size >= 32) {
        const oldest = variants.keys().next().value;
        const [stale] = variants.get(oldest);
        variants.delete(oldest);
        programs.delete(stale);
        gl.deleteProgram(stale);
      }
    } else variants.delete(key);
    variants.set(key, variant);
    [program, uniforms] = variant;
    if (!direct || direct.program !== program) gl.useProgram(program);
    if (direct) direct.program = program;
  }
  // Programs only some scenes use are linked when a frame first needs them, so a page opens without waiting on them.
  const later = make => {
    let made;
    return () => made ??= make();
  };
  const caster = (v, f, names) => {
    const fixed = later(() => link(v, f, names)), moving = later(() => link(v, f, names, true));
    const morphed = later(() => link(v, f, names, true, true));
    return () => skin.morphs ? morphed() : skin.joints ? moving() : fixed();
  };
  const shadowPass = caster(shadowVertex, shadowFragment, frameNames);
  const spotPass = caster(spotVertex, spotFragment, spotNames);
  const sunVeilPass = caster(shadowVertex, sunVeilFragment, [...frameNames, 'pass']);
  const spotVeilPass = caster(spotVertex, spotVeilFragment, [...spotNames, 'pass']);
  const backdropPass = later(() => {
    const pass = link(screenVertex.replace('0.0, 1.0);', '1.0, 1.0);'), backdropFragment, skyNames);
    gl.useProgram(pass[0]);
    gl.uniform1i(pass[1].skyImage, 14);
    return pass;
  });
  const floats = Boolean(gl.getExtension('EXT_color_buffer_float'));
  const bloomPasses = later(() => {
    const passes = [link(screenVertex, halveFragment, ['source', 'threshold']),
      link(screenVertex, spreadFragment, ['source', 'direction']),
      link(screenVertex, joinFragment, ['scene', 'levels', 'strength', 'backdrop', 'shown', ...skyNames])];
    gl.useProgram(passes[2][0]);
    gl.uniform1i(passes[2][1].scene, 0);
    gl.uniform1iv(passes[2][1].levels, [2, 3, 4, 5, 6]);
    gl.uniform1i(passes[2][1].skyImage, 14);
    return passes;
  });
  // Where a mirror's picture is drawn: light and cover for each pixel, one sample each as graphics.mjs keeps them.
  const mirrorBlur = later(() => link(screenVertex, `#version 300 es
    precision highp float;
    uniform highp sampler2D source;
    uniform vec4 taps[25];
    uniform vec2 direction;
    out vec4 color;
    void main() {
      vec2 pixel = 1.0 / vec2(textureSize(source, 0));
      vec2 uv = gl_FragCoord.xy * pixel;
      color = textureLod(source, uv, 0.0) * taps[0].y;
      for (int i = 1; i <= int(taps[0].z); i++) {
        vec2 delta = direction * pixel * taps[i].x;
        color += (textureLod(source, uv - delta, 0.0) + textureLod(source, uv + delta, 0.0)) * taps[i].y;
      }
    }
  `, ['source', 'taps', 'direction']));
  let mirrorTemp;
  function freeMirrorTemp() {
    if (!mirrorTemp) return;
    gl.deleteTexture(mirrorTemp.texture);
    gl.deleteFramebuffer(mirrorTemp.frame);
    mirrorTemp = undefined;
  }
  function softenMirror(blur) {
    const { width, height } = mirrorTarget;
    const [filter, names] = mirrorBlur();
    gl.activeTexture(gl.TEXTURE0);
    if (mirrorTemp?.width !== width || mirrorTemp.height !== height) {
      freeMirrorTemp();
      mirrorTemp = floatTarget(width, height);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(filter);
    gl.uniform1i(names.source, 0);
    gl.uniform4fv(names.taps, graphics.mirrorKernel(blur).taps);
    gl.viewport(0, 0, width, height);
    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, (i ? mirrorTarget : mirrorTemp).frame);
      gl.bindTexture(gl.TEXTURE_2D, (i ? mirrorTemp : mirrorTarget).texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.uniform2f(names.direction, 1 - i, i);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(program);
  }

  let mirrorTarget, refracted;
  function mirrorBuffer(width, height) {
    if (mirrorTarget?.width === width && mirrorTarget.height === height) return mirrorTarget;
    if (mirrorTarget) {
      gl.deleteTexture(mirrorTarget.texture);
      gl.deleteFramebuffer(mirrorTarget.frame);
      gl.deleteRenderbuffer(mirrorTarget.depths);
    }
    mirrorTarget = floatTarget(width, height);
    // A mirror may enter the view after the sky and maps have warmed up.
    // Remove its attachment from the sampler before the first untextured
    // draw in a batch that also contains textured objects.
    gl.bindTexture(gl.TEXTURE_2D, white);
    mirrorTarget.depths = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, mirrorTarget.depths);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT32F, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, mirrorTarget.depths);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return mirrorTarget;
  }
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
    const samples = antialias ? Math.min(4, gl.getParameter(gl.MAX_SAMPLES)) : 0;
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
  // Spot and lamp depths are also read cell by cell, without the card's comparison: the same texture is bound to a
  // second unit, where this sampler sets aside the comparison the texture was made with.
  const plainDepths = gl.createSampler();
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.NONE]]) gl.samplerParameteri(plainDepths, name, value);
  gl.bindSampler(2, plainDepths);
  function shadowBuffer(size, unit = gl.TEXTURE1, key = unit) {
    const previous = shadowTargets.get(key);
    if (previous?.size === size) return previous;
    if (previous) {
      gl.deleteFramebuffer(previous.frame);
      gl.deleteTexture(previous.depths);
    }
    const depths = gl.createTexture();
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, depths);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT32F, size, size);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    gl.activeTexture(gl.TEXTURE0);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depths, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    shadowTargets.set(key, { size, depths, frame });
    return shadowTargets.get(key);
  }
  // The picture a veil is drawn into, kept on its texture unit, with depths of its own to find the nearest part.
  const veilTargets = new Map();
  function veilBuffer(width, height, unit) {
    // A smaller active cascade count reads the same left-hand cells. Retain
    // those cells until a new size or an additional level needs a redraw.
    const previous = veilTargets.get(unit);
    if (!previous || previous.height !== height || previous.width < width) {
      if (previous) {
        gl.deleteTexture(previous.cells);
        gl.deleteRenderbuffer(previous.depths);
        gl.deleteFramebuffer(previous.frame);
      }
      const cells = gl.createTexture();
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, cells);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
      const depths = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depths);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT32F, width, height);
      const frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cells, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depths);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      veilTargets.set(unit, { cells, depths, frame, width, height });
    }
    const target = veilTargets.get(unit);
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, target.cells);
    gl.activeTexture(gl.TEXTURE0);
    return target;
  }
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.depthFunc(gl.LESS);

  const cache = new Map();
  const maps = new Map();
  const rgb = hex => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const toLinear = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

  // Uniform values survive program switches. A location belongs to one
  // linked program, so evicting a variant also releases its snapshots.
  // Compare components, since the host can edit a vector in place.
  const inputs = new WeakMap();
  function uniformChanged(location, x, y, z) {
    if (location == null) return false;
    const last = inputs.get(location);
    if (!last) inputs.set(location, [x, y, z]);
    else {
      if (Object.is(x, last[0]) && Object.is(y, last[1]) && Object.is(z, last[2])) return false;
      last[0] = x;
      last[1] = y;
      last[2] = z;
    }
    return true;
  }
  function set1i(location, x) {
    if (uniformChanged(location, x)) gl.uniform1i(location, x);
  }
  function set1f(location, x) {
    if (uniformChanged(location, x)) gl.uniform1f(location, x);
  }
  function set2f(location, x, y) {
    if (uniformChanged(location, x, y)) gl.uniform2f(location, x, y);
  }
  function set3f(location, x, y, z) {
    if (uniformChanged(location, x, y, z)) gl.uniform3f(location, x, y, z);
  }
  function set3i(location, x, y, z) {
    if (uniformChanged(location, x, y, z)) gl.uniform3i(location, x, y, z);
  }
  function set3fv(location, values) {
    if (uniformChanged(location, values[0], values[1], values[2])) gl.uniform3fv(location, values);
  }
  function radiance(location, color, strength, gain = 1) {
    if (uniformChanged(location, color, strength, gain)) gl.uniform3fv(location, rgb(color).map(value => toLinear(value) * strength * gain));
  }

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
    if (direct && direct.vao === vao) direct.vao = undefined;
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(vertices);
    gl.deleteBuffer(index);
    gl.deleteBuffer(instances);
  }

  // `color` says the image holds color, whose half-size copies are averaged as light.
  // One GPU texture per image, filter and wrap: a part with repeatTextures() reads past the edge into the image again.
  let wraps = false;
  function bindMap(map, soft, color = false, linear = false, base = false) {
    const decode = color && linear;
    const id = (soft ? `${map.id}:soft${color ? ':color' : ''}` : map.id) + (wraps ? ':wrap' : '') + (decode ? ':linear' : '');
    let texture = maps.get(id);
    if (texture) {
      maps.delete(id);
      if (!base || direct?.texture !== texture) gl.bindTexture(gl.TEXTURE_2D, texture);
    } else {
      if (maps.size >= 32) {
        const oldest = maps.keys().next().value;
        if (direct && direct.texture === maps.get(oldest)) direct.texture = undefined;
        gl.deleteTexture(maps.get(oldest));
        maps.delete(oldest);
      }
      texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, soft ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, soft ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wraps ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wraps ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      // The complete pyramid is known up front. Allocate it in one call and
      // upload without redefining the resource for every level.
      const { width, height } = map;
      const pyramid = soft ? graphics.mipLevels(map, color) : [{ width, height, pixels: graphics.texturePixels(map) }];
      gl.texStorage2D(gl.TEXTURE_2D, pyramid.length, decode ? gl.SRGB8_ALPHA8 : gl.RGBA8, width, height);
      for (const [level, part] of pyramid.entries()) {
        gl.texSubImage2D(gl.TEXTURE_2D, level, 0, 0, part.width, part.height, gl.RGBA, gl.UNSIGNED_BYTE, part.pixels);
      }
    }
    if (base && direct) direct.texture = texture;
    maps.set(id, texture);
  }

  // A sky image goes around: it repeats across and holds its top and bottom rows. Returns the level to read by roughness.
  const skies = new Map();
  function bindSky(map) {
    const { levels, byRoughness } = graphics.skyLevels(map);
    let pair = skies.get(map.id);
    if (pair) {
      skies.delete(map.id);
    } else {
      if (skies.size >= 4) {
        const oldest = skies.keys().next().value;
        skies.get(oldest).forEach(texture => gl.deleteTexture(texture));
        skies.delete(oldest);
      }
      pair = [gl.createTexture(), gl.createTexture()];
      for (const [index, texture] of pair.entries()) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, index ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      gl.bindTexture(gl.TEXTURE_2D, pair[0]);
      for (const [level, { width, height, pixels }] of levels.entries()) {
        gl.texImage2D(gl.TEXTURE_2D, level, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, pixels);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels.length - 1);
      const glow = graphics.skyGlow(map);
      gl.bindTexture(gl.TEXTURE_2D, pair[1]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, glow.width, glow.height, 0, gl.RGBA, gl.FLOAT, glow.pixels);
    }
    skies.set(map.id, pair);
    for (const [index, texture] of pair.entries()) {
      gl.activeTexture(gl.TEXTURE14 + index);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    }
    gl.activeTexture(gl.TEXTURE0);
    return byRoughness;
  }

  function pointInstances({ instances, spinning, skinned }, from, enable = false) {
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    const stride = (spinning ? 40 : 24) + (skinned ? 4 : 0);
    const fields = [[3, 3, 0], [4, 2, 12], [5, 1, 20]];
    if (spinning) fields.push([9, 4, 24]);
    if (skinned) fields.push([15, 1, stride - 4]);
    for (const [attribute, size, offset] of fields) {
      if (enable) {
        gl.enableVertexAttribArray(attribute);
        gl.vertexAttribDivisor(attribute, 1);
      }
      gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, stride, from * stride + offset);
    }
  }

  function geometry(mesh, skinned) {
    if (cache.has(mesh)) {
      const value = cache.get(mesh);
      cache.delete(mesh);
      cache.set(mesh, value);
      return value;
    }
    const data = graphics.drawBuffers(mesh, skinned);
    const { vertices: packed, indices, stride, textured, tangentData, channelData, solid, paint } = data;
    const ranges = paint ? data.ranges.map(range => ({ ...range, paint })) : data.ranges;
    geometryBytes += packed.byteLength + indices.byteLength;
    const vao = gl.createVertexArray();
    const vertices = gl.createBuffer();
    const index = gl.createBuffer();
    const instances = gl.createBuffer();
    bindArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, packed, gl.STATIC_DRAW);
    for (let attribute = 0; attribute < (paint ? 2 : 3); attribute++) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, 3, gl.FLOAT, false, stride * 4, attribute * 12);
    }
    if (!paint) for (const [attribute, offset] of [[7, 36], [8, 48]]) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, 3, gl.FLOAT, false, stride * 4, offset);
    }
    if (textured) {
      gl.enableVertexAttribArray(6);
      gl.vertexAttribPointer(6, 2, gl.FLOAT, false, stride * 4, paint ? 24 : 60);
    }
    if (tangentData) {
      gl.enableVertexAttribArray(10);
      gl.vertexAttribPointer(10, 4, gl.FLOAT, false, stride * 4, paint ? 32 : 68);
    }
    if (channelData) {
      gl.enableVertexAttribArray(11);
      gl.enableVertexAttribArray(12);
      const offset = stride - (data.rigid ? 8 : paint ? 13 : skinned ? 16 : 8);
      gl.vertexAttribPointer(11, 4, gl.FLOAT, false, stride * 4, offset * 4);
      gl.vertexAttribPointer(12, 4, gl.FLOAT, false, stride * 4, (offset + 4) * 4);
    }
    if (skinned && !data.rigid) {
      gl.enableVertexAttribArray(13);
      gl.enableVertexAttribArray(14);
      gl.vertexAttribPointer(13, 4, paint ? gl.UNSIGNED_BYTE : gl.FLOAT, false, stride * 4, (stride - (paint ? 5 : 8)) * 4);
      gl.vertexAttribPointer(14, 4, gl.FLOAT, false, stride * 4, (stride - 4) * 4);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    pointInstances({ instances, skinned }, 0, true);
    const indexBytes = indices.BYTES_PER_ELEMENT;
    const indexType = indexBytes === 2 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    const result = { vao, vertices, index, indexBytes, indexType, instances, ranges, solid: data.shadowSolid ?? solid, skinned, paint, spinning: false, transforms: new Float32Array(0),
      rigid: data.rigid, axes: data.morphAxes, groups: data.morphGroups,
      vertexColors: Boolean(data.vertexColors),
      dielectricOnly: mesh.every(part => !part.fields && part.material?.metallic === 0),
      material: mesh.some(part => part.material), normals: skinned || mesh.some(part => part.normals || part.smooth) };
    cache.set(mesh, result);
    return result;
  }

  const skins = graphics.stageSkins();
  let metrics, casting, skin, palette, geometryBytes;
  function uploadSkins({ data, first, last, grow }) {
    if (!(last > first)) return;
    casting = undefined;
    // The fragment stage uses units 0–15. Joint data uses the first
    // of WebGL2's additional vertex texture units.
    gl.activeTexture(gl.TEXTURE16);
    if (!palette) {
      palette = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, palette);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    } else if (!exclusiveContext) gl.bindTexture(gl.TEXTURE_2D, palette); // Only the palette uses unit 16.
    if (grow) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 768, data.length / 3072, 0, gl.RGBA, gl.FLOAT, null);
    for (let i = first; i < last;) {
      // Consecutive complete rows share a single upload. Handle a
      // partial first and last row without reading stale transforms.
      const rows = i % 256 ? 1 : Math.max(1, (last - i) >> 8);
      const count = Math.min(256 - i % 256, last - i);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 3 * (i % 256), i >> 8, count * 3, rows, gl.RGBA, gl.FLOAT, data, i * 12);
      i += count * rows;
    }
    gl.activeTexture(gl.TEXTURE0);
  }
  // Mesh identity covers geometry, part order and opacity. Copy the transforms because
  // browser hosts can update a pose in place. Only the last set of casters is retained.
  function shadowState(objects) {
    if (casting && casting.poses.length === objects.length && objects.every(({ mesh, position, yaw, scale, spin, jointBase }, index) => {
      const pose = casting.poses[index];
      return pose.mesh === mesh && pose.jointBase === jointBase && pose.yaw === yaw && pose.scale === scale &&
        (spin ? pose.spin && spin.every((value, i) => value === pose.spin[i]) : !pose.spin) &&
        pose.x === position[0] && pose.y === position[1] && pose.z === position[2];
    })) return casting;
    const poses = objects.map(({ mesh, position: [x, y, z], yaw, scale, spin, jointBase }) => ({ mesh, x, y, z, yaw, scale, jointBase, spin: spin?.slice() }));
    return casting = { poses, sun: [], lamps: undefined, veils: false };
  }
  const mirrors = object => object.mesh.some(part => part.mirror);
  let lensTexture;
  function render(scene) {
    geometryBytes = 0;
    if (scene.light?.spheres) scene = { ...scene, sphereData: graphics.sphereShadows.uniforms(scene.light.spheres, scene.objects) };
    skin = skins(scene.objects);
    if (skin.actors) {
      uploadSkins(skin);
      scene = { ...scene, objects: skin.objects };
    }
    if (scene.objects.some(object => object.instance)) {
      scene = { ...scene, objects: scene.objects.map(object => object.instance
        ? { ...object.instance, position: object.position, yaw: object.yaw, scale: object.scale, drift: object.drift } : object) };
    }
    // All mirror surfaces use the first plane. Even when its owner is offscreen
    // another instance can still need the capture. Test the actual pupil view.
    const surfaces = scene.light && floats && scene.objects.filter(mirrors);
    const glass = surfaces?.length && surfaces.some(graphics.frustum(scene.view, canvas.width / canvas.height)) ? surfaces[0] : undefined;
    const clear = glass && glass.mesh.find(part => part.mirror?.clear)?.mirror.clear;
    const reflection = glass && graphics.reflectedView(glass, scene.view, graphics.cameraBasis(scene.view));
    let shadowObjects = scene.objects;
    if (glass) {
      const others = { ...scene, objects: scene.objects.filter(object => !mirrors(object)) };
      // Only the caster snapshot may be shared. Each pass still computes its own
      // projection keys from every receiver, including a non-casting mirror.
      if (surfaces.every(object => object.mesh.every(part => part.noShadow))) shadowObjects = others.objects;
      draw(others, glass.position[1], false, clear ? 0 : undefined, undefined, reflection);
      if (reflection.blur) softenMirror(reflection.blur);
      if (clear) draw(others, glass.position[1], false, clear, graphics.waterLens(glass));
    }
    if (!reflection?.blur) freeMirrorTemp();
    draw(scene, undefined, Boolean(glass), clear, glass ? glass.position[1] : 0, reflection, shadowObjects);
    if (reflection?.blur) metrics.calls += 2;
  }
  // Capture the scene from the reflected camera. The visible mirror
  // reads the picture at the matching screen pixel.
  // With `clear`, the mirror's picture is the left half of an image twice as wide, and what shows through water
  // `clear` meters deep to the eye is drawn into the right half (`clear` 0 draws the mirror's half).
  function draw(scene, mirrorLevel, mirrored, clear, lens, reflection, shadowObjects = scene.objects) {
    const { objects, background, light } = scene;
    const capture = mirrorLevel !== undefined;
    const previous = direct;
    direct = undefined;
    const below = capture && clear > 0;
    const left = below ? canvas.width : 0;
    const { forward, right, up } = capture && !below ? reflection : graphics.cameraBasis(scene.view);
    const view = capture && !below ? { ...scene.view, eye: reflection.eye } : scene.view;
    const perspective = view.mode === 'perspective';
    const focal = perspective ? 1 / Math.tan(view.size * Math.PI / 360) : 2 / view.size;
    // Every drifting part in a scene tells the same time.
    const driftTime = objects.find(object => object.drift !== undefined)?.drift ?? 0;
    const glow = !capture && light?.bloom && floats ? glareBuffers(canvas.width, canvas.height) : undefined;
    const sceneFrame = capture ? mirrorBuffer(canvas.width * (clear === undefined ? 1 : 2), canvas.height).frame : glow?.frame ?? null;
    // The camera, light and tone a pass needs to show the sky image; the image itself stays bound on unit 14.
    const showSky = names => {
      gl.uniform3fv(names.skyLight, rgb(light.sky).map(value => toLinear(value) * light.skyStrength * light.image.strength));
      gl.uniform1f(names.exposure, light.exposure ?? 1);
      gl.uniform3fv(names.forward, forward);
      gl.uniform3fv(names.right, right);
      gl.uniform3fv(names.up, up);
      gl.uniform2f(names.projection, focal * canvas.height / canvas.width, focal);
      gl.uniform2f(names.lensShift, view.shift?.[0] ?? 0, view.shift?.[1] ?? 0);
      gl.uniform2f(names.frame, canvas.width, canvas.height);
      gl.uniform1i(names.perspective, perspective ? 1 : 0);
      gl.uniform1i(names.tone, ['none', 'aces', 'neutral'].indexOf(light.tone ?? 'none'));
      gl.uniform1f(names.skyShownAt, (light.image.shownAt ?? light.image.strength) / light.image.strength);
      // Mirrors shineLevel() in graphics.mjs: a blurred backdrop reads the level a surface that rough would.
      const at = (light.image.blur ?? 0) * 16;
      const step = Math.min(15, Math.floor(at));
      const rough = light.image.blur ? graphics.skyLevels(light.image.texture).byRoughness : undefined;
      gl.uniform1f(names.skyBlur, rough ? rough[step] + (rough[step + 1] - rough[step]) * (at - step) : 0);
    };
    const sunFrame = light?.shadows > 0 && objects.length > 0 && graphics.shadowFrame(scene);
    const casters = (light?.lamps ?? []).flatMap((lamp, index) => lamp.shadows > 0 ? [index] : []);
    // Snapshot only the projection inputs. A changed exposure, shadow strength or light
    // color can use the very same depths. Moving the view can shift a fine sun map alone.
    const state = sunFrame || casters.length ? shadowState(shadowObjects) : (casting = undefined);
    const parts = sunFrame ? [sunFrame, sunFrame.focus, sunFrame.around] : [];
    const sunKeys = parts.map(part => part && [part.center, part.radius, part.deep, sunFrame.toSun, sunFrame.size].join());
    const redraw = sunKeys.map((key, i) => Boolean(key && key !== state.sun[i]));
    const updateSun = redraw.some(Boolean);
    const owners = [];
    const frames = casters.flatMap(index => {
      const views = graphics.lampFrames(light.lamps[index]);
      for (const frame of views) owners.push(index);
      return views;
    });
    const lampKey = frames.length && JSON.stringify(frames);
    const updateLamps = frames.length && lampKey !== state.lamps;
    const needsShadows = updateSun || updateLamps;
    if (exclusiveContext && !capture && !mirrored && !glow && !sunFrame && !casters.length && !light?.mist && !light?.image) {
      direct = previous ?? {};
    }
    const { width, height } = canvas;
    const inView = graphics.frustum(view, width / height, { forward, right, up });
    const blocks = objects.length > 256 && !capture && !mirrored && !needsShadows && !skin.actors && inView.blocks?.(objects);
    const visible = blocks?.kept ?? objects.filter(inView);
    const rigid = blocks?.single;
    const batches = [];
    const batchOf = new Map();
    const shadowBatches = [];
    let uploads = 0, uploadedBytes = 0;
    const upload = (batch, poses) => {
      if (!batch.spinning && !rigid && poses.some(object => object.spin)) {
        // Promote only the meshes that need full rotation. Keep their vertex and index buffers.
        batch.spinning = true;
        batch.transforms = new Float32Array(0);
        bindArray(batch.vao);
        pointInstances(batch, 0, true);
      }
      const components = poses.length * ((batch.spinning ? 10 : 6) + +batch.skinned);
      const grow = batch.transforms.length < components;
      if (grow) batch.transforms = new Float32Array(components);
      const changed = graphics.stageInstances(poses, batch.transforms, batch.spinning, batch.skinned);
      if (!grow && !changed) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.instances);
      if (grow) gl.bufferData(gl.ARRAY_BUFFER, batch.transforms.byteLength, gl.STREAM_DRAW);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.transforms, 0, components);
      uploads++;
      uploadedBytes += components * 4;
    };
    // Keep the original order for translucent surfaces, including their shadows. A shared
    // mesh with only some visible instances gets a compact transform list for its color pass.
    if (needsShadows) {
      for (const [mesh, poses] of Map.groupBy(objects, object => object.mesh)) {
        const batch = geometry(mesh, Boolean(poses[0].jointBase));
        shadowBatches.push([batch, poses]);
      }
    }
    const groups = rigid && visible.length ? [[visible[0].mesh, visible]] : Map.groupBy(visible, object => object.mesh);
    for (const [mesh, poses] of groups) {
      const skinned = Boolean(poses[0].jointBase);
      const batch = geometry(light || skinned ? mesh : graphics.unlitMesh(mesh), skinned);
      batches.push([batch, poses.length, poses]);
      batchOf.set(mesh, batches.at(-1));
    }
    const veils = needsShadows ? shadowBatches.some(([{ ranges }]) => ranges.some(range => range.opacity && !range.noShadow)) : Boolean(state?.veils);
    const fieldPrograms = new Set();
    const used = { spheres: light?.spheres?.length ?? 0, water: Boolean(light?.water), mist: Boolean(light?.mist && !capture), vertexColors: batches.some(([batch]) => batch.vertexColors), dielectricOnly: batches.every(([batch]) => batch.dielectricOnly),
      compact: batches.length > 0 && batches.every(([batch]) => batch.paint), skinned: !rigid && visible.some(o => o.jointBase),
      morphed: !rigid && visible.some(o => o.jointBase < 0), spinning: !rigid && visible.some(object => Boolean(object.spin)), texture: false, allTextured: true, anisotropic: false, linear: false, encoded: false, independent: false, normalMap: false, maps: false, coat: false,
      material: false, normals: false, doubleSided: false, transparent: false, transmission: false, veils };
    if (used.morphed) {
      // WebGL2 shares a program across the visible batches. Only fold a
      // palette dimension when every draw in the pass agrees on it.
      const [first] = batches[0];
      used.rigid = batches.every(([batch]) => batch.rigid);
      used.axes = batches.every(([batch]) => batch.axes === first.axes) ? first.axes : 0;
      used.groups = batches.every(([batch]) => batch.groups === first.groups) ? first.groups : 0;
    }
    for (const [{ ranges, material, normals }] of batches) {
      used.material ||= material;
      used.normals ||= normals;
      for (const range of ranges) {
        if (light && range.fields) fieldPrograms.add(range.fields);
        used.doubleSided ||= Boolean(range.doubleSided);
        used.transparent ||= Boolean(range.opacity);
        used.transmission ||= Boolean(light && !capture && range.glass);
        used.texture ||= Boolean(range.texture);
        used.allTextured &&= Boolean(range.texture);
        used.anisotropic ||= Boolean(range.soft && range.filter?.taps !== 1);
        if (range.texture || range.glowMap) used[range.filter?.linear ? 'linear' : 'encoded'] = true;
        used.independent ||= Boolean(light && range.placements);
        used.normalMap ||= Boolean(light && range.normalMap);
        used.iridescence ||= Boolean(light && range.iridescence);
        used.brushed ||= Boolean(light && range.anisotropy);
        used.coat ||= Boolean(light && range.clearcoat);
        used.maps ||= Boolean(light && (range.surfaceMap || range.glowMap || range.shadeMap));
      }
    }
    const fieldShader = fieldPrograms.size ? graphics.fields.shader(fieldPrograms, 'glsl') : undefined;
    choose(Boolean(light), perspective, Boolean(glow) || capture, light ? ['none', 'aces', 'neutral'].indexOf(light.tone ?? 'none') : 0, light?.lamps?.length ?? 0, light?.panels?.length ?? 0,
      Boolean(sunFrame), !light?.fog ? 0 : light.fog.space === 'display' ? 3 : light.fog.space === 'srgb' ? 2 : 1, casters.map(index => light.lamps[index].toward ? index : `${index}a`).join('/'), used, Boolean(sunFrame?.focus), Boolean(sunFrame?.around), Boolean(light?.ground), Boolean(light?.image), below ? 3 : capture ? 1 : mirrored ? clear ? 4 : 2 : 0, fieldShader);
    if (used.spheres) gl.uniform4fv(uniforms.shadowBalls, scene.sphereData);
    if (light?.panels?.length) gl.uniform4fv(uniforms.panelSource, graphics.panels.uniforms(light.panels, graphics.linear));
    if (fieldShader) gl.uniform1f(uniforms.fieldClock, scene.fieldTime ?? 0);
    if (used.mist) graphics.mist.bind(gl, uniforms, light, rgb(background).map(toLinear), graphics.linear, view.mistSample);
    if (used.water) {
      const values = graphics.underwater.uniforms(light, scene.fieldTime, graphics.linear);
      gl.uniform3f(uniforms.waterFrame, canvas.width, canvas.height, left);
      gl.uniform1f(uniforms.waterPixel, 2 / (canvas.height * focal));
      gl.uniform4fv(uniforms.sea, values.slice(0, 4));
      gl.uniform4fv(uniforms.swell, values.slice(4, 8));
      gl.uniform4fv(uniforms.shaft, values.slice(8));
    }
    if (!direct || direct.frame !== sceneFrame) gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFrame);
    if (!direct || direct.width !== width || direct.height !== height) gl.viewport(left, 0, width, height);
    if (!direct || direct.background !== background) {
      if (glow || capture) gl.clearColor(0, 0, 0, 0);
      else gl.clearColor(...rgb(background), 1);
    }
    if (direct) {
      direct.frame = sceneFrame;
      direct.width = width;
      direct.height = height;
      direct.background = background;
    }
    if (capture) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(left, 0, canvas.width, canvas.height);
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (capture) gl.disable(gl.SCISSOR_TEST);
    set3fv(uniforms.eye, view.eye);
    set3fv(uniforms.forward, forward);
    set3fv(uniforms.right, right);
    set3fv(uniforms.up, up);
    set2f(uniforms.projection, focal * height / width, focal);
    set2f(uniforms.lensShift, view.shift?.[0] ?? 0, view.shift?.[1] ?? 0);
    if (light) {
      set3fv(uniforms.toSun, light.toSun);
      radiance(uniforms.sunLight, light.sun, light.sunStrength);
      radiance(uniforms.skyLight, light.sky, light.skyStrength, light.image?.strength ?? 1);
      if (light.image) {
        gl.uniform1fv(uniforms.skyRough, bindSky(light.image.texture));
        gl.activeTexture(gl.TEXTURE0);
      }
      if (light.ground) radiance(uniforms.groundLight, light.ground, light.skyStrength);
      set1f(uniforms.shadows, light.shadows ?? 0);
      const displayFog = Boolean(light.fog?.space);
      if (uniformChanged(uniforms.fog, light.fog?.color, displayFog)) {
        const fog = light.fog ? rgb(light.fog.color) : [0, 0, 0];
        gl.uniform4f(uniforms.fog, ...(displayFog ? fog : fog.map(toLinear)), displayFog ? 1 : 0);
      }
      set3f(uniforms.fogRange, light.fog?.density ?? light.fog?.start ?? 0, light.fog?.density ? 0 : light.fog?.end ?? 1,
        light.fog?.falloff === 'smooth' ? 1 : 0);
      set1f(uniforms.exposure, light.exposure ?? 1);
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
    let triangles = 0;
    // See-through parts shade what is behind them: each kind of light keeps a veil of them beside its depths.
    let veiled = 0, shadowTriangles = 0;
    // Leave all instances available to the whole sun map. A finer
    // projection or lamp face draws only its own casters, in source order.
    const casterBatches = include => {
      if (!include) return shadowBatches;
      const result = [];
      for (const [batch, poses] of shadowBatches) {
        const run = graphics.shadowRange(poses, include);
        if (run) result.push([batch, run.poses, run.from, run.count]);
      }
      return result;
    };
    const sunBatches = [];
    const lampBatches = [];
    const sunCasters = slot => sunBatches[slot] ??= casterBatches(slot && graphics.shadowFrustum(sunFrame, parts[slot]));
    const lampCasters = slot => lampBatches[slot] ??= casterBatches(graphics.shadowFrustum(frames[slot]));
    const drawDepths = batches => {
      for (const [batch, poses, from = 0, count = poses.length] of batches) {
        if (!batch.solid) continue;
        upload(batch, poses);
        bindArray(batch.vao);
        if (from) pointInstances(batch, from);
        gl.drawElementsInstanced(gl.TRIANGLES, batch.solid, batch.indexType, 0, count);
        if (from) pointInstances(batch, 0);
        shadowTriangles += count * batch.solid / 3;
        calls++;
      }
    };
    const drawVeils = (names, batches) => {
      let drawn = 0;
      for (const [batch, poses, from = 0, count = poses.length] of batches) {
        let bound = false;
        for (const range of batch.ranges) {
          if (!range.opacity || range.noShadow) continue;
          if (!bound) {
            upload(batch, poses);
            bindArray(batch.vao);
            if (from) pointInstances(batch, from);
            bound = true;
          }
          gl.uniform1f(names.pass, 1 - (range.shadowOpacity ?? range.opacity));
          gl.drawElementsInstanced(gl.TRIANGLES, range.count, batch.indexType, range.offset * batch.indexBytes, count);
          shadowTriangles += count * range.count / 3;
          drawn++;
        }
        if (bound && from) pointInstances(batch, 0);
      }
      return drawn;
    };
    let calls = 0;
    if (sunFrame) {
      const frame = sunFrame;
      const veilWidth = frame.size * (frame.around ? 3 : frame.focus ? 2 : 1);
      const place = (names, { center, radius, deep }) => {
        set3fv(names.toSun, frame.toSun);
        gl.uniform3fv(names.shadowCenter, center);
        gl.uniform3fv(names.shadowRight, frame.right);
        gl.uniform3fv(names.shadowUp, frame.up);
        gl.uniform1f(names.shadowRadius, radius);
        gl.uniform1f(names.shadowDeep, deep);
      };
      place(uniforms, frame);
      gl.uniform1f(uniforms.shadowSize, frame.size);
      if (frame.focus) {
        gl.uniform3fv(uniforms.focusCenter, frame.focus.center);
        gl.uniform2f(uniforms.focusShape, frame.focus.radius, frame.focus.deep);
      }
      if (frame.around) {
        gl.uniform3fv(uniforms.aroundCenter, frame.around.center);
        gl.uniform2f(uniforms.aroundShape, frame.around.radius, frame.around.deep);
      }
      if (updateSun) {
        const [shadowProgram, shadowUniforms] = shadowPass();
        gl.useProgram(shadowProgram);
        gl.disable(gl.CULL_FACE);
        gl.viewport(0, 0, frame.size, frame.size);
        gl.clearDepth(1);
        // The whole frame's depths are kept on texture unit 1 and the finer maps' on units 12 and 13.
        for (const [slot, unit] of [gl.TEXTURE1, gl.TEXTURE12, gl.TEXTURE13].entries()) {
          if (!redraw[slot]) continue;
          const part = parts[slot];
          const target = shadowBuffer(frame.size, unit);
          place(shadowUniforms, part);
          gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          drawDepths(sunCasters(slot));
          gl.activeTexture(unit);
          gl.bindTexture(gl.TEXTURE_2D, target.depths);
        }
        gl.activeTexture(gl.TEXTURE0);
        if (veils) {
          const [veilProgram, veilUniforms] = sunVeilPass();
          gl.useProgram(veilProgram);
          gl.bindFramebuffer(gl.FRAMEBUFFER, veilBuffer(veilWidth, frame.size, gl.TEXTURE3).frame);
          gl.viewport(0, 0, veilWidth, frame.size);
          gl.clearColor(1, 1, 1, 1);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          for (const [slot, part] of [frame, frame.focus, frame.around].entries()) {
            if (!part) continue;
            place(veilUniforms, part);
            gl.viewport(slot * frame.size, 0, frame.size, frame.size);
            calls += drawVeils(veilUniforms, sunCasters(slot));
          }
        }
        gl.enable(gl.CULL_FACE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFrame);
        gl.viewport(left, 0, canvas.width, canvas.height);
        gl.useProgram(program);
      } else if (veils) {
        // Bloom borrows the veil texture units. Restore the cached attachment.
        veilBuffer(veilWidth, frame.size, gl.TEXTURE3);
      }
    }
    if (sunFrame && veils) veiled |= 1;
    if (casters.length) {
      const { size } = frames[0];
      // One spot has the texture to itself; more views share a larger one, in a square grid of cells.
      const grid = Math.ceil(Math.sqrt(frames.length));
      const target = grid > 1 ? shadowBuffer(size * grid, gl.TEXTURE11, `spots${grid}`) : shadowBuffer(size, gl.TEXTURE11);
      for (const unit of [gl.TEXTURE11, gl.TEXTURE2]) {
        gl.activeTexture(unit);
        gl.bindTexture(gl.TEXTURE_2D, target.depths);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.useProgram(program);
      gl.uniform3fv(uniforms.spotAt, frames.flatMap(frame => frame.at));
      gl.uniform3fv(uniforms.spotToward, frames.flatMap(frame => frame.toward));
      gl.uniform3fv(uniforms.spotRight, frames.flatMap(frame => frame.right));
      gl.uniform3fv(uniforms.spotUp, frames.flatMap(frame => frame.up));
      gl.uniform4fv(uniforms.spotShape, frames.flatMap((frame, slot) => [frame.spread, frame.reach, frame.size, light.lamps[owners[slot]].shadows]));
      if (updateLamps) {
        const [pass, names] = spotPass();
        gl.useProgram(pass);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
        gl.viewport(0, 0, size * grid, size * grid);
        gl.clearDepth(1);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.SCISSOR_TEST);
        for (const [slot, frame] of frames.entries()) {
          gl.uniform3fv(names.spotAt, frame.at);
          gl.uniform3fv(names.spotToward, frame.toward);
          gl.uniform3fv(names.spotRight, frame.right);
          gl.uniform3fv(names.spotUp, frame.up);
          gl.uniform4f(names.spotShape, frame.spread, frame.reach, frame.size, 0);
          gl.viewport(slot % grid * size, Math.floor(slot / grid) * size, size, size);
          gl.scissor(slot % grid * size, Math.floor(slot / grid) * size, size, size);
          drawDepths(lampCasters(slot));
        }
        if (veils) {
          const [veilProgram, veilUniforms] = spotVeilPass();
          gl.useProgram(veilProgram);
          gl.bindFramebuffer(gl.FRAMEBUFFER, veilBuffer(size * grid, size * grid, gl.TEXTURE4).frame);
          gl.disable(gl.SCISSOR_TEST);
          gl.viewport(0, 0, size * grid, size * grid);
          gl.clearColor(1, 1, 1, 1);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          gl.enable(gl.SCISSOR_TEST);
          for (const [slot, frame] of frames.entries()) {
            gl.uniform3fv(veilUniforms.spotAt, frame.at);
            gl.uniform3fv(veilUniforms.spotToward, frame.toward);
            gl.uniform3fv(veilUniforms.spotRight, frame.right);
            gl.uniform3fv(veilUniforms.spotUp, frame.up);
            gl.uniform4f(veilUniforms.spotShape, frame.spread, frame.reach, frame.size, 0);
            gl.viewport(slot % grid * size, Math.floor(slot / grid) * size, size, size);
            gl.scissor(slot % grid * size, Math.floor(slot / grid) * size, size, size);
            calls += drawVeils(veilUniforms, lampCasters(slot));
          }
        }
        gl.disable(gl.SCISSOR_TEST);
        gl.enable(gl.CULL_FACE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFrame);
        gl.viewport(left, 0, canvas.width, canvas.height);
        gl.useProgram(program);
      } else if (veils) {
        // Bloom borrows the veil texture units. Restore the cached attachment.
        veilBuffer(size * grid, size * grid, gl.TEXTURE4);
      }
      for (const unit of [gl.TEXTURE11, gl.TEXTURE2]) {
        gl.activeTexture(unit);
        gl.bindTexture(gl.TEXTURE_2D, target.depths);
      }
      gl.activeTexture(gl.TEXTURE0);
    }
    if (casters.length && veils) veiled |= 2;
    if (state) {
      state.sun = sunKeys;
      state.lamps = lampKey;
      state.veils = veils;
    }
    const shadowCalls = calls;
    const shadowMaps = redraw.filter(Boolean).length + (updateLamps ? frames.length : 0);
    const reusedShadowMaps = parts.filter(Boolean).length + frames.length - shadowMaps;
    if (light) set1i(uniforms.veiled, veiled);
    for (const [batch, , poses] of batches) upload(batch, poses);
    let opaquePicture;
    const opacityOf = range => capture && range.glass ? range.shadowOpacity : range.opacity ?? 1;
    // Sets up one range's maps; the caller draws it.
    const prepare = range => {
      if (range.paint) {
        const { tint, albedo, surface, glow } = range.paint;
        if (used.compact) {
          set3fv(uniforms.skinColor, light ? albedo : tint);
          set3fv(uniforms.skinFinish, surface);
          set3fv(uniforms.skinGlow, glow);
        } else {
          // For a mix of compact and ordinary meshes, leave a single shader
          // bound and supply constant values on the disabled attributes.
          gl.vertexAttrib3fv(2, tint);
          gl.vertexAttrib3fv(7, surface);
          gl.vertexAttrib3fv(8, glow);
        }
      }
      if (fieldShader) {
        const params = fieldShader.bindings.get(range.fields);
        gl.uniform1i(uniforms.fieldIndex, params?.slot ?? 0);
        if (params) gl.uniform4fv(uniforms.fieldValues, params.data);
      }
      const { texture, normalMap, normalScale, normalRepeat, surfaceMap, glowMap, shadeMap, soft, repeat, mirror, clearcoat, clearcoatRoughness, glass } = range;
      if (used.transmission) {
        if (glass) {
          gl.uniform4f(uniforms.optical, glass.amount, glass.ior, glass.thickness, glass.dispersion);
          gl.uniform4f(uniforms.extinction, ...rgb(glass.tint).map(toLinear), glass.distance ? 1 / glass.distance : 0);
        } else gl.uniform4f(uniforms.optical, 0, 1.5, 0, 0);
        // Glass and water never share a part. Reuse unit 5 to stay within WebGL 2's guaranteed 16.
        if (glass || (mirror && mirrored)) {
          gl.activeTexture(gl.TEXTURE5);
          gl.bindTexture(gl.TEXTURE_2D, glass ? opaquePicture : mirrorTarget.texture);
          gl.activeTexture(gl.TEXTURE0);
        }
      }
      if (used.brushed) gl.uniform3fv(uniforms.grainLayer, graphics.brushing.parameters(range.anisotropy));
      if (used.iridescence) {
        const film = range.iridescence;
        gl.uniform3f(uniforms.filmLayer, film?.thicknessNm ?? 0, film?.ior ?? 1, film?.amount ?? 0);
      }
      if (used.coat) gl.uniform2f(uniforms.coat, clearcoat ?? 0, clearcoatRoughness ?? 0);
      const drifts = mirrored && mirror?.drift;
      if (mirrored) {
        gl.uniform1f(uniforms.mirrorRipple, mirror ? mirror.ripple : -1);
        gl.uniform1f(uniforms.seeInto, mirror?.clear ?? 0);
        gl.uniform4f(uniforms.drift, ...(drifts ? [...rgb(drifts.glitter).map(toLinear), driftTime * drifts.speed] : [0, 0, 0, -1]));
      }
      if (drifts) {
        // The drifting image is read at places on the ground, far past its edges, and always smoothed.
        wraps = true;
        gl.activeTexture(gl.TEXTURE6);
        bindMap(normalMap, true);
        gl.activeTexture(gl.TEXTURE0);
      }
      const { placements } = range;
      const wrapsMap = name => Boolean((repeat && placements?.[name]?.set !== 1) || placements?.[name]?.wrap);
      if (used.independent) gl.uniform1i(uniforms.independentMaps, Number(Boolean(placements)));
      const scale = placements ? undefined : repeat;
      set2f(uniforms.tiling, scale?.[0] ?? 1, scale?.[1] ?? 1);
      set3i(uniforms.mapped, Number(Boolean(light && surfaceMap)), Number(Boolean(light && glowMap)), Number(Boolean(light && shadeMap)));
      for (const [unit, map, name] of [[8, surfaceMap, 'surfaceMap'], [9, glowMap, 'glowMap'], [10, shadeMap, 'shadeMap']]) {
        if (!light || !map) continue;
        gl.activeTexture(gl.TEXTURE0 + unit);
        wraps = wrapsMap(name);
        bindMap(map, soft, unit === 9, range.filter?.linear);
        gl.activeTexture(gl.TEXTURE0);
      }
      set1i(uniforms.textured, Number(Boolean(texture)));
      set1f(uniforms.anisotropy, soft ? range.filter?.taps ?? 8 : 1);
      set1i(uniforms.linearMaps, +Boolean(range.filter?.linear));
      wraps = wrapsMap('texture');
      if (texture) bindMap(texture, soft, true, range.filter?.linear, true);
      set1f(uniforms.normalScale, light && normalMap ? normalScale : 0);
      if (light && normalMap && normalScale > 0) {
        set1f(uniforms.normalTiling, normalRepeat ?? 1);
        gl.activeTexture(gl.TEXTURE6);
        wraps = Boolean(normalRepeat) || wrapsMap('normalMap');
        bindMap(normalMap, soft);
        wraps = Boolean(repeat);
        gl.activeTexture(gl.TEXTURE0);
      }
      set1f(uniforms.opacity, opacityOf(range));
    };
    if (capture || mirrored) gl.uniform4fv(uniforms.mirrorPlane, reflection?.plane ?? [0, 0, 0, 0]);
    if (capture) {
      // The turned-over view winds every face the other way round.
      if (!below) gl.frontFace(gl.CW);
      gl.uniform1f(uniforms.mirrorLevel, mirrorLevel);
      if (below) {
        gl.uniform1f(uniforms.sight, clear);
        gl.uniform1f(uniforms.lensTop, lens.top);
        gl.uniform1f(uniforms.lensSize, lens.size);
        if (lens.size) {
          gl.uniform4f(uniforms.lensBox, lens.x, lens.z, lens.width, lens.depth);
          gl.activeTexture(gl.TEXTURE5);
          gl.bindTexture(gl.TEXTURE_2D, lensTexture ??= gl.createTexture());
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, lens.size, lens.size, 0, gl.RED, gl.FLOAT, lens.values);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.activeTexture(gl.TEXTURE0);
        }
      }
    }
    if (mirrored) {
      // The water's level, for following a bent line of sight down from it.
      gl.uniform1f(uniforms.mirrorLevel, lens);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, mirrorTarget.texture);
      gl.activeTexture(gl.TEXTURE0);
    }
    let openFaces = false;
    function drawSides(range) {
      const both = Boolean(range?.doubleSided);
      if (both === openFaces) return;
      if (both) gl.disable(gl.CULL_FACE);
      else gl.enable(gl.CULL_FACE);
      openFaces = both;
    }
    for (const [{ vao, ranges, indexType, indexBytes }, count] of batches) {
      bindArray(vao);
      for (const range of ranges) {
        if (range.opacity) continue;
        if (used.doubleSided) drawSides(range);
        prepare(range);
        gl.drawElementsInstanced(gl.TRIANGLES, range.count, indexType, range.offset * indexBytes, count);
        triangles += range.count / 3 * count;
        calls++;
      }
    }
    if (openFaces) drawSides();
    if (used.mist) {
      graphics.mist.draw(gl, uniforms);
      calls++;
    } else if (light?.image?.shown && !glow && !capture) {
      // The shown sky image, at the farthest depth: only pixels that no solid surface covers are shaded.
      const [backdrop, names] = backdropPass();
      gl.useProgram(backdrop);
      showSky(names);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      calls++;
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.useProgram(program);
    }
    if (used.transmission) {
      gl.uniform3fv(uniforms.glassBackdrop, rgb(background).map(toLinear));
      gl.uniform2f(uniforms.glassSky, light.image?.blur ?? 0, light.image?.shown ? (light.image.shownAt ?? light.image.strength) / light.image.strength : -1);
      if (glow) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, glow.frame);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, glow.resolved.frame);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFrame);
        opaquePicture = glow.resolved.texture;
      } else {
        gl.activeTexture(gl.TEXTURE5);
        if (refracted?.width !== width || refracted.height !== height) {
          if (refracted) gl.deleteTexture(refracted.texture);
          refracted = { width, height, texture: gl.createTexture() };
          gl.bindTexture(gl.TEXTURE_2D, refracted.texture);
          gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB8, width, height);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        } else gl.bindTexture(gl.TEXTURE_2D, refracted.texture);
        gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
        gl.activeTexture(gl.TEXTURE0);
        opaquePicture = refracted.texture;
      }
    }
    // Objects with see-through parts follow, the farthest first, each alone: its depths first, so that only its
    // nearest see-through surface shows, then its colors mixed over the picture.
    const ahead = ({ position }) => position.reduce((sum, value, axis) => sum + (value - view.eye[axis]) * forward[axis], 0);
    const panes = used.transparent ? visible.filter(object => batchOf.get(object.mesh)[0].ranges.some(range => range.opacity)).sort((a, b) => ahead(b) - ahead(a)) : [];
    if (panes.length) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      // A run of objects of one mesh keeps its vertex arrays and, where it has one see-through range, its maps. The
      // depth test passes equal depths throughout: an object's colors land on the depths it has just written.
      gl.depthFunc(gl.LEQUAL);
      let [current, prepared] = [];
      for (const object of panes) {
        const batch = batchOf.get(object.mesh);
        const [{ vao, ranges, indexType, indexBytes }, , poses] = batch;
        if (batch !== current) {
          if (current) pointInstances(current[0], 0);
          bindArray(vao);
          current = batch;
          current.seen ??= ranges.filter(range => range.opacity);
          current.depthSpans ??= graphics.paneSpans(current.seen);
          current.places ??= new Map(poses.map((pose, place) => [pose, place]));
        }
        pointInstances(current[0], current.places.get(object));
        const seen = current.seen;
        set1f(uniforms.opacity, 0);
        for (const { range, count } of current.depthSpans) {
          if (used.doubleSided) drawSides(range);
          gl.drawElementsInstanced(gl.TRIANGLES, count, indexType, range.offset * indexBytes, 1);
          calls++;
        }
        for (const range of seen) {
          if (used.doubleSided) drawSides(range);
          if (range !== prepared) prepare(prepared = range);
          else set1f(uniforms.opacity, opacityOf(range));
          gl.drawElementsInstanced(gl.TRIANGLES, range.count, indexType, range.offset * indexBytes, 1);
          triangles += range.count / 3;
          calls++;
        }
      }
      if (current) pointInstances(current[0], 0);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.BLEND);
    }
    if (openFaces) drawSides();
    if (capture) gl.frontFace(gl.CCW);
    if (mirrored || used.transmission) {
      // The picture leaves its unit, so the next frame can draw into it.
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
    }
    if (glow) {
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
      gl.uniform1i(joinUniforms.shown, light.image?.shown ? 1 : 0);
      if (light.image?.shown) showSky(joinUniforms);
      pass(null, glow.resolved);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(program);
    }
    metrics = { calls, triangles, instances: objects.length, visibleInstances: visible.length, geometryBytes,
      ...(skin.actors && { actors: skin.actors, jointPoses: skin.poses, joints: skin.joints, jointBytes: skin.bytes, ...skin.morphs }),
      culled: objects.length - visible.length, shadowCalls, shadowTriangles, shadowMaps, reusedShadowMaps, uploads, uploadedBytes };
    // Evict only after the pass. A scene with more than 64 meshes can still be using
    // the earliest VAOs right up to the last transparent draw.
    while (cache.size > 64) {
      const oldest = cache.keys().next().value;
      discard(cache.get(oldest));
      cache.delete(oldest);
    }
  }

  function dispose() {
    direct = undefined;
    casting = undefined;
    for (const value of cache.values()) discard(value);
    cache.clear();
    for (const texture of maps.values()) gl.deleteTexture(texture);
    maps.clear();
    if (palette) gl.deleteTexture(palette);
    gl.deleteTexture(white);
    if (panelTable) gl.deleteBuffer(panelTable);
    gl.deleteTexture(shine);
    for (const linked of programs) gl.deleteProgram(linked);
    discardGlare();
    if (refracted) gl.deleteTexture(refracted.texture);
    freeMirrorTemp();
    if (mirrorTarget) {
      gl.deleteTexture(mirrorTarget.texture);
      gl.deleteFramebuffer(mirrorTarget.frame);
      gl.deleteRenderbuffer(mirrorTarget.depths);
    }
    for (const target of shadowTargets.values()) {
      gl.deleteTexture(target.depths);
      gl.deleteFramebuffer(target.frame);
    }
    gl.deleteSampler(plainDepths);
    if (lensTexture) gl.deleteTexture(lensTexture);
    for (const target of veilTargets.values()) {
      gl.deleteTexture(target.cells);
      gl.deleteRenderbuffer(target.depths);
      gl.deleteFramebuffer(target.frame);
    }
  }

  return { gl, canvas, render, dispose, stats: () => metrics };
}
