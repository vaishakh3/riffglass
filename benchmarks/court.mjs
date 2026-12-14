// Run the authored Saffron Court moving-camera profile against the installed Three.js revision.
// No network assets. WebGL uses a synchronous readback and WebGPU awaits the device queue.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { graphics, png } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { filmBenchmark } from './court-film.mjs';
import { pictureDifference } from './picture-difference.mjs';
import { order, paired, percentile } from './paired-samples.mjs';

const { values } = parseArgs({ options: {
  size: { type: 'string', default: '640x360' }, blocks: { type: 'string', default: '5' },
  frames: { type: 'string', default: '48' }, out: { type: 'string', default: 'build/court' },
  film: { type: 'boolean' }, shuffled: { type: 'boolean' },
  smoke: { type: 'boolean' }, chrome: { type: 'string' }, gpu: { type: 'boolean' },
  webgpu: { type: 'boolean' }, 'linear-fog': { type: 'boolean' }, 'match-clear': { type: 'boolean' }, pictures: { type: 'boolean' }, 'fixed-bias': { type: 'string' }, 'pre-grade': { type: 'boolean' },
} });
const root = resolve(import.meta.dirname, '..'), out = resolve(values.out);
assert.match(values.size, /^\d+x\d+$/);
const [width, height] = values.size.split('x').map(Number);
const blockCount = values.smoke ? 1 : Number(values.blocks), count = values.smoke ? 6 : Number(values.frames);
assert.ok(width >= 320 && width <= 3840 && width / height === 16 / 9);
assert.ok(Number.isInteger(blockCount) && (values.smoke || blockCount >= 5));
assert.ok(Number.isInteger(count) && (values.smoke || count >= 24) && count <= 240);
mkdirSync(out, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
if (values.shuffled) assert.ok(values.film, '--shuffled requires --film');
if (values.film) {
  assert.ok(!values.pictures, '--film and --pictures are separate workloads');
  assert.equal(values.frames, '48', '--film determines its own frame count');
}
const original = readFileSync(join(root, 'docs/examples/court.rg'), 'utf8');
const authored = values.film && values.smoke ? original.replace('30fps', '3fps') : original;
// Three.js WebGPURenderer mixes Fog in linear light before tone mapping.
// Its WebGLRenderer mixes in the output space. Keep the original version
// available to check the cost of that difference on the same five views.
const source = values['linear-fog'] ? authored.replace('"display", "smooth"', '"linear", "smooth"') : authored;
if (values['linear-fog']) {
  assert.notEqual(source, authored);
  assert.ok(!values['pre-grade']);
}
function fixture() {
  const project = mkdtempSync(join(tmpdir(), 'riffglass-court-'));
  try {
    initializeProject(project, 'stage');
    writeFileSync(join(project, 'main.rg'), source);
    const built = loadProject(project);
    const edit = core.timeline(built.plan(built.target('SaffronCourt')).value);
    const initial = edit.sample(core.zero);
    const meshes = [...new Set(initial.objects.map(object => object.mesh))];
    const objects = initial.objects.map(({ mesh, ...rest }) => ({ ...rest, mesh: meshes.indexOf(mesh) }));
    assert.equal(objects.length, 233);
    assert.equal(meshes.length, 6);
    const views = Array.from({ length: 240 }, (_, i) => {
      const frame = edit.sample(core.fraction(BigInt(i), 30n));
      assert.deepEqual(frame.objects.map(({ mesh, ...rest }) => ({ ...rest, mesh: meshes.indexOf(mesh) })), objects);
      assert.deepEqual(frame.light, initial.light);
      assert.equal(frame.view.size, initial.view.size);
      assert.equal(graphics.shadowFrame(frame).focus, undefined);
      return frame.view;
    });
    return { width, height, views, objects, meshes, background: initial.background, light: initial.light };
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
const layout = fixture();
if (values['match-clear']) {
  assert.ok(values.webgpu);
  layout.matchClear = true;
}
if (values['pre-grade']) layout.light.fog = { color: layout.light.fog.color, start: 11, end: 48, space: 'srgb' };
if (values['fixed-bias']) {
  layout.normalBias = Number(values['fixed-bias']);
  assert.ok(Number.isFinite(layout.normalBias) && layout.normalBias >= 0);
}
const packed = JSON.stringify(layout);
const origin = 'http://127.0.0.1:8129';
const threeEntry = values.webgpu ? 'three.webgpu.js' : 'three.module.js';
const routes = new Map([
  ['/', ['text/html', '<!doctype html><script type="importmap">{"imports":{"three":"/' + threeEntry + '"}}</script>']],
  ['/fixture.json', ['application/json', packed]],
  ...['src/graphics.mjs', 'src/morph-stream.mjs', 'src/stage-gl.mjs', 'benchmarks/court-page.mjs', ...(values.webgpu ? ['src/stage-gpu.mjs', 'src/stage-wgsl.mjs'] : [])]
    .map(file => ['/' + file, ['text/javascript', readFileSync(join(root, file))]]),
  ...['three.core.js', threeEntry, ...(values.webgpu ? ['three.tsl.js'] : [])].map(file => ['/' + file, ['text/javascript', readFileSync(join(root, 'node_modules/three/build', file))]]),
]);
const indices = Array.from({ length: count }, (_, i) => Math.round(i * 239 / (count - 1)));
const blocks = [], pictures = [], failures = [];
const report = { command: 'node benchmarks/court.mjs' + (values.webgpu ? ' --webgpu' : '') + (values['linear-fog'] ? ' --linear-fog' : '') + (values['match-clear'] ? ' --match-clear' : ''),
  completion: values.webgpu ? 'device.queue.onSubmittedWorkDone' : 'gl.readPixels RGBA8', smoke: Boolean(values.smoke), picturesOnly: Boolean(values.pictures),
  width, height, node: process.version, background: layout.background, fog: layout.light.fog, normalBias: layout.normalBias ?? '1 texel',
  moduleSHA256: Object.fromEntries([...routes].filter(([, [type]]) => type === 'text/javascript').map(([file, [, bytes]]) => [file, hash(bytes)])),
  host: platform(), cpu: cpus()[0].model, sourceSHA256: hash(source), fixtureSHA256: hash(packed), order,
  columns: ['submitMs', 'completeMs', 'colorTriangles', 'calls', 'visibleInstances', 'transformBytes', 'shadowCalls'],
  instances: layout.objects.length, parts: layout.objects.reduce((sum, item) => sum + layout.meshes[item.mesh].length, 0),
  indices, pictures, checks: [], blocks, failures };
const film = values.film && filmBenchmark(report, source, out, Boolean(values.shuffled), hash);
if (film) {
  report.command += ' --film' + (values.shuffled ? ' --shuffled' : '');
  report.completion = 'verified PNGs, stereo mix, H.264/AAC and manifest';
}
report.command += ' --size ' + values.size + (values.smoke ? ' --smoke' : ' --blocks ' + blockCount);
if (!film && !values.smoke) report.command += ' --frames ' + count;
if (values.pictures) report.command += ' --pictures';
if (values.gpu) report.command += ' --gpu';
if (values['pre-grade']) report.command += ' --pre-grade';
if (values['fixed-bias']) report.command += ' --fixed-bias ' + values['fixed-bias'];
const save = () => writeFileSync(join(out, 'court.json'), JSON.stringify(report, null, 2)
  .replace(/\[\n\s+(-?[\d.e+-]+(?:,\n\s+-?[\d.e+-]+)+)\n\s*\]/g, (_, row) => '[' + row.replace(/\s+/g, '') + ']') + '\n');

async function checkFrames(page, block) {
  const checks = [];
  for (const index of [0, 59, 119, 179, 239]) {
    const [a, b] = await Promise.all(['riffglass', 'three'].map(async name => {
      const { png, stats } = await page.evaluate(([name, index]) => window.court.picture(name, index), [name, index]);
      const buffer = Buffer.from(png, 'base64');
      const image = decodeStill(buffer, width);
      assert.deepEqual([image.width, image.height], [width, height]);
      return { pixels: image.pixels, digest: hash(buffer), stats };
    }));
    assert.equal(a.stats.visibleInstances, b.stats.visibleInstances);
    assert.equal(a.stats.triangles, b.stats.triangles);
    assert.ok(a.stats.visibleInstances > 0 && a.stats.culled >= 100);
    const errors = pictureDifference(a.pixels, b.pixels);
    checks.push({ index, ...errors, riffglass: { png: a.digest, ...a.stats }, three: { png: b.digest, ...b.stats } });
    if (!block && index === 0) {
      const pair = graphics.raster(width * 2, height);
      for (const [column, frame] of [b, a].entries()) for (let y = 0; y < height; y++) {
        pair.pixels.set(frame.pixels.subarray(y * width * 4, (y + 1) * width * 4), (y * 2 + column) * width * 4);
      }
      writeFileSync(join(out, 'court.png'), png(pair));
    }
    console.log('Frame', index, 'MAE', errors.meanRGB.toFixed(3), 'p95', errors.p95MaxRGB);
  }
  report.passed = checks.every(item => item.meanRGB <= 4);
  if (!block) pictures.push(...checks);
  report.checks.push({ block, maxMeanRGB: Math.max(...checks.map(p => p.meanRGB)),
    sha256: hash(JSON.stringify(checks.map(p => [p.riffglass.png, p.three.png]))) });
  if (!values.pictures) assert.ok(report.passed, 'Picture comparison failed. Timing withheld.');
}

async function run(block) {
  const browser = await chromium.launch({ executablePath: values.chrome ?? process.env.RIFFGLASS_CHROME,
    args: values.gpu ? ['--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader',
      ...(values.webgpu ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'] : [])] });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    page.on('pageerror', error => failures.push(String(error)));
    page.on('console', event => {
      if (event.type() === 'error') failures.push(event.text().slice(0, 640));
      if (event.type() === 'warning' || event.type() === 'error') console.error(event.text().slice(0, 420));
    });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const entry = routes.get(url.pathname);
      if (!entry || url.origin !== origin) return route.abort();
      return route.fulfill({ contentType: entry[0], body: entry[1], headers: {
        'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
      } });
    });
    await page.goto(origin);
    await page.evaluate(async () => { await import('/benchmarks/court-page.mjs'); });
    const profile = await page.evaluate(() => window.court.profile);
    assert.equal(profile.isolated, true);
    assert.equal(profile.dpr, 1);
    assert.deepEqual(profile.riffglass, profile.three);
    if (!block) {
      report.profile = profile;
      report.chromium = browser.version();
    } else assert.deepEqual(report.profile, profile);
    await checkFrames(page, block);
    assert.deepEqual(failures, []);
    if (values.pictures) return;
    const measure = (name, indices) => page.evaluate(([name, indices]) => window.court.measure(name, indices), [name, indices]);
    for (const name of ['riffglass', 'three']) await measure(name, indices.filter((_, i) => !(i % 4)));
    if (film) {
      const rows = await film.block(page, block);
      assert.deepEqual(failures, []);
      blocks.push(rows);
      console.log('Block', block + 1, 'verified');
      return;
    }
    const rows = [];
    for (const name of order) rows.push(await measure(name, indices));
    for (const data of rows) {
      assert.deepEqual(data.map(row => [row[2], row[4]]), rows[0].map(row => [row[2], row[4]]));
      assert.ok(data.every(row => row[6] === 0), 'A static shadow was redrawn during timing.');
    }
    assert.deepEqual(failures, []);
    blocks.push(rows);
    console.log('Block', block + 1, 'median completed ms', rows.map(rows => percentile(rows.map(r => r[1]), 0.5).toFixed(3)));
  } finally {
    await browser.close();
  }
}

try {
  if (values.pictures) await run(0);
  else for (let block = 0; block < blockCount; block++) {
    await run(block);
    save();
  }
  const summaries = film ? film.summary(blocks) : {};
  if (!film && blocks.length) for (const [column, label] of ['submit', 'complete'].entries()) {
    for (const p of [50, 95, 99]) summaries[label + 'P' + p] = paired(blocks, rows => percentile(rows.map(r => r[column]), p / 100));
  }
  report.summaries = summaries;
  console.table(Object.entries(summaries).map(([metric, { riffglass, three, ratio, interval }]) => ({
    metric, riffglass, three, ratio, low: interval?.[0], high: interval?.[1],
  })));
} catch (error) {
  failures.push(error.message);
  throw error;
} finally {
  save();
}
