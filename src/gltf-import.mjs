import { glbImageSide, maxTextureDimension } from './image-input.mjs';
import { createGraphics } from './graphics.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { clipLimit, invert, rigJointLimit, rigProblem, skeletonProblem } from './skeleton.mjs';

export const glbLimit = 16 * 1024 * 1024;
export const glbTriangleLimit = 65_536;
const partTriangles = 4096;
const shapeLimit = 8;
const componentSize = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const partKey = /^[A-Za-z_][\w-]{0,59}(\/[A-Za-z_][\w-]{0,59})*$/;
const nodePartKey = /^[A-Za-z_][\w-]{0,63}(\/[A-Za-z_][\w-]{0,63})*$/;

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

function glbDocument(bytes, fail) {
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
  return { document, jsonLength };
}

// A camera and a punctual light both look down local -Z. Resolve their
// node transforms over the active scene, even in a file without geometry.
function sceneNodes(bytes, location, read) {
  const fail = message => { throw new Diagnostic('RG443', message, location); };
  const { document } = glbDocument(bytes, fail);
  const list = value => value === undefined ? [] : Array.isArray(value) ? value : fail('The GLB document has an invalid table.');
  const [nodes, scenes] = [list(document.nodes), list(document.scenes)];
  if (nodes.length > 4096) fail('A GLB camera or light file can have up to 4096 nodes.');
  const valid = (value, length) => value === undefined || Array.isArray(value) && value.length === length && value.every(Number.isFinite);
  const visited = new Set();
  const visit = (at, parent, depth) => {
    const node = nodes[at];
    if (!Number.isInteger(at) || depth > 256 || !node || typeof node !== 'object' || Array.isArray(node) || visited.has(at)) fail('The GLB node tree is invalid.');
    visited.add(at);
    if (![[node.matrix, 16], [node.translation, 3], [node.rotation, 4], [node.scale, 3]].every(([value, length]) => valid(value, length))) fail('The GLB has an invalid number list.');
    const placed = multiply(parent, local(node));
    read(node, placed, document, fail);
    for (const child of list(node.children)) visit(child, placed, depth + 1);
  };
  const active = document.scene ?? 0;
  const scene = scenes[active];
  if ((scenes.length || document.scene !== undefined) && (!Number.isInteger(active) || !scene)) fail('The GLB refers to a missing scene.');
  const children = new Set();
  if (!scene) for (const node of nodes) for (const child of list(node?.children)) children.add(child);
  const roots = scene ? list(scene.nodes) : nodes.map((_, at) => at).filter(at => !children.has(at));
  for (const root of roots) visit(root, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 0);
  if (!scene && visited.size !== nodes.length) fail('The GLB node tree is invalid.');
}

// Reads the cameras of a binary glTF 2.0 file as views, in depth-first order through the active scene, recording where each stands,
// a point one meter along its line of sight, its field of view or height and the bank of the local right axis.
export function importGlbViews(bytes, location) {
  const found = [];
  const { cameraBasis } = createGraphics();
  sceneNodes(bytes, location, (node, placed, document, fail) => {
    if (node.camera !== undefined) {
      const camera = Number.isInteger(node.camera) && Array.isArray(document.cameras) && document.cameras[node.camera];
      const lens = camera?.type === 'perspective' ? camera.perspective?.yfov * 180 / Math.PI : camera?.type === 'orthographic' ? camera.orthographic?.ymag * 2 : NaN;
      if (!Number.isFinite(lens)) fail('The GLB has a camera with no readable lens.');
      // A glTF camera looks along its node's -z axis.
      const length = Math.hypot(placed[8], placed[9], placed[10]);
      if (!(length > 1e-9 && Number.isFinite(length)) || !placed.every(Number.isFinite)) fail('The GLB has a camera whose node cannot be placed.');
      const eye = [placed[12], placed[13], placed[14]];
      const target = eye.map((value, axis) => value - placed[8 + axis] / length);
      const { right, up } = cameraBasis({ eye, target });
      const project = axis => axis[0] * placed[0] + axis[1] * placed[1] + axis[2] * placed[2];
      const x = project(right), y = project(up);
      if (!(Math.hypot(x, y) > 1e-9)) fail('The GLB camera has no usable right axis.');
      const roll = Math.atan2(y, x) * 180 / Math.PI;
      found.push({ name: typeof node.name === 'string' ? node.name : typeof camera.name === 'string' ? camera.name : '',
        mode: camera.type, eye, target, size: lens, ...(Math.abs(roll) > 1e-9 && { roll: roll === 180 ? -180 : roll }) });
    }
  });
  return found;
}

// Intensity is in lux or candela. The renderer absorbs the Lambert 1/pi
// into its light strengths. An absent range uses the scene's far limit.
export function importGlbLights(bytes, location, name = '') {
  const lamps = [];
  let sun;
  sceneNodes(bytes, location, (node, placed, document, fail) => {
    const reference = node.extensions?.KHR_lights_punctual;
    if (reference === undefined) return;
    const entries = document.extensions?.KHR_lights_punctual?.lights;
    const index = reference?.light;
    const source = Number.isInteger(index) && Array.isArray(entries) && entries[index];
    if (!source || !['directional', 'point', 'spot'].includes(source.type)) fail('A GLB node has no valid punctual light.');
    if (name && node.name !== name && source.name !== name) return;
    const { type, color = [1, 1, 1], intensity = 1, range = 50_000 } = source;
    if (!Array.isArray(color) || color.length !== 3 || !color.every(value => Number.isFinite(value) && value >= 0 && value <= 1) ||
        !Number.isFinite(intensity) || intensity < 0) fail('A GLB light needs a linear RGB color in 0 to 1 and nonnegative intensity.');
    const strength = intensity / Math.PI;
    const length = Math.hypot(placed[8], placed[9], placed[10]);
    if (!placed.every(Number.isFinite) || (type !== 'point' && !(length > 1e-9 && Number.isFinite(length)))) {
      fail('A GLB light has no usable node transform.');
    }
    const z = placed.slice(8, 11);
    if (type === 'directional') {
      if (sun) fail('A light rig can have one directional light. Select a node by name.');
      sun = { toSun: z.map(n => n / length), sun: hex(color), sunStrength: strength };
      return;
    }
    if (lamps.length >= 8) fail('A light rig can have eight point or spot lights. Select a node by name.');
    const at = placed.slice(12, 15);
    if (at.some(n => Math.abs(n) > 10_000)) fail('A GLB lamp position must be within 10000m on each axis.');
    if (!Number.isFinite(range) || range <= 0 || range > 50_000) fail('A GLB lamp range must be above 0m and at most 50000m.');
    const lamp = { at, color: hex(color), strength, reach: range };
    if (type === 'spot') {
      if (!source.spot || typeof source.spot !== 'object' || Array.isArray(source.spot)) fail('A GLB spot light needs a spot definition.');
      const { innerConeAngle: inner = 0, outerConeAngle: outer = Math.PI / 4 } = source.spot;
      if (![inner, outer].every(Number.isFinite) || inner < 0 || inner >= outer || outer > Math.PI / 2) {
        fail('A GLB spot needs 0 <= inner cone < outer cone <= pi/2.');
      }
      Object.assign(lamp, { toward: z.map(n => -n / length), angle: outer * 180 / Math.PI, soft: 1 - inner / outer });
    }
    lamps.push(lamp);
  });
  if (!sun && !lamps.length) throw new Diagnostic('RG443',
    name ? `No punctual light is named ${JSON.stringify(name)} in the active GLB scene.` : 'The active GLB scene stores no punctual lights.', location);
  return { ...sun, ...(lamps.length && { lamps }) };
}

// Validate the bounded request before serializing it as a cache key. Two
// imports of one asset can keep different channels or put them in a different order.
const shapeKey = name => name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 56);
function selectedShapes(shapes, location) {
  if (shapes === undefined) return;
  if (!Array.isArray(shapes) || !shapes.length || shapes.length > shapeLimit ||
      shapes.some(name => typeof name !== 'string' || name.length > 128 || !name.trim() || /[\x00-\x1f\x7f]/.test(name))) {
    throw new Diagnostic('RG443', 'Choose 1–8 distinct GLB morph target names of 1–128 printable characters.', location);
  }
  const names = shapes.map(shapeKey);
  if (names.some(name => !name) || new Set(names).size !== names.length) {
    throw new Diagnostic('RG443', 'Selected GLB morph targets need distinct shape names after normalization, each with an ASCII letter.', location);
  }
  return names;
}

function checkCompactSkin(value, location) {
  if (typeof value !== 'boolean') throw new Diagnostic('RG443', 'compactSkin must be a Bool.', location);
}

export function glbMeshKey(path, shapes, location, compactSkin = false) {
  checkCompactSkin(compactSkin, location);
  selectedShapes(shapes, location);
  if (compactSkin) return '@mesh/' + JSON.stringify([path, shapes, true]);
  if (shapes === undefined) return path;
  return '@mesh/' + JSON.stringify([path, shapes]);
}

