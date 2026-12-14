// Load the Riffglass GLBs, including their coating extensions, in a
// stock Three.js r187 browser renderer. Compare colors, not speed.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import validator from 'gltf-validator';
import { chromium } from 'playwright';
import { compile } from '../src/compiler.mjs';
import { encodeGlb, graphics, meshBuffers, png } from '../src/artifacts.mjs';
import { core, hash } from '../src/project.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { pictureDifference } from './picture-difference.mjs';

const out = resolve(process.argv[2] ?? 'build/iridescence');
mkdirSync(out, { recursive: true });
const executablePath = process.env.RIFFGLASS_CHROME;
const width = 176, height = 144;
const view = { mode: 'perspective', eye: [0, 0, 4.6], target: [0, 0, 0], size: 28 };
const lights = [[0.46, 0.77, 1], [-1, 0.13, 0.14]];
const power = 1.08, background = '#0f1923';
const layers = [[0, 1.3, 0], [118, 1.55, 0.8], [235, 2.1, 1], [370, 1.84, 0.92], [460, 1.32, 1], [693, 1.75, 0.63]];
const options = [['#141628', 0, 0.34], ['#356a6d', 0.41, 0.42], ['#d5994b', 1, 0.26]];
const models = options.flatMap(([color, metal, rough]) =>
  layers.map(([thicknessNm, ior, amount]) => ({ color, metal, rough, thicknessNm, ior, amount })));
const report = { command: 'node benchmarks/iridescence.mjs', node: process.version, width, height, view, lights,
  power, background, models, cases: [] };
const files = [], scenes = [];
for (const [i, m] of models.entries()) {
  const source = `const ball = sphere(1m, 64, 40).smooth().paint("${m.color}").material(${m.metal}, ${m.rough}).iridescence(${m.thicknessNm}, ${m.ior}, ${m.amount})`;
  const { declarations } = compile('coat.rg', () => source);
  const mesh = core.createEvaluator([...declarations]).evaluate('coat.rg#ball');
  const bytes = encodeGlb(meshBuffers(mesh), 'Film');
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numWarnings + issues.numErrors, 0, JSON.stringify(issues));
  m.glb = { bytes: bytes.length, sha256: hash(bytes), errors: issues.numErrors, warnings: issues.numWarnings };
  writeFileSync(join(out, `film-${i}.glb`), bytes);
  files.push(Buffer.from(bytes).toString('base64'));
  for (const light of lights) scenes.push({ kind: 'scene3d', view, background,
    objects: [{ id: 'ball', position: [0, 0, 0], scale: 1, yaw: 0, mesh }],
    light: { toSun: light.map(x => x / Math.hypot(...light)), sun: '#ffffff', sunStrength: power, sky: '#ffffff', skyStrength: 0 } });
}

