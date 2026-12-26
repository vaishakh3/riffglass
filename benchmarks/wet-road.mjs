// One plane and two visible lamps isolate the virtual headlight images.
// The dry control has the same geometry, viewpoint and emitters.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, release } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { graphics, png } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { offlineDriver, openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, hash } from '../src/project.mjs';
import { pictureDifference } from './picture-difference.mjs';

const out = resolve(process.argv[2] ?? 'build/wet-road');
const chrome = process.env.RIFFGLASS_CHROME;
const width = 400;
const height = 224;
const fov = 44;
const road = { width: 8, length: 36, z: -8 };
const aims = [0, 0.45, -7];
const lamps = [
  { name: 'amber', x: -0.71, color: '#ffb94f' },
  { name: 'blue', x: 0.71, color: '#7daaff' },
];
const chassis = { size: [2, 0.53, 0.32], y: 0.55, color: '#172129' };
const lampSize = [0.32, 0.18, 0.07];
const first = { eye: [0, 1.5, 5.6], x: 0, z: -6.6, wet: true };
const cases = [
  first,
  { eye: [-1.4, 1.15, 4.25], x: 0.71, z: -5.4, wet: true },
  { eye: [1.6, 0.91, 3.1], x: -0.64, z: -4.1, wet: true },
  { ...first, wet: false },
  first,
];
const lengths = values => values.map(value => value + 'm').join(', ');
const paint = color => `paint("#000000").material(0, 1, "${color}")`;
const input = cases.map(({ eye, x, z, wet }) => `
const camera = perspective(point3(${lengths(eye)}), point3(${lengths(aims)}), ${fov}deg)
const road = sheet(${road.width}m, ${road.length}m, 1, 1).${wet ? 'reflecting()' : paint('#000000')}
const view = scene3d([
    object3d("road", road, point3(0m, 0m, ${road.z}m)),
    object3d("nose", box(${lengths(chassis.size)}).${paint(chassis.color)}, point3(${lengths([x, chassis.y, z - 0.14])})),
    ${lamps.map(({ name, x: offset, color }) => `object3d("${name}", box(${lengths(lampSize)}).${paint(color)}, point3(${lengths([x + offset, chassis.y, z + 0.05])}))`).join(',\n    ')}
], camera, "#000000").lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 0)
`);
const scenes = input.map(source => {
  const { declarations } = compile('wet-road.rg', () => source);
  return core.sampleScene(core.createEvaluator([...declarations]).evaluate('wet-road.rg#view'), core.zero);
});
const decode = bytes => decodeStill(bytes, width).pixels;
const report = { width, height, fov, road, aims, lamps, chassis, lampSize, samples: 1,
  sourceSHA256: hash(input.join('')), node: process.version,
  host: { platform: process.platform, release: release(), arch: process.arch, cpu: cpus()[0]?.model }, cases: [] };

async function threeFrames() {
  const origin = 'http://localhost';
  const paths = ['build/three.module.js', 'build/three.core.js', 'examples/jsm/objects/Reflector.js'];
  const modules = new Map(paths.map(path => [path.split('/').at(-1),
    readFileSync(new URL('../node_modules/three/' + path, import.meta.url))]));
  report.moduleSHA256 = Object.fromEntries([...modules].map(([path, bytes]) => [path, hash(bytes)]));
  const driver = offlineDriver('webgl');
  const browser = await chromium.launch({ executablePath: chrome, args: driver.args,
    ...(driver.env && { env: { ...process.env, ...driver.env } }) });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>' });
      const body = modules.get(url.pathname.slice(1));
      return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort();
    });
    await page.goto(origin);
    const { version, device, pictures } = await page.evaluate(async fixture => {
      const { width, height, fov, road, aims, lamps, chassis, lampSize, cases } = fixture;
      const THREE = await import('three');
      const { Reflector } = await import('/Reflector.js');
      const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
      renderer.setSize(width, height, false);
      const gl = renderer.getContext();
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const device = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#000000');
      const plane = new THREE.PlaneGeometry(road.width, road.length);
      const mirror = new Reflector(plane, { color: new THREE.Color(0.5, 0.5, 0.5),
        textureWidth: width, textureHeight: height, multisample: 0 });
      const dry = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ color: '#000000' }));
      for (const surface of [mirror, dry]) {
        surface.rotation.x = -Math.PI / 2;
        surface.position.z = road.z;
        scene.add(surface);
      }
      const block = (size, color) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ color }));
        scene.add(mesh);
        return mesh;
      };
      const car = block(chassis.size, chassis.color);
      const bulbs = lamps.map(({ color }) => block(lampSize, color));
      const camera = new THREE.PerspectiveCamera(fov, width / height, 0.05, 50000);
      const pictures = cases.map(({ eye, x, z, wet }) => {
        camera.position.set(...eye);
        camera.lookAt(...aims);
        mirror.visible = wet;
        dry.visible = !wet;
        car.position.set(x, chassis.y, z - 0.14);
        bulbs.forEach((bulb, i) => bulb.position.set(x + lamps[i].x, chassis.y, z + 0.05));
        renderer.render(scene, camera);
        if (gl.getError() || gl.isContextLost()) throw new Error('Failed Three.js reference draw.');
        return renderer.domElement.toDataURL().split(',')[1];
      });
      renderer.dispose();
      return { version: THREE.REVISION, device, pictures };
    }, { width, height, fov, road, aims, lamps, chassis, lampSize, cases });
    assert.equal(version, '187');
    report.three = { version, chrome: browser.version(), device };
    return pictures.map(image => decode(Buffer.from(image, 'base64')));
  } finally {
    await browser.close();
  }
}

