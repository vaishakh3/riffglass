import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WebGPUPathTracer } from 'three-gpu-pathtracer/webgpu';

export async function studio({ width, height, models, view, samples, bounces, budget }) {
  const renderer = new THREE.WebGPURenderer({ antialias: false });
  renderer.setSize(width, height);
  await renderer.init();
  if (!renderer.backend.isWebGPUBackend) throw new Error('This comparison requires a WebGPU adapter.');
  const { device } = renderer.backend;
  const info = device.adapterInfo;
  const errors = [];
  device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  const world = new THREE.Scene();
  world.background = new THREE.Color(0);
  let triangles = 0;
  for (const { bytes, position } of models) {
    const model = await new GLTFLoader().parseAsync(Uint8Array.fromBase64(bytes).buffer, '');
    model.scene.position.fromArray(position);
    model.scene.traverse(object => {
      if (!object.isMesh) return;
      triangles += object.geometry.index.count / 3;
      const old = object.material;
      if (old.userData.riffglassPlain) {
        // A plain Riffglass part has no dielectric lobe.
        object.material = new THREE.MeshPhysicalMaterial({
          color: old.color, roughness: 1, metalness: 0, specularIntensity: 0,
        });
        old.dispose();
      }
      object.material.side = THREE.DoubleSide;
    });
    world.add(model.scene);
  }
  // The emitter is the exact same opaque, double-sided GLB panel.
  // An area light alone would let rays through to the bright ceiling.
  const camera = new THREE.PerspectiveCamera(view.size, width / height, 0.05, 50000);
  camera.position.fromArray(view.eye);
  camera.lookAt(...view.target);
  camera.updateMatrixWorld();
  world.updateMatrixWorld();
  const tracer = new WebGPUPathTracer(renderer);
  Object.assign(tracer, {
    stableNoise: true, renderDelay: 0, fadeDuration: 0, dynamicLowRes: false, renderToCanvas: false,
    maxSamples: samples, maxBounces: bounces, adaptiveFrameBudget: false, frameBudget: budget,
    filterGlossyFactor: 0, clampDirect: 0, clampIndirect: 0,
  });
  const start = performance.now();
  await tracer.setScene(world, camera);
  const built = performance.now();
  const target = new THREE.RenderTarget(width, height, { type: THREE.FloatType, depthBuffer: false });
  let counts, draws = 0, queued = 0, milestone = 0, lastProgress = performance.now();
  try {
    while (!counts || counts.finished < 1) {
      if (performance.now() - lastProgress > 120000) throw new Error('No path sample progress for two minutes.');
      tracer.renderSample();
      draws++;
      if (tracer.compiling) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      } else if (++queued % 2 === 0) {
        const next = { ...await tracer.getSampleCountsAsync() };
        if (!counts || next.avg > counts.avg) lastProgress = performance.now();
        counts = next;
        if (counts.avg >= milestone) {
          console.log('samples', counts.avg.toFixed(1), '/', samples);
          milestone = counts.avg + Math.max(samples / 10, 1);
        }
      }
      if (errors.length) throw new Error(errors[0]);
    }
    tracer.renderTo(target, { output: 'accumulated' });
    const values = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
    if (errors.length) throw new Error(errors[0]);
    if (values.byteLength !== width * height * 16) throw new Error(`Unexpected readback ${values.byteLength} bytes`);
    return {
      rgba: new Uint8Array(values.buffer, values.byteOffset, values.byteLength).toBase64(),
      counts, triangles, draws, buildMs: built - start, elapsedMs: performance.now() - built,
      adapter: { vendor: info.vendor, architecture: info.architecture, description: info.description, fallback: info.isFallbackAdapter },
      revision: THREE.REVISION,
    };
  } finally {
    target.dispose();
    tracer.dispose();
    renderer.dispose();
  }
}