async function reference() {
  const origin = 'http://film.test';
  const routes = new Map(['build/three.module.js', 'build/three.core.js', 'examples/jsm/loaders/GLTFLoader.js',
    'examples/jsm/utils/BufferGeometryUtils.js', 'examples/jsm/utils/SkeletonUtils.js'].map(file =>
    ['/' + file, readFileSync(new URL('../node_modules/three/' + file, import.meta.url))]));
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
        body: '<!doctype html><script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>' });
      if (!routes.has(url.pathname)) return route.abort();
      return route.fulfill({ contentType: 'text/javascript', body: routes.get(url.pathname) });
    });
    await page.goto(origin);
    const result = await page.evaluate(async ({ view, lights, models, files, power, width, height, background }) => {
      const THREE = await import('three');
      const { GLTFLoader } = await import('/examples/jsm/loaders/GLTFLoader.js');
      const loader = new GLTFLoader();
      const gpu = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
      gpu.setSize(width, height);
      const gl = gpu.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
      const camera = new THREE.PerspectiveCamera(view.size, width / height, 0.05, 50000);
      camera.position.fromArray(view.eye);
      camera.lookAt(...view.target);
      const pictures = [];
      for (const [i, file] of files.entries()) {
        const bytes = Uint8Array.from(atob(file), c => c.charCodeAt(0));
        const scene = new THREE.Scene();
        scene.add((await loader.parseAsync(bytes.buffer, '')).scene);
        const { thicknessNm, amount, ior } = models[i];
        const ball = scene.getObjectByProperty('isMesh', true);
        const m = ball.material;
        if (amount && (m.iridescence !== amount || m.iridescenceIOR !== ior ||
          m.iridescenceThicknessMinimum !== thicknessNm || m.iridescenceThicknessMaximum !== thicknessNm)) throw new Error('Coating did not survive GLTFLoader');
        if (ball.geometry.index.count !== 64 * 78 * 3) throw new Error('Sphere topology changed');
        const lamp = new THREE.DirectionalLight(0xffffff, Math.PI * power);
        scene.add(lamp, lamp.target);
        scene.background = new THREE.Color(background);
        for (const direction of lights) {
          lamp.position.fromArray(direction);
          gpu.render(scene, camera);
          if (gl.isContextLost() || gl.getError()) throw new Error('Failed Three.js comparison draw.');
          pictures.push(gpu.domElement.toDataURL().split(',')[1]);
        }
        m.dispose();
        ball.geometry.dispose();
      }
      gpu.dispose();
      return { renderer, version: THREE.REVISION, pictures };
    }, { models, files, width, height, lights, view, power, background });
    assert.deepEqual(errors, []);
    assert.equal(result.version, '187');
    report.three = { renderer: result.renderer, version: result.version, browser: browser.version() };
    return result.pictures.map(b64 => decodeStill(Buffer.from(b64, 'base64'), width).pixels);
  } finally {
    await browser.close();
  }
}

const three = await reference();
const output = {};
for (const backend of ['webgl', 'webgpu']) {
  const renderer = await openOfflineBrowser(width, height, executablePath, { renderer: backend, antialias: false });
  try {
    report[backend] = renderer.profile;
    output[backend] = (await renderer.render(scenes)).map(bytes => decodeStill(bytes, width).pixels);
  } finally {
    await renderer.close();
  }
}
const baseline = [];
for (const [i, scene] of scenes.entries()) {
  const surface = graphics.raster(width, height);
  graphics.draw(surface, scene);
  const pictures = { three: three[i], cpu: surface.pixels, webgl: output.webgl[i], webgpu: output.webgpu[i] };
  const sha256 = {}, errors = {}, signal = {}, internal = {};
  const model = Math.floor(i / lights.length), light = i % lights.length;
  if (!models[model].amount) baseline[light] = pictures;
  for (const [name, bytes] of Object.entries(pictures)) {
    writeFileSync(join(out, `${name}-${i}.png`), png({ width, height, pixels: bytes }));
    assert.deepEqual([...bytes.slice(0, 3)], [...Buffer.from(background.slice(1), 'hex')], name + ' background');
    sha256[name] = hash(bytes);
    if (name !== 'three') errors[name] = pictureDifference(bytes, pictures.three);
    if (name === 'webgl' || name === 'webgpu') internal[name] = pictureDifference(bytes, pictures.cpu);
    signal[name] = pictureDifference(bytes, baseline[light][name]).meanRGB;
  }
  console.log(i, ...Object.values(errors).map(x => x.meanRGB.toFixed(3)), signal.three.toFixed(3));
  report.cases.push({ model, light, sha256, errors, internal, signal });
}
report.passed = report.cases.every(({ model, errors, internal, signal }) =>
  Object.values(errors).every(d => d.meanRGB < 4) && Object.values(internal).every(d => d.meanRGB < 1) &&
  (!models[model].amount || Object.values(signal).every(v => v > 0.05)));
writeFileSync(join(out, 'iridescence.json'), JSON.stringify(report, null, 2) + '\n');
assert.ok(report.passed, 'Check image errors and changes from the uncoated controls.');
