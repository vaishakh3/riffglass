// PNG and GLB writing, free of Node modules so the browser playground writes the same files as the installed command.
// `Buffer` is Node's, or the few of its functions used here; `deflate` returns a zlib stream of its bytes.
export function createGlb({ Buffer, deflate, graphics, core, weights, rotationTracks, version, editableModel }) {
  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    return value;
  });
  const littleEndian = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

  function chunk(tag, data) {
    const result = Buffer.allocUnsafe(data.length + 12);
    result.writeUInt32BE(data.length, 0);
    result.write(tag, 4, 'ascii');
    data.copy(result, 8);
    let crc = 0xffffffff;
    for (let i = 4; i < result.length - 4; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ result[i]) & 255];
    result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4);
    return result;
  }

  function png({ width, height, pixels }) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = 6;
    const scanlines = Buffer.alloc((width * 4 + 1) * height);
    const source = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
    for (let y = 0; y < height; y++) source.copy(scanlines, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
      chunk('sRGB', Buffer.from([0])), chunk('IDAT', deflate(scanlines)), chunk('IEND', Buffer.alloc(0)),
    ]);
  }

  // Pack whole meshes. Interleaving float and integer positions would
  // split the shared vertex table and duplicate attributes across draws.
  function packLayout(mesh) {
    if (!mesh.length || !mesh.every(part => part.quantization)) return;
    return {
      tolerance: Math.min(...mesh.map(part => part.quantization.tolerance)),
      normalBits: Math.max(...mesh.map(part => part.quantization.normalBits)),
    };
  }

  // Compare against the ordinary float32 GLB. The decode scale is
  // isotropic, so the stored normal/tangent basis needs no extra rotation.
  function positionGrid(positions, groups, min, max, tolerance) {
    const center = min.map((v, axis) => (v + max[axis]) * 0.5);
    const extent = Math.max(...max.map((v, axis) => v - min[axis])) * 0.5;
    if (!extent || !Number.isFinite(extent)) return;
    const scale = [extent, extent, extent];
    const low = [32767, 32767, 32767], high = [-32767, -32767, -32767];
    const coordinates = new Int16Array(positions.length / 3 * 4);
    let worst = 0;
    for (let at = 0, to = 0; at < positions.length; at += 3, to += 4) {
      let error = 0;
      for (let c = 0; c < 3; c++) {
        const p = positions[at + c];
        const q = Math.max(-32767, Math.min(32767, Math.round((p - center[c]) / extent * 32767)));
        coordinates[to + c] = q;
        low[c] = Math.min(low[c], q);
        high[c] = Math.max(high[c], q);
        error += (p - (q / 32767 * extent + center[c])) ** 2;
      }
      if (error > tolerance * tolerance) return;
      worst = Math.max(worst, error);
    }
    if (!sameWinding(positions, coordinates, 4, groups)) return;
    return { center, scale, coordinates, low, high, error: Math.sqrt(worst) };
  }

  // A tolerance alone cannot protect small details in a large model.
  // Both packing and moving a pivot can introduce rounding.
  function sameWinding(positions, coordinates, stride, groups) {
    function area(values, step, a, b, c, out) {
      const x = values[b * step] - values[a * step], y = values[b * step + 1] - values[a * step + 1];
      const z = values[b * step + 2] - values[a * step + 2], u = values[c * step] - values[a * step];
      const v = values[c * step + 1] - values[a * step + 1], w = values[c * step + 2] - values[a * step + 2];
      out[0] = y * w - z * v;
      out[1] = z * u - x * w;
      out[2] = x * v - y * u;
    }
    const before = [0, 0, 0], after = [0, 0, 0];
    for (const { indices } of groups) for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      area(positions, 3, a, b, c, before);
      area(coordinates, stride, a, b, c, after);
      if (!(before[0] * after[0] + before[1] * after[1] + before[2] * after[2] > 0)) return false;
    }
    return true;
  }

  function quantize(data, settings) {
    // Keep the space used by inverse bind matrices and morph deltas.
    const grid = data.skin || data.shapes ? undefined :
      positionGrid(data.positions, data.groups, data.min, data.max, settings.tolerance);
    const uvBits = values => values && (values.every(x => x >= 0 && x <= 1) ? 16 : 32);
    data.quantization = {
      tolerance: settings.tolerance, positionBits: grid ? 16 : 32, maxPositionError: grid?.error ?? 0,
      normalBits: settings.normalBits,
      ...(data.tangents && { tangentBits: settings.normalBits }),
      ...(data.uvs && { uvBits: uvBits(data.uvs) }), ...(data.uvs1 && { uv1Bits: uvBits(data.uvs1) }),
      ...(data.skin && { weightBits: 16 }),
    };
    if (grid) data.grid = grid;
    return data;
  }

  function packedDirections(array, size, bits) {
    const ArrayType = bits === 8 ? Int8Array : Int16Array;
    const limit = bits === 8 ? 127 : 32767;
    const packed = new ArrayType(array.length / size * 4);
    for (let at = 0, to = 0; at < array.length; at += size, to += 4) {
      const length = Math.hypot(array[at], array[at + 1], array[at + 2]) || 1;
      for (let i = 0; i < 3; i++) packed[to + i] = Math.round(array[at + i] / length * limit);
      if (size === 4) packed[to + 3] = array[at + 3] < 0 ? -limit : limit;
    }
    return packed;
  }

  function packedWeights(values) {
    const packed = new Uint16Array(values.length);
    for (let at = 0; at < values.length; at += 4) {
      let peak = at, sum = 0;
      for (let i = at; i < at + 4; i++) {
        if (values[i] > values[peak]) peak = i;
        packed[i] = Math.round(values[i] * 65535);
        sum += packed[i];
      }
      // The four normalized weights must sum to exactly one.
      packed[peak] += 65535 - sum;
    }
    return packed;
  }

  function meshBuffers(mesh, { posed = false, keepShapes = !posed, keepSkin = !posed } = {}) {
    const groups = new Map();
    const vertices = new Map();
    const positions = [];
    const normals = [];
    const uvs = mesh.some(part => part.uvs1 || part.material?.anisotropy || part.texture || part.normalMap || part.surfaceMap || part.glowMap || part.shadeMap || part.uvs && !part.wrapped) ? [] : undefined;
    // Every primitive in a mesh shares the same attribute table. White
    // is neutral for parts that have a material tint only.
    const colors = mesh.some(part => part.colors) ? [] : undefined;
    const white = [65535, 65535, 65535];
    const uvs1 = mesh.some(part => part.uvs1) ? [] : undefined;
    const normalUvs = mesh.some(part => part.placements && part.normalMap && !part.tangents) ? [] : undefined;
    const defaultUv = [0, 0];
    const storedTangents = new Map();
    const skin = keepSkin ? mesh[0]?.skin : undefined;
    const joints = skin && [];
    const weighting = skin && [];
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    // A glTF direction target carries the raw delta. It can be non-unit
    // even when both the original and resulting directions have unit length.
    const shapes = !keepShapes ? [] : [...new Set(mesh.flatMap(part => part.shapes?.map(shape => shape.name) ?? []))]
      .map(name => ({ name, positions: [], normals: [],
        ...(mesh.some(part => part.shapes?.some(s => s.name === name && s.tangentDeltas)) && { tangents: [] }) }));
    for (const part of mesh) {
      const turned = shapes.map(({ name }) => {
        const source = part.shapes?.find(shape => shape.name === name);
        if (!source) return;
        if (source.normalDeltas) return source;
        const { moves, tangentDeltas } = source;
        const { sides: _, polygons, shapes: __, ...rest } = part;
        const moved = polygons.map((polygon, face) => polygon.map((point, corner) => point.map((value, axis) => value + moves[face][corner][axis])));
        return { moves, tangentDeltas, faces: graphics.faces({ ...rest, polygons: moved }) };
      });
      const base = part.key ? `${part.key}:${part.color}` : part.color;
      const surface = part.material ? `${base}:${part.material.metallic}:${part.material.roughness}:${part.material.emissive}` : base;
      const mapped = part.texture ? `${surface}:${part.texture.id}` : part.uvs && !part.wrapped ? `${surface}:unwrapped` : surface;
      const group = (part.normalMap ? `${mapped}:normal:${part.normalMap.id}:${part.normalScale}:${part.normalRepeat ?? 1}` : mapped)
        + (part.doubleSided ? ':doubleSided' : '')
        + (part.tangents ? ':tangents' : '')
        + (part.filter ? `:filter:${part.filter.taps}:${part.filter.linear}` : '')
        + (part.uvs1 ? ':secondary' : '')
        + (part.placements ? `:coordinates:${JSON.stringify(part.placements)}` : '')
        + (part.material?.emissiveStrength !== undefined ? `:emission:${part.material.emissiveStrength}` : '')
        + (part.material?.glass ? `:glass:${JSON.stringify(part.material.glass)}` : '')
        + (part.material?.anisotropy ? `:brushed:${JSON.stringify(part.material.anisotropy)}` : '')
        + (part.material?.iridescence ? `:film:${JSON.stringify(part.material.iridescence)}` : '')
        + (part.material?.clearcoat ? `:coat:${part.material.clearcoat}:${part.material.clearcoatRoughness}` : '')
        + (part.surfaceMap ? `:surface:${part.surfaceMap.id}` : '') + (part.glowMap ? `:glow:${part.glowMap.id}` : '') + (part.shadeMap ? `:shade:${part.shadeMap.id}` : '') + (part.soft ? ':soft' : '') + (part.repeat ? `:repeat:${part.repeat}` : '') + (part.opacity ? `:opacity:${part.opacity}` : '');
      if (!groups.has(group)) groups.set(group, {
        ...(part.doubleSided && { doubleSided: true }), ...(part.filter && { filter: part.filter }),
        ...(part.uvs1 && { secondary: true }), ...(part.placements && { placements: part.placements }),
        color: part.color, ...((part.tangents || part.material?.anisotropy) && { storedBasis: true }), ...(part.key && { key: part.key }), ...(part.texture && { texture: part.texture }),
        ...(part.normalMap && { normalMap: part.normalMap, normalScale: part.normalScale, normalRepeat: part.normalRepeat }),
        ...(part.surfaceMap && { surfaceMap: part.surfaceMap }), ...(part.glowMap && { glowMap: part.glowMap }), ...(part.shadeMap && { shadeMap: part.shadeMap }), ...(part.soft && { soft: true }), ...(part.repeat && { repeat: true }),
        ...(part.material && { material: part.material }), ...(part.opacity && { opacity: part.opacity }), ...(part.uvs && !part.wrapped && { unwrapped: true }), indices: [],
      });
      const { indices } = groups.get(group);
      for (const [at, face] of graphics.faces(part).entries()) {
        const vertex = (index, mirrored) => {
          const point = face.points[index];
          const rgb = colors && (part.colors?.[at][index].map(v => Math.round(v * 65535)) ?? white);
          const normal = (face.normals?.[index] ?? face.normal).map(Math.fround);
          for (let axis = 0; axis < 3; axis++) {
            min[axis] = Math.min(min[axis], point[axis]);
            max[axis] = Math.max(max[axis], point[axis]);
          }
          const position = point.map(Math.fround);
          const flat = part.uvs?.[at]?.[index] ?? face.primary?.[index] ?? face.uvs?.[index] ?? defaultUv;
          // repeatTextures() is written into the coordinates, which then run past 1; the sampler repeats the image.
          const uv = part.repeat ? [flat[0] * part.repeat[0], flat[1] * part.repeat[1]] : flat;
          const uv1 = part.uvs1?.[at][index] ?? defaultUv;
          // Generate a missing tangent using the actual normal coordinates.
          // Keep the untransformed coordinates in their glTF accessors.
          const detail = face.channels?.normalMap?.[index] ?? uv;
          const tangent = face.tangents?.[index];
          const bound = skin && part.bind?.[at][index];
          const shifts = turned.map((shape, slot) => {
            const tangent = shapes[slot].tangents && (shape?.tangentDeltas?.[at][index] ?? [0, 0, 0]);
            if (!shape) return [[0, 0, 0], [0, 0, 0], tangent];
            let turn = shape.normalDeltas?.[at][index];
            if (!turn) {
              const after = shape.faces[at].normals?.[index] ?? shape.faces[at].normal;
              turn = after.map((value, axis) => Number.isFinite(value) ? Math.fround(value) - normal[axis] : 0);
            }
            return [shape.moves[at][index].map(Math.fround), turn, tangent];
          });
          const key = position.join(',') + '/' + normal.join(',') + (uvs ? '/' + uv.map(Math.fround).join(',') : '') + (bound ? '/' + bound.join(',') : '')
            + (rgb ? '/' + rgb.join(',') : '')
            + (uvs1 ? '/' + uv1.map(Math.fround).join(',') : '')
            + (normalUvs ? '/' + detail.map(Math.fround).join(',') : '')
            + (tangent ? '/' + tangent.map(Math.fround).join(',') : mirrored ? '/mirrored' : '')
            + (shifts.length ? '/' + shifts.join(',') : '');
          if (!vertices.has(key)) {
            vertices.set(key, positions.length / 3);
            if (tangent) storedTangents.set(positions.length / 3, tangent);
            positions.push(...position);
            normals.push(...normal);
            if (colors) colors.push(...rgb, 65535);
            uvs?.push(...uv);
            uvs1?.push(...uv1);
            normalUvs?.push(...detail);
            for (const [slot, [move, turn, along]] of shifts.entries()) {
              shapes[slot].positions.push(...move);
              shapes[slot].normals.push(...turn);
              if (along) shapes[slot].tangents.push(...along);
            }
            if (skin) {
              const pairs = bound ?? weights(skin.joints, point, skin.blend);
              for (let slot = 0; slot < 4; slot++) {
                joints.push(pairs[slot]?.[0] ?? 0);
                weighting.push(pairs[slot]?.[1] ?? 0);
              }
            }
          }
          return vertices.get(key);
        };
        // A UV fold may reuse the same positions, normals and UVs on its edge.
        // Split the two orientations before averaging generated tangents.
        const layout = part.normalMap && !face.tangents && (face.channels?.normalMap ?? face.uvs);
        const polygon = [];
        let reverse;
        for (let index = 1; index + 1 < face.points.length; index++) {
          let mirrored = false;
          if (layout) {
            const [u, v] = layout[0], [s, t] = layout[index], [x, y] = layout[index + 1];
            mirrored = (s - u) * (y - v) > (t - v) * (x - u);
          }
          const corners = mirrored ? (reverse ??= []) : polygon;
          indices.push(corners[0] ??= vertex(0, mirrored), corners[index] ??= vertex(index, mirrored),
            corners[index + 1] ??= vertex(index + 1, mirrored));
        }
      }
    }
    const Index = vertices.size <= 65535 ? Uint16Array : Uint32Array;
    const tangents = (storedTangents.size || [...groups.values()].some(group => group.normalMap)) &&
      vertexTangents(positions, normals, normalUvs ?? uvs, [...groups.values()], storedTangents);
    const data = {
      ...(tangents && { tangents }),
      positions: Float32Array.from(positions),
      normals: Float32Array.from(normals),
      ...(colors && { colors: Uint16Array.from(colors) }),
      ...(uvs && { uvs: Float32Array.from(uvs) }),
      ...(uvs1 && { uvs1: Float32Array.from(uvs1) }),
      ...(shapes.length && { shapes: shapes.map(shape => ({
        name: shape.name, positions: Float32Array.from(shape.positions), normals: Float32Array.from(shape.normals),
        ...(shape.tangents && { tangents: Float32Array.from(shape.tangents) }),
      })) }),
      ...(!posed && shapes.length && mesh.some(part => part.shapeClips) && { shapeClips: mesh.find(part => part.shapeClips).shapeClips }),
      ...(skin && { skin, joints: Uint8Array.from(joints), weights: Float32Array.from(weighting) }),
      min, max,
      groups: [...groups.values()].map(group => ({ ...group, indices: Index.from(group.indices) })),
    };
    const pack = packLayout(mesh);
    return pack ? quantize(data, pack) : data;
  }

  // glTF tangents for the triangles that carry a normal map: at each point, the direction in which u grows, square to
  // the normal, with w telling whether the image's up (falling v) lies to the left of it or the right.
  function vertexTangents(positions, normals, uvs, groups, stored) {
    const count = positions.length / 3;
    const along = new Float64Array(count * 3);
    const up = new Float64Array(count * 3);
    for (const { normalMap, indices, storedBasis } of groups) {
      if (!normalMap || storedBasis) continue;
      for (let at = 0; at < indices.length; at += 3) {
        const [a, b, c] = [indices[at], indices[at + 1], indices[at + 2]];
        const [u1, v1, u2, v2] = [uvs[b * 2] - uvs[a * 2], uvs[b * 2 + 1] - uvs[a * 2 + 1], uvs[c * 2] - uvs[a * 2], uvs[c * 2 + 1] - uvs[a * 2 + 1]];
        const area = u1 * v2 - u2 * v1;
        if (Math.abs(area) < 1e-12) continue;
        for (let axis = 0; axis < 3; axis++) {
          const [e1, e2] = [positions[b * 3 + axis] - positions[a * 3 + axis], positions[c * 3 + axis] - positions[a * 3 + axis]];
          for (const point of [a, b, c]) {
            along[point * 3 + axis] += (e1 * v2 - e2 * v1) / area;
            up[point * 3 + axis] -= (e2 * u1 - e1 * u2) / area;
          }
        }
      }
    }
    const tangents = new Float32Array(count * 4);
    for (let point = 0; point < count; point++) {
      if (stored.has(point)) {
        tangents.set(stored.get(point), point * 4);
        continue;
      }
      const normal = [0, 1, 2].map(axis => normals[point * 3 + axis]);
      let tangent = [0, 1, 2].map(axis => along[point * 3 + axis]);
      const lean = tangent[0] * normal[0] + tangent[1] * normal[1] + tangent[2] * normal[2];
      tangent = tangent.map((value, axis) => value - normal[axis] * lean);
      if (!(Math.hypot(...tangent) > 1e-9)) {
        // A point no mapped triangle uses still needs a unit tangent square to its normal.
        const axis = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const spare = axis[0] * normal[0] + axis[1] * normal[1] + axis[2] * normal[2];
        tangent = axis.map((value, index) => value - normal[index] * spare);
      }
      const length = Math.hypot(...tangent);
      tangent = tangent.map(value => value / length);
      const side = [normal[1] * tangent[2] - normal[2] * tangent[1], normal[2] * tangent[0] - normal[0] * tangent[2], normal[0] * tangent[1] - normal[1] * tangent[0]];
      const turn = side[0] * up[point * 3] + side[1] * up[point * 3 + 1] + side[2] * up[point * 3 + 2];
      tangents.set([...tangent, turn < 0 ? -1 : 1], point * 4);
    }
    return tangents;
  }

  function linearColor(hex) {
    return [1, 3, 5].map(index => {
      const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
  }

  // Each file owns one set of accessors, samplers, images and materials.
  // A model export and a whole scene share the same surface writer.
  function fileWriter() {
    const buffers = [];
    const bufferViews = [];
    const accessors = [];
    const materials = [];
    const textureIds = new Map();
    const imageIds = new Map();
    const textures = [], samplers = [], modes = [];
    const images = [];
    // Allocate on first use. A file with just a single repeating or
    // filtered map has one sampler, regardless of the filter settings.
    function samplerFor(soft, repeat) {
      const mode = (soft ? 1 : 0) + (repeat ? 2 : 0);
      const index = modes.indexOf(mode);
      if (index !== -1) return index;
      modes.push(mode);
      const wrap = repeat ? 10497 : 33071;
      return samplers.push({ magFilter: soft ? 9729 : 9728, minFilter: soft ? 9987 : 9728, wrapS: wrap, wrapT: wrap }) - 1;
    }
    let byteLength = 0;

    function bufferView(bytes, target) {
      const extra = (4 - bytes.length % 4) % 4;
      bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length, ...(target && { target }) });
      byteLength += bytes.length + extra;
      buffers.push(bytes);
      if (extra) buffers.push(Buffer.alloc(extra));
      return bufferViews.length - 1;
    }

    function accessor(array, type, components, componentType, target, limits = {}) {
      let bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
      if (!littleEndian && array.BYTES_PER_ELEMENT > 1) {
        bytes = Buffer.from(bytes);
        if (array.BYTES_PER_ELEMENT === 2) bytes.swap16();
        else bytes.swap32();
      }
      accessors.push({
        bufferView: bufferView(bytes, target), componentType, count: array.length / components, type, ...limits,
      });
      return accessors.length - 1;
    }

    return { buffers, bufferViews, accessors, materials, textureIds, imageIds, textures, images,
      bufferView, accessor, samplers, samplerFor, get byteLength() { return byteLength; } };
  }

  function writeModel(file, { quantization, grid, positions, normals, colors, uvs, uvs1, tangents, groups, min, max, skin, joints, weights: weighting, shapes, shapeClips }, name) {
    const { accessor, bufferView, materials, textureIds, imageIds, textures, images } = file;
    const primitives = [];
    // Pad three-component integer attributes to a four-byte boundary.
    // The accessor count follows the physical stride. Consumers read xyz.
    function triplets(array, type, limits = {}) {
      const id = accessor(array, 'VEC3', 4, type, 34962, { normalized: true, ...limits });
      file.bufferViews[file.accessors[id].bufferView].byteStride = 4 * array.BYTES_PER_ELEMENT;
      return id;
    }
    const bits = quantization?.normalBits;
    const component = bits === 8 ? 5120 : 5122;
    if (quantization) file.quantized = true;
    const attributes = {
      POSITION: grid ? triplets(grid.coordinates, 5122, { min: grid.low, max: grid.high }) :
        accessor(positions, 'VEC3', 3, 5126, 34962, { min: min.map(Math.fround), max: max.map(Math.fround) }),
      NORMAL: quantization ? triplets(packedDirections(normals, 3, bits), component) : accessor(normals, 'VEC3', 3, 5126, 34962),
      // Normalized linear UNORM16 preserves every 8-bit sRGB code, even
      // in deep shadows. Alpha pads each vertex to a 4-byte boundary.
      ...(colors && { COLOR_0: accessor(colors, 'VEC4', 4, 5123, 34962, { normalized: true }) }),
    };
    const targets = shapes?.map(shape => {
      const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
      for (const [at, value] of shape.positions.entries()) {
        low[at % 3] = Math.min(low[at % 3], value);
        high[at % 3] = Math.max(high[at % 3], value);
      }
      return { POSITION: accessor(shape.positions, 'VEC3', 3, 5126, 34962, { min: low, max: high }),
        NORMAL: accessor(shape.normals, 'VEC3', 3, 5126, 34962),
        ...(shape.tangents && { TANGENT: accessor(shape.tangents, 'VEC3', 3, 5126, 34962) }) };
    });
    const uv = (values, width) => width === 16 ?
      accessor(Uint16Array.from(values, v => Math.round(v * 65535)), 'VEC2', 2, 5123, 34962, { normalized: true }) :
      accessor(values, 'VEC2', 2, 5126, 34962);
    const texcoord = uvs && uv(uvs, quantization?.uvBits);
    const texcoord1 = uvs1 && uv(uvs1, quantization?.uv1Bits);
    const tangent = tangents && (quantization ?
      accessor(packedDirections(tangents, 4, bits), 'VEC4', 4, component, 34962, { normalized: true }) :
      accessor(tangents, 'VEC4', 4, 5126, 34962));
    const nodes = [{ name, mesh: 0, ...(grid && { translation: grid.center, scale: grid.scale }) }];
    const roots = [0];
    let skins;
    let animations;
    if (joints) {
      // A small influence can disappear when packed. glTF requires
      // the corresponding joint index to be zero in an unused slot.
      const shares = quantization ? packedWeights(weighting) : weighting;
      const indices = joints.map((joint, i) => shares[i] ? joint : 0);
      attributes.JOINTS_0 = accessor(indices, 'VEC4', 4, 5121, 34962);
      attributes.WEIGHTS_0 = quantization ?
        accessor(shares, 'VEC4', 4, 5123, 34962, { normalized: true }) :
        accessor(shares, 'VEC4', 4, 5126, 34962);
    }
    if (skin) {
      // Nodes: the mesh, a holder for the root joints, then one node per joint in declared order.
      const at = new Map(skin.joints.map((joint, index) => [joint.name, index]));
      const children = parent => skin.joints.flatMap((joint, index) => joint.parent === parent ? [index + 2] : []);
      nodes.push({ name: `${name}-skeleton`, children: children(undefined) });
      roots.push(1);
      const { rig } = skin;
      const columns = m => [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, m[3], m[7], m[11], 1].map(Math.fround);
      skin.joints.forEach((joint, index) => {
        const from = joint.parent === undefined ? [0, 0, 0] : skin.joints[at.get(joint.parent)].at;
        const below = children(joint.name);
        const rest = rig?.rest[index].map(Math.fround);
        nodes.push({ name: joint.name, ...(rig ? { translation: rest.slice(0, 3), rotation: rest.slice(3, 7), scale: rest.slice(7) } :
          { translation: joint.at.map((value, axis) => Math.fround(value - from[axis])) }), ...(below.length && { children: below }) });
      });
      // A fixed transform ahead of an imported joint becomes a node between the joint and its parent.
      rig?.before.forEach((matrix, index) => {
        if (!matrix) return;
        const owner = skin.joints[index].parent === undefined ? nodes[1] : nodes[at.get(skin.joints[index].parent) + 2];
        owner.children[owner.children.indexOf(index + 2)] = nodes.length;
        nodes.push({ name: `${skin.joints[index].name}-holder`, matrix: columns(matrix), children: [index + 2] });
      });
      const bind = new Float32Array(skin.joints.length * 16);
      skin.joints.forEach((joint, index) => {
        bind.set(rig ? columns(rig.inverse[index]) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -joint.at[0], -joint.at[1], -joint.at[2], 1], index * 16);
      });
      nodes[0].skin = 0;
      skins = [{ name, skeleton: 1, joints: skin.joints.map((_, index) => index + 2), inverseBindMatrices: accessor(bind, 'MAT4', 16, 5126) }];
      const budget = { values: 0 };
      const clips = skin.clips.flatMap(clip => {
        if (rig) {
          return [{ name: clip.name,
            samplers: clip.tracks.map(track => ({
              input: accessor(Float32Array.from(track.times), 'SCALAR', 1, 5126, undefined, { min: [Math.fround(track.times[0])], max: [Math.fround(track.times.at(-1))] }),
              output: accessor(Float32Array.from(track.values), track.path === 'rotation' ? 'VEC4' : 'VEC3', track.path === 'rotation' ? 4 : 3, 5126),
              interpolation: track.cubic ? 'CUBICSPLINE' : track.step ? 'STEP' : 'LINEAR',
            })),
            channels: clip.tracks.map((track, sampler) => ({ sampler, target: { node: track.joint + 2, path: track.path } })) }];
        }
        const tracks = rotationTracks(skin.joints, clip, budget);
        if (!tracks.length) return [];
        const samplers = tracks.map(track => ({
          input: accessor(Float32Array.from(track.times), 'SCALAR', 1, 5126, undefined, { min: [0], max: [Math.fround(track.times.at(-1))] }),
          output: accessor(track.values, 'VEC4', 4, 5126),
          interpolation: track.cubic ? 'CUBICSPLINE' : 'LINEAR',
        }));
        return [{ name: clip.name, samplers,
          channels: tracks.map((track, sampler) => ({ sampler, target: { node: track.joint + 2, path: 'rotation' } })) }];
      });
      if (clips.length) animations = clips;
    }

    if (shapeClips) {
      // One weights channel per clip, keyed at every time any of its shapes is keyed. A shape the clip does not key stays at 0.
      // With a smooth track the keys carry their slopes, so the cubic between two keys is the eased curve exactly.
      animations ??= [];
      for (const clip of shapeClips) {
        const stamps = new Set(clip.tracks.flatMap(track => track.keys.map(key => key.time)));
        const step = clip.tracks.every(track => track.easing === 'step');
        // One channel has one interpolation mode. If a clip also has
        // continuous curves, hold each step until the preceding float32 time.
        if (!step && clip.tracks.some(track => track.easing === 'step')) {
          const rounded = new Set([...stamps].map(Math.fround));
          const float = new Float32Array(1), bits = new Uint32Array(float.buffer);
          for (const track of clip.tracks) if (track.easing === 'step') for (const { time } of track.keys.slice(1)) {
            float[0] = time;
            if (float[0] > 0) {
              bits[0]--;
              if (!rounded.has(float[0])) stamps.add(float[0]);
            }
          }
        }
        const times = [...stamps].sort((a, b) => a - b);
        const seconds = Float32Array.from(times);
        if (seconds.some((t, i) => !Number.isFinite(t) || i > 0 && t <= seconds[i - 1])) {
          throw Object.assign(new RangeError(`The shape keys in ${clip.name} need distinct finite float32 times for GLB export.`), { code: 'RG308' });
        }
        const tracks = shapes.map(shape => clip.tracks.find(track => track.shape === shape.name));
        const cubic = times.length > 1 && clip.tracks.some(track => track.easing === 'smooth' || track.easing === 'cubic');
        const row = (time, read) => tracks.map(track => track ? read(track, time) : 0);
        const values = times.flatMap(time => [
          ...(cubic ? row(time, (track, at) => core.shapeSlope(track, at, false)) : []),
          ...row(time, (track, at) => core.shapeAmount(track, at, false)),
          ...(cubic ? row(time, (track, at) => core.shapeSlope(track, at, true)) : []),
        ]);
        const weights = Float32Array.from(values);
        if (!weights.every(Number.isFinite)) {
          throw Object.assign(new RangeError(`Shape values and slopes in ${clip.name} must fit in float32 for GLB export.`), { code: 'RG308' });
        }
        // glTF players start one animation by name. A face and its rig
        // must be channels of that same animation, sharing a local clock.
        let animation = animations.find(item => item.name === clip.name);
        if (!animation) {
          animation = { name: clip.name, samplers: [], channels: [] };
          animations.push(animation);
        }
        animation.channels.push({ sampler: animation.samplers.length, target: { node: 0, path: 'weights' } });
        animation.samplers.push({
          input: accessor(seconds, 'SCALAR', 1, 5126, undefined, { min: [seconds[0]], max: [seconds.at(-1)] }),
          output: accessor(weights, 'SCALAR', 1, 5126),
          interpolation: step ? 'STEP' : cubic ? 'CUBICSPLINE' : 'LINEAR',
        });
      }
    }

    // glTF stores float32 key times and lets the application decide
    // whether to loop. Carry an explicit playback choice in extras, and
    // keep a decimal period from drifting over thousands of repetitions.
    for (const animation of animations ?? []) {
      const action = skin?.clips.find(clip => clip.name === animation.name);
      const face = shapeClips?.find(clip => clip.name === animation.name);
      const loop = action?.loop ?? face?.loop;
      const end = Math.max(action?.duration ?? 0, ...(face?.tracks.map(track => track.keys.at(-1).time) ?? []));
      const precise = loop && Math.fround(end) !== end;
      if (precise || face?.loop !== undefined || action?.loop === false) {
        animation.extras = { riffglassLoop: loop, ...(precise && { riffglassPeriod: end }) };
      }
    }

    for (const { color, indices, key, texture, normalMap, normalScale, normalRepeat, surfaceMap, glowMap, shadeMap, soft, repeat, filter,
      material, unwrapped, storedBasis, opacity, doubleSided, placements, secondary } of groups) {
      const extras = key ? { extras: { riffglassPart: key } } : {};
      // The same image may have one sampler for its paint, another for
      // detail and a different texture transform for each reference.
      function reference(map, name) {
        const placement = placements?.[name];
        const times = name === 'normalMap' && normalRepeat || 1;
        const sampler = file.samplerFor(soft, (repeat && placement?.set !== 1) || times !== 1 || placement?.wrap);
        const id = `${map.id}:${sampler}`;
        if (!textureIds.has(id)) {
          if (!imageIds.has(map.id)) {
            imageIds.set(map.id, images.length);
            const bytes = png({ width: map.width, height: map.height, pixels: graphics.texturePixels(map) });
            images.push({ bufferView: bufferView(bytes), mimeType: 'image/png' });
          }
          textureIds.set(id, textures.length);
          textures.push({ source: imageIds.get(map.id), sampler });
        }
        // Preserve explicit image requests without upgrading ordinary textureFile exports.
        if (map.glbMaxSide === 1024) {
          images[imageIds.get(map.id)].extras = { riffglassTexture: { version: 1, maxSide: 1024 } };
        }
        const [x, y, rotation, u, v] = placement?.shift ?? [0, 0, 0, 1, 1];
        const change = {};
        if (x || y) change.offset = [x * times, y * times];
        if (rotation) change.rotation = rotation;
        if (u * times !== 1 || v * times !== 1) change.scale = [u * times, v * times];
        const result = { index: textureIds.get(id), ...(placement?.set && { texCoord: placement.set }) };
        if (Object.keys(change).length) {
          file.transforms = true;
          result.extensions = { KHR_texture_transform: change };
        }
        return result;
      }
      // Keep image order stable for single-layout exports.
      const paint = texture && reference(texture, 'texture');
      const normal = normalMap && reference(normalMap, 'normalMap');
      const extensions = {};
      if (material?.glass) {
        const { amount, ior, tint, thickness, distance, dispersion } = material.glass;
        extensions.KHR_materials_transmission = { transmissionFactor: amount };
        extensions.KHR_materials_ior = { ior };
        if (thickness > 0) {
          extensions.KHR_materials_volume = {
            thicknessFactor: thickness, attenuationColor: linearColor(tint), ...(distance && { attenuationDistance: distance }),
          };
          if (dispersion) extensions.KHR_materials_dispersion = { dispersion };
        }
      }
      if (material?.anisotropy) {
        const { strength, rotation } = material.anisotropy;
        extensions.KHR_materials_anisotropy = { anisotropyStrength: strength, anisotropyRotation: rotation };
      }
      if (material?.iridescence) {
        const { thicknessNm, ior, amount } = material.iridescence;
        extensions.KHR_materials_iridescence = { iridescenceFactor: amount, iridescenceIor: ior,
          iridescenceThicknessMinimum: thicknessNm, iridescenceThicknessMaximum: thicknessNm };
      }
      if (material?.clearcoat) extensions.KHR_materials_clearcoat = {
        clearcoatFactor: material.clearcoat, clearcoatRoughnessFactor: material.clearcoatRoughness,
      };
      if (material?.emissiveStrength !== undefined) extensions.KHR_materials_emissive_strength = {
        emissiveStrength: material.emissiveStrength,
      };
      const description = {
        name: key ?? color,
        pbrMetallicRoughness: { baseColorFactor: [...linearColor(color), opacity ?? 1],
          metallicFactor: material?.metallic ?? 0, roughnessFactor: material?.roughness ?? 0.8,
          ...(texture && { baseColorTexture: paint }),
          ...(surfaceMap && { metallicRoughnessTexture: reference(surfaceMap, 'surfaceMap') }),
        },
        ...(normalMap && { normalTexture: { ...normal, ...(normalScale !== 1 && { scale: normalScale }) } }),
        ...(Object.keys(extensions).length > 0 && { extensions }),
        ...(material && material.emissive !== '#000000' && { emissiveFactor: linearColor(material.emissive) }),
        ...(doubleSided && { doubleSided }), ...(opacity && { alphaMode: 'BLEND' }),
        ...(glowMap && { emissiveTexture: reference(glowMap, 'glowMap') }),
        ...(shadeMap && { occlusionTexture: reference(shadeMap, 'shadeMap') }),
        // A part with no material() is drawn plainly by Riffglass. The file must still name factors, so this says they were not authored.
        ...((key || !material || soft) && { extras: {
          ...(key && { riffglassPart: key }), ...(!material && { riffglassPlain: true }),
          // glTF describes trilinear sampling but has no anisotropy limit or
          // switch for interpolation of the encoded sRGB values.
          ...(soft && { riffglassFilter: filter ?? { taps: 8, linear: false } }),
        } }),
      };
      const signature = file.materialIds && JSON.stringify(description);
      let materialIndex = file.materialIds?.get(signature);
      if (materialIndex === undefined) {
        materialIndex = materials.push(description) - 1;
        file.materialIds?.set(signature, materialIndex);
      }
      primitives.push({
        attributes: {
          ...attributes,
          ...((texture || normalMap || surfaceMap || glowMap || shadeMap || unwrapped || secondary || material?.anisotropy) && { TEXCOORD_0: texcoord }),
          ...(secondary && { TEXCOORD_1: texcoord1 }),
          ...((normalMap || storedBasis) && { TANGENT: tangent }),
        },
        indices: accessor(indices, 'SCALAR', 1, indices.BYTES_PER_ELEMENT === 2 ? 5123 : 5125, 34963),
        material: materialIndex,
        ...(targets && { targets: normalMap || storedBasis ? targets :
          targets.map(({ TANGENT: _, ...attributes }) => attributes) }),
        ...extras,
      });
    }
    const mesh = { name, primitives, ...(shapes && { weights: shapes.map(() => 0), extras: { targetNames: shapes.map(shape => shape.name) } }) };
    return { nodes, roots, meshes: [mesh], skins, animations };
  }

  function encodeGlb(data, name, copyright, { editable = false } = {}) {
    const file = fileWriter();
    if (editable) {
      const write = part => writeModel(file, part, name);
      return finish(file, editableModel(data, name, write, sameWinding), copyright);
    }
    return finish(file, writeModel(file, data, name), copyright);
  }

  // The extension applies TRS after reading the mesh. Fold a quantized
  // mesh's local decode transform into every placement before storing it.
  function instanceNode(file, node, decode) {
    const { name, mesh, instances } = node;
    const positions = new Float32Array(instances.length * 3);
    const rotations = new Float32Array(instances.length * 4);
    const scales = new Float32Array(instances.length * 3);
    let rotating = false, scaled = false;
    for (let i = 0; i < instances.length; i++) {
      const { translation, rotation, scale } = instances[i];
      const delta = decode?.scale && core.rotated(rotation, decode.translation);
      for (let k = 0; k < 3; k++) {
        positions[i * 3 + k] = translation[k] + (delta ? delta[k] * scale[k] : 0);
        const factor = scale[k] * (decode?.scale?.[k] ?? 1);
        scales[i * 3 + k] = factor;
        if (factor !== 1) scaled = true;
      }
      rotations.set(rotation, i * 4);
      if (rotation[0] || rotation[1] || rotation[2]) rotating = true;
    }
    const attributes = { TRANSLATION: file.accessor(positions, 'VEC3', 3, 5126, 34962) };
    if (rotating) attributes.ROTATION = file.accessor(rotations, 'VEC4', 4, 5126, 34962);
    if (scaled) attributes.SCALE = file.accessor(scales, 'VEC3', 3, 5126, 34962);
    file.instanced = true;
    return { name, mesh, extensions: { EXT_mesh_gpu_instancing: { attributes } },
      extras: { riffglassInstanceIds: instances.map(object => object.name) } };
  }

  function encodeGlbScene({ models, nodes: sourceNodes, cameras, lights, extras, rigs, animation }, copyright) {
    const file = fileWriter();
    file.materialIds = new Map();
    const templates = models.map(({ name, mesh, shapes, rigged }) => {
      const data = meshBuffers(mesh, { posed: true, keepShapes: shapes.length > 0, keepSkin: rigged });
      if (rigged) data.skin = { ...data.skin, clips: [] };
      const entry = writeModel(file, data, name);
      // Scene instances carry their own starting pose, even when a
      // range begins between keys. The mesh defaults are never read.
      if (data.shapes) delete entry.meshes[0].weights;
      return entry;
    });
    const meshes = templates.map(entry => entry.meshes[0]);
    const nodes = sourceNodes.map(node => node.instances ? instanceNode(file, node, templates[node.mesh].nodes[0]) : { ...node });
    const roots = nodes.map((_, i) => i);
    const skeletons = new Map(), morphNodes = new Map();
    const skins = [];
    const names = new Set(nodes.map(node => node.name));
    function label(base) {
      let name = base;
      for (let i = 2; names.has(name); i++) name = base + '-' + i;
      names.add(name);
      return name;
    }
    // Leave authored transforms and animation tracks untouched. Reuse
    // one quantized geometry under a decode node on each rigid instance.
    for (const node of [...nodes]) {
      if (node.extensions?.EXT_mesh_gpu_instancing) continue;
      const decode = templates[node.mesh]?.nodes[0];
      if (!decode?.scale) continue;
      node.children = [nodes.length];
      nodes.push({ ...decode, mesh: node.mesh, name: label(node.name + '-geometry') });
      delete node.mesh;
    }
    for (const [node, rest] of rigs) {
      // A skinned mesh is an untransformed scene root. Its skeleton root
      // carries the object's world pose, even with a second independent
      // instance of the same skin and shared vertex and bind buffers.
      const actor = nodes[node];
      const { nodes: tree, skins: [skin] } = templates[actor.mesh];
      roots.push(nodes.length);
      if (actor.weights) morphNodes.set(node, nodes.length);
      nodes.push({ name: label(actor.name + '-skin'), mesh: actor.mesh, skin: skins.length,
        ...(actor.weights && { weights: actor.weights }) });
      delete actor.weights;
      delete actor.mesh;
      const start = nodes.length;
      const index = id => id === 1 ? node : start + id - 2;
      actor.children = tree[1].children.map(index);
      for (let i = 2; i < tree.length; i++) {
        const item = tree[i];
        nodes.push({ ...item, name: label(actor.name + '-' + item.name), ...(item.children && { children: item.children.map(index) }) });
      }
      const joints = skin.joints.map(index);
      for (const { joint, path, value } of rest) nodes[joints[joint]][path] = value;
      skeletons.set(node, joints);
      skins.push({ ...skin, name: actor.name, skeleton: node, joints });
    }
    let animations;
    if (animation?.tracks.length) {
      const { times, tracks, summary } = animation;
      const input = file.accessor(times, 'SCALAR', 1, 5126, undefined, { min: [0], max: [times.at(-1)] });
      const samplers = [], channels = [];
      for (const { node, joint, path, pointer, data, first } of tracks) {
        const size = path === 'weights' ? 1 : first.length;
        const output = file.accessor(data, size === 1 ? 'SCALAR' : 'VEC' + size, size, 5126);
        channels.push({ sampler: samplers.length, target: pointer ?
          { path: 'pointer', extensions: { KHR_animation_pointer: { pointer } } } :
          { node: path === 'weights' ? morphNodes.get(node) ?? node : joint === undefined ? node : skeletons.get(node)[joint], path } });
        samplers.push({ input, output, interpolation: 'LINEAR' });
      }
      animations = [{ name: summary.name, channels, samplers }];
      if (summary.loop) {
        animations[0].extras = { riffglassLoop: true,
          ...(times.at(-1) !== summary.seconds && { riffglassPeriod: summary.seconds }) };
      }
      file.pointers = summary.pointers;
    }
    return finish(file, { nodes, roots, meshes, cameras, lights, extras, animations, ...(skins.length && { skins }) }, copyright);
  }

  function finish(file, { roots, nodes, meshes, skins, animations, cameras, lights, extras }, copyright) {
    const { buffers, bufferViews, byteLength, accessors, materials, images, textures } = file;
    const extensionsRequired = [];
    if (file.quantized) extensionsRequired.push('KHR_mesh_quantization');
    if (file.instanced) extensionsRequired.push('EXT_mesh_gpu_instancing');
    const extensionsUsed = [...extensionsRequired];
    if (file.transforms) extensionsUsed.push('KHR_texture_transform');
    if (lights?.length) extensionsUsed.push('KHR_lights_punctual');
    if (file.pointers) extensionsUsed.push('KHR_animation_pointer');
    for (const name of ['KHR_materials_anisotropy', 'KHR_materials_iridescence', 'KHR_materials_clearcoat', 'KHR_materials_emissive_strength',
      'KHR_materials_transmission', 'KHR_materials_ior', 'KHR_materials_volume', 'KHR_materials_dispersion']) {
      if (materials.some(material => material.extensions?.[name])) extensionsUsed.push(name);
    }
    const document = Buffer.from(JSON.stringify({
      asset: { version: '2.0', generator: `Riffglass ${version}`, ...(copyright && { copyright }) },
      scene: 0, scenes: [{ nodes: roots, ...(extras && { extras }) }], nodes, meshes,
      ...(cameras && { cameras }), ...(lights?.length && { extensions: { KHR_lights_punctual: { lights } } }),
      ...(skins && { skins }), ...(animations && { animations }),
      ...(extensionsUsed.length && { extensionsUsed }),
      ...(extensionsRequired.length && { extensionsRequired }),
      materials, accessors, bufferViews, buffers: [{ byteLength }],
      ...(images.length && { images, textures, samplers: file.samplers }),
    }));
    const padding = Buffer.alloc((4 - document.length % 4) % 4, 32);
    const header = Buffer.alloc(12);
    header.write('glTF');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(28 + document.length + padding.length + byteLength, 8);
    const jsonHeader = Buffer.alloc(8);
    jsonHeader.writeUInt32LE(document.length + padding.length);
    jsonHeader.write('JSON', 4);
    const binaryHeader = Buffer.alloc(8);
    binaryHeader.writeUInt32LE(byteLength);
    binaryHeader.write('BIN\0', 4);
    return Buffer.concat([header, jsonHeader, document, padding, binaryHeader, ...buffers]);
  }

  return { png, meshBuffers, linearColor, encodeGlb, encodeGlbScene };
}
