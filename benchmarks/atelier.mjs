// Two independent path tracers. A Riffglass-authored light box, glTF
// exchange geometry, equal sample counts, display transfer and exposure.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { encodeGlb, graphics, meshBuffers, png } from '../src/artifacts.mjs';
import { core, loadProject, json } from '../src/project.mjs';
import { pathBuffer, pathSampler, traceScene } from '../src/path-tracer.mjs';
import { initializeProject } from '../src/templates.mjs';
import { pictureDifference } from './picture-difference.mjs';

const { values } = parseArgs({ options: {
  out: { type: 'string', default: 'build/atelier' }, chrome: { type: 'string' },
  samples: { type: 'string' }, budget: { type: 'string', default: '65536' },
  convergence: { type: 'boolean' }, gpu: { type: 'boolean' }, smoke: { type: 'boolean' }, 'three-only': { type: 'boolean' },
} });
const root = resolve(import.meta.dirname, '..'), out = resolve(values.out);
mkdirSync(out, { recursive: true });
const width = values.smoke ? 64 : 160, height = values.smoke ? 36 : 90;
const samples = Number(values.samples ?? (values.smoke ? 2 : values.convergence ? 1024 : 64)), budget = Number(values.budget);
assert.ok(Number.isInteger(samples) && samples > 0 && samples <= 1024);
assert.ok(Number.isInteger(budget) && budget >= 4096 && budget <= 500000);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const source = readFileSync(join(root, 'docs/examples/atelier.rg'));
function atelier() {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-atelier-'));
  try {
    initializeProject(directory, 'stage');
    writeFileSync(join(directory, 'main.rg'), source);
    const project = loadProject(directory);
    const edit = core.timeline(project.plan(project.target('Atelier')).value);
    return edit.sample(core.zero);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const scene = atelier();
const { view, tracing, light } = scene;
const { shader } = graphics.rayTools(scene);
const { bounces } = tracing;
const models = [];
let lamp;
let triangles = 0;
for (const { id, mesh, position, scale, yaw } of scene.objects) {
  assert.equal(yaw, 0);
  assert.equal(scale, 1);
  if (id === 'panel') {
    const { material, size } = mesh[0];
    lamp = { color: material.emissive, strength: material.emissiveStrength, width: size[0], depth: size[2], position };
  }
  const buffers = meshBuffers(mesh);
  triangles += buffers.groups.reduce((n, group) => n + group.indices.length / 3, 0);
  models.push({ position, bytes: encodeGlb(buffers, id).toString('base64') });
}
const fixture = { models, view, lamp, width, height, samples, bounces: bounces + 1, budget };
const versions = Object.fromEntries(['three', 'three-gpu-pathtracer', 'three-mesh-bvh'].map(name => [
  name, JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'))).version,
]));
const report = {
  platform: platform(), cpu: cpus()[0].model, node: process.versions.node, versions, width, height, samples,
  sourceSHA256: hash(source), fixtureSHA256: hash(JSON.stringify(fixture)), triangles, lamp, budget,
  indirectBounces: bounces, exposure: light.exposure, tone: light.tone,
};
function save(name, picture) {
  const bytes = png(picture);
  writeFileSync(join(out, name + '.png'), bytes);
  return hash(bytes);
}

const imports = {
  three: '/three/build/three.module.js', 'three/': '/three/', 'three/webgpu': '/three/build/three.webgpu.js',
  'three/tsl': '/three/build/three.tsl.js', 'three/addons/': '/three/examples/jsm/',
  'three-gpu-pathtracer/webgpu': '/three-gpu-pathtracer/src/webgpu/index.js',
  'three-mesh-bvh': '/three-mesh-bvh/src/index.js', 'three-mesh-bvh/webgpu': '/three-mesh-bvh/src/webgpu/index.js',
};
async function three() {
  const args = values.gpu ? [] : ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'];
  const browser = await chromium.launch({ executablePath: values.chrome ?? process.env.RIFFGLASS_CHROME, args });
  try {
    report.chrome = browser.version();
    const page = await browser.newPage();
    page.on('pageerror', e => console.error(e.message.slice(0, 500)));
    page.on('console', message => {
      if (message.text().startsWith('samples ')) console.log(message.text());
      if (message.type() === 'error' || message.type() === 'warning') console.error(message.text().slice(0, 500));
    });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://localhost') return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html',
        body: `<!doctype html><script type="importmap">${JSON.stringify({ imports })}</script>` });
      if (url.pathname === '/bench.mjs') return route.fulfill({ path: join(root, 'benchmarks/atelier-page.mjs'), contentType: 'text/javascript' });
      if (!/^\/(three|three-gpu-pathtracer|three-mesh-bvh)\/[\w./-]+\.js$/.test(url.pathname)) return route.abort();
      return route.fulfill({ path: join(root, 'node_modules', url.pathname), contentType: 'text/javascript' });
    });
    await page.goto('http://localhost/');
    const { rgba, ...data } = await page.evaluate(async fixture => (await import('/bench.mjs')).studio(fixture), fixture);
    assert.equal(data.triangles, triangles);
    assert.equal(data.counts.min, samples);
    assert.equal(data.counts.max, samples);
    const buf = Buffer.from(rgba, 'base64');
    const linear = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    const result = graphics.raster(width, height);
    for (let i = 0; i < linear.length; i += 4) {
      const color = shader.tone([linear[i] * light.exposure, linear[i + 1] * light.exposure, linear[i + 2] * light.exposure]);
      for (let c = 0; c < 3; c++) {
        assert.ok(Number.isFinite(linear[i + c]));
        result.pixels[i + c] = Math.round(graphics.srgb(color[c]));
      }
      result.pixels[i + 3] = 255;
    }
    assert.ok(result.pixels.some((v, at) => at % 4 !== 3 && v > 220), 'No lit region found');
    report.three = { ...data, sha256: save('three', result) };
    return result;
  } finally {
    await browser.close();
  }
}

