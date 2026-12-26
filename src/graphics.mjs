import { createMorphTargets } from './morph-stream.mjs';

// The static playground and the game and film cache keys all depend
// on these rendering modules, including shader factories.
export const stageFiles = [
  'stage-gl.mjs', 'stage-gpu.mjs', 'stage-wgsl.mjs', 'underwater.mjs', 'mist.mjs', 'panels.mjs',
  'panel-fit.mjs', 'thin-film.mjs', 'anisotropy.mjs', 'sphere-shadows.mjs', 'wave-gpu.mjs',
];

// Geometry, scene projection and raster output shared by the CLI and web player.
// `skyTable`, when given, is the result of skyReflectance() worked out ahead of time.
export function createGraphics(shapeFilmText, skyTable, traceScene, fields, underwater, panels, thinFilm, mist, brushing, sphereShadows) {
  const tau = Math.PI * 2;
  const black = '#101020';
  const ink = '#191630';
  const pink = '#ff5392';
  const lime = '#caff69';
  const mint = '#58e5d0';
  const white = '#fff3d8';
  const rgba = hex => [
    Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16), hex.length === 9 ? Number.parseInt(hex.slice(7, 9), 16) : 255,
  ];
  const shade = (hex, scale) => `#${rgba(hex).slice(0, 3)
    .map(value => Math.max(0, Math.min(255, Math.round(value * scale))).toString(16).padStart(2, '0')).join('')}`;
  const linear = Float64Array.from({ length: 256 }, (_, code) => {
    const value = code / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const srgb = value => 255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
  // Average complete samples in linear light. Both delivery paths use this exact resolve,
  // including the weight of a partly covered pixel in a transparent inset.
  function exposure(width, height, spatial = 1) {
    const sums = new Float32Array(width * height * 4);
    const stride = width * spatial;
    let count = 0;
    function add(pixels) {
      if (pixels.length !== sums.length * spatial * spatial) throw new RangeError('Unexpected exposure size.');
      for (let y = 0; y < height * spatial; y++) {
        const row = Math.floor(y / spatial) * width;
        for (let x = 0; x < stride; x++) {
          const input = (y * stride + x) * 4;
          const output = (row + Math.floor(x / spatial)) * 4;
          const alpha = pixels[input + 3];
          sums[output] += linear[pixels[input]] * alpha;
          sums[output + 1] += linear[pixels[input + 1]] * alpha;
          sums[output + 2] += linear[pixels[input + 2]] * alpha;
          sums[output + 3] += alpha;
        }
      }
      count += spatial * spatial;
    }
    function resolve(pixels = new Uint8ClampedArray(sums.length), lensScene) {
      if (lensScene && !lensScene.view.lens.raw) reconstructAperture(sums, width, height, lensScene);
      for (let at = 0; at < sums.length; at += 4) {
        const alpha = sums[at + 3];
        if (!alpha) {
          pixels.fill(0, at, at + 4);
          continue;
        }
        pixels[at] = srgb(sums[at] / alpha);
        pixels[at + 1] = srgb(sums[at + 1] / alpha);
        pixels[at + 2] = srgb(sums[at + 2] / alpha);
        pixels[at + 3] = alpha / count;
      }
      return pixels;
    }
    return { add, resolve };
  }

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const minus = (a, b) => (a.length === 3 ? [a[0] - b[0], a[1] - b[1], a[2] - b[2]] : a.map((value, axis) => value - b[axis]));
  const dot = (a, b) => (a.length === 3 ? 0 + a[0] * b[0] + a[1] * b[1] + a[2] * b[2] : a.reduce((sum, value, axis) => sum + value * b[axis], 0));

  const pixelCache = new WeakMap();
  // The red, green and blue of an image at (u, v) into `out`, as codes from 0 to 255. Plain reads the texel that
  // holds the point. Soft blends the four nearest texel centres and holds the edge texel beyond the border, and
  // where the image is drawn smaller than its pixels (`lod` above 0, the base-2 log of texels per pixel) it blends
  // the two nearest half-size copies: a GPU's trilinear filter with clamping.
  const blended = [0, 0, 0];
  const tapped = [0, 0, 0];
  // How an image is read at one pixel: its half-size level, how many reads, and the (u, v) stretch they are spread along.
  const still = [0, 1, 0, 0];
  const print = [0, 1, 0, 0];
  const mostTaps = 8;
  // repeatTextures() counts for the part being drawn: (u, v) are multiplied by them and the image wraps. Unset, the edge texel holds.
  let tiling;
  const wrapped = (value, size) => tiling ? (value % size + size) % size : Math.min(size - 1, Math.max(0, value));
  function blendTexels(out, { width, height, pixels }, u, v, light) {
    const [x, y] = [u * width - 0.5, v * height - 0.5];
    const [left, top] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - left, y - top];
    const x0 = wrapped(left, width), x1 = wrapped(left + 1, width);
    const y0 = wrapped(top, height) * width, y1 = wrapped(top + 1, height) * width;
    const a = (y0 + x0) * 4, b = (y0 + x1) * 4, c = (y1 + x0) * 4, d = (y1 + x1) * 4;
    for (let channel = 0; channel < 3; channel++) {
      out[channel] = light
        ? (linear[pixels[a + channel]] * (1 - fx) + linear[pixels[b + channel]] * fx) * (1 - fy)
          + (linear[pixels[c + channel]] * (1 - fx) + linear[pixels[d + channel]] * fx) * fy
        : (pixels[a + channel] * (1 - fx) + pixels[b + channel] * fx) * (1 - fy) + (pixels[c + channel] * (1 - fx) + pixels[d + channel] * fx) * fy;
    }
  }
  function readTexel(out, map, pixels, u, v, soft, print = still, color = false, light = false) {
    const lod = print[0];
    const { width, height } = map;
    if (tiling) [u, v] = [u * tiling[0], v * tiling[1]];
    if (!soft) {
      const at = (wrapped(Math.floor(v * height), height) * width + wrapped(Math.floor(u * width), width)) * 4;
      out[0] = pixels[at]; out[1] = pixels[at + 1]; out[2] = pixels[at + 2];
      return out;
    }
    if (!(lod > 0) && print[1] === 1) {
      blendTexels(out, { width, height, pixels }, u, v, light);
      if (light) for (let i = 0; i < 3; i++) out[i] = srgb(out[i]);
      return out;
    }
    const levels = mipLevels(map, color);
    const level = Math.min(levels.length - 1, lod);
    const below = Math.floor(level);
    // A surface seen at a slant spans more texels one way than the other: several reads along the long way
    // keep the short way sharp. stage-gl.mjs reads the same points.
    const taps = print[1];
    out[0] = out[1] = out[2] = 0;
    for (let tap = 0; tap < taps; tap++) {
      const along = (tap + 0.5) / taps - 0.5;
      const [tu, tv] = [u + print[2] * along, v + print[3] * along];
      blendTexels(tapped, levels[below], tu, tv, light);
      if (level > below) {
        blendTexels(blended, levels[below + 1], tu, tv, light);
        for (let channel = 0; channel < 3; channel++) tapped[channel] += (blended[channel] - tapped[channel]) * (level - below);
      }
      for (let channel = 0; channel < 3; channel++) out[channel] += tapped[channel] / taps;
    }
    // Encode once, after blending colors across texels, mip levels and taps.
    if (light) for (let i = 0; i < 3; i++) out[i] = srgb(out[i]);
    return out;
  }
  // How one picture pixel reads an image, from how (u, v) change across and down: the level whose texels match the
  // pixel's short side, and up to 8 reads along its long side. The result is shared, so use it before the next call.
  function texelSpread(map, ux, vx, uy, vy, limit = mostTaps) {
    if (tiling) [ux, vx, uy, vy] = [ux * tiling[0], vx * tiling[1], uy * tiling[0], vy * tiling[1]];
    const across = (ux * map.width) ** 2 + (vx * map.height) ** 2, down = (uy * map.width) ** 2 + (vy * map.height) ** 2;
    const long = Math.sqrt(Math.max(across, down));
    if (!(long > 1)) return still;
    const ratio = Math.min(limit, long / Math.max(1e-6, Math.sqrt(Math.min(across, down))));
    print[0] = Math.max(0, Math.log2(long / ratio));
    print[1] = Math.ceil(ratio - 1e-3);
    print[2] = across >= down ? ux : uy;
    print[3] = across >= down ? vx : vy;
    return print;
  }
  const toLinear = code => code <= 0.04045 * 255 ? code / 255 / 12.92 : ((code / 255 + 0.055) / 1.055) ** 2.4;
  const texel = [0, 0, 0];

  function imageBytes(texture, field) {
    if (texture.decoded instanceof Uint8Array) return texture.decoded;
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(texture[field]);
    const raw = atob(texture[field]);
    const pixels = new Uint8Array(raw.length);
    for (let at = 0; at < raw.length; at++) pixels[at] = raw.charCodeAt(at);
    return pixels;
  }
  function texturePixels(texture) {
    if (!pixelCache.has(texture)) pixelCache.set(texture, imageBytes(texture, 'rgba'));
    return pixelCache.get(texture);
  }

  // An image and its half-size copies down to one texel, each texel the mean of the (up to) four it covers. A color
  // image is averaged as light, so fine light-and-dark detail keeps its brightness when far away; a data image
  // (normal, surface, shade) is averaged as stored.
  const levelCache = new WeakMap();
  const lightOf = Float32Array.from({ length: 256 }, (_, code) => toLinear(code));
  const codeOf = light => Math.round((light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055) * 255);
  let bins, cutoffs;
  function colorBins() {
    // Sum four float32 light values. The smallest nonzero entry is
    // between 2^-12 and 2^-11, so every sum is a multiple of 2^-35.
    // At each half code resolve the one ambiguous sum with the original
    // transfer function. The minimum distance between cutoffs is
    // 4/(255*12.92), wider than a bin. One comparison then suffices.
    const scale = 2 ** 35;
    cutoffs = new Float64Array(256);
    for (let code = 0; code < 255; code++) {
      let point = Math.round(toLinear(code + 0.5) * 4 * scale);
      if (codeOf(point / (4 * scale)) === code) point++;
      cutoffs[code] = point / scale;
    }
    cutoffs[255] = Infinity;
    bins = new Uint8Array(4097);
    for (let i = 0, code = 0; i < bins.length; i++) {
      if (i / 1024 >= cutoffs[code]) code++;
      bins[i] = code;
    }
  }
  function quarterLight(a, b, c, d) {
    const sum = lightOf[a] + lightOf[b] + lightOf[c] + lightOf[d];
    const code = bins[sum * 1024 | 0];
    return sum >= cutoffs[code] ? code + 1 : code;
  }
  // A sky file's pixels as light: each of three amounts times its pixel's shared power of two. No amount passes the
  // largest a 16-bit float holds, which is how a graphics card keeps them.
  function skyLightPixels(texture) {
    const raw = imageBytes(texture, 'rgbe');
    const pixels = new Float32Array(raw.length).fill(1);
    for (let at = 0; at < raw.length; at += 4) {
      const power = raw[at + 3];
      const scale = power ? 2 ** (power - 136) : 0;
      for (let channel = 0; channel < 3; channel++) pixels[at + channel] = Math.min(65504, raw[at + channel] * scale);
    }
    return pixels;
  }

  function mipLevels(texture, color = false) {
    if (!levelCache.has(texture)) levelCache.set(texture, []);
    const chains = levelCache.get(texture);
    if (!chains[Number(color)] && texture.rgbe !== undefined) {
      // Light is averaged as it is.
      const levels = [{ width: texture.width, height: texture.height, pixels: skyLightPixels(texture) }];
      while (levels.at(-1).width > 1 || levels.at(-1).height > 1) {
        const from = levels.at(-1);
        const [width, height] = [Math.max(1, from.width >> 1), Math.max(1, from.height >> 1)];
        const pixels = new Float32Array(width * height * 4).fill(1);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const [x1, y1] = [Math.min(from.width - 1, x * 2 + 1), Math.min(from.height - 1, y * 2 + 1)];
            const [x0, y0] = [Math.min(x * 2, x1), Math.min(y * 2, y1)];
            for (let channel = 0; channel < 3; channel++) {
              pixels[(y * width + x) * 4 + channel] = (from.pixels[(y0 * from.width + x0) * 4 + channel] + from.pixels[(y0 * from.width + x1) * 4 + channel]
                + from.pixels[(y1 * from.width + x0) * 4 + channel] + from.pixels[(y1 * from.width + x1) * 4 + channel]) / 4;
            }
          }
        }
        levels.push({ width, height, pixels });
      }
      chains[Number(color)] = levels;
    }
    if (!chains[Number(color)]) {
      const levels = [{ width: texture.width, height: texture.height, pixels: texturePixels(texture) }];
      if (color && !bins) colorBins();
      while (levels.at(-1).width > 1 || levels.at(-1).height > 1) {
        const from = levels.at(-1);
        const [width, height] = [Math.max(1, from.width >> 1), Math.max(1, from.height >> 1)];
        const pixels = new Uint8Array(width * height * 4);
        const p = from.pixels, across = from.width === 1 ? 0 : 4, down = from.height === 1 ? 0 : from.width * 4;
        for (let y = 0, out = 0; y < height; y++) {
          for (let x = 0, a = y * from.width * 8; x < width; x++, a += 8, out += 4) {
            const b = a + across, c = a + down, d = c + across;
            if (color) {
              pixels[out] = quarterLight(p[a], p[b], p[c], p[d]);
              pixels[out + 1] = quarterLight(p[a + 1], p[b + 1], p[c + 1], p[d + 1]);
              pixels[out + 2] = quarterLight(p[a + 2], p[b + 2], p[c + 2], p[d + 2]);
              pixels[out + 3] = (p[a + 3] + p[b + 3] + p[c + 3] + p[d + 3] + 2) >> 2;
            } else {
              for (let k = 0; k < 4; k++) pixels[out + k] = (p[a + k] + p[b + k] + p[c + k] + p[d + k] + 2) >> 2;
            }
          }
        }
        levels.push({ width, height, pixels });
      }
      chains[Number(color)] = levels;
    }
    return chains[Number(color)];
  }

  const tintCache = new Map();
  function textureStyle(texture, tint, lighting, soft = false, repeat = undefined, filter) {
    if (!tintCache.has(tint)) {
      if (tintCache.size === 256) tintCache.delete(tintCache.keys().next().value);
      const rgb = rgba(tint);
      tintCache.set(tint, Uint8Array.from({ length: 768 }, (_, index) =>
        Math.round(srgb(linear[index % 256] * linear[rgb[index >> 8]]))));
    }
    return { width: texture.width, height: texture.height, pixels: texturePixels(texture), tint: tintCache.get(tint), lighting, soft, texture, repeat, filter };
  }

  function faceStyle(part, face, tint, light) {
    const map = part.texture && textureStyle(part.texture, tint, light, part.soft, mapRepeat(part, 'texture'), part.filter);
    return face.colors ? { ...map, lighting: light, vertexColor: rgba(tint).slice(0, 3).map(v => linear[v]) } : map;
  }

  function faceUvs(kind, size, sides, index, normal, points) {
    if (kind === 'wheel' && index >= 2) {
      const begin = (index - 2) / sides;
      const end = (index - 1) / sides;
      return [[begin, 1], [end, 1], [end, 0], [begin, 0]];
    }
    const side = Math.abs(normal[0]) > 0.5;
    const horizontal = Math.abs(normal[1]) > 0.5;
    const u = side ? 2 : 0;
    const v = horizontal ? 2 : 1;
    const us = (side && normal[0] > 0) || normal[2] < -0.5 ? -1 : 1;
    const vs = horizontal && normal[1] > 0 ? 1 : -1;
    return points.map(point => [0.5 + us * point[u] / size[u], 0.5 + vs * point[v] / size[v]]);
  }

  // glTF maps may use different coordinates even when they share pixels.
  // Apply the affine transform once per corner, before clipping, so texture
  // gradients, mip selection and normal frames all use the same layout.
  const detailMaps = ['normalMap', 'surfaceMap', 'glowMap', 'shadeMap'];
  const wrapOnce = [1, 1];
  const mapRepeat = (part, name) => part.placements ?
    ((part.repeat && part.placements[name]?.set !== 1) || part.placements[name]?.wrap ? wrapOnce : undefined) : part.repeat;
  function mapUvs(part, index, name, primary) {
    const placement = part.placements[name];
    const layout = placement?.set === 1 ? part.uvs1[index] : primary;
    if (!placement && !part.repeat) return layout;
    const [x, y, angle, su, sv] = placement?.shift ?? [0, 0, 0, 1, 1];
    const [ru, rv] = placement?.set === 1 ? wrapOnce : part.repeat ?? wrapOnce;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return layout.map(([u, v]) => [x + cos * u * ru * su + sin * v * rv * sv, y + cos * v * rv * sv - sin * u * ru * su]);
  }
  function layouts(part, index, primary) {
    if (!part.placements) return { uvs: primary };
    const channels = {};
    for (const name of detailMaps) if (part[name]) channels[name] = mapUvs(part, index, name, primary);
    return { primary, uvs: mapUvs(part, index, 'texture', primary), channels };
  }

  function faceNormal(points) {
    const vector = cross(minus(points[1], points[0]), minus(points[2], points[0]));
    const length = Math.hypot(...vector);
    return vector.map(coordinate => coordinate / length);
  }

  // Only the winning triangle needs a primary UV in a game query. Use
  // exactly the source layout, before per-map transforms and repeats.
  function primaryUVs(part, index) {
    if (part.uvs) return part.uvs[index];
    if (part.kind !== 'solid') {
      const face = faces(part, true)[index];
      return face.primary ?? face.uvs;
    }
    const points = part.polygons[index];
    return faceUvs(part.kind, part.size, part.sides, index, faceNormal(points), points);
  }

  // A brushed material needs an oriented tangent even without a texture.
  // Average derivatives at a smooth corner, splitting UV seams and
  // handedness. A collapsed chart gets a stable in-plane direction.
  function brushTangents(faces) {
    const groups = new Map();
    for (const face of faces) {
      const { points } = face;
      const uv = face.primary ?? face.uvs;
      const slots = face.tangents = new Array(points.length);
      for (let i = 1; i + 1 < points.length; i++) {
        const a = minus(points[i], points[0]), b = minus(points[i + 1], points[0]);
        const u = minus(uv[i], uv[0]), v = minus(uv[i + 1], uv[0]);
        const det = u[0] * v[1] - u[1] * v[0];
        if (Math.abs(det) < 1e-12) continue;
        const along = a.map((x, k) => (x * v[1] - b[k] * u[1]) / det);
        const up = a.map((x, k) => (x * v[0] - b[k] * u[0]) / det);
        const length = Math.hypot(...along);
        if (!(length > 1e-12)) continue;
        const triangle = [0, i, i + 1];
        for (let j = 0; j < 3; j++) {
          const k = triangle[j], p = points[k], n = face.normals?.[k] ?? face.normal;
          const hand = dot(cross(n, along), up) < 0 ? -1 : 1;
          const key = [p, n, uv[k], hand].join('/');
          if (!groups.has(key)) groups.set(key, [0, 0, 0, hand]);
          const sum = groups.get(key);
          slots[k] ??= sum;
          const x = minus(points[triangle[(j + 1) % 3]], p);
          const y = minus(points[triangle[(j + 2) % 3]], p);
          const weight = Math.atan2(Math.hypot(...cross(x, y)), dot(x, y)) / length;
          for (let axis = 0; axis < 3; axis++) sum[axis] += along[axis] * weight;
        }
      }
    }
    for (const face of faces) {
      const { tangents } = face;
      for (let k = 0; k < tangents.length; k++) {
        const n = face.normals?.[k] ?? face.normal;
        const t = tangents[k] ?? [0, 0, 0, 1];
        const lean = dot(n, t);
        let direction = n.map((x, axis) => t[axis] - lean * x);
        if (!(dot(direction, direction) > 1e-18)) {
          const axis = Math.abs(n[0]) < 0.9 ? 0 : 1;
          direction = n.map((x, i) => Number(i === axis) - x * n[axis]);
        }
        const length = Math.hypot(...direction);
        tangents[k] = [...direction.map(value => value / length), t[3]];
      }
    }
  }

  function needsUVs(part) {
    return Boolean(part.material?.anisotropy || part.uvs1 || part.fields || part.texture ||
      part.normalMap || part.surfaceMap || part.glowMap || part.shadeMap);
  }

  const faceCache = new WeakMap();
  function faces(part, includeUVs = false) {
    const saved = faceCache.get(part);
    if (saved && (!includeUVs || saved[0]?.uvs)) return saved;
    const { kind, size, color, center, sides } = part;
    const [x, y, z] = size.map(value => value / 2);
    let polygons;
    if (kind === 'solid') polygons = part.polygons;
    else if (kind === 'box') {
      const points = [[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z],
        [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]];
      polygons = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [3, 7, 6, 2], [0, 1, 5, 4]]
        .map(indices => indices.map(index => points[index]));
    } else {
      const ring = Array.from({ length: sides }, (_, index) => {
        const angle = index * tau / sides;
        return [y * Math.cos(angle), z * Math.sin(angle)];
      });
      const left = ring.map(point => [-x, ...point]);
      const right = ring.map(point => [x, ...point]);
      polygons = [left.toReversed(), right];
      for (let index = 0; index < sides; index++) {
        const next = (index + 1) % sides;
        polygons.push([left[index], left[next], right[next], right[index]]);
      }
    }
    const result = polygons.map((points, index) => {
      const normal = faceNormal(points);
      return {
        points: points.map(point => point.map((coordinate, axis) => coordinate + center[axis])),
        normal, color,
        ...(part.colors && { colors: part.colors[index] }),
        ...(part.tangents && { tangents: part.tangents[index] }),
        ...((includeUVs || needsUVs(part)) &&
          layouts(part, index, part.uvs?.[index] ?? faceUvs(kind, size, sides, index, normal, points))),
      };
    });
    if (part.normals?.length === polygons.length) {
      // An imported part keeps the normals its file stored.
      for (const [index, face] of result.entries()) face.normals = part.normals[index];
    } else if (part.smooth) {
      // A corner shares one normal across the faces that meet within the crease angle.
      const limit = Math.cos(part.smooth * Math.PI / 180) - 1e-9;
      const corners = new Map();
      const id = point => point.map(value => Math.round(value * 1e6)).join(',');
      const weighted = polygons.map((points, index) => {
        let area = [0, 0, 0];
        for (let at = 1; at + 1 < points.length; at++) {
          area = area.map((value, axis) => value + cross(minus(points[at], points[0]), minus(points[at + 1], points[0]))[axis]);
        }
        for (const point of points) {
          const key = id(point);
          if (!corners.has(key)) corners.set(key, []);
          corners.get(key).push(index);
        }
        return area;
      });
      for (const [index, face] of result.entries()) {
        face.normals = polygons[index].map(point => {
          const sum = [0, 0, 0];
          for (const other of corners.get(id(point))) {
            if (dot(result[other].normal, face.normal) >= limit) for (let axis = 0; axis < 3; axis++) sum[axis] += weighted[other][axis];
          }
          const length = Math.hypot(...sum);
          return length > 1e-12 ? sum.map(value => value / length) : face.normal;
        });
      }
    }
    if (part.material?.anisotropy && !part.tangents) brushTangents(result);
    faceCache.set(part, result);
    return result;
  }

  // Evaluated meshes are immutable. A new deformation or LOD supplies a new array.
  const volumes = new WeakMap();
  function volume(mesh) {
    let result = volumes.get(mesh);
    if (result) return result;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const part of mesh) for (const face of faces(part)) for (const point of face.points) {
      for (let axis = 0; axis < 3; axis++) {
        if (point[axis] < min[axis]) min[axis] = point[axis];
        if (point[axis] > max[axis]) max[axis] = point[axis];
      }
    }
    const center = min.map((value, axis) => (value + max[axis]) * 0.5);
    const half = min.map((value, axis) => (max[axis] - value) * 0.5);
    result = { min, max, center, half };
    volumes.set(mesh, result);
    return result;
  }

  function bounds(mesh) {
    const { min, max } = volume(mesh);
    return min.map((value, axis) => [value, max[axis]]);
  }

  // Six inward planes in coordinates relative to the eye. Test the support of each
  // oriented box along the plane normal. Keep intersecting and borderline cases.
  // Reflect the basis with the camera for a mirror pass. Shadow maps have their own view.
  function frustum(view, aspect, { forward, right, up } = cameraBasis(view)) {
    const { eye, size } = view;
    const perspective = view.mode === 'perspective';
    const h = perspective ? Math.tan(size * Math.PI / 360) : size / 2;
    const planes = [[...forward, -0.05], [...forward.map(v => -v), 50000]];
    for (const [axis, side, extent] of [[0, right, h * aspect], [1, up, h]]) {
      for (const sign of [-1, 1]) {
        const along = perspective ? extent + sign * (view.shift?.[axis] ?? 0) : 0;
        const normal = side.map((v, i) => sign * v + along * forward[i]);
        planes.push([...normal, perspective ? 0 : extent]);
      }
    }
    const visible = withinPlanes(eye, planes);
    visible.blocks = objects => rigidBlocks(objects, eye, planes, visible);
    return visible;
  }

  // Dense layers usually end in runs of nearby props sharing one mesh.
  // Refit each block in source order. No retained transforms or spatial index.
  function rigidBlocks(objects, eye, planes, visible) {
    if (objects.length <= 256) return;
    const mesh = objects.at(-1).mesh;
    if (!mesh || mesh !== objects.at(-2).mesh) return;
    const { center, half } = volume(mesh);
    // The XZ sum encloses every yaw, including an off-center mesh.
    const extent = Math.max(Math.abs(center[0]) + half[0] + Math.abs(center[2]) + half[2],
      Math.abs(center[1]) + half[1]);
    const origin = Math.max(1, Math.abs(eye[0]), Math.abs(eye[1]), Math.abs(eye[2]));
    const kept = [];
    let single = true, skipped = false;
    for (let start = 0; start < objects.length; start += 16) {
      // Stop grouping a scattered or mixed list after eight inconclusive blocks.
      if (start === 128 && !skipped) {
        for (let i = start; i < objects.length; i++) if (visible(objects[i])) kept.push(objects[i]);
        return { kept, single: false };
      }
      const end = Math.min(start + 16, objects.length);
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, size = 0;
      let i = start;
      for (; i < end; i++) {
        const o = objects[i];
        if (o.mesh !== mesh || o.spin || o.skinBox || o.jointBase || !Number.isFinite(o.yaw * Math.PI)) break;
        const p = o.position;
        x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
        y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
        z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
        size = Math.max(size, Math.abs(o.scale));
      }
      let inside = false, outside = false;
      if (i !== end) single = false;
      else {
        // withinPlanes' float32 pad includes translation by eye and center,
        // so bound it by more than 3 * 2e-6 times the largest input.
        const radius = size * extent;
        const margin = radius + 1e-5 * Math.max(origin, radius, -x0, x1, -y0, y1, -z0, z1);
        const x = (x0 + x1) * 0.5 - eye[0], y = (y0 + y1) * 0.5 - eye[1], z = (z0 + z1) * 0.5 - eye[2];
        const w = (x1 - x0) * 0.5 + margin, h = (y1 - y0) * 0.5 + margin, t = (z1 - z0) * 0.5 + margin;
        inside = Number.isFinite(margin);
        for (const plane of planes) {
          const a = plane[0], b = plane[1], d = plane[2];
          const distance = a * x + b * y + d * z + plane[3];
          const support = Math.abs(a) * w + Math.abs(b) * h + Math.abs(d) * t;
          if (distance < -support) {
            outside = true;
            break;
          }
          if (distance <= support) inside = false;
        }
        if (inside || outside) skipped = true;
      }
      if (outside) continue;
      for (i = start; i < end; i++) if (inside || visible(objects[i])) kept.push(objects[i]);
    }
    return { kept, single };
  }

  // Caster visibility belongs to the light. A sun cascade clips only in
  // its two image axes: something far toward the sun can still shade it.
  // A local light has independent side planes for each face and a finite reach.
  function shadowFrustum(frame, level) {
    const { right, up } = frame;
    const planes = [];
    if (level) {
      for (const side of [right, up]) {
        planes.push([...side, level.radius], [...side.map(value => -value), level.radius]);
      }
      return withinPlanes(level.center, planes);
    }
    const { at, toward, spread, near, reach } = frame;
    planes.push([...toward, -near], [...toward.map(value => -value), reach]);
    for (const side of [right, up]) for (const sign of [-1, 1]) {
      planes.push([...side.map((v, i) => sign * v + spread * toward[i]), 0]);
    }
    return withinPlanes(at, planes);
  }

  // A contiguous run selects existing instances by offset. Compact a
  // gapped run in source order. GPU waves provide no CPU bounds.
  function shadowRange(poses, include) {
    let from = -1, count = 0, compact;
    for (let i = 0; i < poses.length; i++) {
      if (!poses[i].dynamic && !include(poses[i])) continue;
      if (from === -1) from = i;
      if (from + count !== i) compact ??= poses.slice(from, from + count);
      compact?.push(poses[i]);
      count++;
    }
    if (!count) return;
    return compact ? { poses: compact, from: 0, count } : { poses, from, count };
  }

  function withinPlanes(eye, planes) {
    const magnitude = Math.max(1, Math.abs(eye[0]), Math.abs(eye[1]), Math.abs(eye[2]));
    return ({ mesh, position, yaw, scale, spin, skinBox }) => {
      const { center, half } = skinBox ?? volume(mesh);
      const angle = yaw * Math.PI / 180;
      const c = Math.cos(angle), s = Math.sin(angle);
      if (spin) {
        // Bring each plane normal back through yaw and the inverse quaternion.
        const [qx, qy, qz, qw] = spin;
        const x = position[0] - eye[0], y = position[1] - eye[1], z = position[2] - eye[2];
        const pad = 4e-6 * Math.max(magnitude, Math.abs(x), Math.abs(y), Math.abs(z),
          scale * (Math.abs(center[0]) + Math.abs(center[1]) + Math.abs(center[2]) + half[0] + half[1] + half[2]));
        for (const [a, b, d, distance] of planes) {
          const u = a * c - d * s, w = a * s + d * c;
          const i = 2 * (qy * w - qz * b), j = 2 * (qz * u - qx * w), k = 2 * (qx * b - qy * u);
          const nx = u - qw * i + qy * k - qz * j;
          const ny = b - qw * j + qz * i - qx * k;
          const nz = w - qw * k + qx * j - qy * i;
          const support = nx * center[0] + ny * center[1] + nz * center[2] +
            Math.abs(nx) * half[0] + Math.abs(ny) * half[1] + Math.abs(nz) * half[2];
          if (a * x + b * y + d * z + distance + scale * support < -pad * (Math.abs(a) + Math.abs(b) + Math.abs(d))) return false;
        }
        return true;
      }
      const x = position[0] - eye[0] + scale * (c * center[0] + s * center[2]);
      const y = position[1] - eye[1] + scale * center[1];
      const z = position[2] - eye[2] + scale * (c * center[2] - s * center[0]);
      // Account for float32 projection, including translations far from the world origin.
      const pad = 2e-6 * Math.max(magnitude, Math.abs(x), Math.abs(y), Math.abs(z),
        Math.abs(position[0]), Math.abs(position[1]), Math.abs(position[2]));
      for (const plane of planes) {
        const a = plane[0], b = plane[1], d = plane[2];
        const radius = scale * (half[0] * Math.abs(a * c - d * s) + half[1] * Math.abs(b) + half[2] * Math.abs(a * s + d * c));
        if (a * x + b * y + d * z + plane[3] + radius < -pad * (Math.abs(a) + Math.abs(b) + Math.abs(d))) return false;
      }
      return true;
    };
  }

  const font = {
    A:'0e111f1111',B:'1e111e111e',C:'0f1010100f',D:'1e1111111e',E:'1f101e101f',F:'1f101e1010',
    G:'0f1013110f',H:'11111f1111',I:'1f0404041f',J:'010111110e',K:'11121c1211',L:'101010101f',
    M:'111b151111',N:'1119151311',O:'0e1111110e',P:'1e111e1010',Q:'0e1111150b',R:'1e111e1211',
    S:'0f100e011e',T:'1f04040404',U:'111111110e',V:'1111110a04',W:'1111151b11',X:'110a040a11',
    Y:'11110a0404',Z:'1f0204081f',0:'0e1315110e',1:'040c04040e',2:'1e011e101f',3:'1e0106011e',
    4:'12121f0202',5:'1f101e011e',6:'0f101e110e',7:'1f02040808',8:'0e110e110e',9:'0e110f011e',
    '/':'0102040810','-':'00001f0000','.':'0000000004',':':'0004000400','!':'0404040004',
    '?':'0e11020404',"'":'0408000000','>':'1008040810','+':'00041f0400',
  };

  const maskIds = new WeakMap();
  const maskCache = new Map();
  let nextMaskId = 0;
  let maskBytes = 0;

  function outlineDistance(mask, width, height) {
    if (mask.kind === 'polygon') {
      const points = mask.points.map(([x, y]) => [x * width, y * height]);
      const edges = points.map(([x, y], i) => {
        const [endX, endY] = points[(i + 1) % points.length];
        const dx = endX - x;
        const dy = endY - y;
        return { x, y, dx, dy, endY, inverseLength: 1 / (dx * dx + dy * dy) };
      });
      return (px, py) => {
        let inside = false;
        let nearest = Infinity;
        for (const { x, y, dx, dy, endY, inverseLength } of edges) {
          const vx = px - x;
          const vy = py - y;
          if ((py >= y) !== (py >= endY) && vx < dx * vy / dy) inside = !inside;
          const projection = Math.max(0, Math.min(1, (vx * dx + vy * dy) * inverseLength));
          nearest = Math.min(nearest, (vx - projection * dx) ** 2 + (vy - projection * dy) ** 2);
        }
        return Math.sqrt(nearest) * (inside ? -1 : 1);
      };
    }
    const { x, y, width: w, height: h } = mask.bounds;
    const halfW = w * width / 2;
    const halfH = h * height / 2;
    const centerX = x * width + halfW;
    const centerY = y * height + halfH;
    if (mask.kind === 'ellipse') {
      return (px, py) => {
        const dx = (px - centerX) / halfW;
        const dy = (py - centerY) / halfH;
        const slope = 2 * Math.hypot(dx / halfW, dy / halfH);
        return slope ? (dx * dx + dy * dy - 1) / slope : -Infinity;
      };
    }
    const radius = 2 * Math.min(halfW, halfH) * mask.radius;
    return (px, py) => {
      const dx = Math.abs(px - centerX) - halfW + radius;
      const dy = Math.abs(py - centerY) - halfH + radius;
      return Math.hypot(Math.max(0, dx), Math.max(0, dy)) + Math.min(0, Math.max(dx, dy)) - radius;
    };
  }

  function imageCoverage(mask, width, height) {
    const image = mask.media.picture(0);
    const { pixels } = image;
    const sample = mask.channel === 'alpha' ? index => pixels[index + 3] :
      index => pixels[index + 3] * (0.2126 * linear[pixels[index]] + 0.7152 * linear[pixels[index + 1]] + 0.0722 * linear[pixels[index + 2]]);
    function axis(outputSize, sourceSize) {
      return Array.from({ length: outputSize }, (_, at) => {
        const point = Math.max(0, Math.min(sourceSize - 1, (at + 0.5) * sourceSize / outputSize - 0.5));
        const first = Math.floor(point);
        return [first, Math.min(first + 1, sourceSize - 1), point - first];
      });
    }
    const columns = axis(width, image.width);
    const rows = axis(height, image.height);
    const blend = (left, right, phase) => left + (right - left) * phase;
    const coverage = new Uint8ClampedArray(width * height);
    for (let y = 0; y < height; y++) {
      const [top, bottom, v] = rows[y];
      for (let x = 0; x < width; x++) {
        const [left, right, u] = columns[x];
        const topRow = blend(sample((top * image.width + left) * 4), sample((top * image.width + right) * 4), u);
        const bottomRow = blend(sample((bottom * image.width + left) * 4), sample((bottom * image.width + right) * 4), u);
        const value = blend(topRow, bottomRow, v);
        coverage[y * width + x] = mask.invert ? 255 - value : value;
      }
    }
    return coverage;
  }

  function maskCoverage(mask, width, height) {
    if (!maskIds.has(mask)) maskIds.set(mask, nextMaskId++);
    const key = maskIds.get(mask) + '/' + width + 'x' + height;
    const cached = maskCache.get(key);
    if (cached) {
      maskCache.delete(key);
      maskCache.set(key, cached);
      return cached;
    }
    let coverage;
    if (mask.kind === 'image') coverage = imageCoverage(mask, width, height);
    else {
      coverage = new Uint8ClampedArray(width * height);
      const distance = outlineDistance(mask, width, height);
      const edge = Math.max(1, mask.feather * Math.min(width, height));
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const alpha = Math.max(0, Math.min(1, 0.5 - distance(x + 0.5, y + 0.5) / edge));
          coverage[y * width + x] = 255 * (mask.invert ? 1 - alpha : alpha);
        }
      }
    }
    const byteLimit = 32 * 1024 * 1024;
    if (coverage.length <= byteLimit) {
      while (maskBytes + coverage.length > byteLimit) {
        const oldest = maskCache.keys().next().value;
        maskBytes -= maskCache.get(oldest).length;
        maskCache.delete(oldest);
      }
      maskCache.set(key, coverage);
      maskBytes += coverage.length;
    }
    return coverage;
  }

  function raster(width, height, depthOnly = false) {
    const pixels = new Uint8ClampedArray(depthOnly ? 0 : width * height * 4);
    const packed = new Uint32Array(pixels.buffer);
    const palette = new Map();
    function color(hex) {
      if (!palette.has(hex)) {
        const [r, g, b, a] = rgba(hex);
        palette.set(hex, (a << 24) | (b << 16) | (g << 8) | r);
      }
      return palette.get(hex);
    }
    function row(y, x, end, value) {
      const left = Math.max(0, Math.ceil(x));
      const right = Math.min(width, Math.ceil(end));
      if (left < right) packed.fill(value, y * width + left, y * width + right);
    }
    function rect(x, y, w, h, hex) {
      const value = color(hex);
      for (let line = Math.max(0, Math.ceil(y)); line < Math.min(height, Math.ceil(y + h)); line++) row(line, x, x + w, value);
    }
    function polygon(points, hex) {
      if (points.length < 3) return;
      const value = color(hex);
      const minY = Math.max(0, Math.ceil(Math.min(...points.map(point => point[1])) - 0.5));
      const maxY = Math.min(height, Math.ceil(Math.max(...points.map(point => point[1])) - 0.5));
      for (let y = minY; y < maxY; y++) {
        const cuts = [];
        for (let index = 0; index < points.length; index++) {
          const [ax, ay] = points[index];
          const [bx, by] = points[(index + 1) % points.length];
          const sample = y + 0.5;
          if ((sample >= ay) === (sample >= by)) continue;
          cuts.push(ax + (sample - ay) * (bx - ax) / (by - ay) - 0.5);
        }
        cuts.sort((a, b) => a - b);
        for (let index = 0; index + 1 < cuts.length; index += 2) row(y, cuts[index], cuts[index + 1], value);
      }
    }
    function ellipse(x, y, rx, ry, hex) {
      const value = color(hex);
      for (let line = Math.max(0, Math.ceil(y - ry)); line < Math.min(height, Math.ceil(y + ry)); line++) {
        const extent = rx * Math.sqrt(Math.max(0, 1 - ((line - y) / ry) ** 2));
        row(line, x - extent, x + extent, value);
      }
    }
    function blit(source, frame, x, y, scale) {
      const left = x - frame.pivot[0] * scale;
      const top = y - frame.pivot[1] * scale;
      const input = new Uint32Array(source.pixels.buffer);
      for (let line = Math.max(0, Math.ceil(top)); line < Math.min(height, top + frame.height * scale); line++) {
        const origin = (frame.y + Math.floor((line - top) / scale)) * source.width + frame.x;
        for (let column = Math.max(0, Math.ceil(left)); column < Math.min(width, left + frame.width * scale); column++) {
          const value = input[origin + Math.floor((column - left) / scale)];
          if (value >>> 24) packed[line * width + column] = value;
        }
      }
    }
    function picture(source) {
      const scale = Math.min(width / source.width, height / source.height);
      const fittedWidth = Math.max(1, Math.round(source.width * scale));
      const fittedHeight = Math.max(1, Math.round(source.height * scale));
      const left = Math.floor((width - fittedWidth) / 2);
      const top = Math.floor((height - fittedHeight) / 2);
      for (let y = 0; y < fittedHeight; y++) {
        const row = Math.floor((y + 0.5) * source.height / fittedHeight) * source.width;
        for (let x = 0; x < fittedWidth; x++) {
          const from = (row + Math.floor((x + 0.5) * source.width / fittedWidth)) * 4;
          const to = ((top + y) * width + left + x) * 4;
          for (let channel = 0; channel < 4; channel++) pixels[to + channel] = source.pixels[from + channel];
        }
      }
    }
    function composite(source, left, top, opacity, coverage) {
      for (let y = 0; y < source.height; y++) {
        for (let x = 0; x < source.width; x++) {
          const from = (y * source.width + x) * 4;
          const to = ((top + y) * width + left + x) * 4;
          const front = source.pixels[from + 3] * opacity / 255 * (coverage ? coverage[from / 4] / 255 : 1);
          if (!front) continue;
          const back = pixels[to + 3] * (1 - front) / 255;
          const alpha = front + back;
          for (let channel = 0; channel < 3; channel++) {
            const rgb = source.pixels[from + channel];
            pixels[to + channel] = back === 0 ? rgb :
              srgb((linear[rgb] * front + linear[pixels[to + channel]] * back) / alpha);
          }
          pixels[to + 3] = alpha * 255;
        }
      }
    }
    function fillShape(mask, hex) {
      const coverage = maskCoverage(mask, width, height);
      const value = color(hex);
      const rgb = value & 0x00ffffff;
      const alpha = (value >>> 24) / 255;
      for (let i = 0; i < coverage.length; i++) {
        const visible = Math.round(alpha * coverage[i]);
        packed[i] = visible ? rgb | (visible << 24) : 0;
      }
    }
    let depth;
    // With a pane, the colors go to its own pixels and its opacity to its shares, for blendPane to mix in.
    function triangle(a, b, c, hex, material, testDepth = true, pane) {
      const target = pane?.packed ?? packed;
      if (testDepth) depth ??= new Float64Array(width * height).fill(-Infinity);
      const edge = (start, end, x, y) => (end[0] - start[0]) * (y - start[1]) - (end[1] - start[1]) * (x - start[0]);
      const area = edge(a, b, c[0], c[1]);
      if (Math.abs(area) < 1e-10) return;
      const [x0, x1] = [Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5)), Math.min(width - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5))];
      const [y0, y1] = [Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)), Math.min(height - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5))];
      const value = color(hex);
      // How the three weights change one pixel across and one pixel down: constant over the triangle.
      const slope = material?.soft && [[b, c], [c, a], [a, b]].map(([start, end]) => [-(end[1] - start[1]) / area, (end[0] - start[0]) / area]);
      const rate = (at, way) => slope[0][way] * a[at] + slope[1][way] * b[at] + slope[2][way] * c[at];
      const rates = slope && [3, 4, 5].map(at => [rate(at, 0), rate(at, 1)]);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const wa = edge(b, c, x + 0.5, y + 0.5) / area;
          const wb = edge(c, a, x + 0.5, y + 0.5) / area;
          const wc = 1 - wa - wb;
          if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
          const index = y * width + x;
          if (testDepth) {
            const z = wa * a[2] + wb * b[2] + wc * c[2];
            if (z <= depth[index]) continue;
            depth[index] = z;
            if (depthOnly) continue;
          }
          if (pane) pane.shares[index] = pane.opacity;
          if (material) {
            const { pixels, tint, lighting, vertexColor } = material;
            tiling = material.repeat;
            const divisor = wa * a[5] + wb * b[5] + wc * c[5];
            const u = (wa * a[3] + wb * b[3] + wc * c[3]) / divisor;
            const v = (wa * a[4] + wb * b[4] + wc * c[4]) / divisor;
            const lod = rates ? texelSpread(material, (rates[0][0] - u * rates[2][0]) / divisor, (rates[1][0] - v * rates[2][0]) / divisor,
              (rates[0][1] - u * rates[2][1]) / divisor, (rates[1][1] - v * rates[2][1]) / divisor, material.filter?.taps) : still;
            if (pixels) readTexel(texel, material.texture, pixels, u, v, material.soft, lod, true, material.filter?.linear);
            if (vertexColor) {
              let packed = 0xff000000;
              for (let channel = 0; channel < 3; channel++) {
                const at = 6 + channel;
                const factor = (wa * a[at] + wb * b[at] + wc * c[at]) / divisor;
                const code = srgb(vertexColor[channel] * factor * (pixels ? toLinear(texel[channel]) : 1));
                packed |= Math.min(255, Math.max(0, Math.round(code * lighting))) << (channel * 8);
              }
              target[index] = packed;
              continue;
            }
            const red = Math.min(255, Math.round(tint[Math.round(texel[0])] * lighting));
            const green = Math.min(255, Math.round(tint[256 + Math.round(texel[1])] * lighting));
            const blue = Math.min(255, Math.round(tint[512 + Math.round(texel[2])] * lighting));
            target[index] = 0xff000000 | (blue << 16) | (green << 8) | red;
          } else {
            target[index] = value;
          }
        }
      }
    }
    // Mixes what triangle() drew into a pane over the picture, in display values, and empties the pane.
    function blendPane(pane) {
      for (let index = 0; index < pane.shares.length; index++) {
        const share = pane.shares[index];
        if (!share) continue;
        for (let channel = 0; channel < 3; channel++) {
          pixels[index * 4 + channel] = Math.round((pane.packed[index] >>> channel * 8 & 255) * share + pixels[index * 4 + channel] * (1 - share));
        }
        pixels[index * 4 + 3] = 255;
        pane.shares[index] = 0;
      }
    }
    function text(label, x, y, scale, hex, align = 'left') {
      const letters = [...label.toUpperCase()];
      const length = (letters.length * 6 - 1) * scale;
      if (align === 'center') x -= length / 2;
      if (align === 'right') x -= length;
      letters.forEach((letter, index) => {
        const bitmap = font[letter] ?? (letter === ' ' ? undefined : font['?']);
        if (!bitmap) return;
        for (let line = 0; line < 5; line++) {
          const bits = Number.parseInt(bitmap.slice(line * 2, line * 2 + 2), 16);
          for (let column = 0; column < 5; column++) {
            if (bits & (16 >> column)) rect(x + (index * 6 + column) * scale, y + line * scale, scale, scale, hex);
          }
        }
      });
    }
    return { width, height, pixels, rect, polygon, ellipse, blit, picture, composite, fillShape, triangle, blendPane, text, depthOnly, depth: () => depth, clearDepth: () => depth?.fill(-Infinity) };
  }

  function projection({ x, y, z, angle, focal, centerX, horizon }) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const depth = point => (point[2] - z) * cos + (point[0] - x) * sin;
    function point([px, py, pz, u, v, r, g, b], distance = depth([px, py, pz])) {
      const projected = [centerX + ((px - x) * cos - (pz - z) * sin) * focal / distance,
        horizon + (y - py) * focal / distance, distance];
      if (u !== undefined) projected.push(u / distance, v / distance, 1 / distance);
      if (r !== undefined) projected.push(r / distance, g / distance, b / distance);
      return projected;
    }
    function polygon(points) {
      const near = 0.2;
      const result = [];
      for (let index = 0; index < points.length; index++) {
        const a = points[index];
        const b = points[(index + 1) % points.length];
        const da = depth(a), db = depth(b);
        if (da >= near) result.push(point(a, da));
        if ((da >= near) !== (db >= near)) {
          const t = (near - da) / (db - da);
          result.push(point(a.map((v, axis) => v + (b[axis] - v) * t), near));
        }
      }
      return result;
    }
    return { polygon, point, depth };
  }

  const layer = (surface, items) => {
    items.sort((a, b) => b.depth - a.depth);
    for (const { points, color, material } of items) {
      if (!material) surface.polygon(points, color);
      else for (let index = 1; index < points.length - 1; index++) {
        surface.triangle(points[0], points[index], points[index + 1], color, material, false);
      }
    }
  };

  function flipNormal(v) {
    for (let i = 0; i < 3; i++) v[i] = -v[i];
  }

  function meshLayer(items, mesh, position, project, yaw = 0, camera, tint) {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    for (const part of mesh) {
      for (const face of faces(part)) {
        const normal = [face.normal[0] * cos + face.normal[2] * sin, face.normal[1], face.normal[2] * cos - face.normal[0] * sin];
        const world = face.points.map(([x, y, z]) => [
          x * cos + z * sin + position[0], y + position[1], z * cos - x * sin + position[2],
        ]);
        if (camera && dot(normal, minus(camera, world[0])) <= 0) {
          if (!part.doubleSided) continue;
          flipNormal(normal);
        }
        if (face.uvs || face.colors) world.forEach((point, index) => {
          point.push(...(face.uvs?.[index] ?? [0, 0]));
          if (face.colors) point.push(...face.colors[index]);
        });
        const points = project.polygon(world);
        if (!points.length) continue;
        const lighting = 0.52 + 0.43 * Math.max(0, dot(normal, [-0.34, 0.78, -0.49])) + 0.11 * Math.max(normal[2], 0);
        items.push({ points, depth: points.reduce((sum, point) => sum + point[2], 0) / points.length,
          color: shade(tint ?? face.color, lighting), material: faceStyle(part, face, tint ?? face.color, lighting),
        });
      }
    }
  }

  function backdrop(surface, horizon, shift = 0) {
    const { width: w, height: h } = surface;
    const bands = ['#12102a', '#1e193d', '#30214b', '#4b2a62', '#633472', '#85416e', '#a95277', '#cd657d'];
    bands.forEach((color, index) => surface.rect(0, index * horizon / bands.length, w, horizon / bands.length + 1, color));
    for (let i = 0; i < 65; i++) {
      const x = ((i * 44921 + 8851 + Math.floor(shift)) % w + w) % w;
      const y = (i * 7907 + i * i * 29) % Math.max(1, Math.floor(horizon * 0.87));
      surface.rect(x, y, i % 11 === 0 ? 2 : 1, i % 11 === 0 ? 2 : 1, i % 3 === 0 ? '#efc6b0' : '#856b9b');
    }
    const cx = w * 0.73 + shift * 0.025;
    const radius = Math.min(w * 0.125, h * 0.21);
    surface.ellipse(cx, horizon * 0.68, radius, radius, '#ff9d91');
    for (let i = 0; i < 5; i++) surface.rect(cx - radius, horizon * 0.69 + i * radius * 0.17, 2 * radius,
      Math.max(1, radius * (i + 1) / 45), bands[5 + Math.min(2, Math.floor(i / 2))]);
    for (let pass = 0; pass < 2; pass++) {
      const ridge = [[0, horizon + 5]];
      for (let i = 0; i < 18; i++) {
        const offset = ((i * 17 + i * i * 13 + pass * 11) % 43) / 43;
        ridge.push([i * w / 17, horizon - (0.025 + 0.085 * offset) * h + pass * h * 0.033]);
      }
      ridge.push([w, horizon + 6]);
      surface.polygon(ridge, pass ? '#3e284d' : '#603656');
    }
    surface.rect(0, horizon, w, h - horizon, '#29233d');
  }

  function chaseCamera(state, camera) {
    const x = state.x / 1000;
    const z = state.z / 1000;
    const distance = camera?.distance ?? 4.4;
    const angle = (camera?.angle ?? 10) * Math.PI / 180;
    const eye = [x - Math.sin(angle) * distance, 1.7 + distance * 0.13, z - Math.cos(angle) * distance];
    if (camera?.socketOffset) {
      const [localX, localY, localZ] = camera.socketOffset;
      const yaw = (state.steer ?? 0) * 0.00013;
      eye[0] += localX * Math.cos(yaw) + localZ * Math.sin(yaw);
      eye[1] += localY;
      eye[2] += localZ * Math.cos(yaw) - localX * Math.sin(yaw);
    }
    return { x, z, distance, angle, eye };
  }

  // The best run's place on the road: a hollow rectangle the size of the rover, as [left, near, right, far] strips in metres.
  const ghostOutline = [
    [-0.5, -0.7, 0.5, -0.58], [-0.5, 0.58, 0.5, 0.7], [-0.5, -0.58, -0.38, 0.58], [0.38, -0.58, 0.5, 0.58],
  ];

  const obstacles = [
    { kind: 'box', center: [0, 0.24, 0], size: [0.55, 0.48, 0.55], color: pink },
    { kind: 'box', center: [0, 0.495, 0], size: [0.36, 0.03, 0.36], color: white },
  ];

  function chase(surface, game, state, camera, eventAge) {
    const { width: w, height: h } = surface;
    const { course } = game;
    const { x, z, distance, angle, eye } = chaseCamera(state, camera);
    const horizon = Math.floor(h * 0.43);
    const project = projection({ x: eye[0], y: eye[1], z: eye[2], angle, focal: h * 0.88, centerX: w / 2, horizon });
    backdrop(surface, horizon, angle * -130);
    const half = course.width / 2000;
    const plane = (left, near, right, far, color) => surface.polygon(project.polygon([
      [left, 0, near], [right, 0, near], [right, 0, far], [left, 0, far],
    ]), color);
    const behind = z - distance - course.width / 1000 - 2;
    const far = Math.max(course.finish / 1000 + 45, z + 70);
    plane(-half - 0.17, behind, half + 0.17, far, '#b1507e');
    plane(-half, behind, half, far, '#1e1c35');
    for (let i = Math.ceil(behind); i < far; i += 1) {
      plane(-half, i, half, i + 0.018, '#332b51');
      if (i % 2 === 0) {
        plane(-0.025, i, 0.025, i + 0.65, '#634b76');
        plane(-half - 0.12, i, -half + 0.015, i + 0.75, '#e8839a');
        plane(half - 0.015, i, half + 0.12, i + 0.75, '#e8839a');
      }
    }
    if (course.finish / 1000 > behind) {
      for (let column = 0; column < 12; column++) {
        const left = -half + 2 * half * column / 12;
        const goal = course.finish / 1000;
        plane(left, goal - 0.28, left + 2 * half / 12, goal - 0.03, column % 2 ? white : black);
        plane(left, goal - 0.03, left + 2 * half / 12, goal + 0.22, column % 2 ? black : white);
      }
    }
    const items = [];
    for (const [index, gate] of course.gates.entries()) {
      if (gate / 1000 < behind || gate / 1000 > far) continue;
      const active = index + 1 === state.next;
      const passed = index + 1 < state.next;
      const lit = active ? lime : passed ? mint : '#a972b7';
      // The eye rides at beam height, so an arch this near would cover the picture; WebGL thins it out over the same stretch.
      const ahead = (gate / 1000 - eye[2]) * Math.cos(angle) - eye[0] * Math.sin(angle);
      if (ahead >= 2.9) meshLayer(items, game.arch, [0, 0, gate / 1000], project, 0, eye, lit);
      plane(-half, gate / 1000 - 0.07, half, gate / 1000 + 0.07, lit);
    }
    for (const [ox, oz] of course.obstacles) {
      if (oz / 1000 < behind || oz / 1000 > far) continue;
      meshLayer(items, obstacles, [ox / 1000, 0, oz / 1000], project, 0, eye);
    }
    if (state.ghost && state.ghost[1] / 1000 > eye[2] + 0.5) {
      for (const [left, near, right, far] of ghostOutline) {
        plane(state.ghost[0] / 1000 + left, state.ghost[1] / 1000 + near, state.ghost[0] / 1000 + right, state.ghost[1] / 1000 + far, lime);
      }
    }
    const [shadowX, shadowY] = project.point([x, 0, z]);
    surface.ellipse(shadowX, shadowY, h * 0.14, h * 0.035, '#121226');
    meshLayer(items, game.mesh, [x, 0, z], project, (state.steer ?? 0) * 0.00013, eye);
    layer(surface, items);
    if (eventAge < 0.35) {
      const margin = Math.max(2, Math.floor(h / 100));
      surface.rect(0, 0, w, margin, lime);
      surface.rect(0, h - margin, w, margin, lime);
    }
  }

  function sprite(surface, mesh, x, y, scale, angle = 0) {
    const items = [];
    const project = {
      polygon: points => points.map(([px, py, pz, u, v, ...color]) => [x + px * scale, y - pz * scale - py * scale * 0.57, -py + pz * -0.27, u, v, 1, ...color]),
    };
    meshLayer(items, mesh, [0, 0, 0], project, angle, [0, 20, -8]);
    layer(surface, items);
  }

  const atlasCache = new WeakMap();
  function atlas(mesh) {
    if (atlasCache.has(mesh)) return atlasCache.get(mesh);
    const cell = 104;
    const sheet = raster(cell * 4, cell * 2);
    const radius = Math.hypot(...bounds(mesh).map(axis => Math.max(...axis.map(Math.abs))));
    const scale = Math.min(41, 29 / radius);
    const frames = Array.from({ length: 8 }, (_, index) => {
      const x = index % 4 * cell;
      const y = Math.floor(index / 4) * cell;
      const angle = index * 45;
      sprite(sheet, mesh, x + 52, y + 58, scale, angle * Math.PI / 180);
      return { index, angle, x, y, width: cell, height: cell, pivot: [52, 58] };
    });
    const result = { sheet, frames, scale };
    atlasCache.set(mesh, result);
    return result;
  }

  function topMetrics(w, h, course) {
    const scale = Math.min(h / 9, w / (course.width / 1000 + 2.5));
    const half = course.width * scale / 2000;
    const roverY = h * 0.65;
    return { scale, half, roverY };
  }

  function top(surface, game, state) {
    const { width: w, height: h } = surface;
    const { course } = game;
    const { scale, half, roverY } = topMetrics(w, h, course);
    const lineY = mm => roverY + (state.z - mm) * scale / 1000;
    surface.rect(0, 0, w, h, '#302343');
    surface.rect(w / 2 - half, 0, half * 2, h, '#211e36');
    for (let i = Math.floor(state.z / 1000) - 8; i < state.z / 1000 + 12; i++) {
      const y = lineY(i * 1000);
      surface.rect(w / 2 - half, y, half * 2, 1, '#403253');
      surface.rect(w / 2 - half, y, 2, scale * 0.66, pink);
      surface.rect(w / 2 + half - 2, y, 2, scale * 0.66, pink);
      if (i % 2 === 0) surface.rect(w / 2, y, 1, scale * 0.57, '#72547b');
    }
    for (const [index, gate] of course.gates.entries()) {
      const y = lineY(gate);
      const color = index + 1 < state.next ? mint : index + 1 === state.next ? lime : '#a972b7';
      surface.rect(w / 2 - half, y, half * 2, 2, color);
      surface.rect(w / 2 - half, y - 4, 9, 10, color);
      surface.rect(w / 2 + half - 9, y - 4, 9, 10, color);
    }
    const finish = lineY(course.finish);
    for (let i = 0; i < 12; i++) {
      surface.rect(w / 2 - half + (i * half) / 6, finish, half / 6, 6, i % 2 ? black : white);
      surface.rect(w / 2 - half + (i * half) / 6, finish + 6, half / 6, 6, i % 2 ? white : black);
    }
    for (const [ox, oz] of course.obstacles) {
      const x = w / 2 + ox * scale / 1000;
      const y = lineY(oz);
      surface.rect(x - scale * 0.28, y - scale * 0.28, scale * 0.56, scale * 0.56, pink);
      surface.rect(x - scale * 0.14, y - scale * 0.14, scale * 0.28, scale * 0.28, white);
    }
    if (state.ghost) {
      for (const [left, near, right, far] of ghostOutline) {
        surface.rect(w / 2 + (state.ghost[0] / 1000 + left) * scale, lineY(state.ghost[1] + far * 1000), (right - left) * scale, (far - near) * scale, lime);
      }
    }
    const x = w / 2 + state.x * scale / 1000;
    surface.ellipse(x, roverY + 3, scale * 0.72, scale * 0.82, '#151427');
    const sprites = atlas(game.gameMesh);
    const direction = (state.throttle < 0 ? 4 : 0) + Math.sign(state.steer ?? 0);
    surface.blit(sprites.sheet, sprites.frames[(direction + 8) % 8], x, roverY, scale / sprites.scale);
  }

  function cardText(scene, w, h) {
    const scale = Math.max(1, Math.floor(Math.min(h / 17, (w - 30) / Math.max(1, [...scene.title].length * 6))));
    const small = Math.max(1, Math.min(Math.ceil(h / 105), Math.floor((w - 20) / Math.max(1, [...scene.subtitle].length * 6))));
    const y = Math.round(h * 0.41);
    return [{ text: scene.title, y, scale }, { text: scene.subtitle, y: y + scale * 5 + Math.round(h * 0.065), scale: small }];
  }

  function card(surface, scene) {
    const { width: w, height: h } = surface;
    const [title, subtitle] = cardText(scene, w, h);
    const { y } = title;
    backdrop(surface, Math.round(h * 0.71));
    surface.rect(0, y - h * 0.12, w, h * 0.37, ink);
    surface.rect(0, y - h * 0.12, w * scene.progress, 2, pink);
    if (!drawShaped(surface, title.text, 'title', scene.typography, lime)) {
      surface.text(title.text, w / 2, title.y, title.scale, lime, 'center');
    }
    if (!drawShaped(surface, subtitle.text, 'subtitle', scene.typography, white)) {
      surface.text(subtitle.text, w / 2, subtitle.y, subtitle.scale, white, 'center');
    }
  }

  const showcaseBounds = new WeakMap();
  function showcase(surface, scene) {
    const { width: w, height: h } = surface;
    backdrop(surface, Math.round(h * 0.51), scene.progress * 12);
    surface.ellipse(w / 2, h * 0.71, w * 0.37, h * 0.11, '#211930');
    surface.ellipse(w / 2, h * 0.69, w * 0.32, h * 0.075, '#52334f');
    surface.ellipse(w / 2, h * 0.69, w * 0.26, h * 0.065, '#2b233f');
    if (!showcaseBounds.has(scene.mesh)) showcaseBounds.set(scene.mesh, bounds(scene.mesh));
    const limits = showcaseBounds.get(scene.mesh);
    const midpoint = limits.map(([min, max]) => (min + max) / 2);
    const extent = Math.hypot(...limits.map(([min, max]) => max - min));
    const scale = Math.min(w * 0.67, h * 0.63) / extent;
    const yaw = Math.PI * 0.38 + scene.progress * tau;
    const project = {
      polygon: points => points.map(([px, py, pz, u, v, ...color]) => [
        w / 2 + px * scale, h * 0.58 - py * scale - pz * scale * 0.28, pz - py * 0.28, u, v, 1, ...color,
      ]),
    };
    const offset = [
      -midpoint[0] * Math.cos(yaw) - midpoint[2] * Math.sin(yaw),
      -midpoint[1],
      -midpoint[2] * Math.cos(yaw) + midpoint[0] * Math.sin(yaw),
    ];
    const items = [];
    meshLayer(items, scene.mesh, offset, project, yaw, [0, 25, -90]);
    layer(surface, items);
  }

  function captionText(text, w, h) {
    const scale = Math.max(1, Math.min(Math.ceil(h / 125), Math.floor((w - 24) / ([...text].length * 6))));
    return { text, y: h - 7 * scale, scale };
  }

  function usesShapedText(text, typography) {
    return Boolean(shapeFilmText && text && (typography || /[^ -~]/.test(text) ||
      [...text.toUpperCase()].some(letter => letter !== ' ' && !Object.hasOwn(font, letter))));
  }

  function drawShaped(surface, text, role, typography, color, size) {
    if (!usesShapedText(text, typography)) return false;
    const row = shapeFilmText(text, role, surface.width, surface.height, typography, color, size, true);
    if (row.tile) surface.composite(row.tile, row.x, row.y, 1);
    return true;
  }

  function shapedCaption(text, typography, w, h) {
    return usesShapedText(text, typography) ? shapeFilmText(text, 'caption', w, h, typography, undefined, undefined, true) : undefined;
  }

  function drawCaption(surface, text, typography) {
    const { width: w, height: h } = surface;
    if (drawShaped(surface, text, 'caption', typography)) return;
    const { y, scale } = captionText(text, w, h);
    surface.rect(0, h - 9 * scale, w, 9 * scale, black);
    surface.text(text, w / 2, y, scale, white, 'center');
  }

  function labelText(scene, w, h) {
    const fit = w / Math.max(1, [...scene.text].length * 6);
    const scale = Math.max(1, Math.floor(Math.min(scene.size / 5, h / 5, fit)));
    return { text: scene.text, y: (h - scale * 5) / 2, scale };
  }

  function measureSceneText(scene, w, h) {
    const entries = [];
    if (scene.kind === 'card') {
      const [title, subtitle] = cardText(scene, w, h);
      entries.push(['title', title], ['subtitle', subtitle]);
    }
    if (scene.kind === 'label') entries.push(['label', labelText(scene, w, h)]);
    if (scene.caption !== undefined) entries.push(['caption', captionText(scene.caption, w, h)]);
    return entries.map(([role, { text, y, scale }]) => {
      if (usesShapedText(text, scene.typography)) {
        const color = role === 'title' ? lime : role === 'label' ? scene.color : role === 'subtitle' ? white : undefined;
        return { role, text, ...shapeFilmText(text, role, w, h, scene.typography, color, role === 'label' ? scene.size : undefined) };
      }
      const letters = [...text.toUpperCase()];
      const width = Math.max(0, (letters.length * 6 - 1) * scale);
      return {
        role, text, width, height: scale * 5, overflow: Boolean(text) && (width > w || y < 0 || y + scale * 5 > h),
        unsupported: [...new Set(letters.filter(glyph => glyph !== ' ' && !Object.hasOwn(font, glyph)))].slice(0, 8),
      };
    });
  }

  function layerBounds(rectangle, w, h) {
    const x = Math.round(rectangle.x * w);
    const y = Math.round(rectangle.y * h);
    const width = Math.min(w, Math.round((rectangle.x + rectangle.width) * w)) - x;
    const height = Math.min(h, Math.round((rectangle.y + rectangle.height) * h)) - y;
    return { x, y, width, height };
  }

  function cameraBasis(view) {
    const { eye, target } = view;
    const normalize = values => {
      const length = Math.hypot(...values);
      return values.map(value => value / length);
    };
    const forward = normalize(minus(target, eye));
    const upAxis = Math.abs(forward[1]) > 0.999999 ? [0, 0, -1] : [0, 1, 0];
    const right = normalize(cross(forward, upAxis));
    const up = cross(right, forward);
    if (!view.roll) return { forward, right, up };
    // Positive roll turns the camera's right axis towards its up axis, around local +Z.
    const angle = view.roll * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle);
    return { forward, right: right.map((v, i) => v * c + up[i] * s), up: up.map((v, i) => v * c - right[i] * s) };
  }

  // A thin lens is a set of parallel cameras with off-axis projections. Their pictures coincide at
  // the focus plane. Split the pupil into near-square regions of equal area. Rotate successive
  // rings by the golden angle so adjacent rows do not line up, and keep the pattern fixed on seeks.
  function apertureViews(view, fullPupil = false, mist = false) {
    if (!view.lens) return [view];
    const { lens, ...base } = view;
    const { aperture, samples, blades, focus } = lens;
    const { right, up } = cameraBasis(view);
    const rings = Math.round(Math.sqrt(samples / Math.PI));
    const views = [];
    for (let row = 0; row < rings; row++) {
      const start = views.length;
      const end = Math.round(samples * ((row + 1) / rings) ** 2);
      const radius = 0.5 * aperture * Math.sqrt((start + end) / (2 * samples));
      for (let i = 0; i < end - start; i++) {
        const turn = (row * (3 - Math.sqrt(5)) / 2 + (i + 0.5) / (end - start)) % 1;
        let x = Math.cos(turn * tau);
        let y = Math.sin(turn * tau);
        if (blades) {
          // Uniform area in each triangular sector. Equal angles on the circle map to equal
          // distances along a blade. Clipping a disk instead would bias the distribution.
          const blade = Math.floor(turn * blades);
          const a = tau * blade / blades;
          const b = tau * (blade + 1) / blades;
          const t = turn * blades - blade;
          x = Math.cos(a) * (1 - t) + Math.cos(b) * t;
          y = Math.sin(a) * (1 - t) + Math.sin(b) * t;
        }
        const dx = radius * x;
        const dy = radius * y;
        const move = (value, axis) => value + dx * right[axis] + dy * up[axis];
        views.push({ ...base, eye: base.eye.map(move), target: base.target.map(move), shift: [dx / focus, dy / focus] });
      }
    }
    const selected = lens.phases && !fullPupil ? views.filter((_, i) => i % lens.phases === lens.phase) : views;
    if (mist) for (let i = 0; i < selected.length; i++) selected[i].mistSample = (view.mistSample ?? 0) + i;
    return selected;
  }

  const near = 0.05;
  const far = 50_000;

  function clipPlane(points, distance, minimum) {
    const result = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const inside = minimum ? a[2] >= distance : a[2] <= distance;
      if (inside) result.push(a);
      if (inside !== (minimum ? b[2] >= distance : b[2] <= distance)) {
        const phase = (distance - a[2]) / (b[2] - a[2]);
        result.push(a.map((value, axis) => axis === 2 ? distance : value + (b[axis] - value) * phase));
      }
    }
    return result;
  }

  // A lens needs only the reciprocal depth of each opaque silhouette.
  // Keep the color pass's winding, clipping and barycentrics. Reuse a
  // single polygon's scratch space instead of allocating world, view,
  // clipped and projected arrays per face for every pupil position.
  function depthProbe(surface, objects, view) {
    const { width, height } = surface;
    const { eye, size, shift } = view;
    const basis = cameraBasis(view);
    const { forward, right, up } = basis;
    const visible = frustum(view, width / height, basis);
    const focal = height / (2 * Math.tan(size * Math.PI / 360));
    const cx = width / 2 + focal * (shift?.[0] ?? 0);
    const cy = height / 2 - focal * (shift?.[1] ?? 0);
    const camera = [], projected = [];
    surface.clearDepth();
    for (const object of objects) {
      if (!visible(object)) continue;
      const { position, scale, yaw } = object;
      const c = Math.cos(yaw * Math.PI / 180), s = Math.sin(yaw * Math.PI / 180);
      for (const part of object.mesh) {
        if (part.opacity < 0.5) continue;
        face: for (const { normal, points } of faces(part)) {
          let low = Infinity, high = -Infinity;
          for (let i = 0; i < points.length; i++) {
            const p = points[i];
            const x = (p[0] * c + p[2] * s) * scale + position[0] - eye[0];
            const y = p[1] * scale + position[1] - eye[1];
            const z = (p[2] * c - p[0] * s) * scale + position[2] - eye[2];
            if (!i && !part.doubleSided) {
              const nx = normal[0] * c + normal[2] * s, nz = normal[2] * c - normal[0] * s;
              if (nx * x + normal[1] * y + nz * z >= 0) continue face;
            }
            const q = camera[i] ??= [0, 0, 0];
            q[0] = x * right[0] + y * right[1] + z * right[2];
            q[1] = x * up[0] + y * up[1] + z * up[2];
            q[2] = x * forward[0] + y * forward[1] + z * forward[2];
            low = Math.min(low, q[2]);
            high = Math.max(high, q[2]);
          }
          if (high < near || low > far) continue;
          let clipped = camera, count = points.length;
          if (low < near || high > far) {
            clipped = clipPlane(clipPlane(camera.slice(0, count), near, true), far, false);
            count = clipped.length;
          }
          for (let i = 0; i < count; i++) {
            const p = clipped[i], q = projected[i] ??= [0, 0, 0];
            const factor = focal / p[2];
            q[0] = cx + p[0] * factor;
            q[1] = cy - p[1] * factor;
            q[2] = 1 / p[2];
            if (i >= 2) surface.triangle(projected[0], projected[i - 1], q, '#000000');
          }
        }
      }
    }
  }

  // Keep one kernel bank per graphics context. Macro views at delivery
  // resolution can project a single pupil sample over tens of pixels.
  // Eight steps per pixel, with a 24 px sigma limit (60 px support).
  const apertureKernels = [Float32Array.of(1)];
  const maxFootprint = 24 * 8;

  // Each sample covers a small area of the pupil. Estimate its projected footprint from
  // reciprocal depth. Probe the centre and extremes on both axes to keep a focused edge
  // crisp even when a blurry foreground object partially conceals it.
  function reconstructAperture(sums, width, height, scene) {
    const { focus, aperture, samples } = scene.view.lens;
    const focal = height / (2 * Math.tan(scene.view.size * Math.PI / 360));
    const scale = 0.6 * focal * aperture / (2 * Math.sqrt(samples));
    const footprint = new Uint8Array(width * height).fill(maxFootprint);
    const surface = raster(width, height, true);
    // Use the extrema of the full aperture for depth protection, even
    // when this pose draws only one of the shutter's interleaved subsets.
    const views = apertureViews(scene.view, true);
    const probes = new Set([scene.view]);
    for (const axis of [0, 1]) {
      probes.add(views.reduce((a, b) => a.shift[axis] < b.shift[axis] ? a : b));
      probes.add(views.reduce((a, b) => a.shift[axis] > b.shift[axis] ? a : b));
    }
    for (const view of probes) {
      depthProbe(surface, scene.objects, view);
      const depth = surface.depth();
      let active = 0;
      for (let i = 0; i < footprint.length; i++) {
        const reciprocal = Math.max(0, depth?.[i] ?? 0);
        const step = Math.round(8 * scale * Math.abs(reciprocal - 1 / focus));
        if (step < footprint[i]) footprint[i] = step < 3 ? 0 : step;
        if (footprint[i]) active++;
      }
      if (!active) return;
    }
    // Protect the one-pixel fringe of a focused silhouette. A multisampled pixel can
    // cover that edge even when its centre, which the depth probe reads, misses it.
    const protectedEdge = footprint.slice();
    let largest = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!protectedEdge[i]) continue;
        largest = Math.max(largest, protectedEdge[i]);
        for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
          const at = row * width + x;
          if (!protectedEdge[at] || (x && !protectedEdge[at - 1]) || (x + 1 < width && !protectedEdge[at + 1])) {
            footprint[i] = 0;
            break;
          }
        }
      }
    }
    // Use the smaller footprint on either side of an edge. The finite support and one
    // line of scratch space bound both the work per pixel and memory use at high resolution.
    const kernels = apertureKernels;
    while (kernels.length <= largest) {
      const sigma = kernels.length / 8;
      kernels.push(Float32Array.from({ length: Math.ceil(sigma * 2.5) + 1 },
        (_, x) => Math.exp(-0.5 * (x / sigma) ** 2)));
    }
    const scan = new Float32Array(4 * Math.max(width, height));
    function filter(lines, length, stride, step) {
      for (let line = 0; line < lines; line++) {
        const start = line * stride;
        for (let x = 0; x < length; x++) {
          const i = start + x * step;
          const level = footprint[i];
          if (!level) continue;
          const radius = kernels[level].length - 1;
          const end = Math.min(length - 1, x + radius);
          let r = 0, g = 0, b = 0, a = 0, total = 0;
          for (let y = Math.max(0, x - radius); y <= end; y++) {
            const other = start + y * step;
            const weight = kernels[Math.min(level, footprint[other])][Math.abs(y - x)];
            if (!weight) continue;
            total += weight;
            r += sums[other * 4] * weight;
            g += sums[other * 4 + 1] * weight;
            b += sums[other * 4 + 2] * weight;
            a += sums[other * 4 + 3] * weight;
          }
          scan[x * 4] = r / total;
          scan[x * 4 + 1] = g / total;
          scan[x * 4 + 2] = b / total;
          scan[x * 4 + 3] = a / total;
        }
        for (let x = 0; x < length; x++) {
          const i = start + x * step;
          if (!footprint[i]) continue;
          for (let c = 0; c < 4; c++) sums[i * 4 + c] = scan[x * 4 + c];
        }
      }
    }
    filter(height, width, width, 1);
    filter(width, height, 1, width);
  }

  function emitted(material) {
    return rgba(material.emissive).slice(0, 3).map(code => linear[code] * (material.emissiveStrength ?? 1));
  }
  // A glass surface is drawn with the panes, but its opacity is still
  // independent of transmission. Shadow maps store one scalar per texel.
  const pane = part => Boolean(part.opacity || part.material?.glass);
  const normalFresnel = ior => ((ior - 1) / (ior + 1)) ** 2;
  const shadowDensities = new WeakMap();
  function shadowOpacity(part) {
    const glass = part.material?.glass;
    if (!glass) return part.opacity;
    if (shadowDensities.has(part)) return shadowDensities.get(part);
    const f = normalFresnel(glass.ior);
    const distance = glass.distance ? glass.thickness / glass.distance : 0;
    const tint = rgba(glass.tint), paint = rgba(part.color ?? '#ffffff');
    // Raster glass shadows have one density per part. Retain a baked
    // solid tint exactly and approximate gradients with the mean color.
    const base = paint.slice(0, 3).map(code => linear[code]);
    if (part.colors) {
      const total = [0, 0, 0];
      let count = 0;
      for (const face of part.colors) for (const color of face) {
        for (let c = 0; c < 3; c++) total[c] += color[c];
        count++;
      }
      for (let c = 0; c < 3; c++) base[c] *= total[c] / count;
    }
    const light = (index) => base[index] * linear[tint[index]] ** distance;
    const passed = glass.amount * (1 - part.material.metallic) * (1 - f) / (1 + f);
    const opacity = (part.opacity ?? 1) * (1 - passed * (0.2126 * light(0) + 0.7152 * light(1) + 0.0722 * light(2)));
    shadowDensities.set(part, opacity);
    return opacity;
  }

  // Merge only identical GPU inputs. A shared position at a UV seam,
  // opposite face, sharp edge or change of tint still needs both corners.
  // Work in place, with a checked hash table independent of mesh topology.
  function shareCorners(vertices, indices, stride, targets) {
    const words = new Uint32Array(vertices.buffer);
    // Coincident rest vertices can separate under even one target.
    // Compare and move their complete records with the corner.
    const shifts = targets && new Uint32Array(targets.deltas.buffer);
    const extra = targets?.stride ?? 0;
    const count = vertices.length / stride;
    const slots = new Uint32Array(2 ** Math.ceil(Math.log2(count * 1.5)));
    const mask = slots.length - 1;
    const remap = new Uint32Array(count);
    let used = 0;
    for (let corner = 0, from = 0; corner < count; corner++, from += stride) {
      let hash = 2166136261;
      for (let k = 0; k < stride; k++) hash = Math.imul(hash ^ words[from + k], 16777619);
      const start = corner * extra;
      for (let k = 0; k < extra; k++) hash = Math.imul(hash ^ shifts[start + k], 16777619);
      let slot = (hash ^ hash >>> 16) & mask;
      while (slots[slot]) {
        const saved = (slots[slot] - 1) * stride;
        let k = 0;
        while (k < stride && words[saved + k] === words[from + k]) k++;
        if (k === stride) {
          const other = (slots[slot] - 1) * extra;
          let j = 0;
          while (j < extra && shifts[other + j] === shifts[start + j]) j++;
          if (j === extra) break;
        }
        slot = (slot + 1) & mask;
      }
      if (!slots[slot]) {
        if (used !== corner) {
          words.copyWithin(used * stride, from, from + stride);
          if (shifts) shifts.copyWithin(used * extra, start, start + extra);
        }
        slots[slot] = ++used;
      }
      remap[corner] = slots[slot] - 1;
    }
    for (let i = 0; i < indices.length; i++) indices[i] = remap[indices[i]];
    return vertices.subarray(0, used * stride);
  }

  // Every weighted point lies in the convex hull of the transformed
  // joint boxes. Their union gives a conservative bound without skinning
  // vertices on the CPU, even with translated joints and negative scale.
  const jointBoxes = new WeakMap(), poseBoxes = new WeakMap();
  function skinBoxes(geometry) {
    let boxes = jointBoxes.get(geometry);
    if (!boxes) {
      boxes = [];
      for (const part of geometry) for (const [f, face] of faces(part).entries()) {
        for (const [i, point] of face.points.entries()) for (const [j, weight] of part.bind[f][i]) {
          if (!weight) continue;
          const box = boxes[j] ??= [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
          for (let axis = 0; axis < 3; axis++) {
            box[axis] = Math.min(box[axis], point[axis]);
            box[axis + 3] = Math.max(box[axis + 3], point[axis]);
          }
        }
      }
      jointBoxes.set(geometry, boxes);
    }
    return boxes;
  }
  // Imported rigs and offline film batches supply rotation / translation
  // pairs. Native motion already has the exact 3 × 4 layout of the GPU.
  function skinRows(pose) {
    const direct = pose.rows;
    if (direct) return direct;
    const { transforms } = pose;
    const rows = new Float64Array(transforms.length * 12);
    let at = 0;
    for (const [r, t] of transforms) {
      for (let axis = 0; axis < 3; axis++) {
        rows[at++] = r[axis * 3];
        rows[at++] = r[axis * 3 + 1];
        rows[at++] = r[axis * 3 + 2];
        rows[at++] = t[axis];
      }
    }
    return rows;
  }
  function skinVolume(low, high) {
    // Reuse the temporary extrema for the final center and radii.
    const center = low, half = high;
    for (let i = 0; i < 3; i++) {
      const min = low[i], max = high[i];
      center[i] = (min + max) * 0.5;
      half[i] = (max - min) * 0.5;
    }
    const reach = Math.hypot(half[0] + Math.abs(center[0]), half[1] + Math.abs(center[1]), half[2] + Math.abs(center[2]));
    return { center, half, reach };
  }

  function skinBounds(pose, rows) {
    if (pose.rigid) {
      if (pose.volume) return pose.volume;
      const box = pose.boxes[0];
      return skinVolume([box[0], box[1], box[2]], [box[3], box[4], box[5]]);
    }
    // A reused animation sample can drive multiple sets of vertices.
    // Only share a box when both the sample and rest bounds agree.
    const key = pose.rows ?? pose;
    const boxes = pose.boxes ?? pose.drawMesh?.skinBuffers.boxes ?? skinBoxes(pose.geometry);
    const cached = poseBoxes.get(key);
    if (cached?.boxes === boxes) return cached.result;
    rows ??= skinRows(pose);
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (let joint = 0; joint < boxes.length; joint++) {
      const box = boxes[joint];
      if (!box) continue; // an unused joint becomes null through JSON
      for (let axis = 0, at = joint * 12; axis < 3; axis++, at += 4) {
        const t = rows[at + 3], x = rows[at], y = rows[at + 1], z = rows[at + 2];
        const ax = box[0] * x, bx = box[3] * x, ay = box[1] * y, by = box[4] * y, az = box[2] * z, bz = box[5] * z;
        const min = t + Math.min(ax, bx) + Math.min(ay, by) + Math.min(az, bz);
        const max = t + Math.max(ax, bx) + Math.max(ay, by) + Math.max(az, bz);
        low[axis] = Math.min(low[axis], min);
        high[axis] = Math.max(high[axis], max);
      }
    }
    const result = skinVolume(low, high);
    poseBoxes.set(key, { boxes, result });
    return result;
  }

  const targets = typeof createMorphTargets === 'function'
    ? createMorphTargets({ stageGeometry, compactSkin, skinBoxes, skinRows, skinVolume, faces }) : undefined;

  // One affine palette for the complete stage, including mirrors, shadow
  // maps and transparent objects. A positive instance index addresses
  // ordinary skinning. Its negative also reads the preceding weight record.
  function stageSkins() {
    function place(object, pose, skinBox, jointBase) {
      const { position, yaw, scale } = object;
      return { mesh: pose.drawMesh ?? pose.geometry, position, yaw, scale, spin: object.instance?.spin ?? object.spin,
        skinBox, jointBase };
    }
    let data = new Float32Array(), revision = 0, resident;
    return objects => {
      const morphs = targets && objects.some(object => object.morph) && targets.frame(objects);
      if (!morphs && !objects.some(object => object.actor)) return { objects, joints: 0 };
      // A draw of only rigid shapes has one header per distinct pose.
      // The target pass already collected them in first-appearance order.
      const rigid = morphs?.rigidPoses;
      const offsets = rigid ? undefined : new Map();
      let joints = 0, actors = 0, headers = 0;
      const prefix = morphs?.size ?? 0;
      let placed;
      if (rigid) {
        headers = rigid.length;
        actors = objects.length;
        placed = new Array(actors);
        for (let i = 0; i < actors; i++) {
          const pose = morphs.instances[i];
          placed[i] = place(objects[i], pose, pose.volume, -(prefix + pose.slot + 2));
        }
      } else placed = objects.map((object, index) => {
        const pose = morphs?.instances?.[index] ?? (!object.actor?.mirror && object.actor?.pose);
        if (!pose) return object;
        actors++;
        let entry = offsets.get(pose);
        if (!entry) {
          const rows = pose.rigid ? undefined : skinRows(pose);
          if (pose.header) headers++;
          const offset = prefix + joints + headers;
          entry = { rows, offset, box: skinBounds(pose, rows), header: pose.header };
          offsets.set(pose, entry);
          if (rows) joints += rows.length / 12;
        }
        return place(object, pose, entry.box, (entry.offset + 1) * (entry.header ? -1 : 1));
      });
      if (joints > 65536 || headers > 256) throw new Error('Too many joint transforms in the stage.');
      // Immutable target tables come first so stepping, hiding a duplicate
      // actor or changing the number of distinct poses never moves them.
      const total = prefix + headers + joints;
      const grow = data.length < total * 12;
      if (grow) data = new Float32Array(12 * Math.max(256, 2 ** Math.ceil(Math.log2(total))));
      const changed = morphs && (grow || resident?.length !== morphs.tables.length ||
        morphs.tables.some((table, i) => table !== resident[i]));
      resident = morphs?.tables;
      if (changed) {
        let start = 0;
        for (const table of resident) {
          data.set(table, start);
          start += table.length;
        }
      }
      let begin = grow || changed ? 0 : total * 12, end = changed ? prefix * 12 : 0;
      function update(values, offset) {
        // The upload spans every changed row. Determine its endpoints
        // once per record. Equal values keep their original zero sign.
        const at = 12 * offset;
        let i = 0;
        for (; i < values.length; i++) {
          const x = Math.fround(values[i]);
          if (x !== data[at + i]) break;
        }
        if (i === values.length) return;
        if (begin > at + i) begin = at + i;
        let j = values.length;
        while (j > i && data[at + j - 1] === Math.fround(values[j - 1])) j--;
        end = at + j;
        for (; i < j; i++) {
          const x = Math.fround(values[i]);
          if (!Number.isFinite(x)) throw new Error('The joint transform is outside the renderer range.');
          if (data[at + i] !== x) data[at + i] = x;
        }
      }
      if (rigid) {
        for (let i = 0; i < rigid.length; i++) update(rigid[i].header, prefix + i);
      } else for (const { rows, offset, header } of offsets.values()) {
        if (header) update(header, offset - 1);
        if (rows) update(rows, offset);
      }
      const first = Math.floor(begin / 12), last = grow ? total : Math.ceil(end / 12);
      if (last > first) revision++;
      const metrics = morphs && { morphActors: morphs.actors, morphPoses: headers,
        morphMeshes: resident.length, morphTargets: morphs.count, morphBytes: changed ? prefix * 48 : 0 };
      return { objects: placed, actors, poses: rigid ? headers : offsets.size, joints, data, first, last, grow, revision,
        ...(metrics && { morphs: metrics }), bytes: Math.max(0, last - first) * 48 };
    };
  }

  // Nearest-surface transparency prepass. Adjacent translucent
  // materials can share one depth draw only if their culling agrees.
  function paneSpans(ranges) {
    const spans = [];
    for (const range of ranges) {
      const last = spans.at(-1);
      if (last && last.range.doubleSided === range.doubleSided && last.range.offset + last.count === range.offset) {
        last.count += range.count;
      } else spans.push({ range, count: range.count });
    }
    return spans;
  }

  function stageGeometry(mesh, indexed = false, skinned = false, targets) {
    const vertices = [];
    const indices = [];
    const ranges = [];
    const textured = mesh.some(part => part.material?.anisotropy || part.fields || part.texture || part.normalMap || part.surfaceMap || part.glowMap || part.shadeMap);
    const tangentData = textured && mesh.some(part => part.material?.anisotropy || part.normalMap && part.tangents);
    const channelData = textured && mesh.some(part => part.placements);
    const stride = (textured ? 17 : 15) + (tangentData ? 4 : 0) + (channelData ? 8 : 0) + (skinned ? 8 : 0);
    // Keep each opaque pass to one index span. Casters are a prefix of the
    // solid parts. Panes retain their order and their individual shadow flags.
    let solid = 0, shadowSolid = 0;
    const opaque = mesh.filter(part => !pane(part));
    if (opaque.some(part => part.noShadow)) opaque.sort((a, b) => Number(!!a.noShadow) - Number(!!b.noShadow));
    for (const part of [...opaque, ...mesh.filter(pane)]) {
      let range = ranges.at(-1);
      const strength = part.normalMap ? part.normalScale : 0;
      const { clearcoat, clearcoatRoughness, glass, iridescence, anisotropy } = part.material ?? {};
      const opacity = part.opacity ?? (glass ? 1 : undefined);
      if (!range || range.anisotropy?.strength !== anisotropy?.strength || range.anisotropy?.rotation !== anisotropy?.rotation ||
          range.iridescence?.thicknessNm !== iridescence?.thicknessNm || range.iridescence?.ior !== iridescence?.ior ||
          range.iridescence?.amount !== iridescence?.amount || range.doubleSided !== part.doubleSided || (opacity && range.noShadow !== part.noShadow) || range.fields !== part.fields || range.placements !== part.placements || range.clearcoat !== clearcoat || range.clearcoatRoughness !== clearcoatRoughness
        || range.glass !== glass || (glass && range.shadowOpacity !== shadowOpacity(part)) || range.opacity !== opacity || range.texture?.id !== part.texture?.id || range.normalMap?.id !== part.normalMap?.id || range.normalScale !== strength || range.normalRepeat !== part.normalRepeat
        || range.surfaceMap?.id !== part.surfaceMap?.id || range.glowMap?.id !== part.glowMap?.id || range.shadeMap?.id !== part.shadeMap?.id || range.filter?.taps !== part.filter?.taps || range.filter?.linear !== part.filter?.linear
        || range.soft !== Boolean(part.soft) || String(range.repeat) !== String(part.repeat) || range.mirror?.ripple !== part.mirror?.ripple || range.mirror?.clear !== part.mirror?.clear || range.mirror?.drift?.speed !== part.mirror?.drift?.speed || range.mirror?.drift?.glitter !== part.mirror?.drift?.glitter) {
        range = { offset: indices.length, count: 0, fields: part.fields, placements: part.placements, clearcoat, clearcoatRoughness, texture: part.texture, normalMap: part.normalMap, normalScale: strength, normalRepeat: part.normalRepeat, surfaceMap: part.surfaceMap, glowMap: part.glowMap, shadeMap: part.shadeMap, soft: Boolean(part.soft), filter: part.filter, repeat: part.repeat, mirror: part.mirror };
        ranges.push(range);
        range.opacity = opacity;
        if (iridescence) range.iridescence = iridescence;
        if (anisotropy) range.anisotropy = anisotropy;
        if (part.doubleSided) range.doubleSided = true;
        if (opacity && part.noShadow) range.noShadow = true;
        if (glass) Object.assign(range, { glass, shadowOpacity: shadowOpacity(part) });
      }
      targets?.part(part);
      let faceIndex = 0;
      for (const face of faces(part)) {
        const binding = skinned && part.bind[faceIndex++];
        const start = vertices.length / stride;
        const codes = rgba(face.color).slice(0, 3);
        const tint = codes.map(value => value / 255);
        // A part without material() is matte: metallic -1 marks it.
        const surface = part.material ? [part.material.metallic, part.material.roughness, 0] : [-1, 1, 0];
        // Matte vertices use the otherwise idle glow attribute for a precomputed linear tint.
        const glow = part.material ? emitted(part.material) : codes.map(code => linear[code]);
        const base = face.colors && (part.material ? codes.map(code => linear[code]) : glow);
        for (const [index, point] of face.points.entries()) {
          const rgb = base && base.map((v, c) => v * face.colors[index][c]);
          vertices.push(...point, ...(face.normals?.[index] ?? face.normal),
            ...(rgb ? rgb.map(v => srgb(v) / 255) : tint), ...surface, ...(rgb && !part.material ? rgb : glow));
          if (textured) vertices.push(...(face.uvs?.[index] ?? [0, 0]));
          if (tangentData) vertices.push(...(face.tangents?.[index] ?? [0, 0, 0, 0]));
          if (channelData) for (const name of detailMaps) vertices.push(...(face.channels?.[name]?.[index] ?? [0, 0]));
          if (skinned) {
            const links = binding[index];
            targets?.corner(faceIndex - 1, index, links);
            for (let i = 0; i < 4; i++) vertices.push(links[i]?.[0] ?? 0);
            for (let i = 0; i < 4; i++) vertices.push(links[i]?.[1] ?? 0);
          }
        }
        for (let index = 1; index < face.points.length - 1; index++) indices.push(start, start + index, start + index + 1);
      }
      range.count = indices.length - range.offset;
      if (!opacity) {
        solid = indices.length;
        if (!part.noShadow) shadowSolid = solid;
      }
    }
    const packed = Float32Array.from(vertices);
    const order = Uint32Array.from(indices);
    return { ...(mesh.some(part => part.colors) && { vertexColors: true }),
      vertices: indexed ? shareCorners(packed, order, stride, targets) : packed, indices: order, ranges, stride, textured,
      ...(tangentData && { tangentData }), ...(channelData && { channelData }), ...(skinned && { skinned }), solid, ...(shadowSolid !== solid && { shadowSolid }) };
  }

  // A single material often covers an entire character. Store constant
  // paint, surface factors and emission once, and each of the four joint
  // indices as one byte. Keep positions, normals, UVs and weights at
  // float32 precision. This copy is only made once per rest mesh.
  function compactSkin(data, rigid = false) {
    const { vertices: v, stride } = data;
    if (!data.skinned || !v.length) return data;
    let common = v[9] >= 0 && !data.vertexColors;
    for (let i = stride; common && i < v.length; i += stride) {
      for (let j = 6; j < 15; j++) if (v[i + j] !== v[j]) { common = false; break; }
    }
    if (!common && !rigid) return data;
    let paint;
    if (common) {
      const tint = v.slice(6, 9), surface = v.slice(9, 12), glow = v.slice(12, 15);
      paint = { tint, surface, glow, albedo: tint.map(value => linear[Math.round(value * 255)]) };
    }
    const width = stride - (common ? 9 : 0) - (rigid ? 8 : 3);
    const vertices = new Float32Array(v.length / stride * width);
    const bytes = new Uint8Array(vertices.buffer);
    for (let src = 0, dst = 0; src < v.length; src += stride, dst += width) {
      const joint = src + stride - 8;
      for (let j = 0; j < 6; j++) vertices[dst + j] = v[src + j];
      for (let j = src + (common ? 15 : 6), k = dst + 6; j < joint; j++) vertices[k++] = v[j];
      if (!rigid) for (let j = 0; j < 4; j++) {
        bytes[(dst + width - 5) * 4 + j] = v[joint + j];
        vertices[dst + width - 4 + j] = v[joint + 4 + j];
      }
    }
    return { ...data, vertices, stride: width, ...(paint && { paint }), ...(rigid && { rigid }) };
  }

  // Use one vertex for corners with identical attributes. The wave
  // solver reads uint32 storage. WebGL2 reserves 0xffff for primitive
  // restart, so index 65535 must remain a full word on that path.
  function narrow(data) {
    const Order = data.vertices.length / data.stride <= 65_535 ? Uint16Array : Uint32Array;
    return data.indices instanceof Order ? data : { ...data, indices: new Order(data.indices) };
  }
  // Unlit surfaces never sample the brush frame. Leaving a brush on
  // the mesh still splits draw ranges and adds UV seams and tangents,
  // changing triangle interpolation on some GPUs. Use the same layout
  // as brushed(0) and leave the lit mesh and its buffers intact. Skin
  // and simulation buffers must retain their external vertex indices.
  const unlitMeshes = new WeakMap();
  function unlitMesh(mesh) {
    if (!unlitMeshes.has(mesh)) {
      const plain = mesh.some(part => part.material?.anisotropy) ? mesh.map(part => {
        if (!part.material?.anisotropy) return part;
        const { anisotropy, ...material } = part.material;
        return { ...part, material };
      }) : mesh;
      unlitMeshes.set(mesh, plain);
    }
    return unlitMeshes.get(mesh);
  }
  function drawBuffers(mesh, skinned, dynamic = false) {
    if (skinned) return skinBuffers(mesh);
    const data = stageGeometry(mesh, true);
    return dynamic ? data : narrow(data);
  }

  function skinBuffers(mesh) {
    return narrow(mesh.skinBuffers ?? compactSkin(stageGeometry(mesh, true, true)));
  }

  function stageInstances(objects, buffer, spinning = false, skinned = false) {
    let changed = false;
    for (let index = 0; index < objects.length; index++) {
      const { position, yaw, scale } = objects[index];
      const angle = yaw * Math.PI / 180;
      const sizeOfPose = spinning ? 10 : 6;
      const offset = index * (sizeOfPose + +skinned);
      if (skinned && buffer[offset + sizeOfPose] !== objects[index].jointBase) {
        buffer[offset + sizeOfPose] = objects[index].jointBase;
        changed = true;
      }
      if (spinning) {
        const spin = objects[index].spin;
        for (let i = 0; i < 4; i++) {
          const component = spin ? Math.fround(spin[i]) : Number(i === 3);
          if (buffer[offset + 6 + i] === component) continue;
          buffer[offset + 6 + i] = component;
          changed = true;
        }
      }
      const x = Math.fround(position[0]), y = Math.fround(position[1]), z = Math.fround(position[2]);
      const c = Math.fround(Math.cos(angle)), s = Math.fround(Math.sin(angle)), size = Math.fround(scale);
      if (buffer[offset] === x && buffer[offset + 1] === y && buffer[offset + 2] === z &&
        buffer[offset + 3] === c && buffer[offset + 4] === s && buffer[offset + 5] === size) continue;
      changed = true;
      buffer[offset] = x;
      buffer[offset + 1] = y;
      buffer[offset + 2] = z;
      buffer[offset + 3] = c;
      buffer[offset + 4] = s;
      buffer[offset + 5] = size;
    }
    return changed;
  }

  // How the surface of water to see into gathers and spreads the sun's light below it: over the level rectangle the
  // water's parts cover, a grid of how fast the surface's slope changes from place to place (per meter; below 0
  // on a crest, which gathers light as a lens does), and the height of the water's top. Taken from the parts' smoothed
  // normals (a size of 0 where they have none). The lens moves with its
  // object. Reuse the slope grid across translations of the same mesh.
  const lenses = new WeakMap();
  function waterLens({ mesh, position, scale, yaw = 0 }) {
    let stored = lenses.get(mesh);
    if (!stored || scale !== stored.scale || yaw !== stored.yaw) {
      stored = { scale, yaw, grid: lensGrid(mesh, scale, yaw) };
      lenses.set(mesh, stored);
    }
    const { grid } = stored;
    const top = grid.top + position[1];
    return grid.size ? { ...grid, top, x: grid.x + position[0], z: grid.z + position[2] } : { top, size: 0 };
  }
  // A patch narrower than one cell still contributes to its centre.
  // Stepped water has fixed XZ coverage, so WebGPU can build this once.
  function lensCells(lens, from, to, visit) {
    const { size } = lens;
    const cell = value => Math.max(0, Math.min(size - 1, value));
    let [c0, c1] = [Math.ceil((from[0] - lens.x) / lens.width * size - 0.5), Math.floor((to[0] - lens.x) / lens.width * size - 0.5)];
    let [r0, r1] = [Math.ceil((from[1] - lens.z) / lens.depth * size - 0.5), Math.floor((to[1] - lens.z) / lens.depth * size - 0.5)];
    if (c1 < c0) c0 = c1 = Math.floor(((from[0] + to[0]) / 2 - lens.x) / lens.width * size);
    if (r1 < r0) r0 = r1 = Math.floor(((from[1] + to[1]) / 2 - lens.z) / lens.depth * size);
    for (let row = cell(r0); row <= cell(r1); row++) for (let column = cell(c0); column <= cell(c1); column++) visit(row * size + column);
  }
  function lensGrid(mesh, scale, yaw) {
    const c = Math.cos(yaw * Math.PI / 180), s = Math.sin(yaw * Math.PI / 180);
    const faces = [];
    let top = -Infinity;
    const low = [Infinity, Infinity];
    const high = [-Infinity, -Infinity];
    for (const part of mesh) {
      if (!part.mirror?.clear) continue;
      top = Math.max(top, (part.center[1] + part.size[1] / 2) * scale);
      if (!part.polygons?.length || part.normals?.length !== part.polygons.length) continue;
      for (const [index, polygon] of part.polygons.entries()) {
        const corners = polygon.map(([x, , z], corner) => {
          const [nx, ny, nz] = part.normals[index][corner];
          const up = Math.max(ny, 0.05);
          const px = (x + part.center[0]) * scale, pz = (z + part.center[2]) * scale;
          return [c * px + s * pz, c * pz - s * px, -(c * nx + s * nz) / up, -(c * nz - s * nx) / up];
        });
        for (const [x, z] of corners) {
          low[0] = Math.min(low[0], x); low[1] = Math.min(low[1], z);
          high[0] = Math.max(high[0], x); high[1] = Math.max(high[1], z);
        }
        faces.push(corners);
      }
    }
    const size = 128;
    const lens = { top, x: low[0], z: low[1], width: high[0] - low[0], depth: high[1] - low[1], size, values: new Float32Array(size * size) };
    if (!(lens.width > 0 && lens.depth > 0)) return { top, size: 0 };
    const counts = new Uint16Array(size * size);
    for (const corners of faces) {
      // The slope's flow out of the face over its area (Green's theorem), and the cells whose middles it covers.
      let [flow, area] = [0, 0];
      const [from, to] = [[Infinity, Infinity], [-Infinity, -Infinity]];
      for (let index = 0; index < corners.length; index++) {
        const [a, b] = [corners[index], corners[(index + 1) % corners.length]];
        flow += (a[2] + b[2]) / 2 * (b[1] - a[1]) - (a[3] + b[3]) / 2 * (b[0] - a[0]);
        area += (a[0] * b[1] - b[0] * a[1]) / 2;
        from[0] = Math.min(from[0], a[0]); from[1] = Math.min(from[1], a[1]);
        to[0] = Math.max(to[0], a[0]); to[1] = Math.max(to[1], a[1]);
      }
      if (Math.abs(area) < 1e-12) continue;
      lensCells(lens, from, to, at => {
        lens.values[at] += flow / area;
        counts[at]++;
      });
    }
    for (let index = 0; index < counts.length; index++) if (counts[index]) lens.values[index] /= counts[index];
    return lens;
  }
  // How many times the sun's light a point `deep` meters under that water receives: the light that reaches it
  // entered the water toward the sun from it, bent to 3/4 of its lean, and a quarter of the surface's change of
  // slope over the depth narrows or widens the beam (no more than to four times, or a quarter).
  function lensLight(lens, point, deep, toSun) {
    const lean = Math.hypot(toSun[0], toSun[2]) * 0.75;
    const along = deep / Math.sqrt(1 - lean * lean) * 0.75;
    const u = (point[0] + toSun[0] * along - lens.x) / lens.width * lens.size - 0.5;
    const v = (point[2] + toSun[2] * along - lens.z) / lens.depth * lens.size - 0.5;
    if (u < -0.5 || v < -0.5 || u > lens.size - 0.5 || v > lens.size - 0.5) return 1;
    const [c0, r0] = [Math.max(0, Math.min(lens.size - 1, Math.floor(u))), Math.max(0, Math.min(lens.size - 1, Math.floor(v)))];
    const [c1, r1] = [Math.min(lens.size - 1, c0 + 1), Math.min(lens.size - 1, r0 + 1)];
    const [fu, fv] = [Math.max(0, Math.min(1, u - c0)), Math.max(0, Math.min(1, v - r0))];
    const at = (row, column) => lens.values[row * lens.size + column];
    const change = (at(r0, c0) * (1 - fu) + at(r0, c1) * fu) * (1 - fv) + (at(r1, c0) * (1 - fu) + at(r1, c1) * fu) * fv;
    return 1 / Math.max(0.25, Math.abs(1 + deep * 0.25 * change));
  }
  // How a face's surface runs along its texture's two axes, for a normal map. Taken from the first corner that
  // spans an area both on the surface and in the texture.
  function reliefFrame(points, uvs, part) {
    if (part.tangents) return {
      map: part.normalMap, pixels: texturePixels(part.normalMap), strength: part.normalScale, soft: part.soft, repeat: part.normalRepeat,
    };
    for (let index = 1; index < points.length - 1; index++) {
      const [e1, e2] = [minus(points[index], points[0]), minus(points[index + 1], points[0])];
      const [u1, v1, u2, v2] = [uvs[index][0] - uvs[0][0], uvs[index][1] - uvs[0][1], uvs[index + 1][0] - uvs[0][0], uvs[index + 1][1] - uvs[0][1]];
      const area = u1 * v2 - u2 * v1;
      if (Math.abs(area) < 1e-12) continue;
      return {
        alongU: e1.map((value, axis) => (value * v2 - e2[axis] * v1) / area),
        alongV: e1.map((value, axis) => (e2[axis] * u1 - value * u2) / area),
        map: part.normalMap, pixels: texturePixels(part.normalMap), strength: part.normalScale, soft: part.soft, repeat: part.normalRepeat,
      };
    }
    return undefined;
  }
  // Turns a shading normal by the map's value at (u, v). The map's red runs along the texture's u, green against
  // its v (the image's up), blue out of the surface: the tangent space glTF uses.
  function bend(normal, { alongU, alongV, map, pixels, strength, soft }, u, v, lod, stored) {
    readTexel(texel, map, pixels, u, v, soft, lod);
    const x = (texel[0] / 255 * 2 - 1) * strength;
    const y = (texel[1] / 255 * 2 - 1) * strength;
    const z = texel[2] / 255 * 2 - 1;
    let tangent, other, scale;
    if (stored) {
      // Project the interpolated tangent onto the shading plane. Its
      // handedness determines which way the green channel points.
      const lean = dot(normal, stored);
      tangent = [stored[0] - normal[0] * lean, stored[1] - normal[1] * lean, stored[2] - normal[2] * lean];
      const length = Math.hypot(tangent[0], tangent[1], tangent[2]);
      if (length < 1e-8) return;
      other = cross(normal, tangent);
      if (stored[3] < 0) flipNormal(other);
      scale = 1 / length;
    } else {
      tangent = cross(alongV, normal);
      other = cross(normal, alongU);
      const side = Math.sign(dot(alongU, tangent));
      const size = Math.max(dot(tangent, tangent), dot(other, other));
      if (!side || !(size > 0)) return;
      scale = side / Math.sqrt(size);
    }
    const turned = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      turned[k] = tangent[k] * scale * x + other[k] * scale * (stored ? y : -y) + normal[k] * z;
    }
    const length = Math.hypot(turned[0], turned[1], turned[2]);
    if (!(length > 0)) return;
    for (let axis = 0; axis < 3; axis++) normal[axis] = turned[axis] / length;
  }

  // A separable normal distribution truncated at three standard
  // deviations. A linear texture read can combine two adjacent taps.
  // All backends filter premultiplied linear light and coverage together.
  let lastMirrorKernel;
  function mirrorKernel(sigma) {
    if (lastMirrorKernel?.sigma === sigma) return lastMirrorKernel;
    if (!(sigma > 0 && sigma <= 16)) throw new Error('Mirror blur must be above 0px and at most 16px.');
    const radius = Math.ceil(3 * sigma);
    const weights = new Float64Array(radius + 1);
    let sum = weights[0] = 1;
    for (let i = 1; i <= radius; i++) {
      weights[i] = Math.exp(-0.5 * (i / sigma) ** 2);
      sum += 2 * weights[i];
    }
    for (let i = 0; i <= radius; i++) weights[i] /= sum;
    // [offset, weight, number of tap pairs, reserved]. The two shaders
    // share the same uniform layout, including the final unpaired tap.
    const taps = new Float32Array(25 * 4);
    taps[1] = weights[0];
    for (let i = 1; i <= radius; i += 2) {
      const next = weights[i + 1] ?? 0, pair = weights[i] + next;
      if (!pair) break;
      const at = ++taps[2] * 4;
      taps[at] = i + next / pair;
      taps[at + 1] = pair;
    }
    return lastMirrorKernel = { sigma, weights, taps };
  }

  function softenMirror({ light, cover }, width, height, sigma) {
    const { weights } = mirrorKernel(sigma);
    const line = new Float32Array(Math.max(width, height) * 4);
    function pass(count, length, step, stride) {
      for (let row = 0; row < count; row++) {
        for (let i = 0, p = row * stride; i < length; i++, p += step) {
          line[i * 4] = light[p * 3];
          line[i * 4 + 1] = light[p * 3 + 1];
          line[i * 4 + 2] = light[p * 3 + 2];
          line[i * 4 + 3] = cover[p];
        }
        for (let i = 0, p = row * stride; i < length; i++, p += step) {
          const center = i * 4;
          let r = line[center] * weights[0], g = line[center + 1] * weights[0];
          let b = line[center + 2] * weights[0], a = line[center + 3] * weights[0];
          for (let j = 1; j < weights.length; j++) {
            const lo = 4 * Math.max(0, i - j), hi = 4 * Math.min(length - 1, i + j), w = weights[j];
            r += (line[lo] + line[hi]) * w;
            g += (line[lo + 1] + line[hi + 1]) * w;
            b += (line[lo + 2] + line[hi + 2]) * w;
            a += (line[lo + 3] + line[hi + 3]) * w;
          }
          light[p * 3] = r;
          light[p * 3 + 1] = g;
          light[p * 3 + 2] = b;
          cover[p] = a;
        }
      }
    }
    pass(height, width, 1, width);
    pass(width, height, width, 1);
  }

  // A mirror plane comes from the surface after all mesh-space turns
  // and translations. Ignore the frame or trim merged around it.
  const mirrorPlanes = new WeakMap();
  function mirrorPlane(mesh) {
    if (mirrorPlanes.has(mesh)) return mirrorPlanes.get(mesh);
    let plane, blur;
    for (const part of mesh) {
      if (!part.mirror?.planar) continue;
      if (plane && (part.mirror.blur ?? 0) !== blur) return;
      blur = part.mirror.blur ?? 0;
      if (part.kind !== 'solid' || part.skin || part.waves || part.shapes || part.material?.glass) return;
      const { center } = part;
      for (const points of part.polygons) {
        if (!plane) {
          const n = cross(minus(points[1], points[0]), minus(points[2], points[0]));
          const length = Math.hypot(...n);
          if (!(length > 1e-16)) return;
          plane = n.map(v => v / length);
          plane.push(dot(center, plane) + dot(points[0], plane));
        }
        const distance = plane[3] - dot(center, plane);
        for (const p of points) if (Math.abs(dot(p, plane) - distance) > 1e-7) return;
      }
    }
    const result = plane && { plane, blur };
    mirrorPlanes.set(mesh, result);
    return result;
  }

  // Reflect all three view axes independently. Rebuilding a look-at
  // matrix would reverse the horizontal axis and lose camera roll.
  function reflectedView(object, view, basis) {
    const { position, yaw, scale, mesh } = object;
    const local = mirrorPlane(mesh);
    const { forward, right, up } = basis;
    const { eye } = view;
    if (!local) {
      const flip = ([x, y, z]) => [x, -y, z];
      return { eye: [eye[0], 2 * position[1] - eye[1], eye[2]],
        forward: flip(forward), right: flip(right), up: flip(up) };
    }
    const c = Math.cos(yaw * Math.PI / 180), s = Math.sin(yaw * Math.PI / 180);
    const [x, y, z, distance] = local.plane;
    const n = [x * c + z * s, y, z * c - x * s];
    const d = dot(position, n) + distance * scale;
    const reflect = (v, offset = 0) => {
      const step = 2 * (dot(v, n) - offset);
      return v.map((component, axis) => component - n[axis] * step);
    };
    // Clip on the original camera's side even for a double-sided mesh.
    const front = view.mode === 'perspective' ? dot(eye, n) >= d : dot(forward, n) < 0;
    const plane = front ? [...n, d] : [-n[0], -n[1], -n[2], -d];
    return { eye: reflect(eye, d), forward: reflect(forward), right: reflect(right), up: reflect(up), plane, blur: local.blur };
  }

  // With `mirrorLevel` the scene's light is returned as the reflected camera shows
  // it from the view, pixel for pixel, with how much of each pixel its surfaces cover.
  // With `sight` too, the light is instead what shows through water lying at that height: only what is below it,
  // from the view itself, fading with the way through the water (to 1/e over `sight` meters).
  function drawScene3d(surface, scene, mirrorLevel, sight, lens, lighting = {}, reflection) {
    const { width, height } = surface;
    const { mode, size } = scene.view;
    let { eye } = scene.view;
    let { forward, right, up } = cameraBasis(scene.view);
    const capture = mirrorLevel !== undefined;
    if (reflection) ({ eye, forward, right, up } = reflection);
    // The last corner coordinate measures distance along the plane normal.
    // What shows through water is kept up to the water's top: a crest stands before things above its level.
    const plane = reflection?.plane;
    const cut = sight ? lens.top : plane?.[3] ?? mirrorLevel;
    function clipLevel(points) {
      const result = [];
      for (let i = 0; i < points.length; i++) {
        const [a, b] = [points[i], points[(i + 1) % points.length]];
        const [ha, hb] = [a[a.length - 1], b[b.length - 1]];
        if (sight ? ha <= cut : ha >= cut) result.push(a);
        if ((ha >= cut) !== (hb >= cut)) {
          const phase = (cut - ha) / (hb - ha);
          result.push(a.map((value, slot) => value + (b[slot] - value) * phase));
        }
      }
      return result;
    }
    const perspective = mode === 'perspective';
    const focal = perspective ? height / (2 * Math.tan(size * Math.PI / 360)) : height / size;
    const centerX = width / 2 + focal * (scene.view.shift?.[0] ?? 0);
    const centerY = height / 2 - focal * (scene.view.shift?.[1] ?? 0);

    if (!capture) {
      surface.rect(0, 0, width, height, scene.background);
      surface.clearDepth();
    }
    const lit = scene.light;
    // Capture only other objects to avoid recursive reflection.
    const glass = !capture && lit && scene.objects.find(object => object.mesh.some(part => part.mirror));
    const others = glass && { ...scene, objects: scene.objects.filter(object => !object.mesh.some(part => part.mirror)) };
    const reflected = glass && reflectedView(glass, scene.view, { forward, right, up });
    const mirrored = glass && drawScene3d(surface, others, glass.position[1], undefined, undefined, lighting.reflected ??= {}, reflected);
    if (reflected?.blur) softenMirror(mirrored, width, height, reflected.blur);
    // Water to see into also shows what lies under it.
    const clear = glass && glass.mesh.find(part => part.mirror?.clear)?.mirror.clear;
    const submerged = clear && drawScene3d(surface, others, glass.position[1], clear, waterLens(glass), lighting.reflected);
    const records = [];
    // A single, opaque inspection view can reuse the raster's owner buffer.
    // Record an object range because instances can share the same mesh.
    const selection = !capture && lighting.selection;
    let selectedStart = 0, selectedEnd = 0;
    let nearest;
    let owner;
    let varying, basis, paintPixels;
    // Only allocate the extra interpolants actually used in this frame.
    const channelPixels = [];
    if (lit) {
      nearest = new Float64Array(width * height).fill(-Infinity);
      owner = new Int32Array(width * height).fill(-1);
      varying = new Float32Array(width * height * 5);
    }
    // Keeps, for each pixel, the nearest face with its interpolated normal and texture position.
    function plot(a, b, c, record) {
      const { hasBasis, painted } = records[record].style;
      const firstChannel = hasBasis ? 13 : 9;
      // Color comes last, after any secondary texture coordinates.
      const end = a.length - (painted ? 3 : 0);
      if (painted) paintPixels ??= new Float32Array(width * height * 3);
      for (let from = firstChannel, slot = 0; from < end; from += 2, slot++) {
        channelPixels[slot] ??= new Float32Array(width * height * 2);
      }
      const edge = (start, end, x, y) => (end[0] - start[0]) * (y - start[1]) - (end[1] - start[1]) * (x - start[0]);
      const area = edge(a, b, c[0], c[1]);
      if (Math.abs(area) < 1e-10) return;
      const [x0, x1] = [Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5)), Math.min(width - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5))];
      const [y0, y1] = [Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)), Math.min(height - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5))];
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const wa = edge(b, c, x + 0.5, y + 0.5) / area;
          const wb = edge(c, a, x + 0.5, y + 0.5) / area;
          const wc = 1 - wa - wb;
          if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
          const index = y * width + x;
          const z = wa * a[2] + wb * b[2] + wc * c[2];
          if (z <= nearest[index]) continue;
          nearest[index] = z;
          owner[index] = record;
          const weight = wa * a[3] + wb * b[3] + wc * c[3];
          for (let slot = 0; slot < 5; slot++) varying[index * 5 + slot] = (wa * a[4 + slot] + wb * b[4 + slot] + wc * c[4 + slot]) / weight;
          if (hasBasis) {
            basis ??= new Float32Array(width * height * 4);
            for (let slot = 0; slot < 4; slot++) basis[index * 4 + slot] = (wa * a[9 + slot] + wb * b[9 + slot] + wc * c[9 + slot]) / weight;
          }
          if (painted) for (let j = 0; j < 3; j++) {
            const at = end + j;
            paintPixels[index * 3 + j] = (wa * a[at] + wb * b[at] + wc * c[at]) / weight;
          }
          for (let from = firstChannel, slot = 0; from < end; from += 2, slot++) {
            const buffer = channelPixels[slot];
            buffer[index * 2] = (wa * a[from] + wb * b[from] + wc * c[from]) / weight;
            buffer[index * 2 + 1] = (wa * a[from + 1] + wb * b[from + 1] + wc * c[from + 1]) / weight;
          }
        }
      }
    }
    // Plot opaque faces immediately. Only panes retain their projected
    // corners for a later pass. Trim each corner to its current layout.
    const world = [], view = [], projectedFace = [], offset = [0, 0, 0];
    // Every face of a part shares its material and texture layout. Resolve
    // them on the first visible face of each instance, preserving its scale.
    function litStyle(part, face, scale) {
      const mapped = part.normalMap && part.normalScale > 0 && face.uvs;
      return {
        part, scale, opacity: part.opacity ?? 1, pane: pane(part), painted: Boolean(part.colors),
        hasBasis: Boolean(part.material?.anisotropy || part.tangents && part.normalMap),
        albedo: rgba(face.color).slice(0, 3).map(code => linear[code]), field: part.fields && fields.forPart(part),
        surface: part.material, glow: part.material && emitted(part.material), mirror: mirrored && part.mirror,
        soft: part.soft, filter: part.filter, texture: part.texture, pixels: part.texture && texturePixels(part.texture),
        surfaceMap: part.surfaceMap, surfacePixels: part.surfaceMap && texturePixels(part.surfaceMap),
        glowMap: part.glowMap, glowPixels: part.glowMap && texturePixels(part.glowMap),
        shadeMap: part.shadeMap, shadePixels: part.shadeMap && texturePixels(part.shadeMap),
        channelSlots: face.channels && Object.fromEntries(Object.keys(face.channels).map((key, slot) => [key, slot])),
        // A stored tangent is interpolated. A generated frame depends on each face's geometry and UVs.
        relief: mapped && part.tangents ? reliefFrame(world, face.uvs, part) : undefined,
        deriveRelief: Boolean(mapped && !part.tangents),
      };
    }
    const panes = new Map();
    const visible = frustum({ ...scene.view, eye }, width / height, { forward, right, up });
    for (const object of scene.objects) {
      if (!visible(object)) continue;
      const begin = records.length;
      const sine = Math.sin(object.yaw * Math.PI / 180);
      const cosine = Math.cos(object.yaw * Math.PI / 180);
      const rotate = (v, out, start = 0) => {
        out[start] = v[0] * cosine + v[2] * sine;
        out[start + 1] = v[1];
        out[start + 2] = v[2] * cosine - v[0] * sine;
      };
      for (const part of object.mesh) {
        let style;
        polygon: for (const face of faces(part)) {
          const normal = [0, 0, 0];
          rotate(face.normal, normal);
          const channels = lit && face.channels && Object.values(face.channels);
          world.length = view.length = face.points.length;
          let back, inside = !capture;
          for (let index = 0; index < face.points.length; index++) {
            const point = world[index] ??= [0, 0, 0];
            rotate(face.points[index], point);
            for (let k = 0; k < 3; k++) point[k] = point[k] * object.scale + object.position[k];
            if (!index) {
              back = perspective ? dot(normal, minus(eye, point)) <= 0 : dot(normal, forward) >= 0;
              if (back && !part.doubleSided) continue polygon;
            }
            for (let k = 0; k < 3; k++) offset[k] = point[k] - eye[k];
            const p = view[index] ??= [0, 0, 0];
            p[0] = dot(offset, right); p[1] = dot(offset, up); p[2] = dot(offset, forward);
            if (!(p[2] >= near && p[2] <= far)) inside = false;
            let end = 3;
            if (lit) {
              if (face.normals) rotate(face.normals[index], p, end);
              else for (let k = 0; k < 3; k++) p[end + k] = normal[k];
              end += 3;
            }
            if (lit || face.uvs || face.colors) {
              const uv = face.uvs?.[index];
              p[end++] = uv ? uv[0] : 0; p[end++] = uv ? uv[1] : 0;
            }
            if (lit && face.tangents && (part.normalMap || part.material?.anisotropy)) {
              rotate(face.tangents[index], p, end);
              end += 3;
              p[end++] = face.tangents[index][3];
            }
            if (channels) for (const layout of channels) {
              p[end++] = layout[index][0]; p[end++] = layout[index][1];
            }
            if (face.colors) for (let k = 0; k < 3; k++) p[end++] = face.colors[index][k];
            if (capture) p[end++] = plane ? dot(point, plane) : point[1];
            p.length = end;
          }
          const clipped = inside ? view :
            clipPlane(clipPlane(capture ? clipLevel(view).map(point => point.slice(0, -1)) : view, near, true), far, false);
          if (clipped.length < 3) continue;
          const projected = !lit && clipped.map(([x, y, z, u, v, r, g, b]) => {
            const factor = perspective ? focal / z : focal;
            const depth = perspective ? 1 / z : -z;
            const point = [centerX + x * factor, centerY - y * factor, depth];
            if (u !== undefined) {
              const weight = perspective ? depth : 1;
              point.push(u * weight, v * weight, weight);
              if (r !== undefined) point.push(r * weight, g * weight, b * weight);
            }
            return point;
          });
          // Preserve the original tangent frame in the varyings. Only
          // the light-facing normal and its perturbed result change sign.
          if (back) flipNormal(normal);
          if (lit) {
            style ??= litStyle(part, face, object.scale);
            const relief = style.deriveRelief ? reliefFrame(world, face.channels?.normalMap ?? face.uvs, part) : style.relief;
            const record = records.length;
            records.push({ normal, part, back, relief, style });
            const corners = style.pane ? [] : projectedFace;
            for (let i = 0; i < clipped.length; i++) {
              const p = clipped[i], q = corners[i] ??= [0, 0, 0, 0];
              const factor = perspective ? focal / p[2] : focal;
              const weight = perspective ? 1 / p[2] : 1;
              q[0] = centerX + p[0] * factor; q[1] = centerY - p[1] * factor;
              q[2] = perspective ? weight : -p[2]; q[3] = weight;
              for (let k = 3; k < p.length; k++) q[k + 1] = p[k] * weight;
              q.length = p.length + 1;
              if (!style.pane && i >= 2) plot(corners[0], corners[i - 1], q, record);
            }
            if (style.pane) (panes.get(object) ?? panes.set(object, []).get(object)).push([corners, record]);
            continue;
          }
          const light = 0.48 + 0.48 * Math.max(0, dot(normal, [-0.34, 0.78, 0.49]));
          const color = shade(face.color, light);
          const material = faceStyle(part, face, face.color, light);
          if (part.opacity) (panes.get(object) ?? panes.set(object, []).get(object)).push([projected, color, material, part.opacity]);
          else for (let i = 1; i < projected.length - 1; i++) {
            surface.triangle(projected[0], projected[i], projected[i + 1], color, material);
          }
        }
      }
      if (selection && object.id === selection.subject) {
        selectedStart = begin;
        selectedEnd = records.length;
      }
    }
    // Objects with see-through parts follow, the farthest first. Of each, only the nearest such surface shows, and
    // it hides see-through surfaces of later objects behind it.
    const ahead = object => dot(minus(object.position, eye), forward);
    const waiting = [...panes].sort(([a], [b]) => ahead(b) - ahead(a));
    if (!lit) {
      const pane = waiting.length && { packed: new Uint32Array(width * height), shares: new Float32Array(width * height) };
      for (const [, faces] of waiting) {
        for (const [projected, color, material, opacity] of faces) {
          pane.opacity = opacity;
          for (let i = 1; i < projected.length - 1; i++) surface.triangle(projected[0], projected[i], projected[i + 1], color, material, true, pane);
        }
        surface.blendPane(pane);
      }
      return;
    }
    // Only the camera changes across the aperture. Keep the last sun projection and
    // the lamp atlases just for this exposure. A refocusing cascade can change its fit.
    if (lit.shadows > 0 && scene.objects.length) {
      const frame = shadowFrame(scene);
      const key = JSON.stringify([frame.focus, frame.around]);
      if (lighting.key !== key) {
        lighting.shadow = shadowMap(scene, frame);
        lighting.key = key;
      }
    }
    const shadow = lighting.shadow;
    const shader = lighting.shader ??= surfaceShader(lit, lit.lamps?.map(lamp => lamp.shadows > 0 && lampShadowMap(scene, lamp)), false, scene.fieldTime, scene.objects);
    const air = lit.mist && !capture;
    if (lit.mist) {
      shader.shadow = shadow;
      shader.capture = capture;
      shader.mistSample = scene.view.mistSample;
    }
    if (lit.image?.shown && !capture && !air) {
      // The sky image fills the frame before anything is drawn: each pixel shows it along the pixel's line of sight.
      // An orthographic view has one line of sight, so one color. stage-gl.mjs mirrors this in skyShown.
      const seen = [0, 0, 0];
      const pixels = surface.pixels;
      for (let index = 0; index < width * height; index++) {
        if (perspective || !index) {
          const across = perspective ? (index % width + 0.5 - centerX) / focal : 0;
          const along = perspective ? (centerY - Math.floor(index / width) - 0.5) / focal : 0;
          const [x, y, z] = [0, 1, 2].map(axis => forward[axis] + right[axis] * across + up[axis] * along);
          const length = Math.hypot(x, y, z);
          shader.backdrop(seen, x / length, y / length, z / length);
        }
        pixels[index * 4] = seen[0]; pixels[index * 4 + 1] = seen[1]; pixels[index * 4 + 2] = seen[2]; pixels[index * 4 + 3] = 255;
      }
    }
    const glare = (capture || lit.bloom) && new Float32Array(width * height * 3);
    // With bloom, how much of each pixel the surfaces drawn so far cover; the background shows through the rest.
    const cover = glare && new Float32Array(width * height);
    if (air) {
      // A clear pixel still has a path through the atmosphere. Include its
      // radiance behind translucent surfaces and in the linear bloom buffer.
      const background = rgba(scene.background).slice(0, 3).map(code => linear[code]);
      const origin = eye.slice(), ray = forward.slice(), seen = [0, 0, 0];
      for (let i = 0; i < owner.length; i++) {
        if (owner[i] >= 0) continue;
        const x = (i % width + 0.5 - centerX) / focal;
        const y = (centerY - Math.floor(i / width) - 0.5) / focal;
        const length = perspective ? Math.hypot(1, x, y) : 1;
        for (let k = 0; k < 3; k++) {
          const shift = right[k] * x + up[k] * y;
          if (perspective) ray[k] = (forward[k] + shift) / length;
          else origin[k] = eye[k] + shift;
        }
        shader.horizon(seen, background, origin, ray, i % width, Math.floor(i / width));
        if (glare) {
          cover[i] = 1;
          glare.set(seen, i * 3);
        } else {
          const shown = shader.tone(seen);
          for (let k = 0; k < 3; k++) surface.pixels[i * 4 + k] = Math.max(0, Math.min(255, Math.round(srgb(shown[k]))));
        }
      }
    }
    const out = surface.pixels;
    const point = [0, 0, 0];
    const toEye = forward.map(value => -value);
    // The screen-space approximation follows a ray the authored thickness
    // through the pane and projects its endpoint into the opaque picture.
    // Keep this in sync with transmit() in stage-gl.mjs.
    let backdrop;
    const throughGlass = (record, material, albedo, n, coatNormal) => {
      const g = material.glass;
      const tint = rgba(g.tint);
      const cosine = Math.max(0, Math.min(1, dot(n, toEye)));
      const coat = material.clearcoat ? 1 - material.clearcoat * (0.04 + 0.96 * (1 - Math.max(0, dot(coatNormal, toEye))) ** 5) : 1;
      const light = [];
      for (let c = 0; c < 3; c++) {
        const ior = g.ior + (c - 1) * (g.ior - 1) * 0.025 * g.dispersion;
        const outgoing = Math.sqrt(1 - (1 - cosine * cosine) / (ior * ior));
        const distance = record.scale * g.thickness / Math.max(0.05, outgoing);
        const delta = point.map((x, i) => x - eye[i] + distance * (-toEye[i] / ior + (cosine / ior - outgoing) * n[i]));
        const project = focal / (perspective ? Math.max(dot(delta, forward), 0.05) : 1);
        const x = centerX + dot(delta, right) * project - 0.5, y = centerY - dot(delta, up) * project - 0.5;
        const fetch = (u, v) => {
          const a = Math.min(width - 1, Math.max(0, u)), b = Math.min(height - 1, Math.max(0, v));
          const ax = Math.floor(a), by = Math.floor(b);
          const row = line => {
            const start = line * width;
            const value = column => glare ? backdrop[(start + column) * 3 + c] : linear[backdrop[(start + column) * 4 + c]];
            return value(ax) * (1 - (a - ax)) + value(Math.min(ax + 1, width - 1)) * (a - ax);
          };
          return row(by) * (1 - (b - by)) + row(Math.min(by + 1, height - 1)) * (b - by);
        };
        const blur = Math.min(12, material.roughness ** 2 * project * distance);
        let color = fetch(x, y);
        if (blur > 0.25) color = (color * 2 + fetch(x - blur, y) + fetch(x + blur, y) + fetch(x, y - blur) + fetch(x, y + blur)) / 6;
        const f = ior === 1 ? 0 : normalFresnel(ior);
        const passed = ior === 1 ? 1 : (1 - f) * (1 - (1 - cosine) ** 5);
        const attenuation = distance && g.distance ? linear[tint[c]] ** (distance / g.distance) : 1;
        light.push(color * g.amount * (1 - material.metallic) * albedo[c] * attenuation * passed * coat);
      }
      return light;
    };
    // A horizontal or vertical pair has the same roughness contribution
    // at both ends. Compute it while shading the first pixel in raster
    // order, retaining the GPU's left-to-right and bottom-to-top signs.
    function flat(at, length) {
      const normal = records[owner[at]].normal;
      const i = at * 5;
      return Math.abs(varying[i] * normal[0] + varying[i + 1] * normal[1] + varying[i + 2] * normal[2]) > length * 0.999999;
    }
    const change = [0, 0, 0];
    function curvature(from, to, index, length) {
      const other = from === index ? to : from;
      if (other >= owner.length || to % width < from % width || owner[other] < 0 ||
          records[owner[other]].part !== records[owner[index]].part) return 0;
      const i = other * 5;
      const size = Math.hypot(varying[i], varying[i + 1], varying[i + 2]);
      const a = from === index ? length : size, b = to === index ? length : size;
      // A step between two flat facets is not curvature inside a triangle.
      if (owner[from] !== owner[to] && flat(from, a) && flat(to, b)) return 0;
      const x = from * 5, y = to * 5;
      for (let k = 0; k < 3; k++) change[k] = varying[y + k] / b - varying[x + k] / a;
      return Math.max(Math.abs(dot(change, right)), Math.abs(dot(change, up)), Math.abs(dot(change, forward)));
    }
    // Shades every pixel that has an owner, over what the frame already holds.
    const shadeOwned = () => {
    // Tags prevent reuse across holes and unshaded surfaces. Each pane
    // starts with new owners, so nothing here survives a shading pass.
    const vertical = new Float64Array(width), below = new Int32Array(width).fill(-1);
    let horizontal, beside;
    // Feed texture and lighting calculations from one pixel at a time.
    // Copy all four tangent components, including handedness, once for
    // both the normal map and a brushed finish.
    const tint = [0, 0, 0], tangent = [0, 0, 0, 0];
    let neighborX, neighborY, u, v, lod;
    const selectMap = (record, index, name, map, times) => {
      const slot = record.channelSlots?.[name];
      const buffer = slot === undefined ? varying : channelPixels[slot];
      const stride = slot === undefined ? 5 : 2;
      const at = index * stride + stride - 2;
      u = buffer[at];
      v = buffer[at + 1];
      tiling = mapRepeat(record.part, name);
      if (times) tiling = [times * (tiling?.[0] ?? 1), times * (tiling?.[1] ?? 1)];
      if (neighborX === undefined) lod = still;
      else {
        const x = neighborX * stride + stride - 2;
        const y = neighborY * stride + stride - 2;
        lod = texelSpread(map, buffer[x] - u, buffer[x + 1] - v, buffer[y] - u, buffer[y + 1] - v, record.filter?.taps);
      }
    };
    for (let index = 0; index < owner.length; index++) {
      if (owner[index] < 0) continue;
      const { style: record, normal: facet, back, relief } = records[owner[index]];
      const z = perspective ? 1 / nearest[index] : -nearest[index];
      const factor = perspective ? focal / z : focal;
      const across = (index % width + 0.5 - centerX) / factor;
      const along = (centerY - Math.floor(index / width) - 0.5) / factor;
      for (let axis = 0; axis < 3; axis++) point[axis] = eye[axis] + right[axis] * across + up[axis] * along + forward[axis] * z;
      let travel = z;
      if (perspective) {
        travel = Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]);
        for (let axis = 0; axis < 3; axis++) toEye[axis] = (eye[axis] - point[axis]) / travel;
      }
      // How (u, v) change to the neighbors in this pixel's 2 by 2 block, as a GPU measures it, for a smoothed image.
      neighborX = neighborY = undefined;
      if (record.soft) {
        const column = index % width;
        neighborX = column & 1 ? index - 1 : index + 1;
        neighborY = (height - 1 - (index - column) / width) & 1 ? index + width : index - width;
        if (!(column & 1 || column + 1 < width) || neighborY < 0 || neighborY >= owner.length ||
            owner[neighborX] !== owner[index] || owner[neighborY] !== owner[index]) neighborX = undefined;
      }
      let albedo = record.albedo;
      if (record.painted) {
        for (let c = 0; c < 3; c++) tint[c] = albedo[c] * paintPixels[index * 3 + c];
        albedo = tint;
      }
      if (record.texture) {
        selectMap(record, index, 'texture', record.texture);
        readTexel(texel, record.texture, record.pixels, u, v, record.soft, lod, true, record.filter?.linear);
        for (let c = 0; c < 3; c++) tint[c] = albedo[c] * (record.soft ? toLinear(texel[c]) : linear[texel[c]]);
        albedo = tint;
      }
      const length = Math.hypot(varying[index * 5], varying[index * 5 + 1], varying[index * 5 + 2]);
      const normal = [varying[index * 5] / length, varying[index * 5 + 1] / length, varying[index * 5 + 2] / length];
      if (back) flipNormal(normal);
      let { surface, glow } = record;
      if (record.field) {
        const sample = record.field(varying[index * 5 + 3], varying[index * 5 + 4], scene.fieldTime, point, normal, dot(normal, toEye));
        albedo = albedo.map((value, i) => value * sample.color[i]);
        surface = { ...surface, metallic: sample.metallic ?? surface.metallic, roughness: sample.roughness ?? surface.roughness };
        glow = sample.emission ?? glow;
      }
      // The film of varnish follows the original surface, independent of the paint's normal map.
      const coatNormal = (lit.water || record.surface?.clearcoat) && relief ? normal.slice() : normal;
      if (record.hasBasis) {
        for (let k = 0; k < 4; k++) tangent[k] = basis[index * 4 + k];
      }
      if (relief) {
        selectMap(record, index, 'normalMap', relief.map, relief.repeat);
        if (back) flipNormal(normal);
        bend(normal, relief, u, v, lod, record.part.tangents && tangent);
        if (back) flipNormal(normal);
      }
      // A face turned from the sun whose smoothed normal still catches it lies where the lit side ends: the smoothing
      // dims it there, and its own shadow would only cut that into facets.
      const edgeOn = dot(facet, lit.toSun);
      // Within about 12 degrees of edge-on no allowance is enough, so shadows fade out over that last stretch.
      let sunlit = shadow && (dot(normal, lit.toSun) > 0 || dot(coatNormal, lit.toSun) > 0) && edgeOn > 0 ? 1 - lit.shadows * Math.min(1, edgeOn * 5) * (1 - shadow.lit(point, facet, record.opacity < 1 || Boolean(record.surface?.glass))) : 1;
      // Under water to see into, the surface gathers the sun's light into bright lines and spreads it between them.
      if (lens?.size && point[1] < mirrorLevel) sunlit *= lensLight(lens, point, mirrorLevel - point[1], lit.toSun);
      // A surface that curves within a pixel is treated as rougher, which steadies small highlights (as Three.js does).
      let curve = 0;
      if (record.surface) {
        const column = index % width;
        if (!(column & 1)) {
          beside = index + 1;
          horizontal = curvature(index, beside, index, length);
          curve = horizontal;
        } else if (beside === index) curve = horizontal;
        if ((height - 1 - (index - column) / width) & 1) {
          below[column] = index + width;
          vertical[column] = curvature(index + width, index, index, length);
          curve = Math.max(curve, vertical[column]);
        } else if (below[column] === index) curve = Math.max(curve, vertical[column]);
      }
      // glTF's layout: green scales roughness, blue scales metallic, and a glow map's color scales the glow.
      if (record.surfaceMap) {
        selectMap(record, index, 'surfaceMap', record.surfaceMap);
        readTexel(texel, record.surfaceMap, record.surfacePixels, u, v, record.soft, lod);
        surface = { ...surface, roughness: surface.roughness * texel[1] / 255, metallic: surface.metallic * texel[2] / 255 };
      }
      if (record.glowMap) {
        selectMap(record, index, 'glowMap', record.glowMap);
        readTexel(texel, record.glowMap, record.glowPixels, u, v, record.soft, lod, true, record.filter?.linear);
        glow = glow.map((value, channel) => value * toLinear(texel[channel]));
      }
      // A shade map's red says how much of the sky a point sees; it dims sky light only, as glTF's occlusion does.
      let open = 1;
      if (record.shadeMap) {
        selectMap(record, index, 'shadeMap', record.shadeMap);
        readTexel(texel, record.shadeMap, record.shadePixels, u, v, record.soft, lod);
        open = texel[0] / 255;
      }
      shader.pane = record.opacity < 1 || Boolean(record.surface?.glass);
      shader.mirror = undefined;
      shader.water = undefined;
      if (record.mirror) {
        let lean = normal;
        const reach = (0.001 + 1 / (perspective ? Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]) : z)) * record.mirror.ripple;
        if (record.mirror.drift) {
          // Three.js's Water: four reads of one normal image, each at its own size and drift, make the fine surface,
          // and the mesh's own lean (its waves) is added to it. stage-gl.mjs does the same in drifted().
          const column = index % width;
          const beside = column & 1 ? index - 1 : index + 1;
          const under = (height - 1 - (index - column) / width) & 1 ? index + width : index - width;
          const steps = [0, 0, 0, 0];
          if ((column & 1 || column + 1 < width) && under >= 0 && under < owner.length && owner[beside] >= 0 && owner[under] >= 0
            && records[owner[beside]].part === record.part && records[owner[under]].part === record.part) {
            for (const [slot, other] of [[0, beside], [2, under]]) {
              const depth = perspective ? 1 / nearest[other] : -nearest[other];
              const scale = perspective ? focal / depth : focal;
              const [dx, dy] = [(other % width + 0.5 - centerX) / scale, (centerY - Math.floor(other / width) - 0.5) / scale];
              steps[slot] = eye[0] + right[0] * dx + up[0] * dy + forward[0] * depth - point[0];
              steps[slot + 1] = eye[2] + right[2] * dx + up[2] * dy + forward[2] * depth - point[2];
            }
          }
          const time = (scene.objects.find(object => object.drift !== undefined)?.drift ?? 0) * record.mirror.drift.speed;
          const sum = [0, 0, 0];
          const kept = tiling;
          tiling = [1, 1];
          const map = record.part.normalMap;
          const pixels = texturePixels(map);
          for (const [su, sv, du, dv] of [[103, 103, time / 17, time / 29], [107, 107, time / 19, -time / 31], [8907, 9803, time / 101, time / 97], [1091, 1027, -time / 109, time / 113]]) {
            // Three.js holds an image's first row at the bottom, so the image is read turned over.
            readTexel(texel, map, pixels, point[0] / su + du, -(point[2] / sv + dv), true, texelSpread(map, steps[0] / su, -steps[1] / sv, steps[2] / su, -steps[3] / sv));
            for (let channel = 0; channel < 3; channel++) sum[channel] += texel[channel] / 255;
          }
          tiling = kept;
          lean = [(sum[0] * 0.5 - 1) * 1.5 + normal[0], sum[2] * 0.5 - 1 + normal[1] - 1, (sum[1] * 0.5 - 1) * 1.5 + normal[2]];
          const size = Math.hypot(...lean);
          lean = lean.map(value => value / size);
          // Where the mirror's picture holds no surface, the sky along the mirrored line of sight shows.
          const ray = perspective ? [0, 1, 2].map(axis => (point[axis] - eye[axis]) / z + right[axis] * lean[0] * reach * width / focal - up[axis] * lean[2] * reach * height / focal) : [...forward];
          ray[1] = Math.abs(ray[1]);
          const long = Math.hypot(...ray);
          shader.water = { lean, ray: ray.map(value => value / long), glitter: rgba(record.mirror.drift.glitter).slice(0, 3).map(code => linear[code]) };
        }
        // The mirror's picture is read at this pixel, pushed aside by how far the surface leans, less with distance (as Three.js's Water does).
        // The picture is of a level mirror: where the surface stands over that level, the mirrored line of sight is followed back
        // to the level and the picture read where that place is seen, so a crest against a wall still shows the wall. Under the level
        // the picture holds nothing of what the line would meet first, so a trough reads it at its own pixel. stage-gl.mjs mirrors this.
        let [across, down] = [index % width + 0.5, Math.floor(index / width) + 0.5];
        const rise = record.mirror.planar ? 0 : point[1] - glass.position[1];
        if (rise > 1e-6) {
          const sight = perspective ? [0, 1, 2].map(axis => point[axis] - eye[axis]) : forward;
          const back = rise / Math.min(sight[1], -0.05 * Math.hypot(...sight));
          const delta = [point[0] + sight[0] * back - eye[0], glass.position[1] - eye[1], point[2] + sight[2] * back - eye[2]];
          const factor = perspective ? focal / Math.max(dot(forward, delta), near) : focal;
          [across, down] = [centerX + dot(right, delta) * factor, centerY - dot(up, delta) * factor];
        }
        const read = (share, lower = 0) => Math.max(0, Math.min(height - 1, Math.floor(down + lean[2] * reach * height * share) + lower)) * width
          + Math.max(0, Math.min(width - 1, Math.floor(across + lean[0] * reach * width * share)));
        let at = read(1);
        // Water close under a wall leans its read past the wall's top, where the picture holds only what stands far behind:
        // a read that finds nothing is pulled halfway back, then all the way, then one and two rows down past the wall's foot,
        // while something is mirrored there. Drifting water keeps Three.js's read.
        if (!record.mirror.planar && !record.mirror.drift && mirrored.cover[at] === 0) for (const [share, lower] of [[0.5, 0], [0, 0], [0, 1], [0, 2]]) {
          const nearer = read(share, lower);
          if (mirrored.cover[nearer] > 0) { at = nearer; break; }
        }
        // The material mixes unassociated radiance with the sky. Undo
        // coverage here so a translucent reflection is attenuated once.
        const coverage = record.mirror.planar ? mirrored.cover[at] : 1;
        const scale = coverage ? 1 / ((lit.exposure ?? 1) * coverage) : 0;
        shader.mirror = [mirrored.light[at * 3] * scale, mirrored.light[at * 3 + 1] * scale, mirrored.light[at * 3 + 2] * scale, mirrored.cover[at]];
      }
      // Water to see into: what lies under it shows where the water is seen squarely, and takes the place of that
      // much of the water's own color. The line of sight bends into the water by Snell's law (air to water, 3 to 4):
      // the picture's cover at this pixel tells how deep the floor lies straight ahead, the bent line is followed
      // down to that depth, and the picture is read where that place is seen. stage-gl.mjs mirrors this.
      let through;
      if (record.mirror?.clear && submerged) {
        let at = index;
        if (submerged.cover[index] > 0 && record.mirror.ripple >= 0) {
          const cosine = Math.max(0, dot(toEye, normal));
          const bend = 0.75 * cosine - Math.sqrt(1 - 0.5625 * (1 - cosine * cosine));
          const turned = [0, 1, 2].map(axis => -0.75 * toEye[axis] + bend * normal[axis]);
          const level = glass.position[1];
          const steep = record.mirror.clear * Math.max(Math.abs(toEye[1]), 0.05);
          // Where the place `deep` under the level on the bent line is seen in the picture.
          const seen = deep => {
            const reach = Math.max(0, point[1] - level + deep) / Math.max(-turned[1], 0.05);
            const delta = [0, 1, 2].map(axis => point[axis] + turned[axis] * reach - eye[axis]);
            const factor = perspective ? focal / Math.max(dot(forward, delta), near) : focal;
            return Math.max(0, Math.min(height - 1, Math.floor(centerY - dot(up, delta) * factor))) * width
              + Math.max(0, Math.min(width - 1, Math.floor(centerX + dot(right, delta) * factor)));
          };
          const deep = -Math.log(Math.max(submerged.cover[index], 1e-4)) * steep;
          let found = seen(deep);
          // Something far shallower there stands in front of that place: the line is followed to its depth instead.
          const shallow = -Math.log(Math.max(submerged.cover[found], 1e-4)) * steep;
          if (submerged.cover[found] > 0 && shallow < deep * 0.6) found = seen(shallow);
          if (submerged.cover[found] > 0) at = found;
        }
        const passed = 0.98 - 0.98 * (1 - Math.max(0, dot(toEye, normal))) ** 5;
        through = [submerged.light[at * 3] * passed, submerged.light[at * 3 + 1] * passed, submerged.light[at * 3 + 2] * passed];
        const kept = 1 - submerged.cover[at] * passed;
        albedo = albedo.map(value => value * kept);
      }
      const exposed = shader(albedo, normal, toEye, surface, glow, sunlit, z, curve, point, open, facet, coatNormal, travel, 1 / factor, right, up, index, width,
        surface?.anisotropy && tangent);
      if (through) for (let channel = 0; channel < 3; channel++) exposed[channel] += through[channel];
      const transmitted = surface?.glass && backdrop ? throughGlass(record, surface, albedo, normal, coatNormal) : undefined;
      let opacity = surface?.glass && capture ? shadowOpacity(record.part) : record.opacity;
      if (sight) {
        // The way through the water to this point, along the line of sight.
        const steep = perspective ? Math.abs(point[1] - eye[1]) / Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]) : Math.abs(forward[1]);
        const left = Math.exp(-Math.max(0, mirrorLevel - point[1]) / Math.max(steep, 0.05) / sight);
        opacity *= left;
      }
      if (glare) {
        shader.outputFog?.(exposed, z, true);
        if (transmitted) for (let c = 0; c < 3; c++) exposed[c] += transmitted[c];
        for (let channel = 0; channel < 3; channel++) glare[index * 3 + channel] = exposed[channel] * opacity + glare[index * 3 + channel] * (1 - opacity);
        cover[index] = opacity + cover[index] * (1 - opacity);
        continue;
      }
      // Without bloom a see-through surface mixes with the finished picture behind it, in display values.
      const color = shader.tone(exposed);
      shader.outputFog?.(color, z, false);
      if (transmitted) for (let c = 0; c < 3; c++) color[c] += transmitted[c];
      for (let channel = 0; channel < 3; channel++) {
        const value = Math.max(0, Math.min(255, srgb(color[channel])));
        out[index * 4 + channel] = Math.round(opacity === 1 ? value : value * opacity + out[index * 4 + channel] * (1 - opacity));
      }
      out[index * 4 + 3] = 255;
    }
    };
    shadeOwned();
    if (selection && !waiting.length && !clear) selection.read(owner, records, selectedStart, selectedEnd);
    if (!capture && waiting.length && records.some(record => record.style.surface?.glass)) {
      backdrop = (glare || out).slice();
      if (glare) for (let i = 0; i < cover.length; i++) {
        if (cover[i] === 0) for (let c = 0; c < 3; c++) backdrop[i * 3 + c] = linear[out[i * 4 + c]];
      }
    }
    // Objects with see-through parts follow, the farthest first. Of each, only the nearest such surface shows, and
    // it hides see-through surfaces of later objects behind it.
    for (const [, faces] of waiting) {
      owner.fill(-1);
      for (const [corners, record] of faces) for (let i = 1; i < corners.length - 1; i++) plot(corners[0], corners[i], corners[i + 1], record);
      shadeOwned();
    }
    if (capture) return { light: glare, cover };
    if (!glare) return;
    const spill = bloom(glare, width, height, lit.bloom.threshold);
    const added = [0, 0, 0];
    for (let index = 0; index < owner.length; index++) {
      for (let channel = 0; channel < 3; channel++) added[channel] = spill[index * 3 + channel] * lit.bloom.strength;
      // Where surfaces cover a pixel only in part, the background and the spill on it show through the rest.
      const share = cover[index];
      const bare = share < 1 && shader.tone(added);
      for (let channel = 0; channel < 3; channel++) added[channel] += share > 0 ? glare[index * 3 + channel] / share : 0;
      const color = shader.tone(added);
      if (bare) for (let channel = 0; channel < 3; channel++) color[channel] = color[channel] * share + (bare[channel] + linear[out[index * 4 + channel]]) * (1 - share);
      for (let channel = 0; channel < 3; channel++) out[index * 4 + channel] = Math.max(0, Math.min(255, Math.round(srgb(color[channel]))));
      out[index * 4 + 3] = 255;
    }
  }

  // Light above the threshold, spread over five halvings of the frame and averaged back at full size.
  // stage-gl.mjs mirrors every step.
  const bloomWeights = [1, 8, 28, 56, 70, 56, 28, 8, 1].map(value => value / 256);
  function bloom(light, width, height, threshold) {
    let level = new Float32Array(width * height * 3);
    for (let index = 0; index < width * height; index++) {
      const r = light[index * 3];
      const g = light[index * 3 + 1];
      const b = light[index * 3 + 2];
      const bright = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const keep = bright > threshold ? (bright - threshold) / bright : 0;
      level[index * 3] = r * keep;
      level[index * 3 + 1] = g * keep;
      level[index * 3 + 2] = b * keep;
    }
    const result = new Float32Array(width * height * 3);
    let [columns, rows] = [width, height];
    for (let step = 1; step <= 5; step++) {
      const [wide, tall] = [Math.ceil(columns / 2), Math.ceil(rows / 2)];
      const half = new Float32Array(wide * tall * 3);
      for (let y = 0; y < tall; y++) {
        const [upper, lower] = [y * 2 * columns, Math.min(rows - 1, y * 2 + 1) * columns];
        for (let x = 0; x < wide; x++) {
          const [left, next] = [x * 2 * 3, Math.min(columns - 1, x * 2 + 1) * 3];
          for (let channel = 0; channel < 3; channel++) {
            half[(y * wide + x) * 3 + channel] = (level[upper * 3 + left + channel] + level[upper * 3 + next + channel]
              + level[lower * 3 + left + channel] + level[lower * 3 + next + channel]) / 4;
          }
        }
      }
      const across = new Float32Array(half.length);
      const spread = new Float32Array(half.length);
      const [w0, w1, w2, w3, w4] = bloomWeights;
      // Nine weighted neighbours along a row, then along a column; a neighbour past an edge is the edge's.
      for (const [from, to, count, lines, stride, line] of [[half, across, wide, tall, 3, wide * 3], [across, spread, tall, wide, wide * 3, 3]]) {
        for (let other = 0; other < lines; other++) {
          for (let at = 0; at < count; at++) {
            const start = other * line;
            const read = tap => start + Math.min(count - 1, Math.max(0, at + tap)) * stride;
            const [a, b, c, d, e, f, g, h, i] = [read(-4), read(-3), read(-2), read(-1), read(0), read(1), read(2), read(3), read(4)];
            for (let channel = 0; channel < 3; channel++) {
              to[e + channel] = 0 + from[a + channel] * w0 + from[b + channel] * w1 + from[c + channel] * w2 + from[d + channel] * w3
                + from[e + channel] * w4 + from[f + channel] * w3 + from[g + channel] * w2 + from[h + channel] * w1 + from[i + channel] * w0;
            }
          }
        }
      }
      const size = 2 ** step;
      // Where each column of the frame reads this level: two cells and the share of the second.
      const reads = new Int32Array(width * 2);
      const shares = new Float64Array(width);
      for (let x = 0; x < width; x++) {
        const u = Math.max(0, Math.min(wide - 1, (x + 0.5) / size - 0.5));
        const column = Math.min(wide - 2, Math.floor(u));
        shares[x] = wide > 1 ? u - column : 0;
        reads[x * 2] = Math.max(0, column) * 3;
        reads[x * 2 + 1] = Math.min(wide - 1, Math.max(0, column) + 1) * 3;
      }
      for (let y = 0; y < height; y++) {
        const v = Math.max(0, Math.min(tall - 1, (y + 0.5) / size - 0.5));
        const row = Math.min(tall - 2, Math.floor(v));
        const down = tall > 1 ? v - row : 0;
        const top = Math.max(0, row) * wide * 3;
        const below = Math.min(tall - 1, Math.max(0, row) + 1) * wide * 3;
        for (let x = 0; x < width; x++) {
          const left = reads[x * 2];
          const next = reads[x * 2 + 1];
          const along = shares[x];
          for (let channel = 0; channel < 3; channel++) {
            const upper = spread[top + left + channel] * (1 - along) + spread[top + next + channel] * along;
            const lower = spread[below + left + channel] * (1 - along) + spread[below + next + channel] * along;
            result[(y * width + x) * 3 + channel] += (upper * (1 - down) + lower * down) / 5;
          }
        }
      }
      level = spread;
      [columns, rows] = [wide, tall];
    }
    return result;
  }

  // The square region, seen from the sun, that holds every object of a scene.
  const extents = new WeakMap();
  function shadowFrame(scene) {
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (const { mesh, position, scale, skinBox, actor } of scene.objects) {
      const skin = skinBox ?? (actor?.pose && skinBounds(actor.pose));
      if (!skin && !extents.has(mesh)) {
        let reach = 0;
        for (const part of mesh) for (const face of faces(part)) for (const corner of face.points) reach = Math.max(reach, Math.hypot(...corner));
        extents.set(mesh, reach);
      }
      const reach = (skin?.reach ?? extents.get(mesh)) * scale;
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis], position[axis] - reach);
        high[axis] = Math.max(high[axis], position[axis] + reach);
      }
    }
    const center = low.map((value, axis) => (value + high[axis]) / 2);
    const radius = Math.max(1e-3, Math.hypot(...high.map((value, axis) => value - low[axis])) / 2);
    const toSun = scene.light.toSun;
    const side = cross(Math.abs(toSun[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0], toSun);
    const scale = Math.hypot(...side);
    const right = side.map(value => value / scale);
    const up = cross(toSun, right);
    const { size = 2048, levels = 3 } = scene.light.shadowMaps ?? {};
    // A scene much wider than what the camera looks at gets a second, finer map around the view's target, as wide
    // as the eye is far from it, rounded up to a power of two and placed on whole cells so that it does not
    // shimmer as the camera moves. Its depths run over the whole scene, since anything sunward may cast into it.
    // Where the scene is still at least twice as wide as four times that, a third map of four times the reach lies
    // around the second, so that what stands behind the camera's target is not left to the coarse whole.
    const { eye, target } = scene.view ?? {};
    let [focus, around] = [];
    if (eye && target) {
      const near = 2 ** Math.ceil(Math.log2(Math.max(1e-3, Math.hypot(...minus(target, eye)))));
      const deep = Math.abs(dot(center, toSun)) + radius;
      const about = reach => {
        const cell = reach * 2 / size;
        const [u, v] = [Math.round(dot(target, right) / cell) * cell, Math.round(dot(target, up) / cell) * cell];
        return { center: right.map((value, axis) => value * u + up[axis] * v), radius: reach, deep };
      };
      if (levels >= 2 && near * 4 <= radius) focus = about(near);
      if (levels >= 3 && near * 8 <= radius) around = about(near * 4);
    }
    return { center, radius, deep: radius, right, up, toSun, size, ...focus && { focus }, ...around && { around } };
  }

  // Lowers each cell of a square depth grid that a triangle covers to the triangle's depth there. Corners are
  // [column, row, depth], or [column, row, 1 / distance] with a reach, for depths stored as distance / reach.
  // With `marks`, each cell this triangle comes nearest in also takes `mark`.
  function nearest(depths, size, a, b, c, reach = 0, marks, mark) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-10) return;
    const x0 = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5));
    const x1 = Math.min(size - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5));
    const y1 = Math.min(size - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    if (x0 > x1 || y0 > y1) return;
    // Each corner's weight changes by a fixed step from one cell to the next.
    const [stepA, stepB] = [-(c[1] - b[1]) / area, -(a[1] - c[1]) / area];
    const [a2, b2, c2] = [a[2], b[2], c[2]];
    const stepC = -stepA - stepB;
    const growth = 1 + size * (Math.abs(stepA) + Math.abs(stepB));
    for (let y = y0; y <= y1; y++) {
      const startA = ((c[0] - b[0]) * (y + 0.5 - b[1]) - (c[1] - b[1]) * (0.5 - b[0])) / area;
      const startB = ((a[0] - c[0]) * (y + 0.5 - c[1]) - (a[1] - c[1]) * (0.5 - c[0])) / area;
      const row = y * size;
      let left = x0, right = x1;
      if (x1 - x0 >= 16) {
        // Long, thin projected triangles can span a whole cascade while
        // covering just one or two cells on each row. Clip the interval
        // against the three linear barycentric inequalities. Round out and
        // allow for cancellation in C. The original tests still decide
        // coverage, depth and ties for every candidate cell.
        const guard = 1e-9 + 32 * Number.EPSILON * (growth + Math.abs(startA) + Math.abs(startB));
        const startC = 1 - startA - startB;
        if (stepA > 0) left = Math.max(left, Math.floor((-guard - startA) / stepA));
        if (stepA < 0) right = Math.min(right, Math.ceil((-guard - startA) / stepA));
        if (stepB > 0) left = Math.max(left, Math.floor((-guard - startB) / stepB));
        if (stepB < 0) right = Math.min(right, Math.ceil((-guard - startB) / stepB));
        if (stepC > 0) left = Math.max(left, Math.floor((-guard - startC) / stepC));
        if (stepC < 0) right = Math.min(right, Math.ceil((-guard - startC) / stepC));
      }
      for (let x = left; x <= right; x++) {
        const wa = startA + stepA * x;
        const wb = startB + stepB * x;
        const wc = 1 - wa - wb;
        if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
        const along = wa * a2 + wb * b2 + wc * c2;
        const depth = reach ? Math.min(1, 1 / along / reach) : along;
        if (depth < depths[row + x]) {
          depths[row + x] = depth;
          if (marks) marks[row + x] = mark;
        }
      }
    }
  }

  // Depth of the nearest surface to the sun in each cell of the shadow frame, and of its finer maps where it has them.
  function shadowMaps(scene, frame, rasterize = nearest) {
    const { right, up, toSun, size } = frame;
    return [frame.focus, frame.around, frame].filter(Boolean).map(level => {
      const { center, radius, deep } = level;
      const participates = level !== frame && shadowFrustum(frame, level);
      const depths = new Float32Array(size * size).fill(1);
      const place = corner => {
        const offset = minus(corner, center);
        return [(dot(offset, right) / radius * 0.5 + 0.5) * size, (dot(offset, up) / radius * 0.5 + 0.5) * size, 0.5 - dot(offset, toSun) / deep * 0.5];
      };
      let veil;
      for (const object of scene.objects) {
        if (participates && !participates(object)) continue;
        const sine = Math.sin(object.yaw * Math.PI / 180);
        const cosine = Math.cos(object.yaw * Math.PI / 180);
        for (const part of object.mesh) for (const face of part.noShadow ? [] : faces(part)) {
          const corners = face.points.map(([x, y, z]) => place([
            (x * cosine + z * sine) * object.scale + object.position[0], y * object.scale + object.position[1],
            (z * cosine - x * sine) * object.scale + object.position[2]]));
          // A see-through part goes to the veil: the nearest such part in each cell, and the share of light it lets by.
          if (pane(part) && !veil) veil = { depths: new Float32Array(size * size).fill(Infinity), passes: new Float32Array(size * size).fill(1) };
          for (let i = 1; i < corners.length - 1; i++) {
            if (pane(part)) rasterize(veil.depths, size, corners[0], corners[i], corners[i + 1], 0, veil.passes, 1 - shadowOpacity(part));
            else rasterize(depths, size, corners[0], corners[i], corners[i + 1]);
          }
        }
      }
      // One cell's width, as a share of the depth range.
      return { depths, veil, place, offset: radius / size * 0.5, slack: radius / deep / size };
    });
  }

  function shadowMap(scene, frame) {
    const { toSun, size } = frame;
    const maps = shadowMaps(scene, frame);
    // The share of nine neighbouring cells that see the sun from a point, moved off its surface to avoid
    // self-shadowing. The finest map that has all nine cells answers; the whole frame answers elsewhere.
    function lit(point, normal, pane, volume = false) {
      // A surface the sun grazes changes depth quickly from one cell to the next, so its allowance grows with its
      // slope to the sun (up to 10 to 1): without it such a surface shades itself in stripes.
      const facing = Math.abs(dot(normal, toSun));
      const steep = Math.min(10, Math.sqrt(1 - Math.min(1, facing * facing)) / Math.max(facing, 1e-6));
      for (const [index, { depths, veil, place, offset, slack: level }] of maps.entries()) {
        // The slope check below keeps neighboring faces from shadowing
        // one another. A quarter-cell lift preserves thin contact shadows
        // and samples the veil at the same place. Air needs no lift.
        const slack = volume ? 0 : level * (1 + 1.5 * steep);
        const bias = volume ? 0 : offset;
        const [x, y, depth] = place([point[0] + normal[0] * bias, point[1] + normal[1] * bias, point[2] + normal[2] * bias]);
        const [column, row] = [Math.floor(x), Math.floor(y)];
        if (index < maps.length - 1 && !(column >= 1 && row >= 1 && column < size - 1 && row < size - 1)) continue;
        const stored = (u, v) => depths[(v < 0 ? 0 : v >= size ? size - 1 : v) * size + (u < 0 ? 0 : u >= size ? size - 1 : u)];
        let open = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const [u, v] = [column + dx, row + dy];
            if (u < 0 || v < 0 || u >= size || v >= size || depth - slack <= depths[v * size + u]) {
              open++;
              continue;
            }
            // A sample in open air has no surface whose slope needs correction.
            if (volume) continue;
            // As for a spot's shadows: a cell in front by no more than a flat surface changes between its centre and
            // the point is that same surface, so where two faces meet neither darkens the other. Depth runs evenly
            // across a flat surface as the sun sees it.
            const here = depths[v * size + u];
            const [left, right, down, up] = [stored(u - 1, v), stored(u + 1, v), stored(u, v - 1), stored(u, v + 1)];
            const across = Math.max(Math.min(Math.abs(left - here), Math.abs(stored(u - 2, v) - left)), Math.min(Math.abs(right - here), Math.abs(stored(u + 2, v) - right)));
            const upward = Math.max(Math.min(Math.abs(down - here), Math.abs(stored(u, v - 2) - down)), Math.min(Math.abs(up - here), Math.abs(stored(u, v + 2) - up)));
            if (depth - slack - (Math.abs(dx) + 0.5) * across - (Math.abs(dy) + 0.5) * upward <= here) open++;
          }
        }
        // A see-through surface takes solid shadows only: its own veil would mark it.
        if (!veil || !open || pane) return open / 9;
        // Light that reaches the point through see-through parts keeps the share the nearest one lets by, cell by cell.
        let through = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const [u, v] = [column + dx, row + dy];
            through += u < 0 || v < 0 || u >= size || v >= size || depth - (volume ? 0 : 2 * level) <= veil.depths[v * size + u] ? 1 : veil.passes[v * size + u];
          }
        }
        return open / 9 * through / 9;
      }
    }
    return { ...frame, depths: maps.at(-1).depths, lit };
  }

  // The view from a spot down its aim, as wide as its cone, that its shadows are measured in.
  function spotFrame(lamp) {
    const side = cross(Math.abs(lamp.toward[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0], lamp.toward);
    const scale = Math.hypot(...side);
    const right = side.map(value => value / scale);
    return { at: lamp.at, toward: lamp.toward, right, up: cross(lamp.toward, right), spread: Math.tan(lamp.angle * Math.PI / 180), reach: lamp.reach,
      near: lamp.reach / 1000, size: 1024 };
  }

  // The views a lamp's shadows are measured in: a spot's one, or six for a lamp that shines all round, one down each
  // axis and a little wider than a quarter turn so that the cells read beside a point stay inside its view.
  const lampAxes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  function lampFrames(lamp) {
    return lamp.toward ? [spotFrame(lamp)] : lampAxes.map(toward => ({ ...spotFrame({ ...lamp, toward, angle: 45 }), spread: 1.02 }));
  }
  // Which of a lamp's six views a direction from it falls in.
  function lampFace(x, y, z) {
    const [ax, ay, az] = [Math.abs(x), Math.abs(y), Math.abs(z)];
    return ax >= ay && ax >= az ? x > 0 ? 0 : 1 : ay >= az ? y > 0 ? 2 : 3 : z > 0 ? 4 : 5;
  }
  function lampShadowMap(scene, lamp) {
    if (lamp.toward) return spotShadowMap(scene, spotFrame(lamp));
    const faces = lampFrames(lamp).map(frame => spotShadowMap(scene, frame));
    return { lit: (point, normal, pane, volume) => faces[lampFace(point[0] - lamp.at[0], point[1] - lamp.at[1], point[2] - lamp.at[2])].lit(point, normal, pane, volume) };
  }

  // Distance along a spot's aim to the nearest surface in each cell of its view, as a share of its reach.
  function spotShadowMap(scene, frame) {
    const { at, toward, right, up, spread, reach, near, size } = frame;
    const depths = new Float32Array(size * size).fill(1);
    const seen = corner => {
      const offset = minus(corner, at);
      return [dot(offset, right), dot(offset, up), dot(offset, toward)];
    };
    const cell = ([x, y, along]) => [(x / (along * spread) * 0.5 + 0.5) * size, (y / (along * spread) * 0.5 + 0.5) * size, 1 / along];
    const edge = (start, end, x, y) => (end[0] - start[0]) * (y - start[1]) - (end[1] - start[1]) * (x - start[0]);
    let veil;
    const participates = shadowFrustum(frame);
    for (const object of scene.objects) {
      if (!participates(object)) continue;
      const sine = Math.sin(object.yaw * Math.PI / 180);
      const cosine = Math.cos(object.yaw * Math.PI / 180);
      for (const part of object.mesh) for (const face of part.noShadow ? [] : faces(part)) {
        if (pane(part) && !veil) veil = { depths: new Float32Array(size * size).fill(1), passes: new Float32Array(size * size).fill(1) };
        const points = face.points.map(([x, y, z]) => seen([
          (x * cosine + z * sine) * object.scale + object.position[0], y * object.scale + object.position[1],
          (z * cosine - x * sine) * object.scale + object.position[2]]));
        // Keeps the part of the face in front of the spot.
        const kept = [];
        for (let i = 0; i < points.length; i++) {
          const [from, to] = [points[i], points[(i + 1) % points.length]];
          if (from[2] >= near) kept.push(from);
          if ((from[2] >= near) !== (to[2] >= near)) {
            const share = (near - from[2]) / (to[2] - from[2]);
            kept.push([from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share, near]);
          }
        }
        const corners = kept.map(cell);
        for (let i = 1; i < corners.length - 1; i++) {
          const [a, b, c] = [corners[0], corners[i], corners[i + 1]];
          // 1 / distance is what runs evenly across the view.
          if (pane(part)) nearest(veil.depths, size, a, b, c, reach, veil.passes, 1 - shadowOpacity(part));
          else nearest(depths, size, a, b, c, reach);
        }
      }
    }
    // The share of nine neighbouring cells that see the spot from a point, moved off its surface by two cells' width there.
    // The share of light the nearest see-through part lets by to a point, over the same nine cells.
    function through(point, normal, volume) {
      const first = dot(minus(point, at), toward);
      if (first <= near) return 1;
      const offset = volume ? 0 : first * spread / size * 4;
      const [x, y, along] = seen([point[0] + normal[0] * offset, point[1] + normal[1] * offset, point[2] + normal[2] * offset]);
      if (along <= near) return 1;
      const [column, row] = [Math.floor((x / (along * spread) * 0.5 + 0.5) * size), Math.floor((y / (along * spread) * 0.5 + 0.5) * size)];
      const reference = along / reach * (volume ? 1 : 1 - 2 / size);
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [u, v] = [column + dx, row + dy];
          sum += u < 0 || v < 0 || u >= size || v >= size || reference <= veil.depths[v * size + u] ? 1 : veil.passes[v * size + u];
        }
      }
      return sum / 9;
    }
    function lit(point, normal, pane, volume = false) {
      const open = solid(point, normal, volume);
      return veil && open && !pane ? open * through(point, normal, volume) : open;
    }
    function solid(point, normal, volume) {
      const first = dot(minus(point, at), toward);
      if (first <= near) return 1;
      const offset = volume ? 0 : first * spread / size * 4;
      const [x, y, along] = seen([point[0] + normal[0] * offset, point[1] + normal[1] * offset, point[2] + normal[2] * offset]);
      if (along <= near) return 1;
      const [column, row] = [Math.floor((x / (along * spread) * 0.5 + 0.5) * size), Math.floor((y / (along * spread) * 0.5 + 0.5) * size)];
      const reference = along / reach * (volume ? 1 : 1 - 1 / size);
      // First each cell as stored: behind the point, in front of it, or in front by a twentieth of the distance or more.
      let [open, front, far] = [0, 0, 0];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [u, v] = [column + dx, row + dy];
          if (u < 0 || v < 0 || u >= size || v >= size || reference <= depths[v * size + u]) open++;
          else {
            front |= 1 << (dy + 1) * 3 + dx + 1;
            if (reference * 0.95 > depths[v * size + u]) far++;
          }
        }
      }
      // All nine that far in front are another object's: no join between faces stands so far in front of a point on
      // it, unless seen from the light at under 2 degrees.
      if (volume) return open / 9;
      if (!front) return 1;
      if (far === 9) return 0;
      // Depths are compared as 1 / depth, which changes by equal steps from cell to cell across a flat surface.
      const inverse = (u, v) => 1 / depths[(v < 0 ? 0 : v >= size ? size - 1 : v) * size + (u < 0 ? 0 : u >= size ? size - 1 : u)];
      const limit = 1 / reference;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!(front & 1 << (dy + 1) * 3 + dx + 1)) continue;
          const [u, v] = [column + dx, row + dy];
          const here = inverse(u, v);
          // A cell holds its surface's depth at the cell's centre; the point lies up to half a cell from the middle
          // cell's centre, and this cell is |dx|, |dy| cells on. A flat surface stored here differs from itself at the
          // point by no more than that many of its steps to the next cell, so that much in front is the same surface:
          // where a wall meets a floor, the floor's cells do not darken the wall. A step counts on a side only as far
          // as the step after it on that side agrees, so that the jump at an outline is not taken for a slope; where
          // two faces meet, the steeper side's step is the one that counts.
          const [left, right, down, up] = [inverse(u - 1, v), inverse(u + 1, v), inverse(u, v - 1), inverse(u, v + 1)];
          const across = Math.max(Math.min(Math.abs(left - here), Math.abs(inverse(u - 2, v) - left)), Math.min(Math.abs(right - here), Math.abs(inverse(u + 2, v) - right)));
          const upward = Math.max(Math.min(Math.abs(down - here), Math.abs(inverse(u, v - 2) - down)), Math.min(Math.abs(up - here), Math.abs(inverse(u, v + 2) - up)));
          if (limit >= here - (Math.abs(dx) + 0.5) * across - (Math.abs(dy) + 0.5) * upward) open++;
        }
      }
      return open / 9;
    }
    return { ...frame, depths, lit };
  }

  // Average linear radiance over the exact angular extent of each destination
  // cell. Row weights are spherical strip areas. Fractional overlaps preserve
  // bright sources in the last column and row of odd-sized HDR inputs.
  function skyReduce(from, width, height) {
    if (width === from.width && height === from.height) return from;
    function spans(n, count, lat) {
      const boundary = x => lat ? -Math.cos(Math.PI * x / n) : x;
      return Array.from({ length: count }, (_, i) => {
        const lo = i * n / count, hi = (i + 1) * n / count;
        const start = Math.floor(lo), total = boundary(hi) - boundary(lo);
        const weights = new Float64Array(Math.ceil(hi) - start);
        for (let j = 0; j < weights.length; j++) {
          const at = start + j;
          weights[j] = (boundary(Math.min(at + 1, hi)) - boundary(Math.max(at, lo))) / total;
        }
        return { start, weights };
      });
    }
    const xs = spans(from.width, width, false), ys = spans(from.height, height, true);
    const pixels = new Float32Array(width * height * 4).fill(1);
    for (let y = 0; y < height; y++) {
      const row = ys[y], vertical = row.weights;
      for (let x = 0; x < width; x++) {
        const column = xs[x], horizontal = column.weights;
        let r = 0, g = 0, b = 0;
        for (let j = 0; j < vertical.length; j++) {
          let at = ((row.start + j) * from.width + column.start) * 4;
          for (let i = 0; i < horizontal.length; i++, at += 4) {
            const weight = horizontal[i] * vertical[j];
            r += weight * from.pixels[at];
            g += weight * from.pixels[at + 1];
            b += weight * from.pixels[at + 2];
          }
        }
        const to = (y * width + x) * 4;
        pixels[to] = r;
        pixels[to + 1] = g;
        pixels[to + 2] = b;
      }
    }
    return { width, height, pixels };
  }

  // Split-sum image lighting. For view along the normal, cos²(half angle)
  // equals (1 + N·L) / 2. In a normalized GGX integral the remaining weight
  // is the projected lobe times the solid angle of the source texel. At
  // roughness one this becomes ordinary cosine-weighted diffuse irradiance.
  function skyIntegral(from, width, height, roughness) {
    const { width: across, height: down, pixels: source } = from;
    const pixels = new Float32Array(width * height * 4).fill(1);
    const alpha = roughness * roughness;
    const alpha2 = alpha * alpha;
    const reach = Math.min(Math.PI / 2, 9 * alpha);
    const edge = Math.cos(reach);
    // A source row covers a whole number of samples per output column.
    // Only their relative longitude enters the kernel. Compute it once per
    // latitude pair and advance the same window around the entire sphere.
    const step = across / width;
    const longitude = new Float64Array(across);
    const middle = across >> 1, shift = step % 2 ? 0 : 0.5;
    for (let i = 0; i < across; i++) longitude[i] = Math.cos((i - middle + shift) * tau / across);
    const weights = new Float64Array(across);
    const sums = new Float64Array(width * 3);
    for (let row = 0; row < height; row++) {
      sums.fill(0);
      let total = 0;
      const tilt = (row + 0.5) * Math.PI / height;
      const top = Math.max(0, Math.floor((tilt - reach) * down / Math.PI));
      const bottom = Math.min(down, Math.ceil((tilt + reach) * down / Math.PI));
      for (let r = top; r < bottom; r++) {
        const other = (r + 0.5) * Math.PI / down;
        const area = Math.sin(other);
        const near = Math.cos(tilt) * Math.cos(other);
        const far = Math.sin(tilt) * area;
        const bound = (edge - near) / far;
        if (bound >= 1) continue;
        const angle = bound <= -1 ? Math.PI : Math.acos(bound);
        const radius = angle * across / tau;
        const left = Math.max(-middle, Math.ceil(-radius - shift));
        const right = Math.min(across - middle - 1, Math.floor(radius - shift));
        const count = right - left + 1;
        if (count <= 0) continue;
        for (let i = 0; i < count; i++) {
          const cosine = Math.max(0, near + far * longitude[middle + left + i]);
          const d = 1 - cosine + alpha2 * (1 + cosine);
          total += weights[i] = cosine * area / (d * d);
        }
        const line = r * across * 4, end = line + across * 4;
        for (let x = 0; x < width; x++) {
          let at = line + (x * step + (step >> 1) + left) * 4;
          if (at < line) at += across * 4;
          let red = 0, green = 0, blue = 0;
          for (let i = 0; i < count; i++, at += 4) {
            if (at >= end) at = line;
            const w = weights[i];
            red += source[at] * w;
            green += source[at + 1] * w;
            blue += source[at + 2] * w;
          }
          sums[x * 3] += red;
          sums[x * 3 + 1] += green;
          sums[x * 3 + 2] += blue;
        }
      }
      for (let x = 0; x < width; x++) {
        const i = (row * width + x) * 4;
        pixels[i] = sums[3 * x] / total;
        pixels[i + 1] = sums[3 * x + 1] / total;
        pixels[i + 2] = sums[3 * x + 2] / total;
      }
    }
    return { width, height, pixels };
  }

  // The mirror stays at full resolution. Space the other roughnesses more
  // closely at the sharp end and share every filtered map with WebGL.
  const skyLevelCache = new WeakMap();
  function skyLevels(texture) {
    if (skyLevelCache.has(texture)) return skyLevelCache.get(texture);
    const { width, height } = texture;
    const pixels = texture.rgbe !== undefined ? skyLightPixels(texture) :
      Float32Array.from(texturePixels(texture), (code, at) => at % 4 === 3 ? 1 : lightOf[code]);
    const base = { width, height, pixels };
    const levels = [base];
    let last = 0;
    while (width >> (last + 1) >= 8 && height >> (last + 1) >= 4) last++;
    let grid = base;
    for (let level = 1; level <= last; level++) {
      const w = width >> level, h = height >> level;
      const roughness = 1 - Math.sqrt(1 - level / last);
      const across = w * Math.max(1, Math.floor(Math.min(64, width) / w));
      const down = Math.max(h, Math.min(32, height));
      grid = skyReduce(across <= grid.width && down <= grid.height ? grid : base, across, down);
      levels.push(skyIntegral(grid, w, h, roughness));
    }
    const byRoughness = Float32Array.from({ length: 17 }, (_, step) => {
      const roughness = step / 16;
      return last * roughness * (2 - roughness);
    });
    const glow = skyIntegral(skyReduce(base, 32, 16), 16, 8, 1);
    const result = { levels, byRoughness, glow };
    skyLevelCache.set(texture, result);
    return result;
  }

  function skyGlow(texture) {
    return skyLevels(texture).glow;
  }

  // How much of an even white sky a surface reflects in its shine, as [scale on the base reflectance, added amount],
  // on a 16 by 16 grid of roughness by cosine to the eye. Each cell integrates the same lobe direct() uses, so sky
  // and lamp light agree; an analytic fit used before this read up to a fifth low.
  let reflected = skyTable;
  function skyReflectance() {
    if (reflected) return reflected;
    const side = 16;
    const samples = 1024;
    reflected = new Float32Array(side * side * 2);
    // The second coordinate of each sample is the same for every cell.
    const around = new Float64Array(samples);
    for (let index = 0; index < samples; index++) {
      let v = 0;
      for (let bits = index, part = 0.5; bits; bits >>= 1, part /= 2) if (bits & 1) v += part;
      around[index] = Math.cos(2 * Math.PI * v);
    }
    for (let row = 0; row < side; row++) {
      const view = (row + 0.5) / side;
      const lean = Math.sqrt(1 - view * view);
      for (let column = 0; column < side; column++) {
        const alpha = ((column + 0.5) / side) ** 2;
        const alpha2 = alpha * alpha;
        let scale = 0;
        let added = 0;
        for (let index = 0; index < samples; index++) {
          const u = (index + 0.5) / samples;
          const peak = Math.sqrt((1 - u) / (1 + (alpha2 - 1) * u));
          const across = Math.sqrt(1 - peak * peak) * around[index];
          const turn = lean * across + view * peak;
          const cosine = 2 * turn * peak - view;
          if (cosine <= 0 || turn <= 0) continue;
          const visible = 0.5 / (cosine * Math.sqrt(alpha2 + (1 - alpha2) * view * view) + view * Math.sqrt(alpha2 + (1 - alpha2) * cosine * cosine));
          const weight = 4 * visible * turn * cosine / peak;
          const fresnel = (1 - turn) ** 5;
          scale += (1 - fresnel) * weight;
          added += fresnel * weight;
        }
        reflected[(row * side + column) * 2] = scale / samples;
        reflected[(row * side + column) * 2 + 1] = added / samples;
      }
    }
    return reflected;
  }
  // The table read between cells, as a linear-filtered texture reads it.
  function skyReflection(roughness, view, out) {
    const table = skyReflectance();
    const x = Math.min(15, Math.max(0, roughness * 16 - 0.5));
    const y = Math.min(15, Math.max(0, view * 16 - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = Math.min(15, x0 + 1), y1 = Math.min(15, y0 + 1);
    const fx = x - x0, fy = y - y0;
    for (let i = 0; i < 2; i++) {
      out[i] = (table[(y0 * 16 + x0) * 2 + i] * (1 - fx) + table[(y0 * 16 + x1) * 2 + i] * fx) * (1 - fy)
        + (table[(y1 * 16 + x0) * 2 + i] * (1 - fx) + table[(y1 * 16 + x1) * 2 + i] * fx) * fy;
    }
  }

  // Returns linear display color for a surface point under a scene's sun, sky, fog, exposure and tone curve.
  function surfaceShader(light, covers = [], tracing = false, clock, objects) {
    const sun = rgba(light.sun).slice(0, 3).map(code => linear[code] * light.sunStrength);
    const water = light.water && underwater.prepare(light, clock, linear, sun);
    const spheres = !tracing && light.spheres && sphereShadows.uniforms(light.spheres, objects);
    const panel = !tracing && light.panels?.length && panels.prepare(light.panels, linear,
      spheres && ((...args) => sphereShadows.panel(spheres, ...args)));
    const sky = rgba(light.sky).slice(0, 3).map(code => linear[code] * light.skyStrength);
    // With a ground color, sky light from below takes it: the share of sky is 1 straight up and 0 straight down.
    const ground = light.ground && rgba(light.ground).slice(0, 3).map(code => linear[code] * light.skyStrength);
    const skyFrom = (channel, share) => ground ? ground[channel] + (sky[channel] - ground[channel]) * share : sky[channel];
    // With a sky image, the sky's light from a direction is the image there: a full turn across, straight up at the
    // top row and straight down at the bottom. A shine reads a half-size copy `level` steps down (a blurrier sky),
    // at most three steps above the single texel; matte paint reads skyGlow(). stage-gl.mjs reads the same texels.
    const skyShine = light.image && skyLevels(light.image.texture);
    const image = skyShine?.levels;
    const shineLevel = roughness => {
      const at = Math.max(0, Math.min(1, roughness)) * 16;
      const step = Math.min(15, Math.floor(at));
      return skyShine.byRoughness[step] + (skyShine.byRoughness[step + 1] - skyShine.byRoughness[step]) * (at - step);
    };
    const glow = image && skyGlow(light.image.texture);
    const skyTexel = [0, 0, 0];
    const skyRead = (out, { width, height, pixels }, u, v) => {
      const [x, y] = [u * width - 0.5, v * height - 0.5];
      const [left, top] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - left, y - top];
      const x0 = (left % width + width) % width, x1 = (left + 1) % width;
      const y0 = Math.max(0, top) * width, y1 = Math.min(height - 1, top + 1) * width;
      for (let channel = 0; channel < 3; channel++) {
        out[channel] = (pixels[(y0 + x0) * 4 + channel] * (1 - fx) + pixels[(y0 + x1) * 4 + channel] * fx) * (1 - fy)
          + (pixels[(y1 + x0) * 4 + channel] * (1 - fx) + pixels[(y1 + x1) * 4 + channel] * fx) * fy;
      }
    };
    const skyAt = (out, x, y, z, level) => {
      // Straight up and straight down have no direction across; both renderers read the middle of the row.
      const u = Math.abs(x) + Math.abs(z) < 1e-6 ? 0.5 : Math.atan2(x, -z) / (2 * Math.PI) + 0.5;
      const v = Math.acos(Math.max(-1, Math.min(1, y))) / Math.PI;
      if (level < 0) {
        skyRead(out, glow, u, v);
        for (let channel = 0; channel < 3; channel++) out[channel] *= sky[channel] * light.image.strength;
        return out;
      }
      const below = Math.min(image.length - 1, Math.floor(level));
      skyRead(out, image[below], u, v);
      if (level > below && below + 1 < image.length) {
        skyRead(skyTexel, image[below + 1], u, v);
        for (let channel = 0; channel < 3; channel++) out[channel] += (skyTexel[channel] - out[channel]) * (level - below);
      }
      for (let channel = 0; channel < 3; channel++) out[channel] *= sky[channel] * light.image.strength;
      return out;
    };
    const [matteSky, shineSky] = [[0, 0, 0], [0, 0, 0]];
    // A broad microfacet lobe points nearer to the normal than an ideal
    // mirror. Use alpha squared as the weight, with alpha = roughness².
    const environment = (normal, toEye, roughness) => {
      const weight = roughness ** 4, mirror = 1 - weight;
      const along = 2 * dot(normal, toEye) * mirror + weight;
      const x = along * normal[0] - mirror * toEye[0];
      const y = along * normal[1] - mirror * toEye[1];
      const z = along * normal[2] - mirror * toEye[2];
      const inverse = 1 / Math.sqrt(x * x + y * y + z * z);
      skyAt(shineSky, x * inverse, y * inverse, z * inverse, shineLevel(roughness));
    };
    const outputFog = light.fog?.space === 'display';
    const srgbFog = light.fog?.space === 'srgb';
    const haze = light.fog && rgba(light.fog.color).slice(0, 3).map(code => srgbFog ? code : linear[code]);
    function fogAmount(depth) {
      const { start, end, density, falloff } = light.fog;
      if (density) return 1 - Math.exp(-((density * depth) ** 2));
      const t = Math.max(0, Math.min(1, (depth - start) / (end - start)));
      return falloff === 'smooth' ? t * t * (3 - 2 * t) : t;
    }
    const exposure = light.exposure ?? 1;
    const fit = value => (value * (value + 0.0245786) - 0.000090537) / (value * (0.983729 * value + 0.4329510) + 0.238081);
    // The tone curve for light that is already scaled by the exposure.
    function tone(color) {
      const r = color[0], g = color[1], b = color[2];
      if (light.tone === 'aces') {
        const x = fit((0.59719 * r + 0.35458 * g + 0.04823 * b) / 0.6);
        const y = fit((0.07600 * r + 0.90834 * g + 0.01566 * b) / 0.6);
        const z = fit((0.02840 * r + 0.13383 * g + 0.83777 * b) / 0.6);
        return [
          Math.max(0, Math.min(1, 1.60475 * x - 0.53108 * y - 0.07367 * z)), Math.max(0, Math.min(1, -0.10208 * x + 1.10813 * y - 0.00605 * z)),
          Math.max(0, Math.min(1, -0.00327 * x - 0.07276 * y + 1.07602 * z)),
        ];
      }
      if (light.tone === 'neutral') {
        const low = Math.min(r, g, b);
        const shift = low < 0.08 ? low - 6.25 * low * low : 0.04;
        const moved = [r - shift, g - shift, b - shift];
        const peak = Math.max(...moved);
        if (peak < 0.76) return moved;
        const reduced = 1 - 0.24 * 0.24 / (peak + 0.24 - 0.76);
        const gray = 1 - 1 / (0.15 * (peak - reduced) + 1);
        return moved.map(value => value * reduced / peak * (1 - gray) + reduced * gray);
      }
      return [r, g, b];
    }
    const lamps = (light.lamps ?? []).map((lamp, index) => ({
      ...lamp,
      cover: covers[index],
      light: rgba(lamp.color).slice(0, 3).map(code => linear[code] * lamp.strength),
      cone: lamp.toward && Math.cos(lamp.angle * Math.PI / 180),
      inner: lamp.toward && Math.cos(lamp.angle * (1 - lamp.soft) * Math.PI / 180),
    }));
    const toLamp = [0, 0, 0];
    const arriving = [0, 0, 0];
    // Light reaching a point from a lamp: inverse square, fading to nothing at its reach, inside a spot's cone.
    function lampLight(lamp, point, volume = false) {
      for (let axis = 0; axis < 3; axis++) toLamp[axis] = lamp.at[axis] - point[axis];
      const distance = Math.hypot(toLamp[0], toLamp[1], toLamp[2]);
      if (distance >= lamp.reach || distance < 1e-6) return 0;
      for (let axis = 0; axis < 3; axis++) toLamp[axis] /= distance;
      let share = Math.max(0, 1 - (distance / lamp.reach) ** 4) ** 2 / Math.max(distance * distance, 0.01);
      if (lamp.toward) {
        const step = Math.max(0, Math.min(1, (-dot(toLamp, lamp.toward) - lamp.cone) / Math.max(1e-6, lamp.inner - lamp.cone)));
        share *= step * step * (3 - 2 * step);
      }
      if (lamp.cover && share > 0) share *= 1 - lamp.shadows * (1 - lamp.cover.lit(point, volume ? toLamp : facet, !volume && shade.pane, volume));
      return share;
    }
    const scatter = light.mist && mist.prepare(light, linear, sun, lamps, lampLight, toLamp);
    const origin = scatter && [0, 0, 0], direction = scatter && [0, 0, 0];
    let facet;
    // What a shine shows: the sky, or where a mirror's picture has a surface, that surface's light.
    const reflected = (channel, sky) => shade.mirror ? sky + (shade.mirror[channel] - sky) * shade.mirror[3] : sky;
    function ggx(normal, half, size, roughness, cosine, view) {
      const alpha = roughness ** 2;
      const alpha2 = alpha * alpha;
      const peak = Math.max(0, dot(normal, half) / size);
      const spread = peak * peak * (alpha2 - 1) + 1;
      const visible = 0.5 / Math.max(1e-6, cosine * Math.sqrt(alpha2 + (1 - alpha2) * view * view) + view * Math.sqrt(alpha2 + (1 - alpha2) * cosine * cosine));
      return alpha2 / (spread * spread) * visible;
    }
    // Temporary directions and reflectances belong to this shader. Save
    // the sky coefficients as scalars before sampling the coat's lobe.
    const half = [0, 0, 0], base = [0, 0, 0], diffuse = [0, 0, 0], reflectance = [0, 0];
    const shade = (albedo, normal, toEye, surface, glow, sunlit, depth, curve, point, open = 1, flat = normal, coatNormal = normal, travel, pixel, right, up, index, width, tangent) => {
      facet = flat;
      const directSun = water ? water.sunlight(sun, point, pixel, coatNormal, toEye, right, up) : sun;
      const facing = Math.max(0, dot(normal, light.toSun)) * sunlit;
      if (spheres) open *= sphereShadows.sky(spheres, point, normal);
      let color;
      if (!surface) {
        const above = 0.5 + 0.5 * normal[1];
        if (image) skyAt(matteSky, normal[0], normal[1], normal[2], -1);
        color = albedo.map((value, channel) => value * ((image ? matteSky[channel] : skyFrom(channel, above)) * open + directSun[channel] * facing));
        if (panel) panel(color, point, normal, toEye, albedo);
        for (const lamp of lamps) {
          const share = lampLight(lamp, point) * Math.max(0, dot(normal, toLamp));
          if (share > 0) for (let channel = 0; channel < 3; channel++) color[channel] += albedo[channel] * lamp.light[channel] * share;
        }
      } else {
        const { metallic } = surface;
        const roughness = Math.min(1, Math.max(surface.roughness, 0.045) + curve);
        const view = Math.max(1e-4, dot(normal, toEye));
        const dielectric = surface.glass ? normalFresnel(surface.glass.ior) : 0.04;
        const matte = (1 - metallic) * (1 - (surface.glass?.amount ?? 0));
        for (let c = 0; c < 3; c++) base[c] = dielectric + (albedo[c] - dielectric) * metallic;
        skyReflection(roughness, view, reflectance);
        const gain = reflectance[0], lift = reflectance[1];
        // Shine from an even sky, counting light that bounces between facets more than once (Fdez-Agüera 2019),
        // worked for bare paint and for bare metal and blended. Paint below receives what bare paint does not reflect.
        const lost = 1 - gain - lift;
        const bounced = start => {
          const once = start * gain + lift;
          const mean = start + (1 - start) / 21;
          return once + once * mean / (1 - lost * mean) * lost;
        };
        const paint = bounced(dielectric);
        // Like KHR_materials_iridescence, evaluate the coating separately
        // for the dielectric and conductor. Reuse the view-angle response
        // for the rasterized highlights, and recover F0 for lookup tables.
        const film = surface.iridescence;
        let specularFilm, paintFilm, metalFilm, panelBase = base;
        if (film) {
          const bare = [dielectric, dielectric, dielectric];
          const lower = thinFilm.evaluate(bare, view, film);
          const upper = metallic ? thinFilm.evaluate(albedo, view, film) : lower;
          specularFilm = lower.map((p, c) => p + (upper[c] - p) * metallic);
          paintFilm = thinFilm.incident(lower, view, bare, film.amount);
          metalFilm = metallic ? thinFilm.incident(upper, view, albedo, film.amount) : paintFilm;
          panelBase = paintFilm.map((p, c) => p + (metalFilm[c] - p) * metallic);
        }
        // The matte share is lit from the side the surface faces. The shine shows the side the mirrored view
        // direction points to; a rougher surface turns from ground to sky over a wider band.
        const above = 0.5 + 0.5 * normal[1];
        const grain = surface.anisotropy && brushing.frame(normal, tangent, surface.anisotropy, roughness * roughness);
        const skyNormal = grain ? brushing.sky(grain, normal, toEye, roughness) : normal;
        const mirrored = 2 * dot(skyNormal, toEye) * skyNormal[1] - toEye[1];
        const shown = 0.5 + 0.5 * Math.max(-1, Math.min(1, mirrored / Math.max(roughness, 0.05)));
        if (image) {
          skyAt(matteSky, normal[0], normal[1], normal[2], -1);
          environment(skyNormal, toEye, roughness);
        }
        if (shade.water) {
          // Three.js's Water: a matte share lit by the glitter's light and the water's own color seen from above, and a
          // mirrored share with a tight glint of the sun, mixed by how squarely the fine surface is seen.
          const { lean, ray, glitter } = shade.water;
          if (image) skyAt(shineSky, ray[0], ray[1], ray[2], 0);
          const turn = 2 * dot(light.toSun, lean);
          const spark = Math.max(0, dot(toEye, [0, 1, 2].map(axis => turn * lean[axis] - light.toSun[axis]))) ** 100 * 2;
          const matte = Math.max(0, dot(light.toSun, lean)) * 0.5;
          const theta = Math.max(0, dot(toEye, lean));
          const mirrored = 0.02 + 0.98 * (1 - theta) ** 5;
          color = albedo.map((value, channel) => {
            const dull = glitter[channel] * matte * 0.3 + theta * value;
            return dull + (reflected(channel, image ? shineSky[channel] : sky[channel]) + glitter[channel] * spark - dull) * mirrored;
          });
        } else {
          color = [0, 0, 0];
          for (let channel = 0; channel < 3; channel++) {
            const value = albedo[channel];
            const clear = film ? bounced(paintFilm[channel]) : paint;
            const metal = bounced(film ? metalFilm[channel] : value);
            color[channel] = (value * matte * (1 - clear) * (image ? matteSky[channel] : skyFrom(channel, above))
              + (clear + (metal - clear) * metallic) * reflected(channel, image ? shineSky[channel] : skyFrom(channel, shown))) * open + glow[channel];
          }
        }
        // KHR_materials_clearcoat uses an independent dielectric GGX lobe with F0 = 4%.
        // The base loses the share reflected at the outer surface, including its emissive light.
        const coat = surface.clearcoat;
        let coatLight, coatRough, coatView;
        if (coat) {
          coatView = Math.max(1e-4, dot(coatNormal, toEye));
          coatRough = Math.min(1, Math.max(surface.clearcoatRoughness, 0.045) + curve);
          skyReflection(coatRough, coatView, reflectance);
          const scale = reflectance[0], offset = reflectance[1];
          const twice = 2 * dot(coatNormal, toEye);
          const y = twice * coatNormal[1] - toEye[1];
          const share = 0.5 + 0.5 * Math.max(-1, Math.min(1, y / Math.max(coatRough, 0.05)));
          if (image) environment(coatNormal, toEye, coatRough);
          coatLight = [0, 1, 2].map(channel => (0.04 * scale + offset) * (image ? shineSky[channel] : skyFrom(channel, share)) * open);
        }
        // Process the sun first, then each lamp in scene order. The same
        // scratch vector can hold the halfway direction for each light.
        for (let i = 0; i <= lamps.length; i++) {
          let from, radiance, reaching;
          if (i === 0) {
            if (!(facing > 0 || coat) || shade.water) continue;
            from = light.toSun;
            radiance = directSun;
            reaching = sunlit;
          } else {
            const lamp = lamps[i - 1];
            reaching = lampLight(lamp, point);
            if (!(reaching > 0)) continue;
            from = toLamp;
            radiance = lamp.light;
          }
          const cosine = dot(normal, from);
          const coatCosine = coat ? dot(coatNormal, from) : 0;
          if (cosine <= 0 && coatCosine <= 0) continue;
          for (let k = 0; k < 3; k++) half[k] = toEye[k] + from[k];
          const size = Math.hypot(half[0], half[1], half[2]);
          if (!size) continue;
          const turn = Math.max(0, dot(toEye, half) / size);
          const fresnel = 2 ** ((-5.55473 * turn - 6.98316) * turn);
          if (coatCosine > 0) {
            const spec = ggx(coatNormal, half, size, coatRough, coatCosine, coatView) * (0.04 + 0.96 * fresnel);
            for (let channel = 0; channel < 3; channel++) coatLight[channel] += spec * radiance[channel] * (reaching * coatCosine);
          }
          if (cosine <= 0) continue;
          const lobe = grain ? Math.PI * brushing.lobe(grain, normal, toEye, from, half.map(x => x / size), view, cosine)[0]
            : ggx(normal, half, size, roughness, cosine, view);
          const share = reaching * cosine;
          for (let channel = 0; channel < 3; channel++) {
            let shine = base[channel] + (1 - base[channel]) * fresnel;
            if (film) shine += (specularFilm[channel] - shine) * film.amount;
            // Light reflected at the surface does not reach the paint below, which under a part-metal surface loses only
            // what bare paint reflects (glTF's mix of the two); rough surfaces regain light lost between facets.
            const regain = 1 + base[channel] * (1 / (gain + lift) - 1);
            color[channel] += (albedo[channel] * matte * (0.96 - 0.96 * fresnel) + lobe * shine * regain) * radiance[channel] * share;
          }
        }
        if (panel) {
          for (let c = 0; c < 3; c++) diffuse[c] = albedo[c] * matte;
          panel(color, point, normal, toEye, diffuse, panelBase, roughness, grain);
          if (coat) panel(coatLight, point, coatNormal, toEye, undefined, [0.04, 0.04, 0.04], coatRough);
        }
        if (coat) {
          const edge = 2 ** ((-5.55473 * coatView - 6.98316) * coatView);
          const passed = 1 - coat * (0.04 + 0.96 * edge);
          for (let channel = 0; channel < 3; channel++) color[channel] = color[channel] * passed + coatLight[channel] * coat;
        }
      }
      if (water) water.sight(color, point, toEye, travel);
      if (scatter && !shade.capture) {
        for (let k = 0; k < 3; k++) {
          origin[k] = point[k] + toEye[k] * travel;
          direction[k] = -toEye[k];
        }
        scatter(color, origin, direction, travel, shade.shadow, undefined, index % width, Math.floor(index / width), shade.mistSample);
      }
      if (haze && !outputFog) {
        const amount = fogAmount(depth);
        color = srgbFog ? color.map((value, channel) => toLinear(srgb(value) * (1 - amount) + haze[channel] * amount))
          : color.map((value, channel) => value + (haze[channel] - value) * amount);
      }
      return [color[0] * exposure, color[1] * exposure, color[2] * exposure];
    };
    if (outputFog) shade.outputFog = (color, depth, raw) => {
      const share = fogAmount(depth);
      // A mirror or bloom pass writes exposed linear values, the final color pass writes sRGB.
      for (let c = 0; c < 3; c++) {
        if (raw) color[c] += (haze[c] - color[c]) * share;
        else color[c] = toLinear(srgb(color[c]) * (1 - share) + srgb(haze[c]) * share);
      }
    };
    shade.tone = tone;
    if (tracing) shade.rays = {
      sun, sky, ground, skyAt, image: image?.[0], backgroundLevel: light.image?.blur ? shineLevel(light.image.blur) : 0,
      lamps, lampLight, toLamp, haze, fogAmount, water, scatter,
    };
    if (scatter) shade.horizon = (out, background, eye, ray, x, y) => {
      if (light.image?.shown) {
        skyAt(out, ...ray, light.image.blur ? shineLevel(light.image.blur) : 0);
        const gain = (light.image.shownAt ?? light.image.strength) / light.image.strength;
        for (let c = 0; c < 3; c++) out[c] *= gain;
      } else for (let c = 0; c < 3; c++) out[c] = background[c];
      scatter(out, eye, ray, 50_000, shade.shadow, undefined, x, y, shade.mistSample);
      for (let c = 0; c < 3; c++) out[c] *= exposure;
    };
    // The displayed color of the sky image straight along a direction, for a scene that shows it behind everything.
    shade.backdrop = (out, x, y, z) => {
      skyAt(out, x, y, z, light.image.blur ? shineLevel(light.image.blur) : 0);
      const lift = exposure * (light.image.shownAt ?? light.image.strength) / light.image.strength;
      const shown = tone([out[0] * lift, out[1] * lift, out[2] * lift]);
      for (let channel = 0; channel < 3; channel++) out[channel] = Math.max(0, Math.min(255, Math.round(srgb(shown[channel]))));
      return out;
    };
    return shade;
  }

  function sampleMap(out, map, u, v, part, name) {
    tiling = mapRepeat(part, name);
    const color = name === 'texture' || name === 'glowMap';
    readTexel(out, map, texturePixels(map), u, v, part.soft, still, color, color && part.filter?.linear);
  }

  function rayTools(scene) {
    return {
      forScene: rayTools, fields, fieldTime: scene.fieldTime, faces, cameraBasis, shader: surfaceShader(scene.light, [], true, scene.fieldTime), emitted, bloom, linear, rgba, srgb, toLinear,
      sample: sampleMap,
      reliefFrame,
      relief(normal, frame, u, v, part, stored) {
        const times = frame.repeat;
        const repeat = mapRepeat(part, 'normalMap');
        tiling = times ? [times * (repeat?.[0] ?? 1), times * (repeat?.[1] ?? 1)] : repeat;
        bend(normal, frame, u, v, still, stored);
      },
    };
  }

  function draw(surface, scene, omitCaption = false, selection) {
    if (scene.kind === 'layered') {
      draw(surface, scene.base, omitCaption || Boolean(scene.timedSubtitle));
      for (const { scene: overlay, rectangle, opacity, mask } of scene.layers) {
        const { x, y, width, height } = layerBounds(rectangle, surface.width, surface.height);
        if (width <= 0 || height <= 0) continue;
        const layer = raster(width, height);
        draw(layer, overlay);
        surface.composite(layer, x, y, opacity, mask && maskCoverage(mask, width, height));
      }
    }
    else if (scene.kind === 'label') {
      const { text, y, scale } = labelText(scene, surface.width, surface.height);
      if (!drawShaped(surface, text, 'label', scene.typography, scene.color, scene.size)) {
        surface.text(text, surface.width / 2, y, scale, scene.color, 'center');
      }
    }
    else if (scene.kind === 'card') card(surface, scene);
    else if (scene.kind === 'shape') surface.fillShape(scene.mask, scene.fill);
    else if (scene.kind === 'showcase') showcase(surface, scene);
    else if (scene.kind === 'media') surface.picture(scene.picture);
    else if (scene.kind === 'scene3d') {
      if (scene.tracing) {
        if (!traceScene) throw new Error('Path tracing needs the film renderer.');
        traceScene(surface, scene, rayTools(scene));
      } else if (scene.view.lens) {
        const frame = exposure(surface.width, surface.height);
        const lighting = {};
        for (const view of apertureViews(scene.view, false, scene.light?.mist)) {
          drawScene3d(surface, { ...scene, view }, undefined, undefined, undefined, lighting);
          frame.add(surface.pixels);
        }
        frame.resolve(surface.pixels, scene);
      } else drawScene3d(surface, scene, undefined, undefined, undefined, { selection });
    }
    else if (scene.kind === 'grid') {
      const scale = Math.min(surface.width / scene.width, surface.height / scene.height);
      const left = (surface.width - scale * scene.width) / 2;
      const top = (surface.height - scale * scene.height) / 2;
      surface.rect(0, 0, surface.width, surface.height, '#211932');
      const spacing = Math.min(1, scale / 8);
      for (const [x, y, color] of scene.tiles) {
        surface.rect(left + x * scale + spacing, top + y * scale + spacing, scale - spacing * 2, scale - spacing * 2, color);
      }
    }
    else if (scene.kind !== 'transparent') {
      if (scene.game.view === 'top') top(surface, scene.game, scene.state);
      else chase(surface, scene.game, scene.state, scene.camera, scene.eventAge ?? Infinity);
    }
    if (scene.timedSubtitle) drawCaption(surface, scene.timedSubtitle.text, scene.timedSubtitle.typography);
    else if (scene.caption && !omitCaption) drawCaption(surface, scene.caption, scene.typography);
  }

  const requiresSoftwareRace = game => game.view !== 'top' && [game.mesh, game.arch].some(mesh => mesh.some(part => part.texture));
  return { fields, underwater, panels, thinFilm, mist, brushing, sphereShadows, emitted, sampleMap, toLinear, faces, needsUVs, primaryUVs, bounds, frustum, shadowFrustum, shadowRange, shadowTriangle: nearest, shadowMaps, raster, atlas, chaseCamera, ghostOutline, cameraBasis, mirrorPlane, reflectedView, mirrorKernel, apertureViews, depthProbe, shadowFrame, waterLens, lensCells, spotFrame, lampFrames, paneSpans, stageGeometry, compactSkin, skinBuffers, unlitMesh, drawBuffers, skinBoxes, stageInstances, stageSkins, targets, topMetrics, texturePixels, mipLevels, skyLevels,
    requiresSoftwareRace, skyReflectance, skyGlow, drawCaption, shapedCaption, draw, rayTools, layerBounds, measureSceneText, exposure, linear, srgb };
}
