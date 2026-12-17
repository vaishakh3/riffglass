// Only the Node project loader imports this module. Await WASM alongside
// CanvasKit at startup so evaluating meshFile remains synchronous.
import { MeshoptDecoder } from 'meshoptimizer/decoder';
await MeshoptDecoder.ready;

const ext = 'EXT_meshopt_compression', khr = 'KHR_meshopt_compression';
const fits = (start, size, end) => Number.isSafeInteger(start) && start >= 0 &&
  Number.isSafeInteger(size) && size > 0 && size <= end - start;
const padded = size => size + ((-size) & 3);

// The decoder also accepts older and newer streams. Check the layouts
// and bitstream versions specified in the respective Khronos appendices.
function format(name, mode, filter, stride, count, bytes) {
  if (!Number.isSafeInteger(stride) || stride <= 0) return false;
  if (mode === 'ATTRIBUTES') {
    if (bytes[0] !== 0xa0 && !(name === khr && bytes[0] === 0xa1)) return false;
    if (stride > 256 || stride % 4) return false;
    if (filter === 'OCTAHEDRAL' || (name === khr && filter === 'COLOR')) return stride === 4 || stride === 8;
    if (filter === 'QUATERNION') return stride === 8;
    return filter === 'NONE' || filter === 'EXPONENTIAL';
  }
  if (filter !== 'NONE' || (stride !== 2 && stride !== 4)) return false;
  if (mode === 'INDICES') return bytes[0] === 0xd1;
  if (mode !== 'TRIANGLES' || bytes[0] !== 0xe1 || count % 3 || bytes.length < 17 + count / 3) return false;
  // Triangle codeaux table. The decoder does not check unused entries.
  return !bytes.at(-1) && !bytes.at(-2) && !bytes.subarray(-16).some(x => x >= 240 || (x & 15) === 15);
}

// Only BIN supplies bytes. A required extension may also reserve an
// unbacked second buffer for decoded views. Never allocate that buffer
// from its declared size or fetch a URI. Validate even unused spans before
// expanding, so an invalid plain view cannot become valid in the new tail.
export function unpackMeshopt(document, binary, maxBytes, maxCount, fail) {
  const { buffers, bufferViews: views, extensionsRequired = [], extensionsUsed } = document;
  const reject = why => fail(`The GLB has invalid meshopt data: ${why}.`);
  function codec(item) {
    const info = item?.extensions;
    if (info?.[ext] !== undefined && info[khr] !== undefined) reject('conflicting extensions');
    if (info?.[ext] !== undefined) return ext;
    if (info?.[khr] !== undefined) return khr;
  }
  const required = [ext, khr].filter(name => extensionsRequired.includes(name));
  if (!Array.isArray(views) || !views.some(codec)) {
    if (required.length) reject('no compressed views');
    return binary;
  }
  if (!Array.isArray(buffers) || !buffers.length || buffers.length > (required.length ? 2 : 1) ||
      buffers.some(b => b?.uri !== undefined || !fits(0, b?.byteLength, maxBytes)) ||
      buffers[0].byteLength > binary.length || binary.length - buffers[0].byteLength > 3 ||
      codec(buffers[0])) reject('expected embedded data and at most one placeholder');
  const placeholder = codec(buffers[1]);
  if (placeholder && (buffers[1].extensions[placeholder]?.fallback !== true || !required.includes(placeholder))) {
    reject('invalid fallback buffer');
  }
  const declared = [ext, khr].filter(name => Array.isArray(extensionsUsed) && extensionsUsed.includes(name));
  const jobs = [];
  let encoded = 0, decoded = 0;
  for (const view of views) {
    const offset = view?.byteOffset === undefined ? 0 : view.byteOffset;
    if ((view?.buffer !== 0 && view?.buffer !== 1) ||
        !fits(offset, view.byteLength, buffers[view.buffer]?.byteLength)) reject('view outside its buffer');
    const name = codec(view);
    if (view.buffer === 1 && (!required.includes(name) || (placeholder && name !== placeholder))) {
      reject('placeholder requires a matching compressed view');
    }
    if (!name) continue;
    if (!declared.includes(name)) reject('missing extensionsUsed entry');
    const { buffer, byteOffset = 0, byteLength, count, byteStride, mode, filter = 'NONE' } = view.extensions[name] ?? {};
    if (buffer !== 0 || !fits(byteOffset, byteLength, buffers[0].byteLength)) reject('compressed range outside BIN');
    // Charge aliases for every decode, including alignment padding.
    encoded += byteLength;
    decoded += padded(view.byteLength);
    if (jobs.length >= 4096 || encoded > maxBytes || decoded > maxBytes) reject('view or byte budget exceeded');
    const source = binary.subarray(byteOffset, byteOffset + byteLength);
    // EXT requires matching strides. KHR also allows a packed
    // attribute stream to encode multiple components of a longer row.
    if (!Number.isSafeInteger(count) || count < 1 || count > maxCount ||
        !format(name, mode, filter, byteStride, count, source) ||
        view.byteLength !== count * byteStride || offset % Math.min(byteStride, 4) ||
        (view.byteStride !== undefined && (!Number.isInteger(view.byteStride) || view.byteStride < 4 ||
          view.byteStride > 252 || view.byteStride % 4 || (name === ext && view.byteStride !== byteStride)))) {
      reject('unsupported mode, filter, count, stride or stream version');
    }
    jobs.push({ view, name, source, count, byteStride, mode, filter });
  }
  if (required.some(name => !jobs.some(job => job.name === name))) reject('unused required extension');

  let at = padded(binary.length);
  const result = Buffer.alloc(at + decoded);
  binary.copy(result);
  for (const { view, name, source, count, byteStride, mode, filter } of jobs) {
    const target = result.subarray(at, at + view.byteLength);
    try {
      MeshoptDecoder.decodeGltfBuffer(target, count, byteStride, source, mode, filter);
    } catch {
      reject('damaged compressed stream');
    }
    view.buffer = 0;
    view.byteOffset = at;
    delete view.extensions[name];
    at += padded(view.byteLength);
  }
  document.buffers = [{ ...buffers[0], byteLength: result.length }];
  return result;
}
