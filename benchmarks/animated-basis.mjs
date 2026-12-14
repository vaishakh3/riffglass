// A glTF target may change how the light travels across a thread while
// leaving every position unchanged. Isolate that effect on a matte swatch.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import validator from 'gltf-validator';
import { chromium } from 'playwright';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, hash } from '../src/project.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

const out = resolve(process.argv[2] ?? 'build/animated-basis');
mkdirSync(out, { recursive: true });
const executablePath = process.env.RIFFGLASS_CHROME;
const width = 48, height = 48;
const lights = [[0.8, 0, 0.6], [0, 0.8, 0.6], [-0.8, 0, 0.6], [0, -0.8, 0.6]];
const times = Array.from({ length: 9 }, (_, i) => i / 8);
const normal = [186, 139, 240], power = 0.8;
const tests = [
  { change: 'normal', delta: [0, 0.28, -0.04] },
  { change: 'tangent', delta: [-1, 1, 0] },
];
const report = { width, height, node: process.version, times, lights, power, normal, tests };

// No render or imported mesh feeds this prediction. Use the source
// vectors and Lambert's cosine law, including signed normal-map channels.
const unit = v => v.map(x => x / Math.hypot(...v));
function expected(change, time, light) {
  const [red, green, blue] = unit(normal.map(n => n / 127.5 - 1));
  let x, y, z;
  if (change === 'normal') {
    const [s, c] = unit([0.28 * time, 1 - 0.04 * time]);
    [x, y, z] = [red, c * green + s * blue, c * blue - s * green];
  } else {
    const [c, s] = unit([1 - time, time]);
    [x, y, z] = [c * red - s * green, s * red + c * green, blue];
  }
  const linear = power * Math.max(0, x * light[0] + y * light[1] + z * light[2]);
  return Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055));
}

const files = [], scenes = [];
for (const trial of tests) {
  const corners = vector => [Array(4).fill(vector)];
  const part = {
    kind: 'solid', size: [3, 3, 0.001], center: [0, 0, 0], color: '#ffffff',
    polygons: [[[-1.5, -1.5, 0], [1.5, -1.5, 0], [1.5, 1.5, 0], [-1.5, 1.5, 0]]],
    uvs: [[[0, 1], [1, 1], [1, 0], [0, 0]]], normalScale: 1,
    normals: corners([0, 0, 1]), tangents: corners([1, 0, 0, 1]),
    normalMap: textureFromPixels(2, 2, Buffer.from(Array(4).fill([...normal, 255]).flat())),
    shapes: [{ name: 'thread', moves: corners([0, 0, 0]), [trial.change + 'Deltas']: corners(trial.delta) }],
    shapeClips: [{ name: 'turn', tracks: [{ shape: 'thread', easing: 'linear',
      keys: [{ time: 0, amount: 0 }, { time: 1, amount: 1 }] }] }],
  };
  const bytes = encodeGlb(meshBuffers([part]), 'Weave');
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numWarnings + issues.numErrors, 0, JSON.stringify(issues));
  const { declarations } = compile('swatch.rg', () => `input panel: Mesh = meshFile("weave.glb")
const view = orthographic(point3(0m, 0m, 3m), point3(0m, 0m, 0m), 2m)
const stage = scene3d([object3d("cloth", panel, point3(0m, 0m, 0m)).playing("turn")], view)`);
  const readMesh = () => importGlb(bytes, undefined, data => decodeStill(data, 512), textureFromPixels);
  const stage = core.createEvaluator([...declarations], { readMesh }).evaluate('swatch.rg#stage');
  trial.glb = { sha256: hash(bytes), bytes: bytes.length, errors: issues.numErrors, warnings: issues.numWarnings };
  files.push(bytes.toString('base64'));
  writeFileSync(join(out, trial.change + '.glb'), bytes);
  for (const time of times) {
    const pose = core.sampleScene(stage, core.decimal(time));
    assert.equal(pose.objects[0].shaped.amounts[0][1], time);
    assert.ok(!pose.objects[0].mesh[0].material, 'The Riffglass paint must be matte.');
    for (const toSun of lights) scenes.push({ ...pose, light: { toSun, sun: '#ffffff', sunStrength: power, sky: '#ffffff', skyStrength: 0 } });
  }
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
    const result = await page.evaluate(async ({ lights, files, power, width, height, times }) => {
      const THREE = await import('three');
      const { GLTFLoader } = await import('/examples/jsm/loaders/GLTFLoader.js');
      const loader = new GLTFLoader();
      const gpu = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
      gpu.setSize(width, height);
      const gl = gpu.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 100);
      camera.position.set(0, 0, 3);
      const levels = [], attributes = [];
      for (const manual of [false, true]) for (const file of files) {
        const model = await loader.parseAsync(Uint8Array.from(atob(file), c => c.charCodeAt(0)).buffer, '');
        const scene = new THREE.Scene();
        scene.add(model.scene);
        const mesh = scene.getObjectByProperty('isMesh', true);
        const source = mesh.material;
        if (!source.normalMap || !mesh.geometry.attributes.tangent) throw new Error('Missing base frame or map.');
        if (!manual) attributes.push(Object.keys(mesh.geometry.morphAttributes));
        const input = model.parser.json.meshes[0].primitives[0].targets[0].TANGENT;
        const extra = manual && input !== undefined && await model.parser.getDependency('accessor', input);
        const base = mesh.geometry.attributes.tangent.clone();
        // Riffglass plain paint is Lambert. Keep GLTFLoader's geometry,
        // vertex attributes, animation, normal texture, scale and color.
        mesh.material = new THREE.MeshLambertMaterial({
          normalMap: source.normalMap, normalScale: source.normalScale, color: source.color,
        });
        const lamp = new THREE.DirectionalLight(0xffffff, Math.PI * power);
        scene.add(lamp, lamp.target);
        const mixer = new THREE.AnimationMixer(model.scene);
        const action = mixer.clipAction(model.animations[0]);
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
        action.play();
        for (const time of times) {
          mixer.setTime(time);
          if (Math.abs(mesh.morphTargetInfluences[0] - time) > 1e-6) throw new Error('Weight or clock mismatch.');
          // Control for what the renderer can display when application
          // code supplies the offsets the stock loader did not connect.
          if (extra) {
            const attr = mesh.geometry.attributes.tangent;
            const weight = mesh.morphTargetInfluences[0];
            for (let i = 0; i < attr.count; i++) {
              const vector = new THREE.Vector3().fromBufferAttribute(base, i)
                .addScaledVector(new THREE.Vector3().fromBufferAttribute(extra, i), weight).normalize();
              attr.setXYZ(i, vector.x, vector.y, vector.z);
            }
            attr.needsUpdate = true;
          }
          for (const light of lights) {
            lamp.position.fromArray(light);
            gpu.render(scene, camera);
            if (gl.isContextLost() || gl.getError()) throw new Error('Three.js draw failed.');
            levels.push(gpu.domElement.toDataURL().split(',')[1]);
          }
        }
        source.normalMap.dispose();
        source.dispose();
        mesh.material.dispose();
        mesh.geometry.dispose();
      }
      gpu.dispose();
      return { renderer, version: THREE.REVISION, levels, attributes };
    }, { files, width, height, lights, times, power });
    assert.deepEqual(errors, []);
    assert.equal(result.version, '187');
    report.three = { renderer: result.renderer, version: result.version, browser: browser.version(), morphAttributes: result.attributes };
    return result.levels.map(code => sample(decodeStill(Buffer.from(code, 'base64'), width).pixels));
  } finally {
    await browser.close();
  }
}

