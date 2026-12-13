// The two players share the authored camera, geometry, visibility test and display settings.
// Three.js runs its own standard Lambert shading and freezes the shadow map of this static level.
import * as THREE from 'three';
import { createGraphics } from '/src/graphics.mjs';
import { createStageRenderer } from '/src/stage-gl.mjs';

const graphics = createGraphics();
const { width, height, views, meshes, objects, background, light, normalBias } = await (await fetch('/fixture.json')).json();
for (const object of objects) object.mesh = meshes[object.mesh];
const scene = { objects, background, light, view: views[0] };
const options = { alpha: false, antialias: true, preserveDrawingBuffer: true };
const canvas = () => Object.assign(document.createElement('canvas'), { width, height });

function threePlayer() {
  const surface = canvas();
  const gl = surface.getContext('webgl2', options);
  const renderer = new THREE.WebGLRenderer({ context: gl, canvas: surface, ...options });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.setClearColor(background);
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
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  sun.shadow.mapSize.set(frame.size, frame.size);
  Object.assign(sun.shadow.camera, { left: -frame.radius, right: frame.radius, bottom: -frame.radius,
    top: frame.radius, near: frame.deep, far: frame.deep * 3 });
  // Fit the normal offset to one texel of the world-sized depth map.
  sun.shadow.normalBias = normalBias ?? frame.radius * 2 / frame.size;
  sun.shadow.camera.updateProjectionMatrix();

  const batches = new Map(), matrix = new Map();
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
    renderer.render(world, camera);
    const { calls, triangles } = renderer.info.render;
    stats = { calls, triangles, instances: objects.length, visibleInstances: visible.length, culled: objects.length - visible.length,
      uploads, uploadedBytes };
  }
  // Give the shadow camera every caster, including props outside the first color view.
  draw(views[0], true);
  return { canvas: surface, gl, render: ({ view }) => draw(view), stats: () => stats };
}

const paths = { riffglass: createStageRenderer(canvas(), graphics, options), three: threePlayer() };
function profile({ gl }) {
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
window.court = {
  profile: { riffglass: profile(paths.riffglass), three: profile(paths.three), revision: THREE.REVISION,
    isolated: crossOriginIsolated, dpr: devicePixelRatio },
  picture(name, index) {
    const player = paths[name];
    render(player, index);
    check(player.gl);
    return { stats: player.stats(), png: player.canvas.toDataURL('image/png').split(',')[1] };
  },
  measure(name, indices) {
    const player = paths[name];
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
