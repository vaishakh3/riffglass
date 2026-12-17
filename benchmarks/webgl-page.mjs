import * as THREE from 'three';
import { createChaseEngine } from '/src/chase.mjs';
import { createGraphics } from '/src/graphics.mjs';
import { createTopEngine } from '/src/top.mjs';
import { createWebGLBatch } from '/src/webgl-batch.mjs';
import { stageFixture } from '/benchmarks/stage-page.mjs';
import { litFixture } from '/benchmarks/lit-page.mjs';

const { game, meshes, samples, width, height, light, grove } = await fetch('/fixture.json').then(response => response.json());
const graphics = createGraphics();
const stage = meshes && (light ? litFixture : stageFixture)(graphics, canvas, meshes, samples, light ?? grove);
const engine = game && (game.view === 'top' ? createTopEngine(graphics, game) : createChaseEngine(graphics));
const vertices = engine?.geometry(game);
const viewport = document.querySelector('main');

function canvas() {
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  return surface;
}

function createRenderer(name, options = {}) {
  if (stage) return stage.createRenderer(name, options);
  const surface = canvas();
  const settings = { antialias: engine.antialias, preserveDrawingBuffer: false, ...options };
  if (name === 'riffglass') {
    const renderer = createWebGLBatch(surface, engine, vertices, { ...settings, texture: engine.texture });
    if (!renderer) throw new Error('Riffglass needs WebGL2 for this benchmark.');
    return renderer;
  }

  // Same interleaved vertices, shaders, uniforms, depth mode and output size.
  const gl = surface.getContext('webgl2', { alpha: false, ...settings });
  if (!gl) throw new Error('Three.js needs WebGL2 for this benchmark.');
  const renderer = new THREE.WebGLRenderer({ canvas: surface, context: gl, ...settings });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  const geometry = new THREE.BufferGeometry();
  const buffer = new THREE.InterleavedBuffer(vertices, engine.stride);
  for (const [attribute, size, offset] of engine.attributes) {
    geometry.setAttribute(attribute, new THREE.InterleavedBufferAttribute(buffer, size, offset));
  }
  const { uniforms, update } = engine.frame(width, height);
  let texture;
  if (engine.texture) {
    const atlas = engine.texture;
    const pixels = new Uint8Array(atlas.pixels.buffer, atlas.pixels.byteOffset, atlas.pixels.byteLength);
    texture = new THREE.DataTexture(pixels, atlas.width, atlas.height);
    texture.needsUpdate = true;
    uniforms.uAtlas = { value: texture };
  }
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: engine.vertex, fragmentShader: engine.fragment, uniforms,
    side: THREE.DoubleSide, depthFunc: THREE.LessEqualDepth,
  });
  const model = new THREE.Mesh(geometry, material);
  model.frustumCulled = false; // The shared vertex shader handles the projection.
  const scene = new THREE.Scene();
  scene.add(model);
  const camera = new THREE.Camera();
  return {
    canvas: surface, gl,
    render(...args) {
      update(...args);
      renderer.render(scene, camera);
    },
    stats() {
      const { calls, triangles } = renderer.info.render;
      return { calls, triangles };
    },
    dispose() {
      texture?.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    },
  };
}

function info(renderer) {
  const { gl } = renderer;
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    webgl: gl.getParameter(gl.VERSION),
    antialias: gl.getContextAttributes().antialias,
    samples: gl.getParameter(gl.SAMPLES),
    timerQuery: Boolean(gl.getExtension('EXT_disjoint_timer_query_webgl2')),
  };
}

function renderSample(renderer, index) {
  if (stage) return renderer.render(stage.layouts[index % stage.layouts.length]);
  const sample = samples[index % samples.length];
  renderer.render(sample.state, sample.camera, sample.eventAge ?? Infinity);
}