function sample(data) {
  assert.equal(data.length, width * height * 4);
  let total = 0, lo = 255, hi = 0;
  for (let i = 0; i < data.length; i++) if ((i & 3) !== 3) {
    total += data[i];
    lo = Math.min(lo, data[i]); hi = Math.max(hi, data[i]);
  }
  assert.ok(hi - lo <= 1, 'The swatch is not flat or does not cover the view.');
  return total / (width * height * 3);
}
const loaded = await reference();
const output = { three: loaded.slice(0, scenes.length), threeExplicit: loaded.slice(scenes.length), software: scenes.map(scene => {
  const surface = graphics.raster(width, height);
  graphics.draw(surface, scene);
  return sample(surface.pixels);
}) };
for (const backend of ['webgl', 'webgpu']) {
  const renderer = await openOfflineBrowser(width, height, executablePath, { renderer: backend, antialias: false });
  try {
    report[backend] = renderer.profile;
    output[backend] = (await renderer.render(scenes)).map(bytes => sample(decodeStill(bytes, width).pixels));
  } finally {
    await renderer.close();
  }
}
for (const [i, trial] of tests.entries()) {
  const wanted = times.flatMap(t => lights.map(l => expected(trial.change, t, l)));
  trial.expected = wanted;
  trial.results = {};
  for (const [name, levels] of Object.entries(output)) {
    assert.equal(levels.length, scenes.length);
    const values = levels.slice(i * wanted.length, (i + 1) * wanted.length);
    const errors = values.map((v, n) => Math.abs(v - wanted[n]));
    const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
    const maximum = Math.max(...errors);
    if (name !== 'three' || trial.change === 'normal') assert.ok(maximum <= 1, name + ': ' + maximum);
    trial.results[name] = { values, mean, maximum };
    console.log(trial.change, name, 'MAE', mean.toFixed(4), 'max', maximum.toFixed(4));
  }
}
writeFileSync(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n');
