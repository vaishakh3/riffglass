// Optional binary64 intersection kernel. Keep a separate instance and pair
// of traversal stacks per active scene. A browser can forbid Wasm via CSP.
import { kernel } from './ray-kernel.mjs';

let module;
const littleEndian = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1;
const hitAt = 4096, worldAt = 4160, first = 8192, stride = 128;

export function rayKernel(scene, instances) {
  if (!littleEndian || !instances.length || typeof WebAssembly !== 'object' || module === null) return;
  if (!module) {
    try {
      module = new WebAssembly.Module(Uint8Array.from(atob(kernel), c => c.charCodeAt(0)));
    } catch (error) {
      if (!(error instanceof WebAssembly.CompileError)) throw error;
      module = null;
      return;
    }
  }
  // Byte offsets match kernels/rays.ts. Repeated meshes share one copy.
  const offsets = new Map();
  let size = first + stride * instances.length;
  function place(array) {
    if (offsets.has(array)) return;
    offsets.set(array, size);
    size += Math.ceil(array.byteLength / 8) * 8;
  }
  place(scene.nodes);
  place(scene.order);
  for (const { mesh } of instances) {
    place(mesh.nodes);
    place(mesh.order);
    place(mesh.data);
  }
  if (size > 128 * 1024 * 1024) return;
  const { memory, cast } = new WebAssembly.Instance(module).exports;
  if (size > memory.buffer.byteLength) {
    try {
      memory.grow(Math.ceil((size - memory.buffer.byteLength) / 65536));
    } catch (error) {
      if (error instanceof RangeError) return;
      throw error;
    }
  }
  const bytes = new Uint8Array(memory.buffer);
  const ints = new Uint32Array(memory.buffer);
  const floats = new Float64Array(memory.buffer);
  for (const [array, offset] of offsets) {
    bytes.set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength), offset);
  }
  ints[(worldAt + 104) / 4] = offsets.get(scene.nodes);
  ints[(worldAt + 108) / 4] = offsets.get(scene.order);
  ints[(worldAt + 112) / 4] = first;
  for (let i = 0; i < instances.length; i++) {
    const item = instances[i], start = first + stride * i;
    floats.set(item.position, start / 8);
    floats[(start + 24) / 8] = 1 / item.scale;
    floats.set(item.axes, (start + 32) / 8);
    ints[(start + 104) / 4] = offsets.get(item.mesh.nodes);
    ints[(start + 108) / 4] = offsets.get(item.mesh.order);
    ints[(start + 112) / 4] = offsets.get(item.mesh.data);
    ints[(start + 116) / 4] = Number(item.translated);
  }
  return function intersect(p, d, near, far, hit) {
    const distance = cast(p[0], p[1], p[2], d[0], d[1], d[2], near, far, Boolean(hit));
    if (hit && distance < far) {
      hit.instance = instances[ints[hitAt / 4]];
      hit.triangle = ints[(hitAt + 4) / 4];
      hit.front = Boolean(ints[(hitAt + 8) / 4]);
      hit.u = floats[(hitAt + 16) / 8];
      hit.v = floats[(hitAt + 24) / 8];
    }
    return distance;
  };
}
