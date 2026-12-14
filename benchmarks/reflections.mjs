// Compare virtual image location, clipping and color with the shipping
// Reflector add-on. All colored markers sit behind the real camera.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { compile } from '../src/compiler.mjs';
import { graphics, png } from '../src/artifacts.mjs';
import { core, hash } from '../src/project.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { pictureDifference } from './picture-difference.mjs';

const out = resolve(process.argv[2] ?? 'build/reflections');
mkdirSync(out, { recursive: true });
const executablePath = process.env.RIFFGLASS_CHROME;
const width = 320, height = 180;
const marks = [
  ['#ff2104', [0.8, 0.5, 6.4], [1.1, 1.3, 0.2]],
  ['#13b4fa', [-1.8, 0.4, 6.8], [1.4, 0.65, 0.4]],
  ['#ffb332', [-0.5, -1.25, 6.1], [2.6, 0.5, 0.3]],
  ['#f6f6ff', [2.5, -0.8, 7], [0.6, 1.4, 0.6]],
];
const cases = ['perspective', 'orthographic'].flatMap(projection =>
  [[0, 0, 0, 0], [-9, 0, 0, -12], [11, 0, 0, 16], [-4, 7, -11, 9], [5, -4, 18, -15], [0, 0, 0, 0]]
    .map(([yaw, pitch, roll, bank], i) => ({ projection, yaw, pitch, roll, bank,
      shift: i === 0 || i === 5 ? 0 : 0.3, scale: i === 0 || i === 5 ? 1 : 1.2 })));
const length = list => list.map(v => v + 'm').join(', ');
const inputs = cases.map(({ projection, yaw, pitch, roll, bank, shift, scale }) => `
const face = sheet(14m, 11m, 1, 1).rotate(90deg, 0deg, 0deg).at(0m, 0m, 0.2m).reflecting()
const screen = box(12m, 9m, 0.1m).paint("#000000").material(0, 1, "#00ff00")
const eye = ${projection}(point3(0m, 0m, 5m), point3(0m, 0m, 0m), ${projection === 'perspective' ? '45deg' : '7m'}).rolled(${bank}deg)
const view = scene3d([
    group3d("hinge", point3(${shift}m, 0m, 0m), yaw = ${yaw}deg, scale = ${scale}, pitch = ${pitch}deg, roll = ${roll}deg),
    object3d("face", face, point3(0m, 0m, 0m), "hinge"),
    object3d("screen", screen, point3(0m, 0m, -0.7m), "hinge"),
    ${marks.map(([color, pos, dims], i) => `object3d("m${i}", box(${length(dims)}).paint("#000000").material(0, 1, "${color}"), point3(${length(pos)}))`).join(',\n    ')}
], eye, "#000000").lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 0)
`);
const scenes = inputs.map(input => {
  const { declarations } = compile('mirror.rg', () => input);
  return core.sampleScene(core.createEvaluator([...declarations]).evaluate('mirror.rg#view'), core.zero);
});
const report = { width, height, marks, samples: 1, inputSHA256: hash(inputs.join('')), cases: [] };
const decode = bytes => decodeStill(bytes, width).pixels;

