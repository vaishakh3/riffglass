// CPU scene picking in Chromium. One browser per ABBA block. No network requests.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { core, json, loadProject } from '../src/project.mjs';
import { order, paired, percentile } from './paired-samples.mjs';

const { values } = parseArgs({ options: {
  output: { type: 'string' }, chrome: { type: 'string' }, smoke: { type: 'boolean' }, center: { type: 'boolean' }, direct: { type: 'boolean' },
} });
if (values.center && values.direct) throw new Error('Use either --center or --direct.');
const options = values.smoke ? { batch: 512, rounds: 4, warmup: 4 }
  : values.direct ? { batch: 2048, rounds: 6, warmup: 3 } : { batch: 2048, rounds: 24, warmup: 12 };
options.order = order;
options.center = Boolean(values.center);
options.direct = Boolean(values.direct);
const origin = 'http://127.0.0.1:8129';
const read = path => readFileSync(new URL(path, import.meta.url));

// Freeze the real game's pose five ticks after the first note. Exclude
// decorative nodes exactly as the game does. Retain original mesh sharing.
const project = loadProject(fileURLToPath(new URL('../docs/examples/carillon', import.meta.url)));
const { value, evaluator } = project.game('Carillon');
const game = core.makeAuthoredGame(value, evaluator);
let snapshot;
for (let i = 0; i < 29; i++) snapshot = game.step({});
const meshes = [];
const objects = snapshot.scene.objects.filter(o => /^(crown|bell|seal|tongue)\d+$/.test(o.id)).map(object => {
  const { id, position, scale, yaw, instance } = object;
  const source = instance?.mesh ?? object.mesh;
  if (!meshes.includes(source)) meshes.push(source);
  return { id, position, scale, yaw, spin: instance?.spin, mesh: meshes.indexOf(source) };
});
assert.equal(objects.length, 20);
const fixture = Buffer.from(JSON.stringify({ view: snapshot.scene.view, objects, meshes: meshes.map(parts =>
  parts.map(({ kind, size, center, polygons, sides, key, uvs }) => ({ kind, size, center, polygons, sides, key, uvs }))) }));
const files = new Map([
  ['/rays.mjs', read('scene-rays-page.mjs')], ['/fixture.json', fixture],
  ...['graphics', 'morph-stream', 'picking', 'ray-index'].map(id => ['/' + id + '.mjs', read('../src/' + id + '.mjs')]),
  ['/bvh.js', read('../node_modules/three-mesh-bvh/build/index.module.js')],
  ...['three.module.js', 'three.core.js'].map(file => ['/' + file, read('../node_modules/three/build/' + file)]),
]);
const report = {
  command: 'node benchmarks/scene-rays.mjs' + (values.smoke ? ' --smoke' : '') + (options.center ? ' --center' : '') + (options.direct ? ' --direct' : ''),
  ...options, node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0]?.model,
  bvh: JSON.parse(read('../node_modules/three-mesh-bvh/package.json')).version,
  strategy: options.direct ? 'Raycaster.intersectObjects' : `MeshBVH + ObjectBVH, ${options.center ? 'CENTER' : 'SAH'}, firstHitOnly`,
  moduleSHA256: Object.fromEntries([...files].map(([file, bytes]) => [file, createHash('sha256').update(bytes).digest('hex')])),
  blocks: [],
};
for (let i = 0; i < (values.smoke ? 1 : 6); i++) {
  const browser = await chromium.launch({ executablePath: values.chrome ?? process.env.RIFFGLASS_CHROME });
  try {
    report.chromium = browser.version();
    const page = await browser.newPage();
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({
        contentType: 'text/html',
        headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
        body: '<!doctype html><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>',
      });
      const body = files.get(url.pathname);
      return body ? route.fulfill({ contentType: url.pathname.endsWith('.json') ? 'application/json' : 'text/javascript', body }) : route.abort();
    });
    await page.goto(origin);
    assert.equal(await page.evaluate(() => crossOriginIsolated), true);
    const result = await page.evaluate(async options => (await import('/rays.mjs')).measure(options), { ...options, flip: Boolean(i % 2) });
    if (i) assert.equal(result.checksum, report.blocks[0].checksum);
    assert.ok(result.triangles === 73296 && result.unique === 8);
    if (!values.smoke) assert.equal(result.hits, 532);
    report.blocks.push(result);
  } finally {
    await browser.close();
  }
}
const { blocks } = report;
const pairedRuns = blocks.map(b => b.runs);
function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
report.summary = {
  objects: objects.length, meshes: meshes.length, triangles: blocks[0].triangles, hits: blocks[0].hits,
  worstMetres: Math.max(...blocks.map(b => b.worstMetres)),
  worstUV: Math.max(...blocks.map(b => b.worstUV)),
  firstPickMs: Object.fromEntries(['riffglass', 'three'].map(k => [k, median(blocks.map(b => b.cold[k]))])),
  medianMs: paired(pairedRuns, median),
  p95Ms: paired(pairedRuns, samples => percentile(samples, 0.95)),
};
if (values.output) writeFileSync(values.output, json(report));
console.log(json(values.output ? report.summary : report));
