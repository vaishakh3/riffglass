// Frame workers normally handle a whole frame each. For a single expensive
// still (or the first timed frame of a film), share *pixels* across cores.
// Filters run once on the assembled frame. No worker ever samples a halo.
import { availableParallelism } from 'node:os';
import { isMainThread, Worker, workerData } from 'node:worker_threads';
import { createGraphics } from './graphics.mjs';
import { pathBuffer, pathSampler, traceScene } from './path-tracer.mjs';

const sharedFloats = count => new Float32Array(new SharedArrayBuffer(count * 4));
const next = 0, complete = 1, stop = 2;

export function pathConcurrency(scene, size) {
  if (!isMainThread) return 1;
  const asked = process.env.RIFFGLASS_RENDER_WORKERS;
  const wanted = asked === undefined ? availableParallelism() : Math.floor(Number(asked)) || 1;
  const workers = Math.min(8, wanted, Math.floor(size * scene.tracing.samples / 50000));
  if (workers < 2) return 1;
  // Each thread owns a copy of the scene and its triangle index. Be
  // conservative with dense meshes. The much larger pixel arrays are shared.
  let triangles = 0;
  const meshes = new Set();
  for (const object of scene.objects) {
    const mesh = object.instance?.mesh ?? object.mesh;
    if (meshes.has(mesh)) continue;
    meshes.add(mesh);
    for (const part of mesh) {
      if (part.polygons) for (const points of part.polygons) triangles += points.length - 2;
      else triangles += part.kind === 'box' ? 12 : part.sides * 4;
    }
  }
  const spare = Math.min(1_600_000_000, (process.availableMemory?.() ?? 4_000_000_000) * 0.4);
  return Math.min(workers, 1 + Math.floor(spare / (80_000_000 + triangles * 1600 + (scene.tracing.photons ?? 0) * 144)));
}

function takeTiles({ width, height, scene, target, control, span }, tools) {
  const sample = pathSampler(scene, width, height, tools, target);
  while (!Atomics.load(control, stop)) {
    const first = Atomics.add(control, next, span);
    if (first >= width * height) return;
    const last = Math.min(width * height, first + span);
    sample(first, last);
    Atomics.add(control, complete, last - first);
    Atomics.notify(control, complete);
  }
}

if (workerData?.kind === 'riffglass.path-worker') {
  try {
    takeTiles(workerData, createGraphics().rayTools(workerData.scene));
  } catch {
    // A partial tile cannot be accepted. The calling thread retries with
    // fresh private buffers and reports any underlying rendering error.
    Atomics.store(workerData.control, stop, 1);
    Atomics.notify(workerData.control, complete);
  }
}

function parallel(scene, width, height, tools, count) {
  const target = pathBuffer(scene, width * height, sharedFloats);
  const control = new Int32Array(new SharedArrayBuffer(12));
  const span = Math.ceil(8192 / scene.tracing.samples);
  // The normal structured clone would read each posed mesh getter and
  // drop the non-enumerable instance, changing precision on a rotated prop.
  const objects = scene.objects.map(object => {
    const { id, position, scale, yaw, instance } = object;
    return { id, position, scale, yaw, ...(instance ? { instance } : { mesh: object.mesh }) };
  });
  const work = { kind: 'riffglass.path-worker', width, height, span, target, control,
    scene: { objects, view: scene.view, light: scene.light, tracing: scene.tracing } };
  const workers = [];
  try {
    for (let i = 1; i < count; i++) {
      let worker;
      try {
        worker = new Worker(new URL(import.meta.url), { workerData: work, execArgv: [] });
      } catch {
        // A restricted worker environment or a non-cloneable in-memory
        // model still has a complete local copy of the scene.
        break;
      }
      // Startup failure leaves the work available to the other threads.
      worker.on('error', () => {});
      workers.push(worker);
    }
    takeTiles(work, tools);
    while (!Atomics.load(control, stop)) {
      const pixels = Atomics.load(control, complete);
      if (pixels === width * height) return target;
      if (Atomics.wait(control, complete, pixels, 30000) === 'timed-out') break;
    }
  } finally {
    Atomics.store(control, stop, 1);
    for (const worker of workers) worker.unref();
  }
  return undefined;
}

export function traceFilm(surface, scene, tools) {
  const { width, height } = surface;
  if (workerData?.kind === 'riffglass.frame-worker') {
    // A single large frame can exceed the frame pool's silence limit.
    // Signal progress without posting a partial image or nesting workers.
    const target = pathBuffer(scene, width * height);
    const sample = pathSampler(scene, width, height, tools, target);
    const step = Math.ceil(65536 / scene.tracing.samples);
    for (let start = 0; start < width * height; start += step) {
      sample(start, Math.min(width * height, start + step));
      Atomics.add(workerData.shared, 0, 1);
      Atomics.notify(workerData.shared, 0);
      if (Atomics.load(workerData.shared, 2)) throw new Error('Film render stopped.');
    }
    return traceScene(surface, scene, tools, () => target);
  }
  const count = pathConcurrency(scene, width * height);
  if (count > 1) {
    const result = parallel(scene, width, height, tools, count);
    if (result) return traceScene(surface, scene, tools, () => result);
  }
  return traceScene(surface, scene, tools);
}