function probes(pixels) {
  const sample = Object.fromEntries(lamps.map(lamp => [lamp.name, { top: [], bottom: [] }]));
  // The two headlight colors are unique. Separate their direct and reflected
  // components using the largest vertical gap in the color mask.
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const lamp = r > 180 && b < 120 ? 'amber' : b > 185 && r < 160 && g < 210 ? 'blue' : undefined;
    if (lamp) sample[lamp].top.push([i / 4 % width + 0.5, Math.floor(i / 4 / width) + 0.5]);
  }
  for (const cluster of Object.values(sample)) {
    const rows = cluster.top;
    let cut = rows.length, gap = 3;
    for (let i = 1; i < rows.length; i++) {
      const next = rows[i][1] - rows[i - 1][1];
      if (next > gap) {
        cut = i;
        gap = next;
      }
    }
    cluster.bottom = rows.splice(cut);
  }
  return Object.fromEntries(Object.entries(sample).map(([name, { top, bottom }]) => {
    const stats = points => points.length === 0 ? null : {
      x: points.reduce((sum, [x]) => sum + x, 0) / points.length,
      y: points.reduce((sum, [, y]) => sum + y, 0) / points.length,
      pixels: points.length,
    };
    return [name, { direct: stats(top), reflected: stats(bottom) }];
  }));
}

mkdirSync(out, { recursive: true });
const output = { three: await threeFrames(), software: scenes.map(scene => {
  const target = graphics.raster(width, height);
  graphics.draw(target, scene);
  return target.pixels;
}) };
for (const [backend, renderer] of [['webgl2', 'webgl'], ['webgpu', 'webgpu']]) {
  const session = await openOfflineBrowser(width, height, chrome, { renderer, antialias: false });
  try {
    report[backend] = session.profile;
    if (backend === 'webgl2') {
      assert.equal(session.profile.device, report.three.device, 'WebGL runners must use the same adapter.');
    }
    output[backend] = (await session.render(scenes)).map(decode);
  } finally {
    await session.close();
  }
}
for (const [i, frame] of cases.entries()) {
  const metrics = {};
  const baseline = probes(output.three[i]);
  for (const [backend, pictures] of Object.entries(output)) {
    const pixels = pictures[i];
    const lights = probes(pixels);
    for (const { name } of lamps) {
      assert.ok(lights[name].direct?.pixels >= 8, `Lost direct ${name} on ${backend}, frame ${i}.`);
      assert.equal(Boolean(lights[name].reflected), frame.wet, `Wrong reflected ${name} presence on ${backend}, frame ${i}.`);
      if (frame.wet) assert.ok(lights[name].reflected.pixels >= 8, `Tiny reflected ${name} on ${backend}, frame ${i}.`);
    }
    const centroidError = frame.wet ? Math.max(...lamps.map(({ name }) =>
      Math.hypot(lights[name].reflected.x - baseline[name].reflected.x,
        lights[name].reflected.y - baseline[name].reflected.y))) : null;
    metrics[backend] = { sha256: hash(pixels), lights, ...pictureDifference(pixels, output.three[i]), centroidError };
    writeFileSync(join(out, `${backend}-${i}.png`), png({ width, height, pixels }));
  }
  report.cases.push({ ...frame, metrics });
}
report.passed = report.cases.every(({ metrics }) => Object.values(metrics)
  .every(({ meanRGB, centroidError }) => meanRGB <= 4 && (centroidError === null || centroidError <= 1))) &&
  Object.entries(report.cases[0].metrics).every(([backend, image]) => image.sha256 === report.cases.at(-1).metrics[backend].sha256);
writeFileSync(join(out, 'wet-road.json'), JSON.stringify(report, null, 2) + '\n');
assert.ok(report.passed, 'Expected ≤4/255 mean RGB error, ≤1 px reflected centers and identical first/last pixels.');
console.log(`Matched wet or dry pictures on ${report.three.device}. Report: ${join(out, 'wet-road.json')}`);
