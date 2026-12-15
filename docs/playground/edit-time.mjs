// A deterministic control and a simple lit box across two trusted revisions.
// Always run from the repo root. Both sites stay on loopback.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { servePlayground } from '../../test/playground-browser.mjs';

// Optional phase diagnostics instrument only temporary, generated copies.
// Keep the uninstrumented time distributions separate from this profile.
function instrument(site) {
  const change = (file, replacements) => {
    const path = join(site, file);
    let code = readFileSync(path, 'utf8');
    for (const [needle, value] of replacements) {
      assert.equal(code.split(needle).length, 2, 'Expected one instrumentation point for ' + needle);
      code = code.replace(needle, value);
    }
    writeFileSync(path, code);
  };
  change('main.mjs', [
    ['  if (compiling && handed', '  if (compiling) window.profile = { requested: performance.now() };\n  if (compiling && handed'],
    ['  engine.postMessage(message);', '  if (compiling) window.profile.posted = performance.now();\n  engine.postMessage(message);'],
    ['const answered = ({ data }) => {', 'const answered = ({ data }) => {\n  if (data.result) Object.assign(window.profile, data.stamps, { received: performance.now() });'],
    ['  busy = compiling = false;', '  if (data.result) window.profile.shown = performance.now();\n  busy = compiling = false;'],
  ]);
  change('engine.mjs', [
    ['self.onmessage = ({ data }) => {', 'self.onmessage = ({ data }) => {\n  const stamps = { worker: performance.now() };'],
    ['self.postMessage({ id: data.id, ...message }, transfer)', 'self.postMessage({ id: data.id, ...message, stamps: { ...stamps, sent: performance.now() } }, transfer)'],
    ['    const drawn = frame(data.time ?? 0);', '    stamps.evaluated = performance.now();\n    const drawn = frame(data.time ?? 0);\n    stamps.painted = performance.now();'],
  ]);
}

const [before, after, path, driver = 'swiftshader', trace] = process.argv.slice(2);
assert.ok(['swiftshader', 'software'].includes(driver));
for (const revision of [before, after]) assert.match(revision ?? '', /^[0-9a-f]{40}$/, 'Use full trusted commit SHAs.');
assert.ok(path, 'Choose a new output JSON file.');
const require = createRequire(import.meta.url);
const options = { executablePath: process.env.RIFFGLASS_CHROME, headless: true,
  args: ['--disable-background-networking', ...(driver === 'software' ?
    ['--disable-webgl', '--disable-webgl2', '--disable-3d-apis', '--disable-gpu', '--disable-software-rasterizer'] :
    ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])] };
const browser = await chromium.launch(options);
const root = mkdtempSync(join(tmpdir(), 'riffglass-playground-time-'));
const sites = {};
const initial = `const width: Length = control(0.8m, min = 0.3m, max = 1.5m, step = 0.1m)
const Block = box(width, 1m, 1m).paint("#ff8030")
export Block to "block.glb"
`;
const widths = [0.4, 1.1, 0.5, 1.2, 0.6, 1.3, 0.7, 1.4];
const viewport = { width: 1280, height: 760 };
if (trace) assert.ok(['trace', 'readback'].includes(trace));
const plan = trace ? [['after', 'control'], ['after', 'source']] : [
  ['before', 'source'], ['after', 'source'], ['after', 'control'],
  ['after', 'control'], ['after', 'source'], ['before', 'source'],
];
const results = {
  date: new Date().toISOString(), revisions: {}, initial, widths, viewport, plan,
  host: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, node: process.version },
  playwright: require('playwright/package.json').version, chromium: browser.version(), args: options.args, runs: [],
};