if (values.convergence) {
  // Develop each identical set of camera paths with and without the
  // filter. Reference and candidates always use different random seeds.
  const reference = graphics.raster(width, height);
  const seed = 731;
  graphics.draw(reference, { ...scene, tracing: { ...tracing, seed, samples, denoise: false, clamp: 0 } });
  report.reference = { seed, sha256: save('reference', reference) };
  const compare = (shot, buffer, name, denoise) => {
    const frame = graphics.raster(width, height);
    const tools = graphics.rayTools(shot);
    traceScene(frame, shot, tools, () => ({ ...buffer, rgb: buffer.rgb.slice(), guides: denoise ? buffer.guides : undefined }));
    let bias = 0;
    for (let i = 0; i < frame.pixels.length; i++) if (i % 4 !== 3) bias += frame.pixels[i] - reference.pixels[i];
    return { ...pictureDifference(frame.pixels, reference.pixels), bias: bias / (3 * width * height), sha256: save(name, frame) };
  };
  report.convergence = [];
  for (const [count, key] of values.smoke ? [[1, 72]] : [[8, 11], [16, 72], [16, 100], [32, 17], [64, 21], [16, 1307], [32, 1831]]) {
    const shot = { ...scene, tracing: { ...tracing, samples: count, seed: key, clamp: 0, denoise: true } };
    const buffer = pathBuffer(shot, width * height);
    pathSampler(shot, width, height, graphics.rayTools(shot), buffer)(0, width * height);
    const prefix = count + '-' + key;
    report.convergence.push({
      samples: count, seed: key, raw: compare(shot, buffer, prefix + '-raw', false),
      denoised: compare(shot, buffer, prefix + '-filtered', true),
    });
  }
  writeFileSync(join(out, 'convergence.json'), json(report));
  console.log(json(report));
} else {
  const comparison = await three();
  if (!values['three-only']) {
    const result = graphics.raster(width, height);
    const start = performance.now();
    graphics.draw(result, { ...scene, tracing: { ...tracing, samples, denoise: false, clamp: 0 } });
    report.riffglass = { elapsedMs: performance.now() - start, sha256: save('riffglass', result) };
    report.difference = pictureDifference(comparison.pixels, result.pixels);
  }
  writeFileSync(join(out, 'atelier.json'), json(report));
  console.log(json(report));
}
