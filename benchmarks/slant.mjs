// Frame time of slanted-surface texture filtering in the stage WebGL renderer: one floor running to the horizon with
// all five images on it (color, normal, surface, glow, shade), drawn with 1, 8 and 64 reads per image per pixel.
// 8 is what ships; 1 is the renderer before slanted filtering; 64 is a control showing that reads register at all.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, output: { type: 'string' }, size: { type: 'string', default: '3840x2160' },
  gpu: { type: 'boolean' }, batches: { type: 'string', default: '50' },
} });
const [width, height] = values.size.split('x').map(Number);
const batches = Number(values.batches);
assert.ok(width >= 64 && height >= 64 && batches >= 5, 'Choose --size such as 1920x1080 and --batches of 5 or more.');
const root = resolve(import.meta.dirname, '..');
const variants = [1, 8, 64];
const batchFrames = 50;

const directory = mkdtempSync(join(tmpdir(), 'riffglass-slant-'));
let sample;
try {
  initializeProject(directory, 'asset');
  writeFileSync(join(directory, 'main.rg'), `
input tiles: Texture = checker(512, 32, "#e8e0d0", "#3a5a78")
input grain: Texture = noise(512, 64, 1)
input bumps: Texture = relief(grain, 4)
input wear: Texture = noise(512, 32, 2)
input lines: Texture = stripes(512, 16, "#000000", "#ff8030")
input dirt: Texture = noise(512, 16, 3, "#808080", "#ffffff")
const Floor = box(60m, 0.1m, 60m).paint("#ffffff").material(1, 1, "#ffffff")
    .withTexture(tiles).withNormalMap(bumps).withSurfaceMap(wear).withGlowMap(lines).withShadeMap(dirt).smoothTextures()
video Show { sequence [sceneShot(scene3d([object3d("floor", Floor, point3(0m, -0.05m, 0m))],
    perspective(point3(0m, 1.2m, 29m), point3(0m, 0m, 0m), 50deg), background = "#9fc4ff")
    .lit(point3(1m, 2m, 1.5m), sun = "#fff4e0", sunStrength = 2, sky = "#bcd4ff", skyStrength = 0.5), 1s)] }
export Show to "show.mp4" at 30fps
`);
  const project = loadProject(directory);
  sample = core.timeline(project.plan(project.target('Show')).value).sample(core.decimal(0.5));
} finally {
  rmSync(directory, { recursive: true, force: true });
}

const page = `<!doctype html><meta charset="utf-8"><script type="module">
import { createGraphics } from '/src/graphics.mjs';
const graphics = createGraphics();
const sample = await (await fetch('/sample.json')).json();
const stages = new Map();
for (const taps of ${JSON.stringify(variants)}) {
  const { createStageRenderer } = await import('/stage-gl.mjs?taps=' + taps);
  const canvas = Object.assign(document.createElement('canvas'), { width: ${width}, height: ${height} });
  stages.set(taps, createStageRenderer(canvas, graphics));
}
const probe = stages.get(8).gl;
const debug = probe.getExtension('WEBGL_debug_renderer_info');
window.device = probe.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : probe.RENDERER);
const pixel = new Uint8Array(4);
window.measure = (taps, frames) => {
  const stage = stages.get(taps);
  const start = performance.now();
  for (let frame = 0; frame < frames; frame++) stage.render(sample);
  // Reading a pixel back waits for the graphics card; gl.finish() alone returns before Chrome's GPU process is done.
  stage.gl.readPixels(${width >> 1}, ${height >> 2}, 1, 1, stage.gl.RGBA, stage.gl.UNSIGNED_BYTE, pixel);
  if (pixel[3] !== 255) throw new Error('The floor was not drawn.');
  return (performance.now() - start) / frames;
};
window.ready = true;
</script>`;
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const send = (body, type) => response.writeHead(200, { 'content-type': type }).end(body);
  if (url.pathname === '/') return send(page, 'text/html');
  if (url.pathname === '/sample.json') return send(JSON.stringify(sample), 'application/json');
  if (url.pathname === '/src/morph-stream.mjs') return send(readFileSync(join(root, 'src/morph-stream.mjs')), 'text/javascript');
  if (url.pathname === '/src/graphics.mjs') return send(readFileSync(join(root, 'src/graphics.mjs')), 'text/javascript');
  if (url.pathname === '/stage-gl.mjs') {
    const source = readFileSync(join(root, 'src/stage-gl.mjs'), 'utf8');
    const cap = 'min(8.0, wide';
    assert.equal(source.split(cap).length, 2, 'The stage shader no longer caps its reads where this benchmark expects.');
    return send(source.replace(cap, `min(${Number(url.searchParams.get('taps'))}.0, wide`), 'text/javascript');
  }
  response.writeHead(404).end();
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({
  executablePath: values.chrome, headless: true,
  args: values.gpu ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] : [],
});
try {
  const tab = await browser.newPage();
  const errors = [];
  tab.on('pageerror', error => errors.push(String(error)));
  await tab.goto(`http://127.0.0.1:${server.address().port}/`);
  await tab.waitForFunction(() => window.ready, undefined, { timeout: 60_000 }).catch(error => { throw new Error([error, ...errors].join('\n')); });
  const times = new Map(variants.map(taps => [taps, []]));
  for (const taps of variants) await tab.evaluate(args => window.measure(...args), [taps, batchFrames]);
  // The variants take turns, so drift over the run lands on all of them alike.
  for (let batch = 0; batch < batches; batch++) {
    for (const taps of variants) times.get(taps).push(await tab.evaluate(args => window.measure(...args), [taps, batchFrames]));
  }
  const at = (sorted, share) => sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)];
  const report = {
    scene: 'One 60 m floor to the horizon with color, normal, surface, glow and shade images of 512 pixels, lit by a sun and a sky, no shadows',
    width, height, device: await tab.evaluate(() => window.device), batches, framesPerBatch: batchFrames,
    note: 'Milliseconds per frame, each batch closed by reading a pixel back. 8 reads is the shipped shader; 1 is the shader before slanted filtering; 64 is a control.',
    frameMs: Object.fromEntries(variants.map(taps => {
      const sorted = times.get(taps).toSorted((a, b) => a - b);
      return [`reads${taps}`, Object.fromEntries([['p5', 0.05], ['p50', 0.5], ['p95', 0.95]].map(([name, share]) => [name, Math.round(at(sorted, share) * 1000) / 1000]))];
    })),
  };
  assert.deepEqual(errors, []);
  const text = JSON.stringify(report, null, 2) + '\n';
  if (values.output) {
    mkdirSync(dirname(resolve(values.output)), { recursive: true });
    writeFileSync(values.output, text);
  }
  process.stdout.write(text);
} finally {
  await browser.close();
  server.close();
}
