import { Diagnostic } from './diagnostic.mjs';
import { textureFromPixels } from './texture-assets.mjs';

export const glbLimit = 16 * 1024 * 1024;
export const glbTriangleLimit = 65_536;
const partTriangles = 4096;
const componentSize = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const partKey = /^[A-Za-z_][\w-]{0,59}(\/[A-Za-z_][\w-]{0,59})*$/;

function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) {
    for (let k = 0; k < 4; k++) out[column * 4 + row] += a[k * 4 + row] * b[column * 4 + k];
  }
  return out;
}

function local(node) {
  if (node.matrix !== undefined) return node.matrix;
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function hex(linear) {
  return '#' + linear.slice(0, 3).map(value => {
    const encoded = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(Math.max(encoded, 0), 1) * 255).toString(16).padStart(2, '0');
  }).join('');
}

// Reads the static triangle geometry of a binary glTF 2.0 file as mesh parts. `decodeImage` turns embedded PNG or
// JPEG bytes into { width, height, pixels }; without it base-color textures are left out.
// docs/formats.md lists what is read and what is dropped.
export function importGlb(bytes, location, decodeImage) {
  const fail = message => { throw new Diagnostic('RG443', message, location); };
  const list = value => value === undefined ? [] : Array.isArray(value) ? value : fail('The GLB document has an invalid table.');
  const index = (value, table, what) => Number.isInteger(value) && value >= 0 && value < table.length ? table[value] : fail(`The GLB refers to a missing ${what}.`);
  const numbers = (value, length, fallback) => value === undefined ? fallback :
    Array.isArray(value) && value.length === length && value.every(Number.isFinite) ? value : fail('The GLB has an invalid number list.');

  if (bytes.length < 20 || bytes.readUInt32LE(0) !== 0x46546c67) fail('This file is not a binary glTF (.glb).');
  if (bytes.readUInt32LE(4) !== 2) fail('Only glTF 2.0 files are supported.');
  if (bytes.readUInt32LE(8) !== bytes.length) fail('The GLB length does not match its header; the file is cut short or padded.');
  const jsonLength = bytes.readUInt32LE(12);
  if (bytes.readUInt32LE(16) !== 0x4e4f534a || 20 + jsonLength > bytes.length) fail('The GLB has no readable JSON chunk.');
  let document;
  try {
    document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + jsonLength)));
  } catch {
    fail('The GLB JSON chunk is not valid JSON.');
  }
  if (!document || typeof document !== 'object' || Array.isArray(document) || document.asset?.version !== '2.0') fail('Only glTF 2.0 files are supported.');
  const required = list(document.extensionsRequired);
  if (required.length) fail(`The GLB requires unsupported extensions: ${required.map(String).join(', ').slice(0, 200)}.`);
  let binary = Buffer.alloc(0);
  const chunk = 20 + jsonLength;
  if (chunk < bytes.length) {
    if (chunk + 8 > bytes.length || bytes.readUInt32LE(chunk + 4) !== 0x004e4942 || chunk + 8 + bytes.readUInt32LE(chunk) > bytes.length) {
      fail('The GLB has a damaged binary chunk.');
    }
    binary = bytes.subarray(chunk + 8, chunk + 8 + bytes.readUInt32LE(chunk));
  }
  const [buffers, views, accessors, meshes, nodes, materials, scenes] =
    ['buffers', 'bufferViews', 'accessors', 'meshes', 'nodes', 'materials', 'scenes'].map(name => list(document[name]));
  const [textures, images] = ['textures', 'images'].map(name => list(document[name]));
  if (buffers.length > 1 || buffers[0]?.uri !== undefined) fail('Geometry must be embedded in the GLB; external buffers are not read.');

  function read(accessorIndex, type, allowed, what) {
    const accessor = index(accessorIndex, accessors, 'accessor');
    if (!accessor || accessor.sparse !== undefined) fail('Sparse accessors are not supported.');
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type];
    const size = componentSize[accessor.componentType];
    if (accessor.type !== type || !allowed.includes(accessor.componentType)) fail(`The GLB stores ${what} in an unsupported layout.`);
    const view = index(accessor.bufferView, views, 'buffer view');
    const count = accessor.count;
    const stride = view?.byteStride ?? width * size;
    const start = (view?.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    if (!view || view.buffer !== 0 || !Number.isInteger(count) || count < 0 || count > 3 * glbTriangleLimit ||
        !Number.isInteger(stride) || stride < width * size || stride > 252 || !Number.isInteger(start) || start < 0 ||
        !Number.isInteger(view.byteLength) || (view.byteOffset ?? 0) + view.byteLength > binary.length ||
        (count && start + (count - 1) * stride + width * size > (view.byteOffset ?? 0) + view.byteLength)) {
      fail(`The GLB ${what} point outside its binary data.`);
    }
    const data = new DataView(binary.buffer, binary.byteOffset, binary.length);
    const get = { 5121: at => data.getUint8(at), 5123: at => data.getUint16(at, true), 5125: at => data.getUint32(at, true),
      5126: at => data.getFloat32(at, true) }[accessor.componentType];
    const unit = accessor.normalized === true ? { 5121: 255, 5123: 65535 }[accessor.componentType] ?? 1 : 1;
    const out = new Array(count * width);
    for (let item = 0; item < count; item++) for (let part = 0; part < width; part++) out[item * width + part] = get(start + item * stride + part * size) / unit;
    return out;
  }

  // The base-color image of a material as a texture, decoded once per image.
  const decoded = new Map();
  function baseTexture(reference) {
    if (reference === undefined || !decodeImage) return undefined;
    if (!reference || typeof reference !== 'object' || (reference.texCoord ?? 0) !== 0) return undefined;
    const source = index(reference.index, textures, 'texture')?.source;
    if (source === undefined) return undefined;
    if (decoded.has(source)) return decoded.get(source);
    const image = index(source, images, 'image');
    let texture;
    if (image && image.bufferView !== undefined) {
      const view = index(image.bufferView, views, 'buffer view');
      const start = view?.byteOffset ?? 0;
      if (!view || view.buffer !== 0 || !Number.isInteger(start) || start < 0 || !Number.isInteger(view.byteLength) || view.byteLength < 0 ||
          start + view.byteLength > binary.length) fail('A GLB image points outside its binary data.');
      const picture = decodeImage(binary.subarray(start, start + view.byteLength));
      if (picture) texture = textureFromPixels(picture.width, picture.height, picture.pixels);
    }
    if (decoded.size >= 32) fail('An imported mesh can use up to 32 texture images.');
    decoded.set(source, texture);
    return texture;
  }

  const parts = [];
  const names = new Map();
  let triangles = 0;
  let visited = 0;
  function visit(nodeIndex, parent, path) {
    const node = index(nodeIndex, nodes, 'node');
    if (!node || typeof node !== 'object' || path.includes(nodeIndex) || ++visited > 4096) fail('The GLB node tree is invalid.');
    const matrix = multiply(parent, numbers(local({
      matrix: numbers(node.matrix, 16), translation: numbers(node.translation, 3),
      rotation: numbers(node.rotation, 4), scale: numbers(node.scale, 3),
    }), 16));
    if (node.mesh !== undefined) {
      const mesh = index(node.mesh, meshes, 'mesh');
      for (const primitive of list(mesh?.primitives)) {
        if (!primitive || typeof primitive !== 'object' || !primitive.attributes) fail('The GLB has an invalid primitive.');
        if ((primitive.mode ?? 4) !== 4) fail('Only triangle lists are supported; points, lines, strips and fans are not.');
        const positions = read(primitive.attributes.POSITION, 'VEC3', [5126], 'positions');
        const count = positions.length / 3;
        const indices = primitive.indices === undefined ? Array.from({ length: count }, (_, at) => at) :
          read(primitive.indices, 'SCALAR', [5121, 5123, 5125], 'indices');
        if (indices.length % 3) fail('A triangle list needs a multiple of three indices.');
        const coordinates = primitive.attributes.TEXCOORD_0 === undefined ? undefined :
          read(primitive.attributes.TEXCOORD_0, 'VEC2', [5121, 5123, 5126], 'texture coordinates');
        if (coordinates && (coordinates.length !== count * 2 || !coordinates.every(Number.isFinite))) fail('The GLB texture coordinates do not match its vertices.');
        const uvs = coordinates && [];
        const world = [];
        for (let at = 0; at < count; at++) {
          const [x, y, z] = positions.slice(at * 3, at * 3 + 3);
          const point = [0, 1, 2].map(row => matrix[row] * x + matrix[4 + row] * y + matrix[8 + row] * z + matrix[12 + row]);
          if (!point.every(value => Number.isFinite(value) && Math.abs(value) <= 500)) fail('Imported geometry must lie within 500 m of the origin.');
          world.push(point);
        }
        // A mirrored node flips triangle winding; flip it back so faces point outward.
        const determinant = matrix[0] * (matrix[5] * matrix[10] - matrix[6] * matrix[9]) -
          matrix[4] * (matrix[1] * matrix[10] - matrix[2] * matrix[9]) + matrix[8] * (matrix[1] * matrix[6] - matrix[2] * matrix[5]);
        const polygons = [];
        for (let at = 0; at < indices.length; at += 3) {
          const picked = indices.slice(at, at + 3);
          if (determinant < 0) [picked[1], picked[2]] = [picked[2], picked[1]];
          const [a, b, c] = picked.map(item => item < count ? world[item] : fail('A GLB index points past its vertices.'));
          const u = b.map((value, axis) => value - a[axis]);
          const v = c.map((value, axis) => value - a[axis]);
          const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
          if (area > 1e-12) {
            polygons.push([a, b, c]);
            uvs?.push(picked.map(item => [coordinates[item * 2], coordinates[item * 2 + 1]]));
          }
        }
        if ((triangles += polygons.length) > glbTriangleLimit) fail(`An imported mesh can have up to ${glbTriangleLimit} triangles.`);
        if (!polygons.length) continue;
        const material = primitive.material === undefined ? {} : index(primitive.material, materials, 'material') ?? {};
        const pbr = material.pbrMetallicRoughness ?? {};
        const factor = (value, fallback) => value === undefined ? fallback :
          Number.isFinite(value) && value >= 0 && value <= 1 ? value : fail('A GLB material factor is outside 0 to 1.');
        const base = numbers(pbr.baseColorFactor, 4, [1, 1, 1, 1]).map(value => factor(value, 1));
        const emissive = numbers(material.emissiveFactor, 3, [0, 0, 0]).map(value => factor(value, 0));
        const surface = { metallic: factor(pbr.metallicFactor, 1), roughness: factor(pbr.roughnessFactor, 1), emissive: hex(emissive) };
        const named = [primitive.extras?.riffglassPart, material.extras?.riffglassPart, node.name, mesh.name, material.name]
          .find(name => typeof name === 'string' && name.length <= 100 && partKey.test(name));
        let key = named ?? `part${parts.length + 1}`;
        const same = names.get(key);
        // Primitives that differ in surface cannot share a key; later ones get a numbered key.
        const texture = uvs && baseTexture(pbr.baseColorTexture);
        const signature = JSON.stringify([hex(base), surface, texture?.id]);
        if (same && same.signature !== signature) key = `${key}-${++same.next}`;
        if (!names.has(key)) names.set(key, { signature, next: 1 });
        for (let at = 0; at < polygons.length; at += partTriangles) {
          parts.push({ polygons: polygons.slice(at, at + partTriangles), color: hex(base), key, material: surface,
            ...(uvs && { uvs: uvs.slice(at, at + partTriangles) }), ...(texture && { texture }) });
        }
        if (parts.length > 512) fail('An imported mesh can have up to 512 parts.');
      }
    }
    for (const child of list(node.children)) visit(child, matrix, [...path, nodeIndex]);
  }
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const scene = scenes.length ? index(document.scene ?? 0, scenes, 'scene') : undefined;
  const roots = scene ? list(scene.nodes) : nodes.map((_, at) => at).filter(at => !nodes.some(node => list(node?.children).includes(at)));
  try {
    for (const root of roots) visit(root, identity, []);
  } catch (error) {
    if (error instanceof Diagnostic) throw error;
    fail('The GLB could not be read.');
  }
  if (!parts.length) fail('The GLB has no triangles to import.');
  return parts;
}
