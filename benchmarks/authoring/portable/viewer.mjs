import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeStill } from '../../../src/ingest.mjs';
import { hash } from './inspect.mjs';

const width = 320, height = 180;
const host = 'https://portable.invalid/';
const modules = ['build/three.module.js', 'build/three.core.js',
  'examples/jsm/loaders/GLTFLoader.js', 'examples/jsm/utils/BufferGeometryUtils.js', 'examples/jsm/utils/SkeletonUtils.js'];

// Serve exactly the pinned modules from memory. No HTTP server, remote
// downloads, file:// navigation or user-supplied modules are involved.
export async function viewer(executablePath) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath, headless: true, timeout: 90_000,
    args: ['--disable-background-networking', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const root = new URL('../', import.meta.resolve('three'));
    const scripts = new Map(modules.map(path => [host + path, readFileSync(new URL(path, root))]));
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(90_000);
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url === host) return route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>' });
      return scripts.has(url) ? route.fulfill({ contentType: 'text/javascript', body: scripts.get(url) }) : route.abort();
    });
    await page.goto(host);
    const device = await page.evaluate(async () => {
      const THREE = await import('three');
      const { GLTFLoader } = await import('/examples/jsm/loaders/GLTFLoader.js');
      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
      renderer.setSize(320, 180);
      const gl = renderer.getContext();
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      window.render = async (data, { center, distance }) => {
        const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
        const { scene, animations } = await new GLTFLoader().parseAsync(bytes.buffer, '');
        scene.traverse(n => { if (n.isCamera || n.isLight) n.visible = false; });
        const camera = new THREE.PerspectiveCamera(24, 16 / 9, 0.05, 100);
        const angle = 16 * Math.PI / 180;
        camera.position.set(0, center + distance * Math.sin(angle), distance * Math.cos(angle));
        camera.lookAt(0, center, 0);
        const key = new THREE.DirectionalLight(0xffeed8, 2.4);
        key.position.set(-3, 5, 4);
        const rim = new THREE.DirectionalLight(0xc5e2ff, 2);
        rim.position.set(3, 2, -3);
        scene.add(key, rim, new THREE.HemisphereLight(0xe3f0ff, 0xb8b6d5, 1.7));
        const mixer = new THREE.AnimationMixer(scene);
        mixer.clipAction(animations[0]).play();
        const frames = [];
        for (let i = 0; i < 48; i++) {
          mixer.setTime(i / 24);
          renderer.render(scene, camera);
          frames.push(renderer.domElement.toDataURL().split(',')[1]);
        }
        scene.traverse(n => {
          if (n.isMesh) {
            n.material.dispose();
            n.geometry.dispose();
          }
        });
        return frames;
      };
      return { name: gl.getParameter(debug.UNMASKED_RENDERER_WEBGL), samples: gl.getParameter(gl.SAMPLES) };
    });
    assert.match(device.name, /SwiftShader/i);
    return { profile: { ...device, chromium: browser.version() }, close: () => browser.close(),
      async render(bytes, camera) {
        let timer;
        try {
          const frames = await Promise.race([
            page.evaluate(({ data, camera }) => window.render(data, camera), { data: bytes.toString('base64'), camera }),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(Error('Viewer exceeded 90 seconds')), 90_000);
            }),
          ]);
          return composite(frames.map(b64 => decodeStill(Buffer.from(b64, 'base64'), width)));
        } finally {
          clearTimeout(timer);
        }
      } };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

const backdrop = Buffer.alloc(width * height * 3);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const glow = Math.max(0, 1 - Math.hypot((x - 160) / 200, (y - 106) / 150)) ** 1.4;
  backdrop.set([17 + 42 * glow, 23 + 51 * glow, 39 + 60 * glow], (y * width + x) * 3);
}

export function composite(frames) {
  assert.equal(frames.length, 48);
  const rgb = Buffer.alloc(width * height * 3 * frames.length);
  let minCoverage = 1, minMargin = 1, out = 0;
  for (const image of frames) {
    assert(image?.width === width && image.height === height && image.pixels.length === width * height * 4);
    let visible = 0;
    for (let p = 0; p < width * height; p++) {
      const alpha = image.pixels[p * 4 + 3] / 255;
      if (alpha >= 0.5) {
        const x = p % width, y = Math.floor(p / width);
        minMargin = Math.min(minMargin, x / width, y / height, (width - 1 - x) / width, (height - 1 - y) / height);
        visible++;
      }
      for (let c = 0; c < 3; c++) {
        rgb[out++] = Math.round(alpha * image.pixels[p * 4 + c] + (1 - alpha) * backdrop[p * 3 + c]);
      }
    }
    minCoverage = Math.min(minCoverage, visible / (width * height));
  }
  assert(minCoverage >= 0.01 && minMargin >= 0.01, 'Empty or clipped picture');
  return { rgb, framing: { minCoverage: +minCoverage.toFixed(6), minMargin: +minMargin.toFixed(6), rgb: hash(rgb) } };
}
