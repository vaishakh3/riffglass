// Render the same GLB on both sides in stock Three.js. The sole change
// between frames is calling scenePointers.seek. All URLs are served in memory.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { offlineDriver } from '../src/offline-webgl.mjs';
import { hash } from '../src/project.mjs';

export async function captureZoom(bytes, output) {
  const origin = 'http://zoom.test';
  const modules = new Map(['build/three.module.js', 'build/three.core.js', 'examples/jsm/loaders/GLTFLoader.js',
    'examples/jsm/utils/BufferGeometryUtils.js', 'examples/jsm/utils/SkeletonUtils.js'].map(file =>
    ['/' + file, readFileSync(new URL('../node_modules/three/' + file, import.meta.url))]));
  modules.set('/three-scene.mjs', readFileSync(new URL('../docs/examples/three-scene.mjs', import.meta.url)));
  const { args, env } = offlineDriver('webgl');
  const browser = await chromium.launch({ args, executablePath: process.env.RIFFGLASS_CHROME,
    ...(env && { env: { ...process.env, ...env } }) });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>' });
      if (url.pathname === '/daybreak.glb') return route.fulfill({ contentType: 'model/gltf-binary', body: bytes });
      if (!modules.has(url.pathname)) return route.abort();
      return route.fulfill({ contentType: 'text/javascript', body: modules.get(url.pathname) });
    });
    await page.goto(origin);
    const { jpeg, ...result } = await page.evaluate(async () => {
      const THREE = await import('three');
      const { GLTFLoader } = await import('/examples/jsm/loaders/GLTFLoader.js');
      const { scenePointers } = await import('/three-scene.mjs');
      const model = await new GLTFLoader().loadAsync('/daybreak.glb');
      const { seek } = await scenePointers(model);
      const camera = model.cameras[0];
      const mixer = new THREE.AnimationMixer(model.scene);
      mixer.clipAction(model.animations[0]).play();
      const frame = 83;
      mixer.setTime(frame / 24);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x041628);
      // The GLB carries the directional sun. Add the same studio fill and
      // rim on both sides, since the source sky and panels stay in Riffglass.
      const rim = new THREE.DirectionalLight(0xff8f58, 5.35);
      rim.position.set(1.42, 0.74, -1.125);
      scene.add(model.scene, rim, new THREE.HemisphereLight(0xffe6de, 0xff9481, 0.38));
      const gpu = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      const width = 640, height = 360, gap = 3;
      gpu.setSize(width * 2, height * 2);
      gpu.toneMapping = THREE.ACESFilmicToneMapping;
      gpu.toneMappingExposure = 1.03;
      const strip = document.createElement('canvas');
      strip.width = 2 * width + gap;
      strip.height = height;
      const ctx = strip.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#263954';
      ctx.fillRect(0, 0, strip.width, strip.height);
      const gl = gpu.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
      const device = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
      const views = [];
      for (const side of [0, 1]) {
        if (side) seek(frame / 24);
        gpu.render(scene, camera);
        ctx.drawImage(gpu.domElement, side * (width + gap), 0, width, height);
        const { calls, triangles } = gpu.info.render;
        views.push({ fov: camera.fov, calls, triangles });
        if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error('Rendering failed');
      }
      gpu.dispose();
      return { device, views, frame, jpeg: strip.toDataURL('image/jpeg', 0.92).split(',')[1] };
    });
    assert.deepEqual(errors, []);
    assert.ok(Math.abs(result.views[0].fov - 26.7) < 1e-5 && Math.abs(result.views[1].fov - 34.7) < 1e-5);
    const image = Buffer.from(jpeg, 'base64');
    writeFileSync(output, image, { flag: 'wx' });
    return { chrome: browser.version(), ...result, sha256: hash(image), bytes: image.length };
  } finally {
    await browser.close();
  }
}