// Reads the static triangle geometry of a binary glTF 2.0 file as mesh parts. `decodeImage` turns embedded PNG or
// JPEG bytes into { width, height, pixels }; without it base-color textures are left out.
// docs/formats.md lists what is read and what is dropped.
// `decodeImage(bytes, maxSide)` fits the map to its requested profile. Without both callbacks, images are left out.
// `unpack(document, binary, limit, fail)` undoes Draco compression (src/draco.mjs); without it such a file is refused.
export function importGlb(bytes, location, decodeImage, toTexture, unpack, { unpackMeshopt, shapes, report, compactSkin = false } = {}) {
  checkCompactSkin(compactSkin, location);
  const aliases = selectedShapes(shapes, location);
  const fail = message => { throw new Diagnostic('RG443', message, location); };
  const list = value => value === undefined ? [] : Array.isArray(value) ? value : fail('The GLB document has an invalid table.');
  const index = (value, table, what) => Number.isInteger(value) && value >= 0 && value < table.length ? table[value] : fail(`The GLB refers to a missing ${what}.`);
  const numbers = (value, length, fallback) => value === undefined ? fallback :
    Array.isArray(value) && value.length === length && value.every(Number.isFinite) ? value : fail('The GLB has an invalid number list.');

  const { document, jsonLength } = glbDocument(bytes, fail);
  const supported = new Set(['KHR_lights_punctual', 'KHR_texture_transform', 'KHR_materials_anisotropy', 'KHR_materials_iridescence', 'KHR_materials_clearcoat', 'KHR_materials_emissive_strength',
    'KHR_materials_transmission', 'KHR_materials_ior', 'KHR_materials_volume', 'KHR_materials_dispersion']);
  if (unpackMeshopt) supported.add('EXT_meshopt_compression').add('KHR_meshopt_compression');
  if (unpack) supported.add('KHR_draco_mesh_compression');
  supported.add('KHR_mesh_quantization');
  const instancing = 'EXT_mesh_gpu_instancing';
  supported.add(instancing);
  if (document.extensions?.[instancing] !== undefined) fail('GLB instancing belongs on a mesh node.');
  const quantized = list(document.extensionsRequired).includes('KHR_mesh_quantization') ||
    list(document.extensionsUsed).includes('KHR_mesh_quantization');
  const required = list(document.extensionsRequired).filter(name => !supported.has(name));
  if (required.length) fail(`The GLB requires unsupported extensions: ${required.map(String).join(', ').slice(0, 200)}.`);
  let binary = bytes.subarray(0, 0);
  const chunk = 20 + jsonLength;
  if (chunk < bytes.length) {
    if (chunk + 8 > bytes.length || bytes.readUInt32LE(chunk + 4) !== 0x004e4942 || chunk + 8 + bytes.readUInt32LE(chunk) > bytes.length) {
      fail('The GLB has a damaged binary chunk.');
    }
    binary = bytes.subarray(chunk + 8, chunk + 8 + bytes.readUInt32LE(chunk));
  }
  if (unpackMeshopt) binary = unpackMeshopt(document, binary, glbLimit, 3 * glbTriangleLimit, fail);
  if (unpack) binary = unpack(document, binary, 3 * glbTriangleLimit, fail);
  const [buffers, views, accessors, meshes, nodes, materials, scenes] =
    ['buffers', 'bufferViews', 'accessors', 'meshes', 'nodes', 'materials', 'scenes'].map(name => list(document[name]));
  const [textures, images] = ['textures', 'images'].map(name => list(document[name]));
  if (buffers.length > 1 || buffers[0]?.uri !== undefined) fail('Geometry must be embedded in the GLB; external buffers are not read.');

  // Blender can write even a single unchanged normal target as sparse
  // deltas. Charge the full decoded size, including implicit zero rows,
  // before allocating. The budget is shared by all primitives and shapes.
  let sparseBytes = 0;
  function sparseMorph(accessor, count) {
    const { sparse } = accessor;
    if (accessor.type !== 'VEC3' || accessor.componentType !== 5126 ||
        (accessor.normalized !== undefined && accessor.normalized !== false) ||
        accessor.count !== count || count < 1 || count > 3 * glbTriangleLimit ||
        !Number.isInteger(sparse?.count) || sparse.count < 1 || sparse.count > count) {
      fail('A sparse GLB morph target needs one float VEC3 per vertex and a valid replacement count.');
    }
    if ((sparseBytes += count * 12) > glbLimit) fail('Expanded sparse GLB morph targets exceed 16 MiB.');
    const kind = sparse.indices?.componentType;
    if (![5121, 5123, 5125].includes(kind)) fail('Sparse GLB morph indices must be unsigned integers.');
    const size = componentSize[kind];
    function range(source, rows, width, alignment, packed) {
      const view = index(source?.bufferView, views, 'buffer view');
      const start = view?.byteOffset === undefined ? 0 : view.byteOffset;
      const offset = source.byteOffset === undefined ? 0 : source.byteOffset;
      const stride = view?.byteStride === undefined ? width : view.byteStride;
      if (view?.buffer !== 0 || !Number.isSafeInteger(start) || start < 0 || start % alignment ||
          !Number.isSafeInteger(offset) || offset < 0 || offset % alignment ||
          !Number.isSafeInteger(stride) || stride < width || stride > 252 || stride % alignment ||
          (packed && (view.byteStride !== undefined || view.target !== undefined)) ||
          !Number.isSafeInteger(view.byteLength) || offset + (rows - 1) * stride + width > view.byteLength ||
          !Number.isSafeInteger(buffers[0]?.byteLength) || start + view.byteLength > Math.min(binary.length, buffers[0].byteLength)) {
        fail('Sparse GLB morph data need aligned offsets and complete buffer views.');
      }
      return { start: start + offset, stride };
    }
    if (accessor.bufferView === undefined && accessor.byteOffset !== undefined) fail('A sparse GLB morph offset needs a base view.');
    const base = accessor.bufferView === undefined ? null : range(accessor, count, 12, 4, false);
    const indices = range(sparse.indices, sparse.count, size, size, true);
    const values = range(sparse.values, sparse.count, 12, 4, true);
    const data = new DataView(binary.buffer, binary.byteOffset, binary.length);
    const result = new Float32Array(count * 3);
    function copy(row, at) {
      for (let c = 0; c < 3; c++) result[row * 3 + c] = data.getFloat32(at + c * 4, true);
    }
    if (base) for (let i = 0; i < count; i++) copy(i, base.start + i * base.stride);
    let previous = -1;
    for (let i = 0; i < sparse.count; i++) {
      const at = indices.start + i * size;
      const row = size === 1 ? data.getUint8(at) : size === 2 ? data.getUint16(at, true) : data.getUint32(at, true);
      if (row <= previous || row >= count) fail('Sparse GLB morph indices must increase strictly and stay within the vertex table.');
      copy(row, values.start + i * 12);
      previous = row;
    }
    return result;
  }

  function read(accessorIndex, type, allowed, what, direction = false, morphCount) {
    const accessor = index(accessorIndex, accessors, 'accessor');
    if (!accessor) fail('The GLB has an invalid accessor.');
    if (accessor.sparse !== undefined) {
      if (morphCount === undefined) fail('Sparse accessors are supported only for float morph targets.');
      return sparseMorph(accessor, morphCount);
    }
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const size = componentSize[accessor.componentType];
    if (accessor.type !== type || !allowed.includes(accessor.componentType)) fail(`The GLB stores ${what} in an unsupported layout.`);
    if (direction && accessor.componentType !== 5126 && accessor.normalized !== true) {
      fail(`Quantized GLB ${what} must be normalized signed integers.`);
    }
    const view = index(accessor.bufferView, views, 'buffer view');
    const count = accessor.count;
    const stride = view?.byteStride ?? width * size;
    const start = (view?.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    if (!view || view.buffer !== 0 || !Number.isInteger(count) || count < 0 || count > 3 * glbTriangleLimit ||
        (accessor.byteOffset !== undefined && (!Number.isSafeInteger(accessor.byteOffset) || accessor.byteOffset < 0)) ||
        !Number.isInteger(stride) || stride < width * size || stride > 252 || !Number.isInteger(start) || start < 0 ||
        !Number.isInteger(view.byteLength) || (view.byteOffset ?? 0) + view.byteLength > binary.length ||
        (count && start + (count - 1) * stride + width * size > (view.byteOffset ?? 0) + view.byteLength)) {
      fail(`The GLB ${what} point outside its binary data.`);
    }
    const data = new DataView(binary.buffer, binary.byteOffset, binary.length);
    const get = { 5120: at => data.getInt8(at), 5122: at => data.getInt16(at, true),
      5121: at => data.getUint8(at), 5123: at => data.getUint16(at, true), 5125: at => data.getUint32(at, true),
      5126: at => data.getFloat32(at, true) }[accessor.componentType];
    const unit = accessor.normalized === true ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[accessor.componentType] ?? 1 : 1;
    const out = new Array(count * width);
    for (let item = 0; item < count; item++) for (let part = 0; part < width; part++) {
      const x = get(start + item * stride + part * size);
      out[item * width + part] = unit === 1 ? x : Math.max(-1, x / unit);
    }
    return out;
  }

  function readColors(id, count) {
    const accessor = index(id, accessors, 'accessor');
    const size = accessor?.type === 'VEC3' ? 3 : accessor?.type === 'VEC4' ? 4 : 0;
    if (!size || accessor.count !== count || (accessor.componentType === 5126
      ? accessor.normalized !== undefined && accessor.normalized !== false : accessor.normalized !== true)) {
      fail('COLOR_0 needs one linear VEC3 or VEC4 per position, with floats or normalized unsigned bytes or shorts.');
    }
    const values = read(id, accessor.type, [5121, 5123, 5126], 'vertex colors');
    if (!values.every(v => v >= 0 && v <= 1)) fail('GLB vertex colors must stay between 0 and 1.');
    return { values, size };
  }

  // KHR_texture_transform on an image reference: [offset u, offset v, rotation, scale u, scale v], and the
  // coordinate set it reads, which the extension can replace.
  function placing(reference) {
    const given = reference?.extensions?.KHR_texture_transform;
    if (given === undefined) return [0, 0, 0, 1, 1];
    if (!given || typeof given !== 'object') fail('A GLB texture transform must be an object.');
    const values = [...numbers(given.offset, 2, [0, 0]), given.rotation ?? 0, ...numbers(given.scale, 2, [1, 1])];
    if (!values.every(value => Number.isFinite(value) && Math.abs(value) <= 4096)) fail('A GLB texture transform needs numbers within 4096.');
    return values;
  }
  const coordinateSet = reference => reference?.extensions?.KHR_texture_transform?.texCoord ?? reference?.texCoord ?? 0;
  const unplaced = [0, 0, 0, 1, 1];
  const samePlacement = (a, b) => a.every((value, i) => value === b[i]);
  function repeats(reference) {
    const drawn = textures[reference?.index];
    const sampler = list(document.samplers)[drawn?.sampler];
    return drawn && (sampler?.wrapS ?? 10497) === 10497 && (sampler?.wrapT ?? 10497) === 10497;
  }
  // One filter governs every image on a part. Only infer a filter for
  // external assets if all mapped samplers explicitly agree on trilinear.
  function sampling(material, references) {
    const filter = material.extras?.riffglassFilter;
    if (filter && Number.isInteger(filter.taps) && filter.taps > 0 && filter.taps <= 8 &&
        typeof filter.linear === 'boolean') {
      const { taps, linear } = filter;
      return { soft: true, ...(taps !== 8 || linear ? { filter: { taps, linear } } : {}) };
    }
    if (references.length && references.every(reference => {
      const sampler = list(document.samplers)[textures[reference.index]?.sampler];
      return sampler?.magFilter === 9729 && sampler.minFilter === 9987;
    })) return { soft: true, filter: { taps: 1, linear: true } };
    return {};
  }
  // An image of a material as a texture, decoded once per image.
  const decoded = new Map();
  function makeTexture(width, height, pixels, side) {
    const map = toTexture(width, height, pixels);
    return side === maxTextureDimension ? { ...map, glbMaxSide: side } : map;
  }
  function baseTexture(reference) {
    if (reference === undefined || !decodeImage || !toTexture) return undefined;
    if (!reference || typeof reference !== 'object') return undefined;
    const source = index(reference.index, textures, 'texture')?.source;
    if (source === undefined) return undefined;
    if (decoded.has(source)) return decoded.get(source);
    if (decoded.size >= 32) fail('An imported mesh can use up to 32 texture images.');
    const image = index(source, images, 'image');
    let texture;
    if (image && image.bufferView !== undefined) {
      const view = index(image.bufferView, views, 'buffer view');
      const start = view?.byteOffset ?? 0;
      if (!view || view.buffer !== 0 || !Number.isInteger(start) || start < 0 || !Number.isInteger(view.byteLength) || view.byteLength < 0 ||
          start + view.byteLength > binary.length) fail('A GLB image points outside its binary data.');
      const side = glbImageSide(image);
      const picture = decodeImage(binary.subarray(start, start + view.byteLength), side);
      if (picture) texture = makeTexture(picture.width, picture.height, picture.pixels, side);
    }
    decoded.set(source, texture);
    return texture;
  }

  const faded = new Map();
  function weakened(texture, strength) {
    if (!texture || strength === 1) return texture;
    const key = `${texture.id}:${strength}`;
    if (!faded.has(key)) {
      const pixels = Buffer.from(texture.rgba, 'base64');
      for (let at = 0; at < pixels.length; at += 4) pixels[at] = Math.round(255 + strength * (pixels[at] - 255));
      faded.set(key, makeTexture(texture.width, texture.height, pixels, texture.glbMaxSide));
    }
    return faded.get(key);
  }

  // Rigged or morphed primitives derive a new frame from the deformed
  // surface. Preserve the pre-transform normal-map direction in that case.
  const spun = new Map();
  function turnedBy(texture, angle) {
    if (!texture || !angle) return texture;
    const key = `${texture.id}:${angle}`;
    if (!spun.has(key)) {
      const pixels = Buffer.from(texture.rgba, 'base64');
      const [cos, sin] = [Math.cos(angle), -Math.sin(angle)];
      const byte = value => Math.round(Math.min(1, Math.max(-1, value)) * 127.5 + 127.5);
      for (let at = 0; at < pixels.length; at += 4) {
        const [x, y] = [pixels[at] / 127.5 - 1, pixels[at + 1] / 127.5 - 1];
        [pixels[at], pixels[at + 1]] = [byte(cos * x + sin * y), byte(cos * y - sin * x)];
      }
      spun.set(key, makeTexture(texture.width, texture.height, pixels, texture.glbMaxSide));
    }
    return spun.get(key);
  }

  // A file with a skin imports as one rig: the joints of its first skin in use, parents first, followed by one fixed
  // joint for each unskinned mesh node so that every corner is bound.
  const rowMajor = m => [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]];
  const matrixOf = node => numbers(local({
    matrix: numbers(node.matrix, 16), translation: numbers(node.translation, 3),
    rotation: numbers(node.rotation, 4), scale: numbers(node.scale, 3),
  }), 16);
  // Inspect all active primitives before assigning joint slots. Reuse their decoded
  // attributes during import, charging even unreferenced vertices to the budget.
  const sourceNodeLimit = 4096;
  const bindings = compactSkin && new Map();
  function readBinding(primitive, count) {
    const { JOINTS_0: jointList, WEIGHTS_0: weightList } = primitive.attributes;
    if (jointList === undefined || weightList === undefined) fail('A skinned GLB primitive needs joints and weights.');
    if (compactSkin) {
      const joints = index(jointList, accessors, 'accessor'), weights = index(weightList, accessors, 'accessor');
      const extra = key => /^(JOINTS|WEIGHTS)_/.test(key) && key !== 'JOINTS_0' && key !== 'WEIGHTS_0';
      if (Object.keys(primitive.attributes).some(extra) || ![false, undefined].includes(joints.normalized) ||
          (weights.componentType === 5126 ? ![false, undefined].includes(weights.normalized) : weights.normalized !== true) ||
          joints.count !== count || weights.count !== count) fail('Skin compaction needs one valid set of four joints and weights per vertex.');
    }
    const picks = read(jointList, 'VEC4', [5121, 5123], 'joints');
    const shares = read(weightList, 'VEC4', [5121, 5123, 5126], 'weights');
    if (picks.length !== count * 4 || shares.length !== count * 4) fail('The GLB joints and weights do not match its vertices.');
    return { picks, shares };
  }
  function requiredNodes(active, parentOf, source, members, skin) {
    const keep = new Set();
    function retain(at) {
      for (; at !== undefined && !keep.has(at); at = parentOf.get(at)) keep.add(at);
    }
    let vertices = 0;
    for (const at of active.keys()) {
      const node = nodes[at];
      if (node.mesh === undefined) continue;
      if (node.skin === undefined) { retain(at); continue; } // fixed attachment
      if (node.skin !== skin) fail('A GLB with more than one skin in use is not supported.');
      for (const primitive of list(index(node.mesh, meshes, 'mesh')?.primitives)) {
        if (bindings.has(primitive)) continue;
        if (bindings.size >= 512) fail('Skin compaction supports up to 512 distinct skinned primitives.');
        const count = index(primitive?.attributes?.POSITION, accessors, 'position accessor')?.count;
        if (!Number.isInteger(count) || count < 1 || (vertices += count) > 3 * glbTriangleLimit) fail('Too many or invalid skinned vertices for skin compaction.');
        const binding = readBinding(primitive, count);
        bindings.set(primitive, binding);
        const { picks, shares } = binding;
        for (let base = 0; base < picks.length; base += 4) {
          let weighted = false;
          for (let i = base; i < base + 4; i++) {
            if (picks[i] >= members.length || !Number.isFinite(shares[i]) || shares[i] < 0) fail('Invalid GLB joint index or weight for skin compaction.');
            if (shares[i] > 0) { retain(members[picks[i]]); weighted = true; }
          }
          if (!weighted) fail('A GLB vertex has no joint weights.');
        }
      }
    }
    for (const animation of list(document.animations)) for (const channel of list(animation?.channels)) {
      const target = channel?.target;
      if (!['translation', 'rotation', 'scale'].includes(target?.path)) continue;
      const node = index(target.node, nodes, 'animation node');
      if (source.has(target.node) && !keep.has(target.node)) fail('Skin compaction would discard an animated joint.');
      if (keep.has(target.node) && (!source.has(target.node) || node.matrix !== undefined)) {
        fail('Skin compaction cannot preserve an animated fixed transform affecting the rig.');
      }
    }
    return keep;
  }
  let rig;
  function readRig() {
    const skins = list(document.skins);
    const parentOf = new Map(), active = compactSkin && new Map();
    if (compactSkin) {
      // Traversal order also gives the depth of every active joint in linear time.
      function add(at, depth) {
        if (!index(at, nodes, 'node') || active.has(at)) fail('Skin compaction requires a valid node tree.');
        active.set(at, depth);
      }
      for (const root of roots) add(root, 0);
      for (const [at, depth] of active) for (const child of list(nodes[at].children)) {
        add(child, depth + 1);
        parentOf.set(child, at);
      }
    }
    const user = nodes.find((node, at) => (!compactSkin || active.has(at)) && node && typeof node === 'object' && node.mesh !== undefined && node.skin !== undefined);
    if (!user) return;
    const skin = index(user.skin, skins, 'skin');
    const members = list(skin?.joints);
    const limit = compactSkin ? sourceNodeLimit : rigJointLimit;
    if (!members.length || members.length > limit || new Set(members).size !== members.length) fail(`A skin needs 1–${limit} distinct joints.`);
    members.forEach(member => index(member, nodes, 'joint') ?? fail('The GLB refers to a missing joint.'));
    if (compactSkin && members.some(member => !active.has(member))) fail('Skin compaction needs all joints in the active scene.');
    if (!compactSkin) nodes.forEach((node, at) => { for (const child of list(node?.children)) parentOf.set(child, at); });
    const chain = member => {
      const up = [];
      for (let at = parentOf.get(member); at !== undefined; at = parentOf.get(at)) {
        if (up.length > 4096) fail('The GLB node tree is invalid.');
        up.push(at);
      }
      return up;
    };
    const depth = active || new Map(members.map(member => [member, chain(member).length]));
    const source = compactSkin && new Map(members.map((member, at) => [member, at]));
    const keep = compactSkin && requiredNodes(active, parentOf, source, members, user.skin);
    if (compactSkin && skin.inverseBindMatrices !== undefined) {
      const accessor = index(skin.inverseBindMatrices, accessors, 'inverse bind accessor');
      if (accessor.count !== members.length || (accessor.normalized !== undefined && accessor.normalized !== false)) {
        fail('The GLB inverse bind matrices do not match its joints.');
      }
    }
    const inverses = skin.inverseBindMatrices === undefined ? undefined : read(skin.inverseBindMatrices, 'MAT4', [5126], 'inverse bind matrices');
    if (inverses && inverses.length !== members.length * 16) fail('The GLB inverse bind matrices do not match its joints.');
    if (compactSkin && inverses && !inverses.every((x, i) => Number.isFinite(x) && (i % 4 !== 3 || x === (i % 16 === 15 ? 1 : 0)))) {
      fail('A GLB skin needs finite, affine inverse bind matrices.');
    }
    const taken = new Set();
    const named = (text, at) => {
      let name = typeof text === 'string' ? text.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 56) : '';
      if (!name || taken.has(name)) name = `${name || 'joint'}-${at + 1}`;
      if (taken.has(name)) fail('The GLB joint names cannot be told apart.');
      taken.add(name);
      return name;
    };
    // Assign names before filtering so that dropping an earlier namesake
    // cannot change a retained joint's suffix. Stable ties follow source order.
    const all = [...members].sort((a, b) => depth.get(a) - depth.get(b));
    const labels = keep && new Map(all.map((member, at) => [member, named(nodes[member].name, at)]));
    const order = keep ? all.filter(member => keep.has(member)) : all;
    if (order.length > rigJointLimit) fail(`Weighted joints and their ancestors exceed ${rigJointLimit} joints.`);
    const slot = new Map(order.map((member, at) => [member, at]));
    const joints = [];
    const rest = [];
    const before = [];
    const inverse = [];
    const worlds = [];
    order.forEach((member, at) => {
      const node = nodes[member];
      const up = chain(member);
      const stop = up.findIndex(ancestor => slot.has(ancestor));
      const between = (stop < 0 ? up : up.slice(0, stop)).reverse();
      let fixed = identity;
      for (const ancestor of between) fixed = multiply(fixed, matrixOf(nodes[ancestor] ?? {}));
      let pose = [...numbers(node.translation, 3, [0, 0, 0]), ...numbers(node.rotation, 4, [0, 0, 0, 1]), ...numbers(node.scale, 3, [1, 1, 1])];
      if (node.matrix !== undefined) {
        fixed = multiply(fixed, numbers(node.matrix, 16));
        pose = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1];
      }
      const parent = stop < 0 ? undefined : slot.get(up[stop]);
      const world = multiply(parent === undefined ? fixed : multiply(worlds[parent], fixed), matrixOf(node.matrix !== undefined ? {} : node));
      worlds.push(world);
      joints.push({ name: labels ? labels.get(member) : named(node.name, at), ...(parent !== undefined && { parent: joints[parent].name }), at: [world[12], world[13], world[14]] });
      rest.push(pose);
      before.push(between.length || node.matrix !== undefined ? rowMajor(fixed) : null);
      const offset = (source ? source.get(member) : members.indexOf(member)) * 16;
      inverse.push(inverses ? rowMajor(inverses.slice(offset, offset + 16)) : rowMajor(identity));
    });
    rig = { skin: user.skin, members, slot, joints, rest, before, inverse, named, chain, fixed: new Map() };
  }
  // The fixed joint of an unskinned mesh node: it follows the nearest joint above the node.
  function fixedJoint(nodeIndex, world) {
    if (rig.fixed.has(nodeIndex)) return rig.fixed.get(nodeIndex);
    const up = rig.chain(nodeIndex);
    // A rigid mesh attached directly to a retained joint must follow that
    // joint's own animation. Its transform is already in the parent pose.
    const direct = compactSkin && rig.slot.has(nodeIndex);
    const stop = up.findIndex(ancestor => rig.slot.has(ancestor));
    const parent = direct ? nodeIndex : up[stop];
    let fixed = identity;
    if (!direct) {
      for (const ancestor of [...(stop < 0 ? up : up.slice(0, stop)).reverse(), nodeIndex]) fixed = multiply(fixed, matrixOf(nodes[ancestor] ?? {}));
    }
    const back = invert(rowMajor(world)) ?? fail('A GLB node has a transform that cannot be undone.');
    const at = rig.joints.length;
    if (at >= rigJointLimit) fail(`An imported rig has up to ${rigJointLimit} joints, counting one for each unskinned mesh node.`);
    rig.joints.push({ name: rig.named(`fixed-${nodes[nodeIndex].name ?? ''}`, rig.members.length + rig.fixed.size),
      ...(parent !== undefined && { parent: rig.joints[rig.slot.get(parent)].name }), at: [world[12], world[13], world[14]] });
    rig.rest.push([0, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
    rig.before.push(rowMajor(fixed));
    rig.inverse.push(back);
    rig.fixed.set(nodeIndex, at);
    return at;
  }
  // Allocate once per animation, including unnamed clips. Independent
  // counters could attach another animation's expressions to a joint clip.
  const animationNames = new Map(), usedNames = new Set();
  function animationName(animation) {
    if (animationNames.has(animation)) return animationNames.get(animation);
    const base = typeof animation.name === 'string' ?
      animation.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 56) : '';
    let name = base;
    for (let i = animationNames.size + 1; !name || usedNames.has(name); i++) name = (base || 'clip') + '-' + i;
    animationNames.set(animation, name);
    usedNames.add(name);
    return name;
  }

  // glTF allows normalized integer keys for quaternions and weights.
  // Normalize only quaternion keyframes after conversion, never cubic slopes.
  function unitKeys(id, type, what) {
    const output = index(id, accessors, 'animation accessor');
    const float = output?.componentType === 5126;
    if (float ? output.normalized !== undefined && output.normalized !== false : output?.normalized !== true) {
      fail(`The GLB ${what} must use floats or normalized integers.`);
    }
    return read(id, type, [5120, 5121, 5122, 5123, 5126], what);
  }

  function readClips() {
    const clips = [];
    for (const animation of list(document.animations)) {
      if (clips.length === clipLimit) break;
      const samplers = list(animation?.samplers);
      const tracks = [];
      const seen = new Set();
      let duration = 0;
      for (const channel of list(animation?.channels)) {
        const path = channel?.target?.path;
        const joint = rig.slot.get(channel?.target?.node);
        if (joint === undefined || !['translation', 'rotation', 'scale'].includes(path) || seen.has(`${joint}/${path}`)) continue;
        seen.add(`${joint}/${path}`);
        const sampler = index(channel.sampler, samplers, 'animation sampler');
        const mode = sampler?.interpolation ?? 'LINEAR';
        if (!['LINEAR', 'STEP', 'CUBICSPLINE'].includes(mode)) fail('A GLB animation uses an unknown interpolation.');
        const times = animationTimes(animation, sampler);
        const width = path === 'rotation' ? 4 : 3;
        const values = path === 'rotation' ? unitKeys(sampler.output, 'VEC4', 'animation rotations') :
          read(sampler.output, 'VEC3', [5126], 'animation values');
        const cubic = mode === 'CUBICSPLINE';
        const stride = width * (cubic ? 3 : 1);
        if (times.length < (cubic ? 2 : 1) || values.length !== times.length * stride || !values.every(Number.isFinite) ||
            !times.every((time, at) => Number.isFinite(time) && time >= 0 && (at === 0 ||
              (cubic ? time > times[at - 1] : time >= times[at - 1])))) fail('A GLB animation has keys that do not match its times.');
        if (path === 'rotation') {
          // Derivatives can be zero and their lengths have meaning.
          for (let at = cubic ? width : 0; at < values.length; at += stride) {
            const length = Math.hypot(values[at], values[at + 1], values[at + 2], values[at + 3]);
            if (!(length > 1e-6)) fail('A GLB animation has a rotation of zero length.');
            for (let part = 0; part < 4; part++) values[at + part] /= length;
          }
        }
        duration = Math.max(duration, times.at(-1));
        tracks.push({ joint, path, step: mode === 'STEP', ...(cubic && { cubic }), times, values });
      }
      if (!tracks.length) continue;
      const name = animationName(animation);
      clips.push({ name, duration: Math.max(duration, 1 / 1000), loop: animation.extras?.riffglassLoop !== false, tracks });
    }
    return clips;
  }

  // Target names come from the mesh's `extras.targetNames`, the convention exporters share; unnamed ones are numbered.
  const shapeNames = new Map();
  function shapeName(mesh, slot) {
    if (!shapeNames.has(mesh)) shapeNames.set(mesh, []);
    const known = shapeNames.get(mesh);
    if (!known[slot]) {
      const given = list(mesh.extras?.targetNames)[slot];
      let name = typeof given === 'string' ? shapeKey(given) : '';
      const base = name || 'shape';
      let suffix = slot + 1;
      while (!name || known.includes(name)) name = `${base}-${suffix++}`;
      known[slot] = name;
    }
    return known[slot];
  }

  // Keep original slots through animation decoding. Source order may differ
  // between meshes in one scene, even when they share the same controls.
  const selections = new Map();
  function shapeSlots(mesh, sourceCount) {
    if (!shapes) return Array.from({ length: Math.min(sourceCount, shapeLimit) },
      (_, slot) => ({ slot, name: shapeName(mesh, slot) }));
    const cached = selections.get(mesh);
    if (cached) {
      if (cached.sourceCount !== sourceCount) fail('A GLB mesh must have the same number of morph targets on every primitive.');
      return cached.slots;
    }
    const names = sourceCount ? list(mesh.extras?.targetNames) : [];
    const slots = [];
    for (const [i, requested] of shapes.entries()) {
      const slot = names.indexOf(requested);
      if (slot < 0 || slot >= sourceCount) continue;
      const duplicate = names.indexOf(requested, slot + 1);
      if (duplicate >= 0 && duplicate < sourceCount) fail('The GLB mesh repeats morph target ' + JSON.stringify(requested) + '.');
      slots.push({ slot, name: aliases[i] });
    }
    selections.set(mesh, { sourceCount, slots });
    return slots;
  }

  // Keep CLI diagnostics bounded even when a file has many meshes or long names.
  const reported = new Set(), summaries = [];
  let remainingNames = 64;
  function describeShapes(mesh, index, sourceCount, slots) {
    if (!report || !sourceCount || (!shapes && sourceCount === slots.length) || reported.has(index)) return;
    reported.add(index);
    if (summaries.length >= 8) return;
    const labels = list(mesh.extras?.targetNames);
    const label = i => typeof labels[i] === 'string' && labels[i].length <= 128 ? labels[i] : null;
    const available = Array.from({ length: Math.min(remainingNames, sourceCount) }, (_, i) => label(i));
    remainingNames -= available.length;
    summaries.push({ mesh: index, sourceCount, available, dropped: sourceCount - slots.length,
      kept: slots.map(({ slot, name }) => ({ slot, source: label(slot), name })) });
  }

  // The exporter keys every target at common times. Remove a redundant
  // key only if the compact curve reproduces its value AND both slopes.
  function morphCurve(shape, keys) {
    const plain = ({ time, amount }) => ({ time, amount });
    const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
    if (keys.every((b, i) => {
      if (!i) return true;
      const a = keys[i - 1], rate = (b.amount - a.amount) / (b.time - a.time);
      return near(a.outgoing, rate) && near(b.incoming, rate);
    })) return { shape, easing: 'linear', keys: keys.map(plain) };
    const flat = key => !key.incoming && !key.outgoing;
    if (flat(keys[0]) && flat(keys.at(-1))) {
      const compact = keys.filter(flat);
      let right = 1;
      if (keys.every(key => {
        while (key.time > compact[right].time) right++;
        if (flat(key)) return true;
        const a = compact[right - 1], b = compact[right];
        const width = b.time - a.time, t = (key.time - a.time) / width;
        const value = a.amount + (b.amount - a.amount) * t * t * (3 - 2 * t);
        const rate = (b.amount - a.amount) / width * 6 * t * (1 - t);
        return near(value, key.amount) && near(rate, key.incoming) && near(rate, key.outgoing);
      })) return { shape, easing: 'smooth', keys: compact.map(plain) };
    }
    return { shape, easing: 'cubic', keys };
  }

  function animationTimes(animation, sampler) {
    const times = read(sampler.input, 'SCALAR', [5126], 'animation times');
    const period = animation.extras?.riffglassPeriod;
    // Only recover precision hidden by float32. Unknown or conflicting
    // metadata never changes the timeline defined by the accessors.
    if (animation.extras?.riffglassLoop === true && Number.isFinite(period) && period > 0 &&
        times.at(-1) > 0 && Math.fround(period) === times.at(-1) && (times.length === 1 || times.at(-2) < period)) {
      times[times.length - 1] = period;
    }
    return times;
  }
  // Animations of morph weights become shape clips.
  function readShapeClips() {
    const clips = [];
    for (const animation of list(document.animations)) {
      if (clips.length === clipLimit) break;
      const samplers = list(animation?.samplers);
      const tracks = [];
      for (const channel of list(animation?.channels)) {
        const selected = shaped.get(channel?.target?.node);
        if (channel?.target?.path !== 'weights' || !selected) continue;
        const sampler = index(channel.sampler, samplers, 'animation sampler');
        const mode = sampler?.interpolation ?? 'LINEAR';
        if (!['LINEAR', 'STEP', 'CUBICSPLINE'].includes(mode)) fail('A GLB animation uses an unknown interpolation.');
        const times = animationTimes(animation, sampler);
        const values = unitKeys(sampler.output, 'SCALAR', 'animation weights');
        const cubic = mode === 'CUBICSPLINE';
        const stride = values.length / times.length;
        const width = stride / (cubic ? 3 : 1);
        if (times.length < (cubic ? 2 : 1) || !Number.isInteger(width) || (shapes ? width !== selected.sourceCount : width < selected.slots.length) ||
            !values.every(Number.isFinite) ||
            !times.every((time, at) => Number.isFinite(time) && time >= 0 && (at === 0 ||
              (cubic ? time > times[at - 1] : time >= times[at - 1])))) fail('A GLB animation has keys that do not match its times.');
        // Keep the last value of a repeated time. Bound memory for dense
        // baked tracks while retaining the first and last samples.
        let kept = times.map((_, at) => at).filter(at => at === times.length - 1 || times[at + 1] > times[at]);
        if (kept.length > 4096) kept = Array.from({ length: 4096 }, (_, at) => kept[Math.round(at * (kept.length - 1) / 4095)]);
        for (const { slot, name: shape } of selected.slots) {
          const previous = tracks.find(track => track.shape === shape);
          if (previous && !shapes) continue;
          const keys = kept.map(at => {
            const offset = at * stride + slot;
            return { time: times[at], amount: Math.min(Math.max(values[offset + (cubic ? width : 0)], -1), 2),
              ...(cubic && { incoming: values[offset], outgoing: values[offset + 2 * width] }) };
          });
          const track = cubic ? morphCurve(shape, keys) : { shape, easing: mode === 'STEP' ? 'step' : 'linear', keys };
          if (!previous) tracks.push(track);
          else if (JSON.stringify(previous) !== JSON.stringify(track)) fail('A GLB animation has conflicting weights for shape ' + shape + '.');
        }
      }
      if (!tracks.length) continue;
      const name = animationName(animation);
      const loop = animation.extras?.riffglassLoop;
      clips.push({ name, tracks, ...(typeof loop === 'boolean' && { loop }) });
    }
    return clips;
  }

  // EXT_mesh_gpu_instancing applies to the mesh alone. Children still use
  // the ordinary node transform. Expand into editable meshFile corners,
  // reusing the same material, winding and normal path as ordinary nodes.
  let animated, instanceVertices = 0, instanceTriangles = 0;
  function readInstances(node, path, nodeIndex, placed) {
    const extension = node.extensions?.[instancing];
    if (extension === undefined) return;
    const attributes = extension?.attributes;
    const keys = attributes && typeof attributes === 'object' && !Array.isArray(attributes) ? Object.keys(attributes) : [];
    if (!keys.length || node.mesh === undefined) fail('GLB instancing needs a mesh node and at least one instance attribute.');
    if (node.skin !== undefined || node.weights !== undefined) fail('GLB instancing supports static meshes without skins or morph weights.');
    const mesh = index(node.mesh, meshes, 'mesh');
    const primitives = list(mesh?.primitives);
    if (!primitives.length || mesh.weights !== undefined) fail('An instanced GLB mesh needs static triangle primitives.');
    if (!animated) {
      animated = new Set();
      for (const animation of list(document.animations)) for (const channel of list(animation?.channels)) animated.add(channel?.target?.node);
    }
    for (const at of [...path, nodeIndex]) {
      const parent = nodes[at];
      if (animated.has(at)) fail('An instanced GLB mesh and its ancestors must be static.');
      const m = parent.matrix;
      if (m && (parent.translation || parent.rotation || parent.scale || m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1) ||
          parent.rotation && Math.abs(Math.hypot(...parent.rotation) - 1) > 1e-4) fail('Invalid GLB instance node transform.');
    }
    if (keys.some(key => !['TRANSLATION', 'ROTATION', 'SCALE'].includes(key))) {
      fail('Unsupported GLB instance attribute. Only TRANSLATION, ROTATION and SCALE are supported.');
    }
    const count = index(attributes[keys[0]], accessors, 'instance accessor')?.count;
    if (!Number.isInteger(count) || count < 1 || count > glbTriangleLimit) fail('Invalid GLB instance count.');
    // Preflight all primitives before decoding, including unused vertices,
    // degenerate faces and repeated references to the same source geometry.
    for (const primitive of primitives) {
      const vertices = index(primitive?.attributes?.POSITION, accessors, 'position accessor')?.count;
      const corners = primitive.indices === undefined ? vertices : index(primitive.indices, accessors, 'index accessor')?.count;
      if (!Number.isInteger(vertices) || vertices < 3 || !Number.isInteger(corners) || corners < 3 || corners % 3 ||
          (instanceVertices += vertices * count) > glbTriangleLimit * 3 ||
          (instanceTriangles += corners / 3 * count) > glbTriangleLimit) {
        fail('GLB instance expansion exceeds the vertex or triangle limit, or has invalid counts.');
      }
      if (list(primitive.targets).length) fail('Instanced GLB morph targets are not supported.');
    }
    const data = {};
    for (const key of keys) {
      const id = attributes[key], accessor = index(id, accessors, 'instance accessor');
      if (accessor?.count !== count) fail('GLB instance attributes need equal counts.');
      const rotation = key === 'ROTATION', size = componentSize[accessor.componentType];
      if (accessor.sparse !== undefined) fail('Sparse GLB instance attributes are not supported.');
      const view = index(accessor.bufferView, views, 'instance buffer view');
      const offset = (n, alignment) => n === undefined || Number.isSafeInteger(n) && n >= 0 && n % alignment === 0;
      if (!view || !offset(view.byteOffset, size) || !offset(accessor.byteOffset, 4) ||
          view.target !== undefined && view.target !== 34962 ||
          view.byteStride !== undefined && (!Number.isInteger(view.byteStride) || view.byteStride < 4 || view.byteStride % 4) ||
          !Number.isInteger(buffers[0]?.byteLength) || buffers[0].byteLength > binary.length ||
          (view.byteOffset ?? 0) + view.byteLength > buffers[0].byteLength ||
          accessor.componentType === 5126 && accessor.normalized !== undefined && accessor.normalized !== false) {
        fail('Invalid GLB instance accessor layout.');
      }
      const values = read(id, rotation ? 'VEC4' : 'VEC3', rotation ? [5120, 5122, 5126] : [5126], 'instance ' + key, rotation);
      if (!values.every(Number.isFinite)) fail('GLB instance transforms must be finite.');
      if (rotation) {
        // Quantization can perturb the norm by one integer step across
        // four components. Normalize rounding errors, reject invalid poses.
        const tolerance = size === 1 ? 1 / 127 : size === 2 ? 1 / 32767 : 1e-4;
        for (let i = 0; i < values.length; i += 4) {
          const length = Math.hypot(values[i], values[i + 1], values[i + 2], values[i + 3]);
          if (Math.abs(length - 1) > tolerance) fail('A GLB instance rotation needs a unit quaternion.');
          for (let j = i; j < i + 4; j++) values[j] /= length;
        }
      }
      data[key] = values;
    }
    return { count, matrix(i) {
      return multiply(placed, local({
        translation: data.TRANSLATION?.slice(i * 3, i * 3 + 3),
        rotation: data.ROTATION?.slice(i * 4, i * 4 + 4),
        scale: data.SCALE?.slice(i * 3, i * 3 + 3),
      }));
    } };
  }

  const shaped = new Map();
  const parts = [];
  const names = new Map();
  // Reserve explicit IDs before choosing generated labels for unnamed surfaces.
  const nodeKeys = new Set();
  for (const node of nodes) if (Number.isInteger(node?.mesh)) {
    const key = node.extras?.riffglassPart ?? meshes[node.mesh]?.extras?.riffglassMeshPart;
    if (typeof key === 'string') nodeKeys.add(key);
  }
  let triangles = 0;
  let visited = 0;
  function visit(nodeIndex, parent, path) {
    const node = index(nodeIndex, nodes, 'node');
    if (!node || typeof node !== 'object' || path.includes(nodeIndex) || ++visited > 4096) fail('The GLB node tree is invalid.');
    const placed = multiply(parent, matrixOf(node));
    // Skinned geometry stays where its bind pose puts it; its node transform does not apply.
    const skinned = rig && node.skin !== undefined && node.mesh !== undefined;
    if (skinned && node.skin !== rig.skin) fail('A GLB with more than one skin in use is not supported.');
    const batch = readInstances(node, path, nodeIndex, placed);
    if (node.mesh !== undefined) {
      const mesh = index(node.mesh, meshes, 'mesh');
      if (mesh?.extensions?.[instancing] !== undefined) fail('GLB instancing belongs on a mesh node.');
      // A part node can own several distinct materials. Only its own
      // primitives can share its ID, even when reading an edited file.
      const embedded = mesh?.extras?.riffglassMeshPart;
      const part = node.extras?.riffglassPart === undefined ? embedded : node.extras.riffglassPart;
      if (part !== undefined) {
        if (typeof part !== 'string' || part.length > 128 || !nodePartKey.test(part)) fail('The GLB has an invalid part ID on a node.');
        if (embedded !== undefined && embedded !== part) fail(`The GLB mesh and node disagree about part "${part}".`);
        if (names.has(part)) fail(`The GLB has a repeated part node "${part}". Give each part a unique ID.`);
      }
      for (const primitive of list(mesh?.primitives)) {
        if (!primitive || typeof primitive !== 'object' || !primitive.attributes) fail('The GLB has an invalid primitive.');
        if ((primitive.mode ?? 4) !== 4) fail('Only triangle lists are supported; points, lines, strips and fans are not.');
        if (primitive.extensions?.[instancing] !== undefined) fail('GLB instancing belongs on a mesh node.');
        const positions = read(primitive.attributes.POSITION, 'VEC3', quantized ? [5120, 5121, 5122, 5123, 5126] : [5126], 'positions');
        const count = positions.length / 3;
        const paint = primitive.attributes.COLOR_0 === undefined ? undefined : readColors(primitive.attributes.COLOR_0, count);
        const colors = paint && [];
        let alpha, variedAlpha = false;
        const indices = primitive.indices === undefined ? Array.from({ length: count }, (_, at) => at) :
          read(primitive.indices, 'SCALAR', [5121, 5123, 5125], 'indices');
        if (indices.length % 3) fail('A triangle list needs a multiple of three indices.');
        // Keep the standard set numbers, even when only the second atlas
        // has an image today. Other pairs are packed in order of use.
        const used = list(materials)[primitive.material] ?? {};
        const mapsInFile = { texture: used.pbrMetallicRoughness?.baseColorTexture,
          surfaceMap: used.pbrMetallicRoughness?.metallicRoughnessTexture, normalMap: used.normalTexture,
          glowMap: used.emissiveTexture, shadeMap: used.occlusionTexture };
        const references = Object.values(mapsInFile).filter(map => map?.index !== undefined &&
          Number.isInteger(coordinateSet(map)) && primitive.attributes[`TEXCOORD_${coordinateSet(map)}`] !== undefined);
        const sets = [...new Set(references.map(coordinateSet))];
        if (sets.length > 2) fail('A GLB material can read up to two texture coordinate sets.');
        if (sets.every(set => set === 0 || set === 1) &&
            primitive.attributes.TEXCOORD_0 !== undefined && primitive.attributes.TEXCOORD_1 !== undefined) {
          sets.splice(0, sets.length, 0, 1);
        }
        const first = references[0];
        const layout = sets[0] ?? 0;
        const readLayout = set => {
          const accessor = primitive.attributes[`TEXCOORD_${set}`];
          if (accessor === undefined) return;
          const values = read(accessor, 'VEC2', quantized ? [5120, 5121, 5122, 5123, 5126] : [5121, 5123, 5126], 'texture coordinates');
          if (values.length !== count * 2 || !values.every(Number.isFinite)) fail('The GLB texture coordinates do not match its vertices.');
          return values;
        };
        const coordinates = readLayout(layout);
        const extra = sets.length === 2 ? readLayout(sets[1]) : undefined;
        const uvs = coordinates && [], uvs1 = extra && [];
        // Targets add to the authored frame before skinning. A normal-only
        // target can animate the lighting without changing the silhouette.
        const stored = primitive.attributes.NORMAL === undefined ? undefined :
          read(primitive.attributes.NORMAL, 'VEC3', quantized ? [5120, 5122, 5126] : [5126], 'normals', true);
        if (stored && stored.length !== count * 3) fail('The GLB normals do not match its vertices.');
        const leans = stored && [];
        const vectors = stored && primitive.attributes.TANGENT !== undefined ?
          read(primitive.attributes.TANGENT, 'VEC4', quantized ? [5120, 5122, 5126] : [5126], 'tangents', true) : undefined;
        if (vectors && (vectors.length !== count * 4 || !vectors.every((value, index) =>
          index % 4 === 3 ? Math.abs(value) === 1 : Number.isFinite(value)))) {
          fail('The GLB needs a finite tangent with handedness +1 or -1 for each vertex.');
        }
        const tangents = vectors && [];
        // Coordinates past 0 to 1 repeat the image when its sampler says so (glTF's default). They are moved and
        // shrunk by whole counts to fit 0 to 1, and the part repeats its images by those counts: the same picture.
        // Under any other wrap, or past 64 repeats, the coordinates stay as they are and each pixel past the image
        // reads its edge texel.
        let repeat;
        // Keep an independent uniform scale on a repeating normal texture, even if it is the only map.
        // Folding it into the layout would also scale the paint and lose repeats above 64.
        const normal = used.normalTexture;
        let shift = first && coordinates ? placing(first) : unplaced;
        let normalRepeat;
        if (normal && coordinates && coordinateSet(normal) === layout && repeats(normal)) {
          const placement = placing(normal);
          const count = placement[3];
          const other = references.find(map => map !== normal && coordinateSet(map) === layout);
          if (count > 1 && count <= 256 && samePlacement(placement, [0, 0, 0, count, count]) &&
              (!other || samePlacement(placing(other), unplaced))) {
            normalRepeat = count;
            shift = unplaced;
          }
        }
        // A shared transform fits in the original layout. With independent
        // transforms keep both original sets. Every map can then be edited,
        // drawn and exported without inverting another map's transform.
        let independent = sets.length > 1 || references.some(map => !(map === normal && normalRepeat) &&
          (!samePlacement(placing(map), shift) || repeats(map) !== repeats(first)));
        if (!independent && !samePlacement(shift, unplaced)) {
          const [cos, sin] = [Math.cos(shift[2]), Math.sin(shift[2])];
          for (let at = 0; at < coordinates.length; at += 2) {
            const [u, v] = [coordinates[at] * shift[3], coordinates[at + 1] * shift[4]];
            [coordinates[at], coordinates[at + 1]] = [cos * u + sin * v + shift[0], cos * v - sin * u + shift[1]];
          }
        }
        const image = reference => references.includes(reference) ? baseTexture(reference) : undefined;
        if (!independent && repeats(first) && coordinates?.some(value => value < -1e-6 || value > 1 + 1e-6)) {
          const fit = [0, 1].map(axis => {
            let [low, high] = [Infinity, -Infinity];
            for (let at = axis; at < coordinates.length; at += 2) [low, high] = [Math.min(low, coordinates[at]), Math.max(high, coordinates[at])];
            const start = Math.floor(low + 1e-6);
            return [start, Math.max(1, Math.ceil(high - start - 1e-6))];
          });
          // Dropping an integer number of base periods can still change
          // the phase of a fractional normal repeat. Preserve it exactly.
          if (normalRepeat && fit.some(([start]) => !Number.isInteger(start * normalRepeat))) independent = true;
          else if (fit.every(([, count]) => count <= 64)) {
            for (let at = 0; at < coordinates.length; at++) coordinates[at] = (coordinates[at] - fit[at & 1][0]) / fit[at & 1][1];
            repeat = fit.map(([, count]) => count);
          }
        }
        if (independent) normalRepeat = undefined;
        let influence;
        if (skinned) {
          const { picks, shares } = compactSkin ? bindings.get(primitive) : readBinding(primitive, count);
          influence = Array.from({ length: count }, (_, at) => {
            const pairs = [];
            for (let part = 0; part < 4; part++) {
              const share = shares[at * 4 + part];
              if (!(share > 0)) continue;
              const joint = rig.slot.get(rig.members[picks[at * 4 + part]]);
              if (joint === undefined || !Number.isFinite(share)) fail('A GLB vertex is bound to a missing joint.');
              pairs.push([joint, share]);
            }
            const total = pairs.reduce((sum, pair) => sum + pair[1], 0);
            if (!(total > 0)) fail('A GLB vertex has no joint weights.');
            return pairs.map(([joint, share]) => [joint, share / total]);
          });
        } else if (rig) {
          const whole = [[fixedJoint(nodeIndex, placed), 1]];
          influence = Array.from({ length: count }, () => whole);
        }
        // The offsets of a direction must use exactly the same divisor
        // as its base vector when the node transform changes its length.
        const source = list(primitive.targets);
        const slots = shapeSlots(mesh, source.length);
        const targets = slots.map(({ slot, name }) => {
          const target = source[slot];
          function attribute(key, base, what) {
            if (target?.[key] === undefined) return;
            if (!base) fail(`A GLB morph target needs a base ${key} attribute.`);
            const values = read(target[key], 'VEC3', quantized ? [5120, 5122, 5126] : [5126],
              'morph target ' + what, key !== 'POSITION', count);
            if (values.length !== count * 3 || !values.every(value => Number.isFinite(value) && Math.abs(value) <= 500)) {
              fail(`The GLB morph target ${what} do not match its vertices.`);
            }
            return values;
          }
          const moves = attribute('POSITION', positions, 'positions');
          const normals = attribute('NORMAL', stored, 'normals');
          const tangents = attribute('TANGENT', vectors, 'tangents');
          if (!moves && !normals && !tangents) fail('A GLB morph target needs position, normal or tangent offsets.');
          return { name, moves, normals, tangents, faces: [],
            ...(normals && { normalDeltas: [] }), ...(tangents && { tangentDeltas: [] }) };
        });
        const bind = influence && [];
        let curved = Boolean(stored && (rig || targets.length || batch));
        const polygons = [];
        function append(matrix) {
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
          if (batch && (!Number.isFinite(determinant) || determinant === 0)) fail('A GLB instance has a singular transform.');
          const axes = [0, 1, 2].map(column => [matrix[column * 4], matrix[column * 4 + 1], matrix[column * 4 + 2]]);
          const product = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
          const cofactors = [product(axes[1], axes[2]), product(axes[2], axes[0]), product(axes[0], axes[1])];
          const turnRows = [0, 1, 2].map(row => cofactors.map(column => column[row] * Math.sign(determinant || 1)));
          const vector = (values, item, stride, rows) => {
            const i = item * stride;
            return rows.map(row => row[0] * values[i] + row[1] * values[i + 1] + row[2] * values[i + 2]);
          };
          const linear = [0, 1, 2].map(row => axes.map(column => column[row]));
          const direction = (values, base, item, rows, stride) => {
            const length = Math.hypot(...vector(base, item, stride, rows));
            if (!(length > 1e-12)) return [0, 0, 0];
            const delta = vector(values, item, 3, rows).map(x => x / length);
            if (delta.some(x => !Number.isFinite(Math.fround(x)))) fail('A GLB morph direction exceeds the float32 range.');
            return delta;
          };
          // Deltas use only the vertex and node transform, unlike base
          // normals which can fall back to a particular face. Share each
          // immutable vector within this primitive, preserving corner order
          // and never touching directions on unused or degenerate rows.
          function byVertex(convert) {
            if (primitive.indices === undefined) return convert;
            const cache = [];
            return item => cache[item] ??= convert(item);
          }
          for (const target of targets) {
            target.moveAt = byVertex(item => target.moves ? vector(target.moves, item, 3, linear) : [0, 0, 0]);
            if (target.normals) target.normalAt = byVertex(item => direction(target.normals, stored, item, turnRows, 3));
            if (target.tangents) target.tangentAt = byVertex(item => direction(target.tangents, vectors, item, linear, 4));
          }
          for (let at = 0; at < indices.length; at += 3) {
            const picked = indices.slice(at, at + 3);
            if (determinant < 0) [picked[1], picked[2]] = [picked[2], picked[1]];
            const [a, b, c] = picked.map(item => item < count ? world[item] : fail('A GLB index points past its vertices.'));
            const u = b.map((value, axis) => value - a[axis]);
            const v = c.map((value, axis) => value - a[axis]);
            const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
            if (area > 1e-12) {
              polygons.push([a, b, c]);
              colors?.push(picked.map(item => {
                const at = paint.size * item;
                if (paint.size === 4) {
                  alpha ??= paint.values[at + 3];
                  variedAlpha ||= alpha !== paint.values[at + 3];
                }
                return paint.values.slice(at, at + 3);
              }));
              const corners = values => picked.map(item => [values[item * 2], values[item * 2 + 1]].map(value => Math.min(Math.max(value, -64), 65)));
              uvs?.push(corners(coordinates));
              uvs1?.push(corners(extra));
              if (leans) {
                const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]].map(value => value / area);
                leans.push(picked.map(item => {
                  // A normal turns with the node by the transpose of its inverse: the cross products of its other two axes.
                  const [x, y, z] = [stored[item * 3], stored[item * 3 + 1], stored[item * 3 + 2]];
                  const turned = [0, 1, 2].map(row => turnRows[row][0] * x + turnRows[row][1] * y + turnRows[row][2] * z);
                  const length = Math.hypot(...turned);
                  // A missing or backward normal gives way to the face's own.
                  if (!(length > 1e-12) || turned[0] * cross[0] + turned[1] * cross[1] + turned[2] * cross[2] <= 0) return cross.map(value => Math.round(value * 1e5) / 1e5);
                  return turned.map(value => Math.round(value / length * 1e5) / 1e5);
                }));
                if (tangents) tangents.push(picked.map((item, corner) => {
                  // Tangents follow the forward map. A held normal edit can
                  // leave a component along the new normal. Projecting the
                  // base alone would change the meaning of every later offset.
                  const [x, y, z, hand] = vectors.slice(item * 4, item * 4 + 4);
                  const along = [0, 1, 2].map(row => matrix[row] * x + matrix[4 + row] * y + matrix[8 + row] * z);
                  const n = leans.at(-1)[corner];
                  const projected = along.reduce((sum, value, axis) => sum + value * n[axis], 0) / (n[0] ** 2 + n[1] ** 2 + n[2] ** 2);
                  const across = along.map((value, axis) => value - projected * n[axis]);
                  const t = targets.length ? along : across;
                  const length = Math.hypot(...t);
                  // A textureless morph can carry a parallel placeholder
                  // (AnimatedMorphCube). A mapped base still needs a direction.
                  if (!(length > 1e-12 && Number.isFinite(length)) || normal && targets.length && !(Math.hypot(...across) > 1e-12)) {
                    fail('A GLB tangent has no direction across its surface.');
                  }
                  return [...t.map(value => value / length), determinant < 0 ? -hand : hand];
                }));
                if (leans.at(-1).some(lean => Math.hypot(lean[0] - cross[0], lean[1] - cross[1], lean[2] - cross[2]) > 1e-3)) curved = true;
              }
              bind?.push(picked.map(item => influence[item]));
              for (const target of targets) {
                target.faces.push(picked.map(target.moveAt));
                target.normalDeltas?.push(picked.map(target.normalAt));
                target.tangentDeltas?.push(picked.map(target.tangentAt));
              }
            }
          }
        }
        if (batch) {
          for (let i = 0; i < batch.count; i++) {
            const before = polygons.length;
            append(batch.matrix(i));
            if (polygons.length === before) fail('An instanced GLB primitive has no usable triangles.');
          }
        } else append(skinned ? identity : placed);
        if ((triangles += polygons.length) > glbTriangleLimit) fail(`An imported mesh can have up to ${glbTriangleLimit} triangles.`);
        if (!polygons.length) continue;
        const material = primitive.material === undefined ? {} : index(primitive.material, materials, 'material') ?? {};
        const { doubleSided } = material;
        if (doubleSided !== undefined && typeof doubleSided !== 'boolean') fail('A GLB material needs a boolean doubleSided value.');
        const pbr = material.pbrMetallicRoughness ?? {};
        const factor = (value, fallback) => value === undefined ? fallback :
          Number.isFinite(value) && value >= 0 && value <= 1 ? value : fail('A GLB material factor is outside 0 to 1.');
        const base = numbers(pbr.baseColorFactor, 4, [1, 1, 1, 1]).map(value => factor(value, 1));
        const emissive = numbers(material.emissiveFactor, 3, [0, 0, 0]).map(value => factor(value, 0));
        const surface = { metallic: factor(pbr.metallicFactor, 1), roughness: factor(pbr.roughnessFactor, 1), emissive: hex(emissive) };
        const emission = material.extensions?.KHR_materials_emissive_strength;
        if (emission !== undefined) {
          if (!emission || typeof emission !== 'object' || Array.isArray(emission)) fail('Invalid GLB emissive strength.');
          const { emissiveStrength = 1 } = emission;
          if (!Number.isFinite(emissiveStrength) || emissiveStrength < 0 || emissiveStrength > 65504) {
            fail('A GLB emissive strength must be from 0 to 65504.');
          }
          if (emissiveStrength !== 1) surface.emissiveStrength = emissiveStrength;
        }
        const glassLayer = (name, texture) => {
          const extension = 'KHR_materials_' + name;
          const layer = material.extensions?.[extension];
          if (layer === undefined) return {};
          if (!layer || typeof layer !== 'object' || Array.isArray(layer)) fail(`Invalid GLB ${name} material.`);
          if (texture && texture in layer && list(document.extensionsRequired).includes(extension)) {
            fail(`The GLB requires a ${name} texture. Riffglass supports a scalar factor.`);
          }
          return layer;
        };
        const amount = factor(glassLayer('transmission', 'transmissionTexture').transmissionFactor, 0);
        const { ior = 1.5 } = glassLayer('ior');
        const volume = glassLayer('volume', 'thicknessTexture');
        const { thicknessFactor: thickness = 0, attenuationDistance: distance } = volume;
        const tint = hex(numbers(volume.attenuationColor, 3, [1, 1, 1]).map(value => factor(value, 1)));
        const dispersion = factor(glassLayer('dispersion').dispersion, 0);
        if (!Number.isFinite(ior) || ior < 1 || ior > 4) fail('Use a GLB index of refraction from 1 to 4.');
        if (!Number.isFinite(thickness) || thickness < 0 || thickness > 1000) fail('Use a GLB glass thickness from 0 to 1000 meters.');
        if (distance !== undefined && (!Number.isFinite(distance) || distance <= 0 || distance > 50000)) {
          fail('GLB attenuation distance must be positive and at most 50000 meters.');
        }
        if (amount) {
          surface.glass = { thickness, ior, tint: thickness ? tint : '#ffffff', distance: thickness ? distance ?? 0 : 0, amount, dispersion: thickness ? dispersion : 0 };
        } else if (ior !== 1.5 && list(document.extensionsRequired).includes('KHR_materials_ior')) {
          fail('A required non-default GLB index of refraction needs a transmitting material.');
        }
        const grain = glassLayer('anisotropy', 'anisotropyTexture');
        const strength = factor(grain.anisotropyStrength, 0);
        const { anisotropyRotation: rotation = 0 } = grain;
        if (!Number.isFinite(rotation)) fail('Use a finite anisotropy rotation.');
        if (strength) {
          if (surface.glass) fail('Use separate GLB materials for brushed reflections and refraction.');
          surface.anisotropy = { strength, rotation: rotation % (2 * Math.PI) };
        }
        const iridescence = glassLayer('iridescence', 'iridescenceTexture');
        if ('iridescenceThicknessTexture' in iridescence && list(document.extensionsRequired).includes('KHR_materials_iridescence')) {
          fail('The GLB requires a film thickness map. Riffglass supports a uniform thickness.');
        }
        const { iridescenceIor: filmIndex = 1.3, iridescenceThicknessMinimum: minimum = 100,
          iridescenceThicknessMaximum: thicknessNm = 400 } = iridescence;
        const filmAmount = factor(iridescence.iridescenceFactor, 0);
        if (!Number.isFinite(filmIndex) || filmIndex < 1 || filmIndex > 4 ||
            ![minimum, thicknessNm].every(n => Number.isFinite(n) && n >= 0 && n <= 10000)) {
          fail('A GLB iridescent layer needs index 1 to 4 and thickness from 0 to 10000 nanometers.');
        }
        // KHR_materials_iridescence uses the maximum in the absence of a thickness texture.
        if (filmAmount && thicknessNm) {
          if (surface.glass) fail('Use separate GLB materials for iridescence and refraction.');
          surface.iridescence = { amount: filmAmount, ior: filmIndex, thicknessNm };
        }
        const coating = material.extensions?.KHR_materials_clearcoat;
        if (coating !== undefined) {
          if (!coating || typeof coating !== 'object' || Array.isArray(coating)) fail('Invalid GLB clear coat.');
          if (['clearcoatTexture', 'clearcoatRoughnessTexture', 'clearcoatNormalTexture'].some(name => name in coating) &&
              list(document.extensionsRequired).includes('KHR_materials_clearcoat')) {
            fail('The GLB requires clear coat textures. Riffglass supports scalar clear coat factors.');
          }
          const clearcoat = factor(coating.clearcoatFactor, 0);
          const clearcoatRoughness = factor(coating.clearcoatRoughnessFactor, 0);
          if (clearcoat) Object.assign(surface, { clearcoat, clearcoatRoughness });
        }
        // OPAQUE ignores alpha. For BLEND, combine a uniform vertex alpha
        // with the material factor. Images still supply only RGB.
        if (material.alphaMode === 'BLEND' && variedAlpha) fail('BLEND needs uniform vertex alpha on each GLB primitive.');
        const coverage = base[3] * (alpha ?? 1);
        const opacity = material.alphaMode === 'BLEND' && coverage < 1 ? Math.max(coverage, 1 / 255) : undefined;
        // Where a mesh has several primitives, its materials tell them apart and the node's name does not. Blender
        // writes a Riffglass export back this way, with each part key as a material name.
        const several = mesh.primitives.length > 1;
        const tags = [primitive.extras?.riffglassPart, material.extras?.riffglassPart];
        // A material is reusable across nodes. Swapping it in an editor
        // must not rename an explicitly identified object.
        if (part !== undefined && tags[0] !== undefined && tags[0] !== part) {
          fail(`The GLB has conflicting part IDs on node "${part}" and its surfaces.`);
        }
        const named = part ?? [...tags, ...(several ? [material.name] : []), node.name, mesh.name, material.name]
          .find(name => typeof name === 'string' && name.length <= 100 && partKey.test(name));
        if (part === undefined && nodeKeys.has(named)) fail(`The GLB part name "${named}" conflicts with a part node.`);
        let key = named;
        for (let i = parts.length + 1; !key; i++) {
          const fallback = `part${i}`;
          if (!nodeKeys.has(fallback) && !names.has(fallback)) key = fallback;
        }
        const same = names.get(key);
        // Legacy primitives with different surfaces get numbered keys.
        const texture = uvs && image(pbr.baseColorTexture);
        // The other images use the layouts Riffglass draws: green and blue for roughness and metallic, tangent-space
        // normals, a glow color, and red for sky light. A glow image under a black glow factor would show nothing.
        const plain = material.extras?.riffglassPlain === true && !surface.glass && !surface.anisotropy && !surface.iridescence && !surface.clearcoat && surface.emissiveStrength === undefined;
        const surfaceMap = uvs && image(pbr.metallicRoughnessTexture);
        const normalMap = uvs && turnedBy(image(material.normalTexture), tangents || primitive.attributes.TANGENT === undefined ? 0 : placing(normal)[2]);
        const turn = material.normalTexture?.scale ?? 1;
        if (normalMap && !(Number.isFinite(turn) && turn >= 0)) fail('A GLB normal image has a scale that is not zero or more.');
        const normalScale = Math.min(4, turn);
        const glowMap = uvs && (plain || emissive.some(value => value > 0)) && image(material.emissiveTexture);
        // An occlusion image at strength s darkens by s of what it stores: red r is read as 1 + s (r - 1). A part has
        // no strength of its own, so the image is rewritten that way; at 0 it is not read.
        const dim = material.occlusionTexture?.strength ?? 1;
        if (material.occlusionTexture?.index !== undefined && !(Number.isFinite(dim) && dim >= 0)) fail('A GLB occlusion image has a strength that is not zero or more.');
        const shadeMap = uvs && dim > 0 && weakened(image(material.occlusionTexture), Math.min(1, dim));
        const maps = { ...(surfaceMap && { surfaceMap }), ...(normalMap && { normalMap, normalScale, ...(normalRepeat && { normalRepeat }) }), ...(glowMap && { glowMap }), ...(shadeMap && { shadeMap }) };
        const placements = {};
        if (independent) {
          const present = { texture, surfaceMap, normalMap, glowMap, shadeMap };
          for (const [name, reference] of Object.entries(mapsInFile)) {
            if (present[name]) placements[name] = {
              set: sets.indexOf(coordinateSet(reference)), shift: placing(reference), wrap: Boolean(repeats(reference)),
            };
          }
        }
        const filtering = sampling(material, references);
        const signature = JSON.stringify([hex(base), !!doubleSided, filtering, placements, plain ? undefined : surface, texture?.id, repeat, opacity, surfaceMap?.id, normalMap?.id, normalMap && normalScale, normalMap && normalRepeat, glowMap?.id, shadeMap?.id]);
        if (part === undefined && same && same.signature !== signature) {
          const baseKey = key;
          do key = `${baseKey}-${++same.next}`; while (nodeKeys.has(key) || names.has(key));
        }
        if (!names.has(key)) names.set(key, { signature, next: 1 });
        for (let at = 0; at < polygons.length; at += partTriangles) {
          parts.push({ polygons: polygons.slice(at, at + partTriangles), color: hex(base), key, ...filtering, ...(doubleSided && { doubleSided }), ...(!plain && { material: surface }), ...(opacity && { opacity }),
            ...(uvs && { uvs: uvs.slice(at, at + partTriangles) }), ...(curved && { normals: leans.slice(at, at + partTriangles) }), ...(texture && { texture }), ...maps, ...((texture || Object.keys(maps).length) && repeat && { repeat }),
            ...(uvs1 && { uvs1: uvs1.slice(at, at + partTriangles) }), ...(Object.keys(placements).length && { placements }),
            ...(colors && { colors: colors.slice(at, at + partTriangles) }),
            ...(tangents && { tangents: tangents.slice(at, at + partTriangles) }),
            ...(bind && { bind: bind.slice(at, at + partTriangles) }),
            ...(targets.length && { shapes: targets.map(({ name, faces, normalDeltas, tangentDeltas }) => ({
              name, moves: faces.slice(at, at + partTriangles),
              ...(normalDeltas && { normalDeltas: normalDeltas.slice(at, at + partTriangles) }),
              ...(tangentDeltas && { tangentDeltas: tangentDeltas.slice(at, at + partTriangles) }),
            })) }) });
        }
        describeShapes(mesh, node.mesh, source.length, slots);
        if (targets.length) shaped.set(nodeIndex, { sourceCount: source.length, slots });
        if (parts.length > 512) fail('An imported mesh can have up to 512 parts.');
      }
    }
    for (const child of list(node.children)) visit(child, placed, [...path, nodeIndex]);
  }
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const scene = scenes.length ? index(document.scene ?? 0, scenes, 'scene') : undefined;
  if (compactSkin && nodes.length > sourceNodeLimit) fail(`Skin compaction supports at most ${sourceNodeLimit} source nodes.`);
  const roots = scene ? list(scene.nodes) : nodes.map((_, at) => at).filter(at => !nodes.some(node => list(node?.children).includes(at)));
  try {
    readRig();
    for (const root of roots) visit(root, identity, []);
    if (rig) {
      const skin = { joints: rig.joints, blend: 0, clips: readClips(), rig: { rest: rig.rest, before: rig.before, inverse: rig.inverse } };
      const problem = skeletonProblem(skin.joints, rigJointLimit) ?? rigProblem(skin);
      if (problem) fail(`The GLB rig cannot be used: ${problem}`);
      for (const part of parts) part.skin = skin;
    }
    const imported = new Set([...shaped.values()].flatMap(({ slots }) => slots.map(target => target.name)));
    if (shapes) for (const [i, name] of aliases.entries()) {
      if (!imported.has(name)) fail('No GLB morph target named ' + JSON.stringify(shapes[i]) + ' in the active scene. Check extras.targetNames and case.');
    }
    if (shaped.size) {
      if (imported.size > shapeLimit) fail(`An imported mesh can have up to ${shapeLimit} shapes.`);
      const shapeClips = readShapeClips();
      if (shapeClips.length) for (const part of parts) part.shapeClips = shapeClips;
    }
  } catch (error) {
    if (error instanceof Diagnostic) throw error;
    fail('The GLB could not be read.');
  }
  if (!parts.length) fail('The GLB has no triangles to import.');
  if (report && (summaries.length || (compactSkin && rig))) {
    const skin = compactSkin && rig && { sourceCount: rig.members.length, kept: rig.slot.size, dropped: rig.members.length - rig.slot.size, fixed: rig.fixed.size };
    report({ requested: shapes ?? null, meshes: summaries, meshCount: reported.size, ...(skin && { skin }) });
  }
  return parts;
}
