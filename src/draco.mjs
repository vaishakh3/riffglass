// Unpacks the Draco-compressed primitives of a glTF document (KHR_draco_mesh_compression) with Google's decoder, the draco3d package:
// each one's indices and attributes are written out plainly after the file's own binary data and its accessors pointed at them,
// so the importer reads the document as if it had never been packed.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let loaded;

// The decoder is WebAssembly, compiled and started here at once so that reading a mesh stays one plain call.
function decoderModule() {
  if (loaded) return loaded;
  const module = {
    wasmBinary: readFileSync(require.resolve('draco3d/draco_decoder.wasm')),
    instantiateWasm(imports, done) {
      const instance = new WebAssembly.Instance(new WebAssembly.Module(module.wasmBinary), imports);
      done(instance);
      return instance.exports;
    },
  };
  require('draco3d/draco_decoder_nodejs.js')(module);
  if (typeof module.Decoder !== 'function') throw new Error('The Draco decoder did not start.');
  return loaded = module;
}

const layouts = { 5120: ['DT_INT8', Int8Array], 5121: ['DT_UINT8', Uint8Array], 5122: ['DT_INT16', Int16Array], 5123: ['DT_UINT16', Uint16Array], 5125: ['DT_UINT32', Uint32Array], 5126: ['DT_FLOAT32', Float32Array] };
const widths = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

// `document` is changed in place; the binary data with the unpacked parts after it is returned. `limit` is the most corners a primitive may hold.
export function unpackDraco(document, binary, limit, fail) {
  const packed = [];
  for (const mesh of Array.isArray(document.meshes) ? document.meshes : []) {
    for (const primitive of Array.isArray(mesh?.primitives) ? mesh.primitives : []) {
      if (primitive?.extensions?.KHR_draco_mesh_compression) packed.push(primitive);
    }
  }
  if (!packed.length) return binary;
  let draco;
  try {
    draco = decoderModule();
  } catch {
    fail('The GLB is Draco-compressed and the draco3d package that unpacks it is not installed.');
  }
  const accessors = Array.isArray(document.accessors) ? document.accessors : fail('The GLB document has an invalid table.');
  const views = document.bufferViews = Array.isArray(document.bufferViews) ? document.bufferViews : [];
  const parts = [binary];
  let length = binary.length;
  const place = (accessor, values, count) => {
    if (length % 4) { parts.push(new Uint8Array(4 - length % 4)); length += 4 - length % 4; }
    const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    parts.push(bytes);
    length += bytes.length;
    delete accessor.byteOffset;
    Object.assign(accessor, { bufferView: views.length - 1, count });
  };
  const decoder = new draco.Decoder();
  try {
    for (const primitive of packed) {
      const { bufferView, attributes } = primitive.extensions.KHR_draco_mesh_compression;
      const view = views[bufferView];
      const start = view?.byteOffset ?? 0;
      if (!view || view.buffer !== 0 || !Number.isInteger(start) || !Number.isInteger(view.byteLength) || start < 0 || start + view.byteLength > binary.length ||
          !attributes || typeof attributes !== 'object' || (primitive.mode ?? 4) !== 4) fail('The GLB has a damaged Draco-compressed primitive.');
      const data = binary.subarray(start, start + view.byteLength);
      if (decoder.GetEncodedGeometryType(data) !== draco.TRIANGULAR_MESH) fail('The GLB has Draco-compressed data that is not a triangle mesh.');
      const mesh = new draco.Mesh();
      try {
        if (!decoder.DecodeArrayToMesh(data, data.length, mesh).ok()) fail('The GLB has Draco-compressed data that cannot be unpacked.');
        const [faces, points] = [mesh.num_faces(), mesh.num_points()];
        if (faces * 3 > limit || points > limit) fail('A Draco-compressed primitive holds more than an imported mesh can.');
        const take = (bytes, Kind, fill) => {
          const at = draco._malloc(bytes);
          try {
            if (!fill(at)) fail('The GLB has Draco-compressed data that cannot be unpacked.');
            return new Kind(draco.HEAPU8.slice(at, at + bytes).buffer);
          } finally {
            draco._free(at);
          }
        };
        const indices = accessors[primitive.indices];
        if (!indices || typeof indices !== 'object') fail('A Draco-compressed primitive names no indices.');
        place(indices, take(faces * 12, Uint32Array, at => decoder.GetTrianglesUInt32Array(mesh, faces * 12, at)), faces * 3);
        Object.assign(indices, { componentType: 5125, type: 'SCALAR' });
        for (const [name, id] of Object.entries(attributes)) {
          const accessor = accessors[primitive.attributes?.[name]];
          const layout = layouts[accessor?.componentType];
          const width = widths[accessor?.type];
          const attribute = Number.isInteger(id) ? decoder.GetAttributeByUniqueId(mesh, id) : null;
          if (!layout || !width || !attribute || attribute.ptr === 0 || attribute.num_components() !== width) fail(`The GLB's Draco-compressed ${String(name).slice(0, 40)} do not fit their accessor.`);
          const bytes = points * width * layout[1].BYTES_PER_ELEMENT;
          place(accessor, take(bytes, layout[1], at => decoder.GetAttributeDataArrayForAllPoints(mesh, attribute, draco[layout[0]], bytes, at)), points);
        }
      } finally {
        draco.destroy(mesh);
      }
      delete primitive.extensions.KHR_draco_mesh_compression;
    }
  } finally {
    draco.destroy(decoder);
  }
  const whole = Buffer.alloc(length);
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole;
}