async function reference() {
  const origin = 'http://127.0.0.1:8129';
  const files = ['build/three.module.js', 'build/three.core.js', 'examples/jsm/objects/Reflector.js'];
  const routes = new Map(files.map(file => ['/' + file.split('/').at(-1),
    readFileSync(new URL('../node_modules/three/' + file, import.meta.url))]));
  report.moduleSHA256 = Object.fromEntries([...routes].map(([key, bytes]) => [key, hash(bytes)]));
  const errors = [];
  const args = process.platform === 'linux' && process.env.RIFFGLASS_GPU === '1' ?
    ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan'] :
    ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'];
  const browser = await chromium.launch({ executablePath, args });
  try {
    const page = await browser.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>' });
      if (!routes.has(url.pathname)) return route.abort();
      return route.fulfill({ contentType: 'text/javascript', body: routes.get(url.pathname) });
    });
    await page.goto(origin);
    const { version, renderer, pictures } = await page.evaluate(async ({ cases, marks, width, height }) => {
      const T = await import('three');
      const { Reflector } = await import('/Reflector.js');
      const gpu = new T.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
      gpu.setSize(width, height);
      const gl = gpu.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
      const scene = new T.Scene(), hinge = new T.Group();
      const mirror = new Reflector(new T.PlaneGeometry(14, 11), {
        color: new T.Color(0.5, 0.5, 0.5), textureWidth: width, textureHeight: height, multisample: 0,
      });
      mirror.position.z = 0.2;
      hinge.add(mirror);
      scene.add(hinge);
      const box = (parent, color, position, dims) => {
        const mesh = new T.Mesh(new T.BoxGeometry(...dims), new T.MeshBasicMaterial({ color }));
        mesh.position.set(...position);
        parent.add(mesh);
      };
      box(hinge, '#00ff00', [0, 0, -0.7], [12, 9, 0.1]);
      marks.forEach(mark => box(scene, ...mark));
      const pictures = [], r = Math.PI / 180, half = 3.5 * width / height;
      for (const { projection, yaw, pitch, roll, scale, bank, shift } of cases) {
        const camera = projection === 'perspective' ? new T.PerspectiveCamera(45, width / height, 0.05, 50000)
          : new T.OrthographicCamera(-half, half, 3.5, -3.5, 0.05, 50000);
        camera.position.z = 5;
        camera.rotation.z = bank * r;
        hinge.position.x = shift;
        hinge.scale.setScalar(scale);
        hinge.rotation.set(pitch * r, yaw * r, roll * r, 'YXZ');
        gpu.render(scene, camera);
        if (gl.getError() || gl.isContextLost()) throw new Error('Failed Three.js reference draw.');
        pictures.push(gpu.domElement.toDataURL().split(',')[1]);
      }
      gpu.dispose();
      return { version: T.REVISION, renderer, pictures };
    }, { cases, marks, width, height });
    assert.equal(version, '187');
    assert.deepEqual(errors, []);
    report.three = { version, renderer, chrome: browser.version() };
    return pictures.map(encoded => decode(Buffer.from(encoded, 'base64')));
  } finally {
    await browser.close();
  }
}

function marker(pixels) {
  let x = 0, y = 0, count = 0, leaks = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 1] > 200 && pixels[i] < 60 && pixels[i + 2] < 60) leaks++;
    if (pixels[i] > 140 && pixels[i + 1] < 75 && pixels[i + 2] < 75) {
      x += i / 4 % width + 0.5;
      y += Math.floor(i / 4 / width) + 0.5;
      count++;
    }
  }
  assert.equal(leaks, 0, 'Leaked the green panel behind the mirror.');
  assert.ok(count > 100, 'Lost the red marker.');
  return { x: x / count, y: y / count, count };
}

const three = await reference();
const output = {};
for (const backend of ['webgl', 'webgpu']) {
  const session = await openOfflineBrowser(width, height, executablePath, { renderer: backend, antialias: false });
  try {
    report[backend] = session.profile;
    output[backend] = (await session.render(scenes)).map(decode);
  } finally {
    await session.close();
  }
}
for (const [i, item] of cases.entries()) {
  const target = graphics.raster(width, height);
  graphics.draw(target, scenes[i]);
  const pixels = { three: three[i], cpu: target.pixels, webgl: output.webgl[i], webgpu: output.webgpu[i] };
  const probes = {}, deltas = {};
  for (const [key, values] of Object.entries(pixels)) {
    const { x, y, count } = marker(values);
    probes[key] = { x, y, count, sha256: hash(values) };
    if (key !== 'three') deltas[key] = { ...pictureDifference(values, pixels.three),
      pixelDistance: Math.hypot(x - probes.three.x, y - probes.three.y) };
    writeFileSync(join(out, `${key}-${i}.png`), png({ width, height, pixels: values }));
  }
  console.log(i, ...Object.values(deltas).map(d => d.meanRGB.toFixed(3) + '/' + d.pixelDistance.toFixed(3)));
  report.cases.push({ ...item, probes, deltas });
}
for (const k of [0, 6]) assert.deepEqual(report.cases[k].probes, report.cases[k + 5].probes);
report.passed = report.cases.every(c => Object.values(c.deltas).every(d => d.meanRGB < 4 && d.pixelDistance < 1));
writeFileSync(join(out, 'reflections.json'), JSON.stringify(report, null, 2) + '\n');
assert.ok(report.passed, 'Mean error must stay under 4 and marker position within a pixel.');
