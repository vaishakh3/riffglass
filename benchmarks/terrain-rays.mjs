// CPU terrain picking in Chromium. One browser per ABBA block. No network requests.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { json } from '../src/project.mjs';
import { order, paired, percentile } from './paired-samples.mjs';

const { values } = parseArgs({ options: {
  output: { type: 'string' }, chrome: { type: 'string' }, smoke: { type: 'boolean' },
} });
const options = values.smoke ? { batch: 512, rounds: 4, warmup: 4 } : { batch: 2048, rounds: 24, warmup: 12 };
options.order = order;
const origin = 'http://127.0.0.1:8129';
const read = path => readFileSync(new URL(path, import.meta.url));
const files = new Map([
  ['/rays.mjs', read('terrain-rays-page.mjs')],
  ['/terrain.mjs', read('../src/terrain.mjs')],
  ['/bvh.js', read('../node_modules/three-mesh-bvh/build/index.module.js')],
  ...['three.module.js', 'three.core.js'].map(file => ['/' + file, read('../node_modules/three/build/' + file)]),
]);
const report = {
  command: 'node benchmarks/terrain-rays.mjs' + (values.smoke ? ' --smoke' : ''),
  ...options, node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0]?.model,
  bvh: JSON.parse(read('../node_modules/three-mesh-bvh/package.json')).version, strategy: 'SAH',
  moduleSHA256: Object.fromEntries([...files].map(([file, bytes]) => [file, createHash('sha256').update(bytes).digest('hex')])),
  blocks: [],
};
for (let i = 0; i < (values.smoke ? 1 : 5); i++) {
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
      return body ? route.fulfill({ contentType: 'text/javascript', body }) : route.abort();
    });
    await page.goto(origin);
    assert.equal(await page.evaluate(() => crossOriginIsolated), true);
    const result = await page.evaluate(async options => (await import('/rays.mjs')).measure(options), options);
    if (i) assert.equal(result.checksum, report.blocks[0].checksum);
    report.blocks.push(result);
  } finally {
    await browser.close();
  }
}
report.summary = report.blocks[0].workloads.map(({ label, hits }, i) => {
  const blocks = report.blocks.map(({ workloads }) => workloads[i].runs);
  return {
    label, hits, worstMetres: Math.max(...report.blocks.map(b => b.workloads[i].worstMetres)),
    medianMs: paired(blocks, samples => percentile(samples, 0.5)),
    p95Ms: paired(blocks, samples => percentile(samples, 0.95)),
  };
});
if (values.output) writeFileSync(values.output, json(report));
console.log(json(values.output ? report.summary : report));
