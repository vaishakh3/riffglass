// Every actor is in frame with its own playback phase. Riffglass evaluates
// the native asset. Three.js reads its GLB. No precomputed frame animation.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { deflateSync, gzipSync } from 'node:zlib';
import validator from 'gltf-validator';
import { chromium } from 'playwright';
import { encodeGlb, graphics, meshBuffers, png } from '../src/artifacts.mjs';
import { coreTools } from '../src/core.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { core, loadProject } from '../src/project.mjs';
import { assetBytes, openGameAssets, openImages, packGameAssets } from '../src/web-package.mjs';
import { encodeProgram, reachable } from '../src/compiler.mjs';
import { initializeProject } from '../src/templates.mjs';
import { pictureDifference } from './picture-difference.mjs';
import { order, paired, percentile } from './paired-samples.mjs';

const { values } = parseArgs({ options: {
  size: { type: 'string', default: '640x360' }, blocks: { type: 'string', default: '5' },
  instances: { type: 'string', default: '72' }, frames: { type: 'string', default: '30' },
  out: { type: 'string', default: 'build/shoal' }, chrome: { type: 'string' },
  webgpu: { type: 'boolean' }, gpu: { type: 'boolean' }, smoke: { type: 'boolean' },
  pictures: { type: 'boolean' }, morph: { type: 'boolean' }, instanced: { type: 'boolean' },
  startup: { type: 'boolean' }, packed: { type: 'boolean' }, prepared: { type: 'boolean' },
} });
const out = resolve(values.out), root = resolve(import.meta.dirname, '..');
const [width, height] = values.size.split('x').map(Number);
const total = +values.instances, gpu = Boolean(values.webgpu), instanced = Boolean(values.instanced);
const runs = values.pictures || values.smoke ? 1 : +values.blocks;
const packed = Boolean(values.packed || values.prepared);
if (values.startup) assert.ok(!values.smoke && !values.pictures && runs >= 10 && !(runs % 2), 'Use an even number of at least ten fresh browsers.');
const length = values.smoke ? 6 : +values.frames;
assert.ok(Number.isInteger(total) && total > 0 && total <= 256);
assert.ok(Number.isInteger(runs) && (values.pictures || values.smoke || runs >= 5));
assert.ok(Number.isInteger(length) && (values.smoke || length >= 24) && length <= 144);
assert.ok(/^\d+x\d+$/.test(values.size) && width / height === 16 / 9 && width >= 320 && width <= 3840);
mkdirSync(out, { recursive: true });
const hash = value => createHash('sha256').update(value).digest('hex');
const morph = Boolean(values.morph);
const model = morph ? 'Luna' : 'Manta';
const asset = morph ? 'moth' : 'manta';
const source = readFileSync(join(root, morph ? 'docs/examples/vesper/moth.rg' : 'docs/examples/pelagic/manta.rg'), 'utf8');
function fixture() {
  const path = mkdtempSync(join(tmpdir(), 'riffglass-shoal-'));
  try {
    initializeProject(path, 'stage');
    writeFileSync(join(path, asset + '.rg'), source);
    const declaration = packed ? 'input ' + model + ': Mesh' : 'const ' + model;
    const recipe = morph ? 'MoonMoth(5.6m, 8, 1)' : 'ReefManta(6, 1)';
    writeFileSync(join(path, 'main.rg'),
      `use "${asset}.rg"\n${declaration} = ${recipe}\nexport ${model} to "${asset}.glb"\n`);
    const project = loadProject(path);
    const { value, item, textures, language, evaluator } = project.plan(project.target(model));
    const prepared = values.prepared && encodeProgram([...reachable(project.program, item.id)], evaluator).player;
    const program = JSON.parse(prepared ? prepared.language : language);
    const assets = packed ? { assets: packGameAssets(core, textures, prepared ? prepared.meshes : [], deflateSync) } : { textures: [...textures] };
    const rig = JSON.stringify({ program, ...assets, id: item.id });
    const data = meshBuffers(value);
    assert.equal(data.groups.length, 1);
    assert.equal(textures.size, 1);
    const glb = encodeGlb(data, model);
    return { rig, glb, triangles: data.groups[0].indices.length / 3, bones: data.skin?.joints.length ?? 0, targets: data.shapes?.length };
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
}
const { rig, glb, triangles, bones, targets } = fixture();
if (morph) assert.deepEqual([bones, targets], [0, 4]);
const { issues } = await validator.validateBytes(glb);
assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
const columns = Math.min(total, Math.ceil(Math.sqrt(total * width / height)));
const rows = Math.ceil(total / columns);
const distance = Math.max(rows * 5.9, columns * 6.5 * height / width) / (2 * Math.tan(19 * Math.PI / 180));
const view = { mode: 'perspective', eye: [0, distance * 0.8, -distance * 0.6], target: [0, 0, 0], size: 38 };
const light = { toSun: [0.36, 0.8, -0.48], sun: '#fff2e2', sunStrength: 1.65, sky: '#cbeefe', ground: '#577d91', skyStrength: 0.45 };
const instances = Array.from({ length: total }, (_, i) => {
  const row = Math.floor(i / columns), col = i % columns;
  const x = (col - (Math.min(columns, total - row * columns) - 1) / 2) * 6.23;
  const y = (row - (rows - 1) / 2) * 5.7;
  return { position: [x, y * 0.6, y * 0.8], scale: 0.92 + 0.072 * Math.sin(i * 0.7),
    yaw: Math.sin(i * 3.74) * 18, phase: (morph ? 0.25 : 2.4) * ((i * 257) % total) / total };
});
const layout = { width, height, view, light, background: '#0c455b', instances, gpu, instanced, ...(morph && { morph }) };
const origin = 'http://127.0.0.1:8129';
const main = gpu ? 'three.webgpu.js' : 'three.module.js';
const imports = { three: '/' + main, 'three/webgpu': '/three.webgpu.js', 'three/tsl': '/three.tsl.js', 'three/addons/': '/three/' };
const routes = new Map([
  ['/', ['text/html', '<!doctype html><script type="importmap">' + JSON.stringify({ imports }) + '</script>']],
  ['/rig.json', ['application/json', rig]], ['/' + asset + '.glb', ['model/gltf-binary', glb]],
]);
function script(url, source = url) {
  routes.set('/' + url, ['text/javascript', readFileSync(join(root, source))]);
}
for (const file of ['core.mjs', 'collision3d.mjs', 'graphics.mjs', 'morph-stream.mjs', 'web-audio.mjs', 'stage-gl.mjs', ...Object.keys(coreTools),
  ...gpu ? ['stage-gpu.mjs', 'stage-wgsl.mjs'] : []]) script('src/' + file);
for (const file of ['shoal-page.mjs', 'shoal-three.mjs']) script('benchmarks/' + file);
routes.set('/models.mjs', ['text/javascript', `${assetBytes}\n${openImages}\nexport ${openGameAssets}`]);
for (const file of ['three.core.js', main, ...gpu ? ['three.tsl.js'] : []]) script(file, 'node_modules/three/build/' + file);
for (const file of ['loaders/GLTFLoader.js', 'utils/SkeletonUtils.js', 'utils/BufferGeometryUtils.js']) {
  script('three/' + file, 'node_modules/three/examples/jsm/' + file);
}
const blocks = [], pictures = [], failures = [], firstDraw = [];
const indices = Array.from({ length }, (_, i) => morph ? i : Math.floor(i * 144 / length));
const report = {
  command: 'node benchmarks/shoal.mjs' + (morph ? ' --morph' : '') + (gpu ? ' --webgpu' : '') + (values.gpu ? ' --gpu' : '') +
    (instanced ? ' --instanced' : '') + (values.prepared ? ' --prepared' : packed ? ' --packed' : '') +
    (values.startup ? ' --startup' : '') + ' --instances ' + total + ' --size ' + values.size +
    (values.smoke ? ' --smoke' : values.pictures ? ' --pictures' : ' --frames ' + length + ' --blocks ' + runs),
  model: values.prepared && morph ? 'prepared mesh + morph targets + packed atlas' : values.prepared ? 'prepared mesh + skin buffers + packed atlas' : packed ? 'recipe + packed atlas' : 'recipe + raw atlas',
  baseline: morph ? 'GLTFLoader interpolant + ' + (instanced ? 'InstancedMesh.setMorphAt' : 'Mesh') : instanced ? 'AnimationMixer + InstancedMesh + ' + (gpu ? 'TSL storage' : 'joint texture') : 'AnimationMixer + SkinnedMesh',
  completion: gpu ? 'device.queue.onSubmittedWorkDone' : 'gl.readPixels RGBA8',
  width, height, instances: total, distinctPoses: total, bones, targets, triangles, layoutSHA256: hash(JSON.stringify(layout)),
  version: process.version, host: platform(), cpu: cpus()[0].model, smoke: Boolean(values.smoke),
  sourceSHA256: hash(source), validator: validator.version(), errors: issues.numErrors, warnings: issues.numWarnings,
  assets: Object.fromEntries([['rig.json', rig], [asset + '.glb', glb]].map(([key, bytes]) =>
    [key, { bytes: Buffer.byteLength(bytes), gzip: gzipSync(bytes).length, sha256: hash(bytes) }])),
  moduleSHA256: Object.fromEntries([...routes].filter(([, [type]]) => type === 'text/javascript').map(([file, [, bytes]]) => [file, hash(bytes)])),
  indices, order, columns: ['submitMs', 'completeMs', 'triangles', 'draws', 'riffglassJointBytes', 'riffglassGeometryBytes'],
  firstDraw, pictures, checks: [], blocks, failures,
};
const save = () => writeFileSync(join(out, 'shoal.json'), JSON.stringify(report, null, 2)
  .replace(/\[\n\s+(-?[\d.e+-]+(?:,\n\s+(?:[\d.e+-]+|null))+)\n\s*\]/g, (_, row) => '[' + row.replace(/\s+/g, '') + ']') + '\n');

// The camera, instance roots, lights and background stay fixed. Require
// every actor's own screen region to change from frame 0, even in a large
// crowd where a completely frozen skeleton could pass the full-frame MAE.
function movement(previous, pixels) {
  const s = height / (2 * distance * Math.tan(19 * Math.PI / 180));
  let least = Infinity;
  for (const { position: [x, y, z] } of instances) {
    const cx = width / 2 - s * x, cy = height / 2 - s * (0.6 * y + 0.8 * z);
    let moved = 0;
    for (let v = Math.ceil(cy - 1.6 * s); v < cy + 1.6 * s; v++) {
      for (let u = Math.ceil(cx - 2.7 * s); u < cx + 2.7 * s; u++) {
        const offset = (v * width + u) * 4;
        if ([0, 1, 2].some(c => Math.abs(previous[offset + c] - pixels[offset + c]) > 4)) moved++;
      }
    }
    least = Math.min(least, moved);
  }
  return least;
}

function foreground(a, b) {
  // Retain the union of both silhouettes. A corner in either image is
  // guaranteed to be clear, and a one-count clear mismatch is harmless.
  const left = new Uint8Array(a.length), right = new Uint8Array(b.length);
  let end = 0;
  for (let at = 0; at < a.length; at += 4) {
    if (a[at] === a[0] && a[at + 1] === a[1] && a[at + 2] === a[2] &&
        b[at] === b[0] && b[at + 1] === b[1] && b[at + 2] === b[2]) continue;
    left.set(a.subarray(at, at + 4), end);
    right.set(b.subarray(at, at + 4), end);
    end += 4;
  }
  return { pixels: end / 4, ...pictureDifference(left.subarray(0, end), right.subarray(0, end)) };
}

async function compare(page, block) {
  const checks = [];
  const initial = {};
  for (const tick of morph ? [0, 32, 65, 99, 133] : [0, 31, 63, 93, 120]) {
    const { worst, corners, riffglass, three } = await page.evaluate(t => window.shoal.compare(t), tick);
    const stats = {}, picturesAt = [];
    for (const [key, { stats: metrics, png }] of Object.entries({ riffglass, three })) {
      const file = Buffer.from(png, 'base64');
      const image = decodeStill(file, width);
      assert.deepEqual([image.width, image.height], [width, height]);
      picturesAt.push(image.pixels);
      assert.equal(metrics.triangles, total * triangles);
      if (!tick) initial[key] = image.pixels;
      stats[key] = { ...metrics, pngSHA256: hash(file), pixelSHA256: hash(image.pixels),
        ...(tick && { leastChangedPixels: movement(initial[key], image.pixels) }) };
    }
    const [a, b] = picturesAt;
    const delta = pictureDifference(a, b);
    if (!block && !tick) {
      const output = graphics.raster(2 * width, height);
      for (let y = 0; y < height; y++) for (const [i, pixels] of [b, a].entries()) {
        output.pixels.set(pixels.subarray(4 * y * width, 4 * (y + 1) * width), (2 * y + i) * width * 4);
      }
      writeFileSync(join(out, 'shoal.png'), png(output));
    }
    checks.push({ tick, worst, corners, ...delta, foreground: foreground(a, b), ...stats });
    console.log(tick, 'MAE', delta.meanRGB.toFixed(3), 'worst position', worst, 'm');
  }
  report.moves = ['riffglass', 'three'].every(key =>
    new Set(checks.map(p => p[key].pixelSHA256)).size === checks.length &&
    checks.slice(1).every(p => p[key].leastChangedPixels > 0));
  report.passed = report.moves && checks.every(p => p.worst < 0.001 && p.corners && p.meanRGB <= 4);
  if (!block) pictures.push(...checks);
  report.checks.push({ block, maxMeanRGB: Math.max(...checks.map(p => p.meanRGB)), maxPosition: Math.max(...checks.map(p => p.worst)),
    sha256: hash(JSON.stringify(checks.map(p => [p.riffglass.pixelSHA256, p.three.pixelSHA256]))) });
  assert.ok(report.passed, 'Picture or pose check failed. Timing withheld.');
}
async function run(block) {
  const browser = await chromium.launch({ executablePath: values.chrome ?? process.env.RIFFGLASS_CHROME,
    args: values.gpu ? ['--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader',
      ...gpu ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'] : []] });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    page.on('pageerror', error => failures.push(String(error)));
    page.on('console', message => {
      const type = message.type();
      if (type === 'error') failures.push(message.text().slice(0, 1024));
      if (['error', 'warning'].includes(type)) console.error(message.text().slice(0, 1200));
    });
    const start = block % 2 ? ['three', 'riffglass'] : ['riffglass', 'three'];
    routes.set('/layout.json', ['application/json', JSON.stringify({ ...layout, start })]);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const entry = routes.get(url.pathname);
      if (!entry || url.origin !== origin) return route.abort();
      return route.fulfill({ contentType: entry[0], body: entry[1], headers: {
        'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
      } });
    });
    await page.goto(origin);
    const { first, profile } = await page.evaluate(async () => {
      await import('/benchmarks/shoal-page.mjs');
      return { first: window.shoal.first, profile: window.shoal.profile };
    });
    firstDraw.push({ start, ...first });
    assert.ok(profile.isolated && profile.dpr === 1);
    assert.deepEqual(profile.riffglass, profile.three);
    assert.equal(profile.riffglass.samples, 4);
    assert.equal(profile.revision, '187');
    assert.deepEqual(failures, []);
    if (!block) {
      report.chromium = browser.version();
      report.profile = profile;
    } else assert.deepEqual(report.profile, profile);
    await compare(page, block);
    assert.deepEqual(failures, []);
    if (values.pictures || values.startup) return;
    const measure = (name, ticks) => page.evaluate(([name, ticks]) => window.shoal.measure(name, ticks), [name, ticks]);
    for (const name of start) await measure(name, indices.filter((_, i) => i % 4 === 0));
    const runs = [];
    for (const name of order) {
      const rows = await measure(name, indices);
      for (const [, , rendered, calls, jointBytes, geometryBytes] of rows) {
        assert.equal(rendered, total * triangles);
        if (name === 'riffglass') {
          assert.ok(jointBytes > 0 && jointBytes <= (morph ? 1 : bones) * total * 48);
          assert.equal(geometryBytes, 0);
          assert.equal(calls, 1 + Number(gpu), 'one geometry draw and, on WebGPU, one display pass');
        } else assert.ok([instanced ? 1 : total, (instanced ? 1 : total) + +gpu].includes(calls));
      }
      runs.push(rows);
    }
    assert.deepEqual(failures, []);
    blocks.push(runs);
    console.log('Block', block + 1, 'median completed ms', runs.map(rows => percentile(rows.map(r => r[1]), 0.5).toFixed(3)));
  } finally {
    await browser.close();
  }
}
try {
  for (let i = 0; i < runs; i++) {
    await run(i);
    save();
  }
  if (values.startup) {
    // Alternate which engine initializes first. Two fresh browsers
    // together provide one independent ABBA block for each statistic.
    const pairs = [];
    for (let i = 0; i < firstDraw.length; i += 2) {
      pairs.push([firstDraw[i].riffglass, firstDraw[i].three, firstDraw[i + 1].three, firstDraw[i + 1].riffglass]);
    }
    report.startup = {
      model: paired(pairs, run => run.modelMs),
      instances: paired(pairs, run => run.modelMs + run.copiesMs),
      first: paired(pairs, run => run.complete),
      total: paired(pairs, run => run.modelMs + run.copiesMs + run.complete),
    };
    console.table(Object.entries(report.startup).map(([metric, { riffglass, three, ratio, interval: [low, high] }]) =>
      ({ metric, riffglass, three, ratio, low, high })));
  }
  if (blocks.length) {
    const scores = report.summaries = {};
    for (const [column, label] of ['submit', 'complete'].entries()) for (const p of [50, 95, 99]) {
      scores[label + 'P' + p] = paired(blocks, rows => percentile(rows.map(r => r[column]), p / 100));
    }
    console.table(Object.entries(scores).map(([metric, { riffglass, three, ratio, interval }]) => ({
      metric, riffglass, three, ratio, low: interval?.[0], high: interval?.[1],
    })));
  }
} catch (error) {
  failures.push(error.message);
  throw error;
} finally {
  save();
}
