import { deflateSync } from 'node:zlib';
import { endianness } from 'node:os';
import { createGraphics } from './graphics.mjs';
import { filmText } from './typography.mjs';
import { core, json, version } from './project.mjs';
import { rotationTracks, weights } from './skeleton.mjs';

export const graphics = createGraphics(filmText);

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});
const littleEndian = endianness() === 'LE';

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

export function png({ width, height, pixels }) {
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
    chunk('sRGB', Buffer.from([0])), chunk('IDAT', deflateSync(scanlines)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function meshBuffers(mesh) {
  const groups = new Map();
  const vertices = new Map();
  const positions = [];
  const normals = [];
  const uvs = mesh.some(part => part.texture || part.normalMap || part.surfaceMap || part.glowMap || part.shadeMap || part.uvs && !part.wrapped) ? [] : undefined;
  const defaultUv = [0, 0];
  const skin = mesh[0]?.skin;
  const joints = skin && [];
  const weighting = skin && [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  // A shape is carried as how far each point and its normal move when the shape is fully on.
  const shapes = [...new Set(mesh.flatMap(part => part.shapes?.map(shape => shape.name) ?? []))].map(name => ({ name, positions: [], normals: [] }));
  for (const part of mesh) {
    const turned = shapes.map(({ name }) => {
      const moves = part.shapes?.find(shape => shape.name === name)?.moves;
      if (!moves) return undefined;
      const { sides: _, polygons, shapes: __, ...rest } = part;
      const moved = polygons.map((polygon, face) => polygon.map((point, corner) => point.map((value, axis) => value + moves[face][corner][axis])));
      return { moves, faces: graphics.faces({ ...rest, polygons: moved }) };
    });
    const base = part.key ? `${part.key}:${part.color}` : part.color;
    const surface = part.material ? `${base}:${part.material.metallic}:${part.material.roughness}:${part.material.emissive}` : base;
    const mapped = part.texture ? `${surface}:${part.texture.id}` : part.uvs && !part.wrapped ? `${surface}:unwrapped` : surface;
    const group = (part.normalMap ? `${mapped}:normal:${part.normalMap.id}:${part.normalScale}` : mapped)
      + (part.surfaceMap ? `:surface:${part.surfaceMap.id}` : '') + (part.glowMap ? `:glow:${part.glowMap.id}` : '') + (part.shadeMap ? `:shade:${part.shadeMap.id}` : '') + (part.soft ? ':soft' : '');
    if (!groups.has(group)) groups.set(group, {
      color: part.color, ...(part.key && { key: part.key }), ...(part.texture && { texture: part.texture }),
      ...(part.normalMap && { normalMap: part.normalMap, normalScale: part.normalScale }),
      ...(part.surfaceMap && { surfaceMap: part.surfaceMap }), ...(part.glowMap && { glowMap: part.glowMap }), ...(part.shadeMap && { shadeMap: part.shadeMap }), ...(part.soft && { soft: true }),
      ...(part.material && { material: part.material }), ...(part.uvs && !part.wrapped && { unwrapped: true }), indices: [],
    });
    const { indices } = groups.get(group);
    for (const [at, face] of graphics.faces(part).entries()) {
      const polygon = face.points.map((point, index) => {
        const normal = (face.normals?.[index] ?? face.normal).map(Math.fround);
        for (let axis = 0; axis < 3; axis++) {
          min[axis] = Math.min(min[axis], point[axis]);
          max[axis] = Math.max(max[axis], point[axis]);
        }
        const position = point.map(Math.fround);
        const uv = face.uvs?.[index] ?? part.uvs?.[at]?.[index] ?? defaultUv;
        const bound = skin?.rig && part.bind[at][index];
        const shifts = turned.map(shape => {
          if (!shape) return [[0, 0, 0], [0, 0, 0]];
          const after = shape.faces[at].normals?.[index] ?? shape.faces[at].normal;
          return [shape.moves[at][index].map(Math.fround), after.map((value, axis) => Number.isFinite(value) ? Math.fround(value) - normal[axis] : 0)];
        });
        const key = position.join(',') + '/' + normal.join(',') + (uvs ? '/' + uv.map(Math.fround).join(',') : '') + (bound ? '/' + bound.join(',') : '')
          + (shifts.length ? '/' + shifts.join(',') : '');
        if (!vertices.has(key)) {
          vertices.set(key, positions.length / 3);
          positions.push(...position);
          normals.push(...normal);
          uvs?.push(...uv);
          for (const [slot, [move, turn]] of shifts.entries()) {
            shapes[slot].positions.push(...move);
            shapes[slot].normals.push(...turn);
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
      });
      for (let index = 1; index + 1 < polygon.length; index++) {
        indices.push(polygon[0], polygon[index], polygon[index + 1]);
      }
    }
  }
  const Index = vertices.size <= 65535 ? Uint16Array : Uint32Array;
  const tangents = [...groups.values()].some(group => group.normalMap) && vertexTangents(positions, normals, uvs, [...groups.values()]);
  return {
    ...(tangents && { tangents }),
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    ...(uvs && { uvs: Float32Array.from(uvs) }),
    ...(shapes.length && { shapes: shapes.map(shape => ({ name: shape.name, positions: Float32Array.from(shape.positions), normals: Float32Array.from(shape.normals) })) }),
    ...(shapes.length && mesh.some(part => part.shapeClips) && { shapeClips: mesh.find(part => part.shapeClips).shapeClips }),
    ...(skin && { skin, joints: Uint8Array.from(joints), weights: Float32Array.from(weighting) }),
    min, max,
    groups: [...groups.values()].map(group => ({ ...group, indices: Index.from(group.indices) })),
  };
}

// glTF tangents for the triangles that carry a normal map: at each point, the direction in which u grows, square to
// the normal, with w telling whether the image's up (falling v) lies to the left of it or the right.
function vertexTangents(positions, normals, uvs, groups) {
  const count = positions.length / 3;
  const along = new Float64Array(count * 3);
  const up = new Float64Array(count * 3);
  for (const { normalMap, indices } of groups) {
    if (!normalMap) continue;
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

export function linearColor(hex) {
  return [1, 3, 5].map(index => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
}

export function encodeGlb({ positions, normals, uvs, tangents, groups, min, max, skin, joints, weights: weighting, shapes, shapeClips }, name) {
  const buffers = [];
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const primitives = [];
  const textureIds = new Map();
  const imageIds = new Map();
  const textures = [];
  const images = [];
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
    if (!littleEndian) {
      bytes = Buffer.from(bytes);
      if (array.BYTES_PER_ELEMENT === 2) bytes.swap16();
      else bytes.swap32();
    }
    accessors.push({
      bufferView: bufferView(bytes, target), componentType, count: array.length / components, type, ...limits,
    });
    return accessors.length - 1;
  }

  const attributes = {
    POSITION: accessor(positions, 'VEC3', 3, 5126, 34962, { min: min.map(Math.fround), max: max.map(Math.fround) }),
    NORMAL: accessor(normals, 'VEC3', 3, 5126, 34962),
  };
  const targets = shapes?.map(shape => {
    const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (const [at, value] of shape.positions.entries()) {
      low[at % 3] = Math.min(low[at % 3], value);
      high[at % 3] = Math.max(high[at % 3], value);
    }
    return { POSITION: accessor(shape.positions, 'VEC3', 3, 5126, 34962, { min: low, max: high }), NORMAL: accessor(shape.normals, 'VEC3', 3, 5126, 34962) };
  });
  const texcoord = uvs && accessor(uvs, 'VEC2', 2, 5126, 34962);
  const tangent = tangents && accessor(tangents, 'VEC4', 4, 5126, 34962);
  const nodes = [{ name, mesh: 0 }];
  const roots = [0];
  let skins;
  let animations;
  if (skin) {
    attributes.JOINTS_0 = accessor(joints, 'VEC4', 4, 5121, 34962);
    attributes.WEIGHTS_0 = accessor(weighting, 'VEC4', 4, 5126, 34962);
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
    const clips = skin.clips.flatMap(clip => {
      if (rig) {
        return [{ name: clip.name,
          samplers: clip.tracks.map(track => ({
            input: accessor(Float32Array.from(track.times), 'SCALAR', 1, 5126, undefined, { min: [Math.fround(track.times[0])], max: [Math.fround(track.times.at(-1))] }),
            output: accessor(Float32Array.from(track.values), track.path === 'rotation' ? 'VEC4' : 'VEC3', track.path === 'rotation' ? 4 : 3, 5126),
            interpolation: track.step ? 'STEP' : 'LINEAR',
          })),
          channels: clip.tracks.map((track, sampler) => ({ sampler, target: { node: track.joint + 2, path: track.path } })) }];
      }
      const tracks = rotationTracks(skin.joints, clip);
      if (!tracks.length) return [];
      const samplers = tracks.map(track => ({
        input: accessor(Float32Array.from(track.times), 'SCALAR', 1, 5126, undefined, { min: [0], max: [Math.fround(track.times.at(-1))] }),
        output: accessor(Float32Array.from(track.rotations.flat()), 'VEC4', 4, 5126),
        interpolation: 'LINEAR',
      }));
      return [{ name: clip.name, samplers,
        channels: tracks.map((track, sampler) => ({ sampler, target: { node: track.joint + 2, path: 'rotation' } })) }];
    });
    if (clips.length) animations = clips;
  }

  if (shapeClips) {
    // One weights channel per clip, keyed at every time any of its shapes is keyed. A shape the clip does not key stays at 0.
    // With a smooth track the keys carry their slopes, so the cubic between two keys is the eased curve exactly.
    animations = [...animations ?? [], ...shapeClips.map(clip => {
      const times = [...new Set(clip.tracks.flatMap(track => track.keys.map(key => key.time)))].sort((a, b) => a - b);
      const tracks = shapes.map(shape => clip.tracks.find(track => track.shape === shape.name));
      const cubic = times.length > 1 && clip.tracks.some(track => track.easing === 'smooth');
      const row = (time, read) => tracks.map(track => track ? read(track, time) : 0);
      const values = times.flatMap(time => [
        ...(cubic ? row(time, (track, at) => core.shapeSlope(track, at, false)) : []),
        ...row(time, core.shapeAmount),
        ...(cubic ? row(time, (track, at) => core.shapeSlope(track, at, true)) : []),
      ]);
      return { name: clip.name,
        samplers: [{
          input: accessor(Float32Array.from(times), 'SCALAR', 1, 5126, undefined, { min: [Math.fround(times[0])], max: [Math.fround(times.at(-1))] }),
          output: accessor(Float32Array.from(values), 'SCALAR', 1, 5126),
          interpolation: cubic ? 'CUBICSPLINE' : 'LINEAR',
        }],
        channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }] };
    })];
  }

  for (const { color, indices, key, texture, normalMap, normalScale, surfaceMap, glowMap, shadeMap, soft, material, unwrapped } of groups) {
    // One glTF texture per image and filter: plain images keep sharp texels, smoothTextures() blends them.
    const slot = map => textureIds.get(`${map.id}:${soft ? 1 : 0}`);
    const extras = key ? { extras: { riffglassPart: key } } : {};
    for (const map of [texture, normalMap, surfaceMap, glowMap, shadeMap]) {
      if (!map || slot(map) !== undefined) continue;
      if (!imageIds.has(map.id)) {
        imageIds.set(map.id, images.length);
        const bytes = png({ width: map.width, height: map.height, pixels: graphics.texturePixels(map) });
        images.push({ bufferView: bufferView(bytes), mimeType: 'image/png' });
      }
      textureIds.set(`${map.id}:${soft ? 1 : 0}`, textures.length);
      textures.push({ source: imageIds.get(map.id), sampler: soft ? 1 : 0 });
    }
    materials.push({
      name: key ?? color,
      pbrMetallicRoughness: { baseColorFactor: [...linearColor(color), 1],
        metallicFactor: material?.metallic ?? 0, roughnessFactor: material?.roughness ?? 0.8,
        ...(texture && { baseColorTexture: { index: slot(texture) } }),
        ...(surfaceMap && { metallicRoughnessTexture: { index: slot(surfaceMap) } }),
      },
      ...(normalMap && { normalTexture: { index: slot(normalMap), ...(normalScale !== 1 && { scale: normalScale }) } }),
      ...(material && material.emissive !== '#000000' && { emissiveFactor: linearColor(material.emissive) }),
      ...(glowMap && { emissiveTexture: { index: slot(glowMap) } }),
      ...(shadeMap && { occlusionTexture: { index: slot(shadeMap) } }),
      ...extras,
    });
    primitives.push({
      attributes: texture || normalMap || surfaceMap || glowMap || shadeMap || unwrapped ? { ...attributes, TEXCOORD_0: texcoord, ...(normalMap && { TANGENT: tangent }) } : attributes,
      indices: accessor(indices, 'SCALAR', 1, indices.BYTES_PER_ELEMENT === 2 ? 5123 : 5125, 34963),
      material: materials.length - 1,
      ...(targets && { targets }),
      ...extras,
    });
  }
  const document = Buffer.from(JSON.stringify({
    asset: { version: '2.0', generator: `Riffglass ${version}` },
    scene: 0, scenes: [{ nodes: roots }], nodes, meshes: [{ name, primitives, ...(shapes && { weights: shapes.map(() => 0), extras: { targetNames: shapes.map(shape => shape.name) } }) }],
    ...(skins && { skins }), ...(animations && { animations }),
    materials, accessors, bufferViews, buffers: [{ byteLength }],
    ...(images.length && { images, textures,
      samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 },
        ...(textures.some(texture => texture.sampler) ? [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }] : [])],
    }),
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

export function describeAsset(mesh, bounds = graphics.bounds(mesh)) {
  const parts = new Map();
  const textures = new Map();
  for (const { key, color, texture, normalMap, surfaceMap, glowMap, shadeMap } of mesh) {
    for (const map of [texture, normalMap, surfaceMap, glowMap, shadeMap]) if (map) textures.set(map.id, { id: map.id, width: map.width, height: map.height });
    if (!key) continue;
    if (!parts.has(key)) parts.set(key, { key, pieces: 0, colors: new Set() });
    const part = parts.get(key);
    part.pieces++;
    part.colors.add(color);
    for (const map of [texture, normalMap, surfaceMap, glowMap, shadeMap]) if (map) (part.textures ??= new Set()).add(map.id);
  }
  return {
    units: 'meters', coordinates: 'right-handed-y-up', bounds, pieces: mesh.length,
    triangles: mesh.reduce((sum, part) => sum + graphics.faces(part).reduce((count, face) => count + face.points.length - 2, 0), 0),
    parts: [...parts.values()].map(part => ({ ...part, colors: [...part.colors], ...(part.textures && { textures: [...part.textures] }) })),
    ...(textures.size && { textures: [...textures.values()] }),
  };
}

export function assetFiles(mesh, name) {
  const buffers = meshBuffers(mesh);
  const bounds = buffers.min.map((min, axis) => [min, buffers.max[axis]]);
  const { sheet, frames, scale } = graphics.atlas(mesh);
  return {
    mesh: encodeGlb(buffers, name),
    collision: json({ format: 'riffglass.collision/1', units: 'meters', bounds, shapes: mesh.map(part => ({
      type: 'box', center: part.center, size: part.size, ...(part.key && { part: part.key }),
    })) }),
    atlas: png(sheet),
    sprites: json({ format: 'riffglass.atlas/1', width: sheet.width, height: sheet.height, pixelsPerMeter: scale, frames }),
    description: describeAsset(mesh, bounds),
  };
}

export function provenance(plan, outputs, profile, asset) {
  return json({
    format: 'riffglass.artifacts/1', toolchain: version, target: plan.item.id, fingerprint: plan.fingerprint,
    inputs: plan.inputs, ...(plan.packages?.length ? { packages: plan.packages } : {}), profile,
    ...(asset && { asset, parameters: plan.parameters }),
    ...(plan.localeDigest && { locales: plan.localeDigest }),
    outputs: Object.fromEntries(outputs),
  });
}

export function framePng(scene, width, height) {
  const surface = graphics.raster(width, height);
  graphics.draw(surface, scene);
  return png(surface);
}

export function describeMask(mask) {
  if (mask.kind !== 'image') return mask;
  const { kind, media, channel, invert } = mask;
  return { kind, channel, invert, source: media.path, size: [media.width, media.height] };
}

export function sampleBoundary(time, sampleRate = 48_000) {
  return time.n * BigInt(sampleRate) / time.d;
}

function gainWindows(envelopes, rate) {
  const fades = [];
  const curves = [];
  for (const window of envelopes ?? []) {
    if (window.keys) {
      curves.push(window.keys.map(({ time, gain, pan }) => ({ sample: core.asNumber(time) * rate, gain, pan })));
    } else {
      const { start, end, fadeIn, fadeOut, gain } = window;
      fades.push({
        start: core.asNumber(start) * rate, end: core.asNumber(end) * rate,
        inSamples: core.asNumber(fadeIn) * rate, outSamples: core.asNumber(fadeOut) * rate, gain,
      });
    }
  }
  return { fades, curves };
}

function levelsAt(index, { fades, curves }, levels) {
  let volume = 1;
  for (const { start, end, inSamples, outSamples, gain } of fades) {
    const entry = inSamples ? Math.max(0, Math.min(1, (index - start) / inSamples)) : 1;
    const exit = outSamples ? Math.max(0, Math.min(1, (end - index) / outSamples)) : 1;
    volume *= gain * entry * exit;
  }
  let left = volume;
  let right = volume;
  for (const keys of curves) {
    let low = 0;
    let high = keys.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (keys[middle].sample <= index) low = middle + 1;
      else high = middle;
    }
    const start = keys[Math.max(0, low - 1)];
    const end = keys[Math.min(keys.length - 1, low)];
    const phase = start === end ? 0 : (index - start.sample) / (end.sample - start.sample);
    const gain = start.gain + (end.gain - start.gain) * phase;
    const pan = start.pan + (end.pan - start.pan) * phase;
    left *= gain * (1 - Math.max(0, pan));
    right *= gain * (1 + Math.min(0, pan));
  }
  levels[0] = left;
  levels[1] = right;
}

export const createAudioMeter = () => ({ samplePeak: [0, 0], clippedSamples: [0, 0] });

export function describeAudioMeter({ samplePeak, clippedSamples }) {
  return {
    samplePeak: samplePeak.map(value => Number(value.toFixed(9))),
    peakDbfs: samplePeak.map(value => value > 0 ? Number((20 * Math.log10(value)).toFixed(6)) : null),
    clippedSamples,
  };
}

function wavHeader(count, sampleRate) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + count * 4, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(count * 4, 40);
  return header;
}

function mixPcm(timeline, sampleRate, first, last, { bus: selected, meter } = {}) {
  const count = Number(last - first);
  let left;
  let right;
  const firstIndex = Number(first);
  const levels = [1, 1];
  const includes = bus => !selected || selected === 'master' || selected === (bus?.name ?? 'direct');
  for (const { clip, start, envelopes, bus } of timeline.cueSegments ?? timeline.segments) {
    if (clip.kind !== 'take' || !includes(bus)) continue;
    if (sampleBoundary(start, sampleRate) >= last) continue;
    const clipEnd = sampleBoundary(core.add(start, clip.duration), sampleRate);
    if (clipEnd <= first) continue;
    const windows = gainWindows(envelopes, sampleRate);
    const leftGain = bus ? bus.gain * (1 - Math.max(0, bus.pan)) : 1;
    const rightGain = bus ? bus.gain * (1 + Math.min(0, bus.pan)) : 1;
    for (const event of clip.take.events) {
      const time = core.tickTime(event.tick, clip.take.tickRate);
      if (core.compare(time, clip.start) < 0 || core.compare(time, clip.end) >= 0) continue;
      const relative = core.div(core.sub(time, clip.start), clip.speed ?? core.one);
      const cue = sampleBoundary(core.add(start, relative), sampleRate);
      const audible = Number((clipEnd < last ? clipEnd : last) - cue);
      const begin = Math.max(0, Number(first - cue));
      const length = Math.min(Math.round(sampleRate * 0.22), audible);
      if (begin >= length) continue;
      left ??= new Float64Array(count);
      right ??= new Float64Array(count);
      for (let i = begin; i < length; i++) {
        const t = i / sampleRate;
        const envelope = Math.min(1, t * 700) * Math.max(0, 1 - t / 0.22) ** 2;
        levelsAt(Number(cue) + i, windows, levels);
        const tone = Math.sin(t * Math.PI * 2 * 540) * 0.25 + Math.sin(t * Math.PI * 2 * 810) * 0.08;
        const index = Number(cue - first) + i;
        left[index] += levels[0] * leftGain * envelope * tone;
        right[index] += levels[1] * rightGain * envelope * tone;
      }
    }
  }
  for (const { media, start, end, sourceStart, speed, gain, pan, envelopes, bus } of timeline.audio ?? []) {
    if (!includes(bus)) continue;
    const cue = sampleBoundary(start, sampleRate);
    const stop = sampleBoundary(end, sampleRate);
    const begin = Math.max(0, Number(cue - first));
    const finish = Math.min(count, Number(stop - first));
    if (begin >= finish) continue;
    left ??= new Float64Array(count);
    right ??= new Float64Array(count);
    const initial = core.asNumber(sourceStart) * media.sampleRate;
    const step = core.asNumber(speed) * media.sampleRate / sampleRate;
    const leftGain = gain * (1 - Math.max(0, pan)) * (bus ? bus.gain * (1 - Math.max(0, bus.pan)) : 1);
    const rightGain = gain * (1 + Math.min(0, pan)) * (bus ? bus.gain * (1 + Math.min(0, bus.pan)) : 1);
    const offset = Number(first - cue);
    const windows = gainWindows(envelopes, sampleRate);
    for (let i = begin; i < finish; i++) {
      const position = initial + (i + offset) * step;
      const sample = Math.floor(position);
      const interpolation = position - sample;
      const leftSample = media.audio(sample, 0);
      const rightSample = media.audio(sample, 1);
      levelsAt(firstIndex + i, windows, levels);
      left[i] += levels[0] * leftGain * (leftSample + (media.audio(sample + 1, 0) - leftSample) * interpolation);
      right[i] += levels[1] * rightGain * (rightSample + (media.audio(sample + 1, 1) - rightSample) * interpolation);
    }
  }
  const pcm = Buffer.alloc(count * 4);
  if (!left) return pcm;
  for (let i = 0; i < count; i++) {
    if (meter) {
      const l = Math.abs(left[i]);
      const r = Math.abs(right[i]);
      meter.samplePeak[0] = Math.max(meter.samplePeak[0], l);
      meter.samplePeak[1] = Math.max(meter.samplePeak[1], r);
      meter.clippedSamples[0] += Number(l > 1);
      meter.clippedSamples[1] += Number(r > 1);
    }
    pcm.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, left[i]))), i * 4);
    pcm.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, right[i]))), 2 + i * 4);
  }
  return pcm;
}

