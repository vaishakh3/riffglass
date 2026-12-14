// This is an image comparison. It does not time either renderer.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { compile } from '../src/compiler.mjs';
import { graphics, png } from '../src/artifacts.mjs';
import { core, hash } from '../src/project.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { pictureDifference } from './picture-difference.mjs';

const { positionals, values: { brushed } } = parseArgs({ allowPositionals: true, options: { brushed: { type: 'boolean' } } });
const out = resolve(positionals[0] ?? (brushed ? 'build/brushed' : 'build/panels'));
mkdirSync(out, { recursive: true });
const executablePath = process.env.RIFFGLASS_CHROME;
const width = 160, height = 90, fov = 47;
const color = '#c6b7ad';
const lights = [
  { name: 'key', at: [0.65, 0.48, 1.4], width: 1.5, height: 0.8, color: '#ffcc99', strength: 2.3, roll: 22 },
  { name: 'grazing', at: [-2.5, 0, 0.4], width: 3.7, height: 1, color: '#428cee', strength: 1.65, roll: 63 },
  { name: 'strip', at: [1.7, -0.7, 2.3], width: 0.28, height: 3.1, color: '#ffebdc', strength: 4.2, roll: -24 },
];
// Each brushed pair holds the base color, metalness, strength and
// roughness fixed and turns the wide axis a quarter revolution.
const materials = brushed ? [
  [0, 0.28, 0.62, 0], [0, 0.28, 0.62, 90], [0.4, 0.45, 0.78, 30], [0.4, 0.45, 0.78, 120],
  [1, 0.65, 0.85, -45], [1, 0.65, 0.85, 45], [1, 0.35, 0.6, 0], [1, 0.35, 0.6, 90],
  [1, 0.24, 0.76, -30], [1, 0.24, 0.76, 60], [1, 0.16, 0.5, 15], [1, 0.16, 0.5, 105],
] : [[0, 0.8], [0, 0.28], [0.4, 0.45], [1, 0.7], [1, 0.35], [1, 0.16]];
const cases = lights.flatMap(light => materials.map(([metal, rough, strength = 0, angle = 0]) =>
  ({ light, metal, rough, strength, angle })));
function scene({ metal, rough, light, strength, angle }) {
  const source = `const zero = point3(0m, 0m, 0m)
const lens = perspective(point3(0m, 0m, 4m), zero, ${fov}deg)
const wall = box(60m, 60m, 0.1m).paint("${color}").material(${metal}, ${rough})${strength ? `.brushed(${strength}, ${angle}deg)` : ''}
const world = scene3d([object3d("wall", wall, point3(0m, 0m, -0.05m))], lens)
    .lit(point3(0m, 0m, 1m), skyStrength = 0, sunStrength = 0)
    .withPanel(point3(${light.at.map(v => v + 'm').join(', ')}), zero, ${light.width}m, ${light.height}m,
        "${light.color}", ${light.strength}, ${light.roll}deg)
`;
  const { declarations } = compile('main.rg', () => source);
  const value = core.createEvaluator([...declarations]).evaluate('main.rg#world');
  return core.sampleScene(value, core.zero);
}
const scenes = cases.map(scene);
const report = { command: 'node benchmarks/panels.mjs' + (brushed ? ' --brushed' : ''), node: process.version, width, height, fov, color,
  msaa: false, lights, materials, points: { firstPixel: [5, 5], step: 10, orders: brushed ? [18, 36] : [10, 20] }, pictures: [] };
const decode = bytes => decodeStill(bytes, width).pixels;

