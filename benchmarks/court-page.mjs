// The two players share the authored camera, geometry, visibility test and display settings.
// Three.js runs its own standard Lambert shading and freezes the shadow map of this static level.
import * as THREE from 'three';
import { createGraphics } from '/src/graphics.mjs';
import { createStageRenderer } from '/src/stage-gl.mjs';

const graphics = createGraphics();
const gpu = typeof THREE.WebGPURenderer === 'function';
const { width, height, views, meshes, objects, background, light, normalBias, matchClear } = await (await fetch('/fixture.json')).json();
for (const object of objects) object.mesh = meshes[object.mesh];
const scene = { objects, background, light, view: views[0] };
const options = { alpha: false, antialias: true, preserveDrawingBuffer: true };
const canvas = () => Object.assign(document.createElement('canvas'), { width, height });

// A Riffglass background is a final display color. WebGPURenderer also
// applies ACES to clear pixels. Invert that published transfer once for
// a fixed, unclipped clear color. No rendered pixels enter the calculation.
function acesClear(color, exposure) {
  const inverseOutput = new THREE.Matrix3().set(
    1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602
  ).invert();
  const inverseInput = new THREE.Matrix3().set(
    0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777
  ).invert();
  const ap1 = new THREE.Color(color).applyMatrix3(inverseOutput).toArray().map(y => {
    const a = 1 - 0.983729 * y, b = 0.0245786 - 0.432951 * y, c = -0.000090537 - 0.238081 * y;
    return (Math.sqrt(b * b - 4 * a * c) - b) / (2 * a);
  });
  const radiance = new THREE.Color().fromArray(ap1).applyMatrix3(inverseInput).multiplyScalar(0.6 / exposure);
  if (!radiance.toArray().every(v => Number.isFinite(v) && v >= 0)) throw new Error('Clear color outside ACES gamut.');
  return radiance;
}
const clear = matchClear ? acesClear(background, light.exposure) : new THREE.Color(background);

