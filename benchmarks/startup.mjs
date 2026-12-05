// Time from opening a packaged game to its first picture: the Docking Bay template built by `riffglass build`,
// beside a minified Three.js page of a comparable scene. Both are single files opened from disk.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, output: { type: 'string' }, gpu: { type: 'boolean' }, rounds: { type: 'string', default: '30' },
  // A minified bundle of threeApp below. Without it the harness runs `npx esbuild`, which needs the network once.
  'three-bundle': { type: 'string' },
} });
const rounds = Number(values.rounds);
assert.ok(rounds >= 5, 'Choose --rounds of 5 or more.');
const root = resolve(import.meta.dirname, '..');
const cli = join(root, 'bin', 'riffglass.mjs');

// Not the same picture as Docking Bay: a floor and 11 lit boxes with a sun shadow, one ray a frame and a key
// handler. It has no menu, HUD, sound, saves or touch controls, which the Riffglass page carries.
const threeApp = `
import { Scene, PerspectiveCamera, WebGLRenderer, Mesh, BoxGeometry, MeshStandardMaterial, DirectionalLight, HemisphereLight, Color, PCFShadowMap, ACESFilmicToneMapping, Raycaster, Vector3 } from 'three';
const renderer = new WebGLRenderer({ antialias: true });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFShadowMap; renderer.toneMapping = ACESFilmicToneMapping;
document.body.append(renderer.domElement);
const scene = new Scene(); scene.background = new Color('#151223');
const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 100); camera.position.set(6, 5, 8); camera.lookAt(0, 0, 0);
const sun = new DirectionalLight('#fff', 2); sun.position.set(4, 8, 3); sun.castShadow = true; scene.add(sun, new HemisphereLight('#aac', '#221', 0.6));
const floor = new Mesh(new BoxGeometry(12, 0.2, 12), new MeshStandardMaterial({ color: '#445' })); floor.receiveShadow = true; scene.add(floor);
const boxes = [];
for (let i = 0; i < 11; i++) { const m = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: '#c6ff70', metalness: 0.2, roughness: 0.6 })); m.position.set(i % 4 * 2 - 3, 0.6, (i >> 2) * 2 - 2); m.castShadow = true; scene.add(m); boxes.push(m); }
const ray = new Raycaster(); const keys = new Set();
addEventListener('keydown', e => keys.add(e.code)); addEventListener('keyup', e => keys.delete(e.code));
renderer.setAnimationLoop(() => { ray.set(camera.position, new Vector3(0, -1, 0)); ray.intersectObjects(boxes); if (keys.has('ArrowLeft')) camera.position.x -= 0.1; renderer.setSize(innerWidth, innerHeight); renderer.render(scene, camera); });
`;

const directory = mkdtempSync(join(tmpdir(), 'riffglass-startup-'));
try {
  execFileSync(process.execPath, [cli, 'init', join(directory, 'bay'), '--template', 'stage']);
  execFileSync(process.execPath, [cli, 'build', '--project', join(directory, 'bay')]);
  // The same game under a sun with shadows, so its first frame also links the lit and shadow shaders, as the Three.js page's does.
  execFileSync(process.execPath, [cli, 'init', join(directory, 'lit'), '--template', 'stage']);
  const source = readFileSync(join(directory, 'lit', 'main.rg'), 'utf8');
  const plain = 'return scene3d(nodes, bayView, background = "#171121")';
  if (!source.includes(`${plain}\n`)) throw new Error('The stage template no longer has the scene line this benchmark lights.');
  writeFileSync(join(directory, 'lit', 'main.rg'), source.replace(plain, `${plain}.lit(point3(-3m, 6m, 4m), sunStrength = 2).withShadows()`));
  execFileSync(process.execPath, [cli, 'build', '--project', join(directory, 'lit')]);
  let bundle = values['three-bundle'] && readFileSync(values['three-bundle'], 'utf8');
  if (!bundle) {
    writeFileSync(join(directory, 'app.js'), threeApp);
    execFileSync('npx', ['--yes', 'esbuild', join(directory, 'app.js'), '--bundle', '--minify', '--format=esm',
      `--alias:three=${join(root, 'node_modules', 'three', 'build', 'three.module.js')}`,
      `--outfile=${join(directory, 'app.min.js')}`], { cwd: root, stdio: 'ignore' });
    bundle = readFileSync(join(directory, 'app.min.js'), 'utf8');
  }
  writeFileSync(join(directory, 'three.html'),
    `<!doctype html><meta charset="utf-8"><body style="margin:0"><script type="module">${bundle}</script>`);
  const pages = { riffglass: join(directory, 'bay', 'build', 'play', 'docking-bay.html'),
    riffglassLit: join(directory, 'lit', 'build', 'play', 'docking-bay.html'), three: join(directory, 'three.html') };

  const browser = await chromium.launch({ executablePath: values.chrome, headless: true,
    args: values.gpu ? ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan'] : [] });
  const samples = { riffglass: [], riffglassLit: [], three: [] };
  const names = Object.keys(pages);
  let renderer;
  try {
    // Two rounds are thrown away: the first page pays for starting the browser's graphics process.
    for (let round = -2; round < rounds; round++) {
      for (const name of names.map((_, index) => names[(index + round + 3) % 3])) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await context.newPage();
        // The picture is counted as shown at the first animation frame after the page's first draw call.
        await page.addInitScript(() => {
          for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
            const real = WebGL2RenderingContext.prototype[name];
            WebGL2RenderingContext.prototype[name] = function (...values) {
              const result = real.apply(this, values);
              if (!window.firstDraw) {
                window.firstDraw = performance.now();
                const details = this.getExtension('WEBGL_debug_renderer_info');
                window.drawnBy = details ? this.getParameter(details.UNMASKED_RENDERER_WEBGL) : 'unknown';
                requestAnimationFrame(() => { window.shown = performance.now(); });
              }
              return result;
            };
          }
        });
        await page.goto(pathToFileURL(pages[name]).href);
        await page.waitForFunction(() => window.shown);
        const result = await page.evaluate(() => ({ shown: window.shown, drawnBy: window.drawnBy }));
        renderer = result.drawnBy;
        if (round >= 0) samples[name].push(result.shown);
        await context.close();
      }
    }
  } finally { await browser.close(); }

  const at = (list, share) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))];
  const report = {
    host: cpus()[0].model, renderer, node: process.version,
    three: JSON.parse(readFileSync(join(root, 'node_modules', 'three', 'package.json'), 'utf8')).version, rounds,
    pages: Object.fromEntries(Object.entries(pages).map(([name, file]) => [name, {
      bytes: statSync(file).size, gzipBytes: gzipSync(readFileSync(file)).length,
      shownMs: { p50: +at(samples[name], 0.5).toFixed(1), p95: +at(samples[name], 0.95).toFixed(1) },
      samples: samples[name].map(value => +value.toFixed(1)),
    }])),
  };
  if (values.output) {
    mkdirSync(dirname(resolve(values.output)), { recursive: true });
    writeFileSync(values.output, `${JSON.stringify(report, null, 2)}\n`);
  }
  for (const [name, page] of Object.entries(report.pages)) {
    console.log(`${name.padEnd(12)} shown ${page.shownMs.p50} ms (p95 ${page.shownMs.p95})  ${page.bytes} bytes, ${page.gzipBytes} gzip`);
  }
} finally { rmSync(directory, { recursive: true, force: true }); }