window.measure = async (name, warmup, frames) => {
  const renderer = createRenderer(name);
  const { gl } = renderer;
  const profile = info(renderer);
  const cpu = [];
  const rafIntervals = [];
  const pendingQueries = [];
  const gpu = [];
  const extension = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  let disjoint = false;
  let previous;
  viewport.replaceChildren(renderer.canvas);

  function readQueries() {
    if (!extension) return;
    if (gl.getParameter(extension.GPU_DISJOINT_EXT)) disjoint = true;
    while (pendingQueries.length && gl.getQueryParameter(pendingQueries[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = pendingQueries.shift();
      gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
  }

  try {
    for (let step = 0; step < warmup + frames; step++) {
      const timestamp = await new Promise(requestAnimationFrame);
      const recording = step >= warmup;
      readQueries();
      const query = recording && extension && pendingQueries.length < 30 ? gl.createQuery() : null;
      if (query) gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
      const start = performance.now();
      renderSample(renderer, step);
      const elapsed = performance.now() - start;
      if (query) {
        gl.endQuery(extension.TIME_ELAPSED_EXT);
        pendingQueries.push(query);
      }
      if (recording) {
        cpu.push(elapsed);
        if (previous !== undefined) rafIntervals.push(timestamp - previous);
        previous = timestamp;
      }
    }
    for (let attempts = 0; pendingQueries.length && attempts < 30; attempts++) {
      await new Promise(requestAnimationFrame);
      readQueries();
    }
    return {
      name, profile, stats: renderer.stats(), cpu, rafIntervals,
      gpu: disjoint ? [] : gpu, gpuDisjoint: disjoint,
    };
  } finally {
    for (const query of pendingQueries) gl.deleteQuery(query);
    renderer.dispose();
    // Release the inactive context before the next engine is made.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
};

// Timer queries need vsync-paced frames and on some drivers report in coarse steps. This instead submits frames
// back to back and reads one pixel, which cannot return until every frame is drawn, so wall time over the batch is
// the whole cost of a frame: script, driver and graphics card together.
window.measureThroughput = async (name, batches, batchFrames) => {
  const renderer = createRenderer(name);
  const { gl } = renderer;
  const pixel = new Uint8Array(4);
  const frameMs = [];
  viewport.replaceChildren(renderer.canvas);
  try {
    for (let batch = -1; batch < batches; batch++) {
      await new Promise(requestAnimationFrame);
      const start = performance.now();
      for (let step = 0; step < batchFrames; step++) renderSample(renderer, batch * batchFrames + step + batchFrames);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      // The first batch compiles shaders and uploads buffers; it is not recorded.
      if (batch >= 0) frameMs.push((performance.now() - start) / batchFrames);
    }
    return { name, frameMs };
  } finally {
    renderer.dispose();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
};

window.measureFilm = async (name, order) => {
  const renderer = createRenderer(name, { preserveDrawingBuffer: true });
  const profile = info(renderer);
  const durations = [];
  const hashes = [];
  const capture = index => {
    renderSample(renderer, index);
    return new Promise((resolve, reject) => renderer.canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error(`No PNG for frame ${index}`)), 'image/png',
    ));
  };
  let bytes = 0;
  async function digest(blob) {
    bytes += blob.size;
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
  }

  try {
    await Promise.all(order.slice(0, 8).map(capture));
    for (let first = 0; first < order.length; first += 8) {
      const ids = order.slice(first, first + 8);
      const start = performance.now();
      const frames = await Promise.all(ids.map(capture));
      durations.push({ count: ids.length, ms: performance.now() - start });
      for (const [offset, png] of frames.entries()) {
        hashes.push([ids[offset], await digest(png)]);
      }
    }
    return { name, profile, durations, bytes, hashes: hashes.toSorted(([a], [b]) => a - b) };
  } finally {
    renderer.dispose();
    renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
};

function capture(renderer, index) {
  const { gl } = renderer;
  renderSample(renderer, index);
  const pixels = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return pixels;
}

window.compareFrames = async () => {
  const native = createRenderer('riffglass', { preserveDrawingBuffer: true });
  const baseline = createRenderer('three', { preserveDrawingBuffer: true });
  const checks = [];
  const indexes = grove ? [0, 14, 24, 28, 29, 51, 92, 119] : stage ? [0, 18, 60, 90, 132] : [60, 120, 180, 300, 420];
  let channelError = 0;
  let differentPixels = 0;
  let maximumChannelError = 0;
  for (const index of indexes) {
    const previousError = channelError;
    const a = capture(native, index);
    const b = capture(baseline, index);
    for (let i = 0; i < a.length; i += 4) {
      let pixelError = 0;
      for (let c = 0; c < 3; c++) {
        const delta = Math.abs(a[i + c] - b[i + c]);
        maximumChannelError = Math.max(maximumChannelError, delta);
        channelError += delta;
        pixelError = Math.max(pixelError, delta);
      }
      if (pixelError) differentPixels++;
    }
    if (grove) {
      const submissions = renderer => {
        const { gl } = renderer;
        if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error('Grove WebGL failure.');
        const { calls, triangles, instances, visibleInstances } = renderer.stats();
        const submitted = triangles / grove.triangles;
        if (renderer === native && visibleInstances !== submitted) throw new Error('Unexpected Grove submission count.');
        return { calls, triangles, instances, submitted };
      };
      const clear = [1, 3, 5].map(i => Number.parseInt(samples[index].background.slice(i, i + 2), 16));
      const painted = pixels => {
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (Math.abs(pixels[i] - clear[0]) > 1 || Math.abs(pixels[i + 1] - clear[1]) > 1 || Math.abs(pixels[i + 2] - clear[2]) > 1) count++;
        }
        return count;
      };
      checks.push({ index, phase: samples[index].phase, meanAbsoluteChannelError: (channelError - previousError) / (width * height * 3),
        painted: [painted(a), painted(b)], riffglass: submissions(native), three: submissions(baseline) });
    }
  }
  const pixels = indexes.length * width * height;
  const previewIndex = grove ? 14 : stage ? 36 : 162;
  const images = [native, baseline].map(renderer => {
    renderSample(renderer, previewIndex);
    const image = document.createElement('img');
    image.src = renderer.canvas.toDataURL();
    return image;
  });
  native.dispose();
  baseline.dispose();

  viewport.className = 'comparison';
  viewport.replaceChildren(...images.map((image, index) => {
    const panel = document.createElement('figure');
    const label = document.createElement('figcaption');
    label.textContent = index === 0 ? 'Riffglass WebGL2' : `Three.js r${THREE.REVISION}`;
    panel.append(label, image);
    return panel;
  }));
  await Promise.all(images.map(image => image.decode()));
  return {
    indexes, previewIndex, pixels, differentPixels, maximumChannelError, ...(grove && { checks }),
    meanAbsoluteChannelError: channelError / (pixels * 3),
  };
};

window.benchmarkReady = { three: THREE.REVISION, isolate: crossOriginIsolated };
