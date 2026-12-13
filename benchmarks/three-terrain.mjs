// Draws one frame of Three.js's webgl_geometry_terrain example, with its random depth fixed at 50, for a picture beside docs/examples/terrain.rg.
// node benchmarks/three-terrain.mjs three.png, with RIFFGLASS_CHROME set.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '../node_modules');
const { chromium } = await import(join(root, 'playwright-core/index.mjs')).catch(() => import(join(root, 'playwright/index.mjs')));
export async function threeTerrain(executablePath = process.env.RIFFGLASS_CHROME) {
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', error => console.error(String(error)));
    await page.route('http://three.test/**', route => {
      const name = new URL(route.request().url()).pathname.slice(1);
      if (!name) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="importmap">{"imports":{"three":"http://three.test/build/three.module.js"}}</script><body style="margin:0">' });
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'three', name)) });
    });
    await page.goto('http://three.test/');
    return await page.evaluate(draw);
  } finally {
    await browser.close();
  }
}

async function draw() {
  const THREE = await import('three');
  const { ImprovedNoise } = await import('http://three.test/examples/jsm/math/ImprovedNoise.js');
  const [worldWidth, worldDepth] = [256, 256];
  const [worldHalfWidth, worldHalfDepth] = [worldWidth / 2, worldDepth / 2];
  function generateHeight(width, height) {
    const size = width * height, data = new Uint8Array(size), perlin = new ImprovedNoise(), z = 50;
    let quality = 1;
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < size; i++) {
        const x = i % width, y = ~~(i / width);
        data[i] += Math.abs(perlin.noise(x / quality, y / quality, z) * quality * 1.75);
      }
      quality *= 5;
    }
    return data;
  }
  function generateTexture(data, width, height) {
    const vector3 = new THREE.Vector3(0, 0, 0);
    const sun = new THREE.Vector3(1, 1, 1).normalize();
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    let context = canvas.getContext('2d');
    context.fillStyle = '#000';
    context.fillRect(0, 0, width, height);
    let image = context.getImageData(0, 0, canvas.width, canvas.height);
    let imageData = image.data;
    for (let i = 0, j = 0, l = imageData.length; i < l; i += 4, j++) {
      vector3.x = data[j - 2] - data[j + 2];
      vector3.y = 2;
      vector3.z = data[j - width * 2] - data[j + width * 2];
      vector3.normalize();
      const shade = vector3.dot(sun);
      imageData[i] = (96 + shade * 128) * (0.5 + data[j] * 0.007);
      imageData[i + 1] = (32 + shade * 96) * (0.5 + data[j] * 0.007);
      imageData[i + 2] = (shade * 96) * (0.5 + data[j] * 0.007);
    }
    context.putImageData(image, 0, 0);
    const canvasScaled = document.createElement('canvas');
    canvasScaled.width = width * 4; canvasScaled.height = height * 4;
    context = canvasScaled.getContext('2d');
    context.scale(4, 4);
    context.drawImage(canvas, 0, 0);
    image = context.getImageData(0, 0, canvasScaled.width, canvasScaled.height);
    imageData = image.data;
    let seed = 1;
    for (let i = 0, l = imageData.length; i < l; i += 4) {
      seed = seed * 16807 % 2147483647;
      const v = ~~(seed / 2147483647 * 5);
      imageData[i] += v; imageData[i + 1] += v; imageData[i + 2] += v;
    }
    context.putImageData(image, 0, 0);
    return canvasScaled;
  }
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(1280, 720);
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xefd1b5);
  scene.fog = new THREE.FogExp2(0xefd1b5, 0.0025);
  const camera = new THREE.PerspectiveCamera(60, 1280 / 720, 1, 10000);
  const heights = generateHeight(worldWidth, worldDepth);
  // The example starts level, looking into fog, and is flown from there; this view looks down across the land.
  camera.position.set(100, heights[worldHalfWidth + worldHalfDepth * worldWidth] * 10 + 350, -800);
  camera.lookAt(-500, 330, -300);

  const geometry = new THREE.PlaneGeometry(7500, 7500, worldWidth - 1, worldDepth - 1);
  geometry.rotateX(-Math.PI / 2);
  const vertices = geometry.attributes.position.array;
  for (let i = 0, j = 0, l = vertices.length; i < l; i++, j += 3) vertices[j + 1] = heights[i] * 10;
  const texture = new THREE.CanvasTexture(generateTexture(heights, worldWidth, worldDepth));
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture })));
  const eye = camera.position.toArray();
  const views = [eye, [eye[0] - 90, eye[1] + 35, eye[2] + 45], [eye[0] - 180, eye[1] + 85, eye[2] + 90]];
  const pictures = views.map(at => {
    camera.position.fromArray(at);
    camera.lookAt(-500, 330, -300);
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/png').split(',')[1];
  });
  const debug = renderer.getContext().getExtension('WEBGL_debug_renderer_info');
  return { views, pictures, heights: Array.from(heights), paint: texture.image.toDataURL('image/png').split(',')[1],
    triangles: geometry.index.count / 3, revision: THREE.REVISION,
    adapter: debug && renderer.getContext().getParameter(debug.UNMASKED_RENDERER_WEBGL) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { views, pictures } = await threeTerrain();
  console.log('eye', views[0]);
  writeFileSync(process.argv[2], Buffer.from(pictures[0], 'base64'));
}