async function reference() {
  const origin = 'http://127.0.0.1:8129';
  const files = ['build/three.module.js', 'build/three.core.js', 'examples/jsm/lights/RectAreaLightUniformsLib.js',
    'examples/jsm/lights/RectAreaLightTexturesLib.js'];
  const routes = new Map(files.map(file => ['/' + file.split('/').at(-1),
    readFileSync(new URL('../node_modules/three/' + file, import.meta.url))]));
  report.moduleSHA256 = Object.fromEntries([...routes].map(([key, bytes]) => [key, hash(bytes)]));
  const errors = [];
  const args = process.platform === 'linux' && process.env.RIFFGLASS_GPU === '1' ?
    ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan'] : [];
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
    const { version, renderer, pictures, controls } = await page.evaluate(async ({ cases, width, height, fov, color }) => {
      const THREE = await import('three');
      const { RectAreaLightUniformsLib } = await import('/RectAreaLightUniformsLib.js');
      RectAreaLightUniformsLib.init();
      const gpu = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
      gpu.setSize(width, height);
      gpu.toneMapping = THREE.NoToneMapping;
      const camera = new THREE.PerspectiveCamera(fov, width / height, 0.05, 50000);
      camera.position.z = 4;
      const geometry = new THREE.BoxGeometry(60, 60, 0.1);
      if (cases[0].strength) geometry.computeTangents();
      const pictures = [], controls = [];
      for (const { metal, rough, light, strength, angle } of cases) {
        const scene = new THREE.Scene();
        const finish = { color, metalness: metal, roughness: rough };
        const material = strength ? new THREE.MeshPhysicalMaterial({ ...finish, anisotropy: strength,
          anisotropyRotation: angle * Math.PI / 180 }) : new THREE.MeshStandardMaterial(finish);
        const plane = new THREE.Mesh(geometry, material);
        plane.position.z = -0.05;
        const lamp = new THREE.RectAreaLight(light.color, light.strength, light.width, light.height);
        lamp.position.fromArray(light.at);
        lamp.lookAt(0, 0, 0);
        lamp.rotateZ(light.roll * Math.PI / 180);
        scene.add(plane, lamp);
        gpu.render(scene, camera);
        pictures.push(gpu.domElement.toDataURL().split(',')[1]);
        if (strength) {
          // Prove that the same geometry and material respond to rotation
          // in Three.js when swapping only the emitter.
          const point = new THREE.PointLight(light.color, light.strength);
          point.position.copy(lamp.position);
          scene.remove(lamp);
          scene.add(point);
          gpu.render(scene, camera);
          controls.push(gpu.domElement.toDataURL().split(',')[1]);
        }
        material.dispose();
      }
      const gl = gpu.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
      geometry.dispose();
      gpu.dispose();
      return { version: THREE.REVISION, renderer, pictures, controls };
    }, { cases, width, height, fov, color });
    assert.deepEqual(errors, []);
    report.three = { version, renderer, chrome: browser.version() };
    const bytes = encoded => decode(Buffer.from(encoded, 'base64'));
    const area = pictures.map(bytes);
    if (brushed) {
      const points = controls.map(bytes);
      report.three.pointSHA256 = points.map(hash);
      report.three.quarterTurns = [];
      for (let i = 0; i < points.length; i += 2) {
        report.three.quarterTurns.push({ first: i,
          point: pictureDifference(points[i], points[i + 1]), panel: pictureDifference(area[i], area[i + 1]) });
      }
    }
    return area;
  } finally {
    await browser.close();
  }
}

