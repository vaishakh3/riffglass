// Shaded scenes optionally accelerate traversal with the binary64 kernel.
// Offline game picking and framing use the same geometry in plain JS.
import { rayKernel } from './ray-wasm.mjs';
import { rayGeometry, rayInstances as traverse } from './ray-index.mjs';
export { rayGeometry, rotate, trianglePoint, areaVector } from './ray-index.mjs';

export function rayScene(objects, faces, cache = new WeakMap(), accelerate = true) {
  return rayInstances(objects, object => {
    const source = object.instance?.mesh ?? object.mesh;
    if (!cache.has(source)) cache.set(source, rayGeometry(source, faces));
    return cache.get(source);
  }, accelerate);
}

export function rayInstances(objects, indexOf, accelerate = false) {
  return traverse(objects, indexOf, accelerate ? rayKernel : undefined);
}