try {
  for (const [name, revision] of Object.entries({ before, after })) {
    results.revisions[name] = {
      revision, tree: execFileSync('git', ['rev-parse', revision + '^{tree}'], { encoding: 'utf8' }).trim(),
    };
    const source = mkdtempSync(join(root, name));
    const tar = execFileSync('git', ['archive', revision, 'src', 'playground', 'scripts/build-playground.mjs', 'package.json'],
      { maxBuffer: 64 * 1024 * 1024 });
    execFileSync('tar', ['-xf', '-', '-C', source], { input: tar });
    const { buildPlayground } = await import(pathToFileURL(join(source, 'scripts/build-playground.mjs')));
    const built = buildPlayground(join(source, 'site'));
    if (trace) instrument(built);
    sites[name] = await servePlayground(built);
  }
  for (const [name, method] of plan) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    page.setDefaultTimeout(90_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(sites[name].home);
    const settle = () => page.waitForFunction(() => window.riffglassPlayground?.ready &&
      !document.body.dataset.compiling && /^No problems/.test(document.getElementById('problem').textContent));
    await settle();
    await page.fill('#source', initial);
    await settle();
    assert.equal(await page.inputValue('#target'), 'Block');
    assert.equal(await page.locator('canvas:not([hidden])').getAttribute('id'), driver === 'software' ? 'flat' : 'stage');
    const measured = await page.evaluate(async ({ initial, widths, method, trace }) => {
      const source = document.getElementById('source');
      const control = document.getElementById('setting-0');
      const renderer = document.createElement('canvas').getContext('webgl2');
      const ext = renderer?.getExtension('WEBGL_debug_renderer_info');
      const ctx = new OffscreenCanvas(96, 54).getContext('2d', { willReadFrequently: true });
      const next = () => new Promise(done => requestAnimationFrame(done));
      const hash = () => {
        const picture = document.querySelector('canvas:not([hidden])');
        if (!picture || picture.hidden) throw Error('Missing picture.');
        ctx.drawImage(picture, 0, 0, 96, 54);
        const pixels = ctx.getImageData(0, 0, 96, 54).data;
        let sum = 0;
        for (let i = 0; i < pixels.length; i += 4) sum = (sum * 31 + pixels[i]) >>> 0;
        return sum;
      };
      await next();
      await next();
      const first = hash();
      const samples = [];
      for (const width of widths) {
        const expected = initial.replace('0.8m', width + 'm');
        const previous = samples.at(-1)?.digest ?? first;
        const frames = Number(document.body.dataset.frames);
        const start = performance.now();
        if (method === 'source') {
          source.value = expected;
          source.dispatchEvent(new Event('input'));
        } else {
          control.value = String(width);
          control.dispatchEvent(new Event('change'));
        }
        if (source.value !== expected || !document.body.dataset.compiling) throw Error('Source and controls diverged.');
        let digest, read = 0, reads = 0;
        while (true) {
          await next();
          if (performance.now() - start > 30000) throw Error('No visible frame within 30 seconds.');
          if (document.body.dataset.compiling || Number(document.body.dataset.frames) <= frames) continue;
          if (!/^No problems/.test(document.getElementById('problem').textContent)) throw Error('The preview failed.');
          const checking = trace === 'readback' && performance.now();
          digest = hash();
          if (trace === 'readback') { read += performance.now() - checking; reads++; }
          if (digest !== previous) break;
        }
        const ms = Number((performance.now() - start).toFixed(2));
        const sample = { width, ms, digest };
        if (trace) {
          const { requested, posted, worker, evaluated, painted, sent, received, shown } = window.profile;
          const phases = {
            dispatchToRequest: requested - start,
            prepareAndCopy: posted - requested,
            workerEvaluate: evaluated - worker,
            workerPaint: painted - evaluated,
            workerWait: sent - painted,
            messageOverhead: (received - posted) - (sent - worker),
            apply: shown - received,
            pixelWaitAndRead: start + ms - shown,
          };
          if (trace === 'readback') {
            sample.reads = reads;
            phases.probeRead = read;
            phases.waitForPixel = phases.pixelWaitAndRead - read;
            delete phases.pixelWaitAndRead;
          }
          sample.phases = Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, Number(v.toFixed(2))]));
        }
        samples.push(sample);
      }
      return { renderer: ext && renderer.getParameter(ext.UNMASKED_RENDERER_WEBGL), first, samples };
    }, { initial, widths, method, trace });
    assert.deepEqual(errors, []);
    await page.close();
    results.runs.push({ name, method, ...measured });
    console.log(name, method, measured.samples.map(sample => sample.ms));
  }
  if (trace === 'readback') results.instrumentation = 'readback';
  const records = results.runs.map(run => run.samples.map(s => s.digest));
  for (const record of records) assert.deepEqual(record, records[0], 'Pixel digests differ across runs.');
  results.summary = [];
  for (const [name, method] of plan.slice(0, 3)) {
    const sorted = results.runs.filter(r => r.name === name && r.method === method)
      .flatMap(r => r.samples.map(s => s.ms)).sort((a, b) => a - b);
    const k = sorted.length / 2;
    const stats = {
      name, method, count: sorted.length, minimum: sorted[0], median: Number(((sorted[k - 1] + sorted[k]) / 2).toFixed(2)),
      maximum: sorted.at(-1), belowOneSecond: sorted.filter(ms => ms < 1000).length,
    };
    if (trace) {
      const samples = results.runs.find(r => r.method === method).samples;
      stats.meanPhases = Object.fromEntries(Object.keys(samples[0].phases).map(key => {
        const mean = samples.reduce((sum, s) => sum + s.phases[key], 0) / samples.length;
        return [key, Number(mean.toFixed(2))];
      }));
    }
    results.summary.push(stats);
  }
  console.log(results.summary);
  writeFileSync(path, JSON.stringify(results, null, 2) + '\n', { flag: 'wx' });
} finally {
  await browser.close();
  for (const site of Object.values(sites)) site.close();
  rmSync(root, { recursive: true, force: true });
}