async function threePlayer() {
  const surface = canvas();
  const gl = gpu ? undefined : surface.getContext('webgl2', options);
  const renderer = gpu ? new THREE.WebGPURenderer({ canvas: surface, alpha: false, antialias: true, powerPreference: 'high-performance' })
    : new THREE.WebGLRenderer({ context: gl, canvas: surface, ...options });
  if (gpu) {
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) throw new Error('Three.js did not initialize WebGPU.');
    renderer.info.autoReset = false;
  }
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.setClearColor(clear);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = light.exposure;
  const world = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(views[0].size, width / height, 0.05, 50000);
  const frame = graphics.shadowFrame(scene);
  if (frame.focus) throw new Error('The Court profile requires a single fixed sun map.');
  const sun = new THREE.DirectionalLight(light.sun, Math.PI * light.sunStrength);
  sun.position.set(...frame.center.map((v, i) => v + light.toSun[i] * frame.deep * 2));
  sun.target.position.set(...frame.center);
  world.add(sun, sun.target, new THREE.HemisphereLight(light.sky, light.ground, Math.PI * light.skyStrength));
  world.fog = new THREE.Fog(light.fog.color, light.fog.start, light.fog.end);
  sun.castShadow = renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const maps = gpu ? sun.shadow : renderer.shadowMap;
  maps.autoUpdate = false;
  maps.needsUpdate = true;
  sun.shadow.mapSize.set(frame.size, frame.size);
  Object.assign(sun.shadow.camera, { left: -frame.radius, right: frame.radius, bottom: -frame.radius,
    top: frame.radius, near: frame.deep, far: frame.deep * 3 });
  // Fit the normal offset to one texel of the world-sized depth map.
  sun.shadow.normalBias = normalBias ?? frame.radius * 2 / frame.size;
  sun.shadow.camera.updateProjectionMatrix();

  const batches = new Map(), matrix = new Map();
  let shadowCalls = 0;
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const color = new THREE.Color();
  for (const [mesh, group] of Map.groupBy(objects, object => object.mesh)) {
    const { vertices, indices, stride } = graphics.stageGeometry(mesh);
    const attributes = new Float32Array(vertices.length / stride * 9);
    for (let i = 0, at = 0; i < vertices.length; i += stride, at += 9) {
      attributes.set(vertices.subarray(i, i + 6), at);
      color.setRGB(vertices[i + 6], vertices[i + 7], vertices[i + 8], THREE.SRGBColorSpace).toArray(attributes, at + 6);
    }
    const geometry = new THREE.BufferGeometry();
    const packed = new THREE.InterleavedBuffer(attributes, 9);
    for (const [i, name] of ['position', 'normal', 'color'].entries()) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(packed, 3, i * 3));
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    const model = new THREE.InstancedMesh(geometry, material, group.length);
    model.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    model.frustumCulled = false; // Cull individual instances with the same tests as the other player.
    model.castShadow = model.receiveShadow = true;
    if (gpu) model.onBeforeShadow = () => shadowCalls++;
    world.add(model);
    batches.set(mesh, { model, previous: [] });
    for (const item of group) matrix.set(item, new THREE.Matrix4().makeRotationY(item.yaw * Math.PI / 180)
      .scale(new THREE.Vector3().setScalar(item.scale)).setPosition(...item.position));
  }
  let stats;
  function draw(view, shadow = false) {
    camera.position.set(...view.eye);
    camera.lookAt(...view.target);
    const visible = shadow ? objects : objects.filter(graphics.frustum(view, width / height));
    const groups = Map.groupBy(visible, o => o.mesh);
    let uploads = 0, uploadedBytes = 0;
    for (const [mesh, batch] of batches) {
      const { model, previous } = batch;
      const poses = groups.get(mesh);
      model.visible = Boolean(poses);
      if (!poses) continue;
      model.count = poses.length;
      if (previous.length === poses.length && previous.every((item, i) => item === poses[i])) continue;
      for (let i = 0; i < poses.length; i++) model.setMatrixAt(i, matrix.get(poses[i]));
      batch.previous = poses;
      model.instanceMatrix.clearUpdateRanges();
      model.instanceMatrix.addUpdateRange(0, poses.length * 16);
      model.instanceMatrix.needsUpdate = true;
      uploads++;
      uploadedBytes += poses.length * 64;
    }
    if (gpu) {
      shadowCalls = 0;
      renderer.info.reset();
    }
    renderer.render(world, camera);
    const { calls, triangles } = renderer.info.render;
    stats = { calls, triangles, instances: objects.length, visibleInstances: visible.length, culled: objects.length - visible.length,
      uploads, uploadedBytes };
    if (gpu && !shadow) {
      stats.calls = renderer.info.render.drawCalls;
      stats.shadowCalls = shadowCalls;
      // WebGPURenderer tone maps a half-float target with an additional
      // full-screen triangle. Time the whole job and count this separately.
      let submitted = 0;
      for (const { model } of batches.values()) if (model.visible) submitted += model.count * model.geometry.index.count / 3;
      stats.outputTriangles = triangles - submitted;
      if (stats.outputTriangles < 0 || stats.outputTriangles > 1 || shadowCalls) {
        throw new Error('Unexpected scene, output or shadow draw ' + JSON.stringify(stats));
      }
      stats.triangles = submitted;
    }
  }
  // Give the shadow camera every caster, including props outside the first color view.
  draw(views[0], true);
  let browser;
  if (gpu) {
    const { device } = renderer.backend;
    const info = device.adapterInfo;
    const profile = { backend: 'webgpu', canvas: surface.getContext('webgpu').getConfiguration().format, samples: renderer.samples,
      device: [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ') || 'WebGPU adapter' };
    if (shadowCalls !== batches.size) throw new Error('Missing Three.js shadow casters ' + shadowCalls);
    const ready = () => device.queue.onSubmittedWorkDone();
    await ready();
    browser = { profile, ready };
  }
  return { canvas: surface, gl, ...browser, render: ({ view }) => draw(view), stats: () => stats };
}

async function webGPUStage() {
  const { createGPUStage } = await import('/src/stage-gpu.mjs');
  const { stageWGSL } = await import('/src/stage-wgsl.mjs');
  const stage = await createGPUStage(canvas(), graphics, stageWGSL, options);
  if (!stage) throw new Error('No WebGPU adapter.');
  return { ...stage, stats() {
    const { draws, resolvePasses, triangles, instances, culled, poseBytes, geometryBytes, imageBytes, shadowDraws: shadowCalls } = stage.stats;
    return { calls: draws + resolvePasses, outputTriangles: resolvePasses, triangles, instances, visibleInstances: instances - culled, culled,
      uploadedBytes: poseBytes + geometryBytes + imageBytes, shadowCalls };
  } };
}
const paths = { riffglass: gpu ? await webGPUStage() : createStageRenderer(canvas(), graphics, { ...options, exclusiveContext: true }), three: await threePlayer() };
function profile({ gl, profile }) {
  if (gpu) return profile;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return { adapter: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
    samples: gl.getParameter(gl.SAMPLES), version: gl.getParameter(gl.VERSION), attributes: gl.getContextAttributes() };
}
const pixels = new Uint8Array(width * height * 4);
function finish(gl) {
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
}
function render(player, index) {
  scene.view = views[index];
  const start = performance.now();
  player.render(scene);
  const submitted = performance.now();
  finish(player.gl);
  const end = performance.now();
  return { submit: submitted - start, complete: end - start };
}
function check(gl) {
  const error = gl.getError();
  if (error !== gl.NO_ERROR || gl.isContextLost()) throw new Error('WebGL failure ' + error);
}
async function completed(player, index) {
  scene.view = views[index];
  const start = performance.now();
  player.render(scene);
  const submitted = performance.now();
  await player.ready();
  return [submitted - start, performance.now() - start];
}
window.court = {
  profile: { riffglass: profile(paths.riffglass), three: profile(paths.three), revision: THREE.REVISION,
    clearRadiance: clear.toArray(), isolated: crossOriginIsolated, dpr: devicePixelRatio },
  async picture(name, index) {
    const player = paths[name];
    if (gpu) {
      scene.view = views[index];
      player.render(scene);
      const copy = canvas();
      copy.getContext('2d').drawImage(player.canvas, 0, 0);
      await player.ready();
      return { stats: player.stats(), png: copy.toDataURL().split(',')[1] };
    }
    // PNG capture already forces completion and reads all pixels.
    scene.view = views[index];
    player.render(scene);
    const png = player.canvas.toDataURL('image/png').split(',')[1];
    check(player.gl);
    return { stats: player.stats(), png };
  },
  async measure(name, indices) {
    const player = paths[name];
    if (gpu) {
      const results = [];
      await completed(player, indices.at(-1));
      for (const index of indices) {
        const timing = await completed(player, index);
        const { triangles, calls, visibleInstances, uploadedBytes, shadowCalls } = player.stats();
        results.push([...timing, triangles, calls, visibleInstances, uploadedBytes, shadowCalls]);
      }
      return results;
    }
    render(player, indices.at(-1));
    const results = indices.map(index => {
      const timing = render(player, index);
      const { triangles, calls, visibleInstances, uploadedBytes, shadowCalls } = player.stats();
      return [timing.submit, timing.complete, triangles, calls, visibleInstances, uploadedBytes, shadowCalls ?? 0];
    });
    check(player.gl);
    return results;
  },
};