export function mixWav(timeline, sampleRate = 48_000, from = core.zero, until = timeline.duration, options) {
  const first = sampleBoundary(from, sampleRate);
  const last = sampleBoundary(until, sampleRate);
  return Buffer.concat([wavHeader(Number(last - first), sampleRate), mixPcm(timeline, sampleRate, first, last, options)]);
}

export function* wavBlocks(timeline, sampleRate, first, last, options) {
  yield wavHeader(Number(last - first), sampleRate);
  const block = 262_144n;
  for (let start = first; start < last; start += block) {
    const end = start + block < last ? start + block : last;
    yield mixPcm(timeline, sampleRate, start, end, options);
  }
}

export function waveformPeaks(timeline, until, bins, sampleRate = 48_000, bus) {
  const data = mixWav(timeline, sampleRate, core.zero, until, { bus });
  const frames = (data.length - 44) / 4;
  return Array.from({ length: bins }, (_, bin) => {
    let left = 0;
    let right = 0;
    const start = Math.floor(frames * bin / bins);
    const end = Math.floor(frames * (bin + 1) / bins);
    for (let i = start; i < end; i++) {
      left = Math.max(left, Math.abs(data.readInt16LE(44 + 4 * i)));
      right = Math.max(right, Math.abs(data.readInt16LE(46 + 4 * i)));
    }
    return [left / 32767, right / 32767];
  });
}
