// Frame time of shadow-casting spots in the stage WebGL renderer: the same lit scene with four spots drawn with no
// shadows, with one, two and four of the spots casting, with the sun casting, and with the sun and one spot; and,
// with no shadows, with a sky image for its sky light and with that image also shown behind the scene; and with
// one more lamp that shines all round, first without and then with shadows.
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
  chrome: { type: 'string' }, output: { type: 'string' }, size: { type: 'string', default: '1920x1080' },
  gpu: { type: 'boolean' }, batches: { type: 'string', default: '50' },
} });
const [width, height] = values.size.split('x').map(Number);
const batches = Number(values.batches);
assert.ok(width >= 64 && height >= 64 && batches >= 5, 'Choose --size such as 1920x1080 and --batches of 5 or more.');
const root = resolve(import.meta.dirname, '..');
// Every variant has the same four spots; what changes is how many of them cast shadows, and whether the sun does.
const variants = { none: [0, ''], spot: [1, ''], two: [2, ''], four: [4, ''], sun: [0, '.withShadows()'], both: [1, '.withShadows()'],
  image: [0, '.withSkyImage(clouds)'], shown: [0, '.withSkyImage(clouds, 1, true)'],
  lampOpen: [0, '.withLamp(point3(0m, 3m, 0m), "#ffffff", 20, 14m)'], lamp: [0, '.withLamp(point3(0m, 3m, 0m), "#ffffff", 20, 14m, 1)'] };
const batchFrames = 50;

const directory = mkdtempSync(join(tmpdir(), 'riffglass-spot-'));
const samples = {};
try {
  initializeProject(directory, 'asset');
  for (const [name, [casting, sun]] of Object.entries(variants)) {
    writeFileSync(join(directory, 'main.rg'), `
input clouds: Texture = noise(512, 8, 3, "#203060", "#fff0c0")
const crate = box(0.8m, 0.8m, 0.8m).paint("#b06a3c")
const drum = cylinder(0.35m, 1m).paint("#3c7ab0").material(1, 0.4)
const ball = sphere(0.4m).paint("#c0a040").material(0, 0.5)
const nodes = [object3d("ground", box(12m, 0.1m, 12m).paint("#6a7078"), point3(0m, -0.05m, 0m)),
${Array.from({ length: 36 }, (_, index) => `    object3d("thing${index}", ${['crate', 'drum', 'ball'][(index % 6 + (index / 6 | 0)) % 3]}, point3(${(index % 6 - 2.5) * 1.6}m, 0.5m, ${((index / 6 | 0) - 2.5) * 1.6}m))`).join(',\n')}]
video Show { sequence [sceneShot(scene3d(nodes, perspective(point3(7m, 6m, 9m), point3(0m, 0.4m, 0m), 42deg), background = "#070a12")
    .lit(point3(-1m, 3m, 2m), sun = "#8090c0", sunStrength = 0.4, sky = "#203050", skyStrength = 0.25)${sun}
${[[-5, 5, 120], [5, 5, 30], [5, -5, 30], [-5, -5, 30]].map(([x, z, strength], index) =>
    `    .withSpot(point3(${x}m, 8m, ${z}m), point3(0m, 0.3m, 0m), "#ffffff", ${strength}, 20m, 34deg, 0.3${index < casting ? ', shadows = 1' : ''})`).join('\n')}.graded(1.2, "aces"), 1s)] }
export Show to "show.mp4" at 30fps
`);
    const project = loadProject(directory);
    samples[name] = core.timeline(project.plan(project.target('Show')).value).sample(core.decimal(0.5));
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}

const page = `<!doctype html><meta charset="utf-8"><script type="module">
import { createGraphics } from '/src/graphics.mjs';
import { createStageRenderer } from '/src/stage-gl.mjs';
const graphics = createGraphics();
const samples = await (await fetch('/samples.json')).json();
const stages = {};
for (const name of Object.keys(samples)) {
  stages[name] = createStageRenderer(Object.assign(document.createElement('canvas'), { width: ${width}, height: ${height} }), graphics);
}
const probe = stages.none.gl;
const debug = probe.getExtension('WEBGL_debug_renderer_info');
window.device = probe.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : probe.RENDERER);
const pixel = new Uint8Array(4);
window.measure = (name, frames) => {
  const stage = stages[name];
  const start = performance.now();
  for (let frame = 0; frame < frames; frame++) stage.render(samples[name]);
  // Reading a pixel back waits for the graphics card; gl.finish() alone returns before Chrome's GPU process is done.
  stage.gl.readPixels(${width >> 1}, ${height >> 1}, 1, 1, stage.gl.RGBA, stage.gl.UNSIGNED_BYTE, pixel);
  if (pixel[3] !== 255) throw new Error('The scene was not drawn.');
  return (performance.now() - start) / frames;
};
window.ready = true;
</script>`;
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const send = (body, type) => response.writeHead(200, { 'content-type': type }).end(body);
  if (url.pathname === '/') return send(page, 'text/html');
  if (url.pathname === '/samples.json') return send(JSON.stringify(samples), 'application/json');
  if (/^\/src\/[a-z-]+\.mjs$/.test(url.pathname)) return send(readFileSync(join(root, url.pathname)), 'text/javascript');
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
  const names = Object.keys(variants);
  const times = new Map(names.map(name => [name, []]));
  for (const name of names) await tab.evaluate(args => window.measure(...args), [name, batchFrames]);
  // The variants take turns, so drift over the run lands on all of them alike.
  for (let batch = 0; batch < batches; batch++) {
    for (const name of names) times.get(name).push(await tab.evaluate(args => window.measure(...args), [name, batchFrames]));
  }
  const at = (sorted, share) => sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)];
  const report = {
    scene: 'A 12 m floor with 36 crates, metal drums and balls, lit by a sun, a sky and four spots, ACES tone curve',
    width, height, device: await tab.evaluate(() => window.device), batches, framesPerBatch: batchFrames,
    note: 'Milliseconds per frame, each batch closed by reading a pixel back.',
    frameMs: Object.fromEntries(names.map(name => {
      const sorted = times.get(name).toSorted((a, b) => a - b);
      return [name, Object.fromEntries([['p5', 0.05], ['p50', 0.5], ['p95', 0.95]].map(([key, share]) => [key, Math.round(at(sorted, share) * 1000) / 1000]))];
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