// Independent quadrature in emitter area. The two real-time engines fit
// a cosine distribution. Here we integrate the GGX and Lambert equations
// themselves, with no table, clipped-sphere approximation or ray sampler.
function radiance(hex) {
  return [1, 3, 5].map(i => {
    const value = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return value < 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
}
function srgb(linear) {
  return Math.min(255, 255 * (linear < 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055));
}
// Gauss–Legendre nodes and weights. Split the domain at the horizon,
// at the foot of the perpendicular and around the reflected eye ray.
// A regular grid misses a narrow specular peak next to a grazing source.
function quadrature(count) {
  return Array.from({ length: count }, (_, i) => {
    let z = Math.cos(Math.PI * (i + 0.75) / (count + 0.5));
    for (let pass = 0; pass < 20; pass++) {
      let a = 1, b = 0;
      for (let j = 1; j <= count; j++) [b, a] = [a, ((2 * j - 1) * z * a - (j - 1) * b) / j];
      const slope = count * (z * a - b) / (z * z - 1);
      if (Math.abs(a / slope) < 1e-15) return [z, 2 / ((1 - z * z) * slope * slope)];
      z -= a / slope;
    }
    throw new Error('Quadrature did not converge.');
  });
}
const rules = report.points.orders.map(quadrature);

function knots(center, axis, d, direction, travel, alpha, extra = []) {
  const half = Math.hypot(...axis);
  const projection = vector => vector.reduce((sum, v, i) => sum + v * axis[i], 0) / (half * half);
  const foot = -projection(center);
  const ends = [-1, 1, ...extra];
  const split = (base, scale) => {
    if (base > -1 && base < 1) ends.push(base);
    if (scale <= 0) return;
    for (let radius = scale; radius <= 1 + Math.abs(base); radius *= 3) {
      ends.push(base - radius, base + radius);
    }
  };
  split(foot, d / half);
  if (travel > 0) split(foot + travel * projection(direction), 2 * alpha * travel / half);
  return [...new Set(ends.filter(point => point >= -1 && point <= 1))].sort((a, b) => a - b);
}

function integrate({ metal, rough, light, strength, angle }, { at, right, up }, px, py, rule) {
  const step = 8 * Math.tan(fov * Math.PI / 360) / height;
  const x = (px + 0.5 - width / 2) * step;
  const y = (height / 2 - py - 0.5) * step;
  const eye = Math.hypot(x, y, 4);
  const vx = -x / eye, vy = -y / eye, vz = 4 / eye;
  // Both walls face +Z with the tangent along +X. Project the view,
  // light and half-vector onto the two roughness axes.
  const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180);
  const ay = rough * rough, ax = ay + (1 - ay) * strength * strength;
  const vt = vx * c + vy * s, vb = vy * c - vx * s;
  const kV = Math.sqrt((ax * vt) ** 2 + (ay * vb) ** 2 + vz * vz);
  const d = Math.max(0, ((at[0] - x) * at[0] + (at[1] - y) * at[1] + at[2] ** 2) / Math.hypot(...at));
  if (!d) return [0, 0, 0];
  if (Math.abs(up[2]) > Math.abs(right[2])) [right, up] = [up, right];
  const center = [at[0] - x, at[1] - y, at[2]], reflected = [-vx, -vy, vz];
  const cosine = (at[0] * -vx + at[1] * -vy + at[2] * vz) / Math.hypot(...at);
  const travel = cosine > 0 ? d / cosine : 0;
  const horizon = up[2] ? [(-at[2] - right[2]) / up[2], (-at[2] + right[2]) / up[2]] : [];
  const ys = knots(center, up, d, reflected, travel, rough * rough, horizon);
  const xs = knots(center, right, d, reflected, travel, rough * rough);
  let diffuse = 0, specular = 0, edge = 0;
  for (let row = 1; row < ys.length; row++) for (const [ty, wy] of rule) {
    const delta = (ys[row] - ys[row - 1]) / 2;
    const v = ys[row - 1] + (ty + 1) * delta;
    const bx = center[0] + v * up[0], by = center[1] + v * up[1], bz = at[2] + v * up[2];
    for (let col = 1; col < xs.length; col++) {
      const min = right[2] > 0 ? Math.max(xs[col - 1], -bz / right[2]) : xs[col - 1];
      const max = right[2] < 0 ? Math.min(xs[col], -bz / right[2]) : xs[col];
      if (max <= min) continue;
      const span = (max - min) / 2;
      for (let i = 0; i < rule.length; i++) {
        const u = min + (rule[i][0] + 1) * span;
        const dx = bx + u * right[0], dy = by + u * right[1], dz = bz + u * right[2];
        if (dz <= 0) continue;
        const r2 = dx * dx + dy * dy + dz * dz;
        const inv = 1 / Math.sqrt(r2);
        const nl = dz * inv, vl = (vx * dx + vy * dy + vz * dz) * inv;
        const lt = (dx * c + dy * s) * inv, lb = (dy * c - dx * s) * inv;
        const shape = (((vt + lt) / ax) ** 2 + ((vb + lb) / ay) ** 2 + (vz + nl) ** 2) / (2 * (1 + vl));
        const visibility = 0.5 / (nl * kV + vz * Math.sqrt((ax * lt) ** 2 + (ay * lb) ** 2 + nl * nl));
        const projected = wy * rule[i][1] * span * delta * nl * inv / r2;
        const spec = projected * visibility / (ax * ay * shape * shape);
        diffuse += projected;
        specular += spec;
        edge += spec * (1 - Math.sqrt(0.5 + 0.5 * vl)) ** 5;
      }
    }
  }
  const energy = d * light.width * light.height * light.strength / (4 * Math.PI);
  const source = radiance(light.color);
  return radiance(color).map((value, c) => {
    const f0 = 0.04 + (value - 0.04) * metal;
    const response = value * (1 - metal) * diffuse + f0 * specular + (1 - f0) * edge;
    return srgb(energy * source[c] * response);
  });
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

// Two fully integrated pictures for visual inspection. The middle
// roughness on the strip keeps both the wide and narrow axes visible.
const stripRows = [];
function stripPicture(subject, panel, name, images) {
  const pixels = Buffer.alloc(width * height * 4, 255);
  let maxChange = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [a, b] = rules.map(rule => integrate(subject, panel, x, y, rule));
    for (let c = 0; c < 3; c++) {
      maxChange = Math.max(maxChange, Math.abs(a[c] - b[c]));
      pixels[4 * (x + y * width) + c] = Math.round(b[c]);
    }
  }
  assert.ok(maxChange < 0.1, 'refine the reference image for ' + name);
  writeFileSync(join(out, name + '-integral.png'), png({ width, height, pixels }));
  for (let i = 0; i < pixels.length; i += width * 4) {
    for (const frame of [pixels, images.webgl, images.three]) stripRows.push(frame.subarray(i, i + width * 4));
  }
  return { maxChange, sha256: hash(pixels),
    toIntegral: Object.fromEntries(Object.entries(images).map(([k, image]) => [k, pictureDifference(image, pixels)])) };
}

const probe = { coarse: [], fine: [], webgl: [], webgpu: [], three: [] };
for (const [i, subject] of cases.entries()) {
  const { metal, rough, light } = subject;
  const name = light.name + '-' + metal + '-' + rough + (brushed ? '-' + subject.angle : '');
  const scene = scenes[i];
  const target = graphics.raster(width, height);
  graphics.draw(target, scene);
  const images = { three: three[i], webgl: output.webgl[i], webgpu: output.webgpu[i], cpu: target.pixels };
  const frame = { name, sha256: {}, webglToThree: pictureDifference(images.webgl, images.three),
    webglToCPU: pictureDifference(images.webgl, images.cpu), webgpuToCPU: pictureDifference(images.webgpu, images.cpu) };
  for (const [key, pixels] of Object.entries(images)) {
    frame.sha256[key] = hash(pixels);
    writeFileSync(join(out, name + '-' + key + '.png'), png({ width, height, pixels }));
  }
  const start = probe.fine.length;
  let drift = 0;
  for (let y = 5; y < height; y += 10) for (let x = 5; x < width; x += 10) {
    const at = 4 * (x + y * width);
    const [coarse, fine] = rules.map(rule => integrate(subject, scene.light.panels[0], x, y, rule));
    for (let c = 0; c < 3; c++) drift = Math.max(drift, Math.abs(fine[c] - coarse[c]));
    probe.coarse.push(...coarse.map(Math.round), 255);
    probe.fine.push(...fine.map(Math.round), 255);
    for (const key of ['webgl', 'webgpu', 'three']) probe[key].push(...images[key].slice(at, at + 4));
  }
  frame.gridMaxChange = drift;
  frame.toIntegral = {};
  for (const key of ['webgl', 'webgpu', 'three']) frame.toIntegral[key] = pictureDifference(probe[key].slice(start), probe.fine.slice(start));
  if (brushed && light.name === 'strip' && metal === 1 && rough === 0.35) {
    frame.wholePicture = stripPicture(subject, scene.light.panels[0], name, images);
  }
  report.pictures.push(frame);
  console.log(name, ...[frame.webglToThree.meanRGB, frame.webglToCPU.meanRGB, drift,
    frame.toIntegral.webgl.meanRGB, frame.toIntegral.three.meanRGB].map(n => n.toFixed(4)));
}
report.toIntegral = Object.fromEntries(['coarse', 'webgl', 'webgpu', 'three'].map(key =>
  [key, pictureDifference(probe[key], probe.fine)]));
report.probePixels = probe.fine.length / 4;
if (brushed) {
  const pixels = Buffer.concat(stripRows);
  assert.equal(pixels.length, width * height * 6 * 4);
  report.sheetSHA256 = hash(pixels);
  writeFileSync(join(out, 'brushed.png'), png({ width: 3 * width, height: 2 * height, pixels }));
}
writeFileSync(join(out, brushed ? 'brushed.json' : 'panels.json'), JSON.stringify(report, null, 2) + '\n');
console.table(report.toIntegral);
for (const row of report.pictures) {
  assert.ok(row.gridMaxChange < 0.1, 'refine the reference for ' + row.name);
  assert.ok(row.webglToCPU.meanRGB <= 1 && row.webgpuToCPU.meanRGB <= 1, row.name);
  if (!brushed) assert.ok(row.webglToThree.meanRGB <= 4, row.name);
}
if (brushed) {
  for (const turn of report.three.quarterTurns) assert.ok(turn.point.meanRGB > 0, 'check the orientation control');
  for (const api of ['webgl', 'webgpu']) {
    assert.ok(report.toIntegral[api].meanRGB < 3, 'brushed mean error for ' + api);
    assert.ok(report.toIntegral[api].p95MaxRGB < 24, 'brushed p95 error for ' + api);
  }
}
