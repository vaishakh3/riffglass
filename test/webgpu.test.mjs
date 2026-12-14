import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { compile } from '../src/compiler.mjs';
import { graphics } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { createFields } from '../src/fields.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { createGPUStage } from '../src/stage-gpu.mjs';
import { stageWGSL } from '../src/stage-wgsl.mjs';

const chrome = process.env.RIFFGLASS_CHROME;
const webgpu = { skip: !chrome, timeout: 150000 };
const flags = ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'];

async function session(t) {
  const browser = await chromium.launch({ executablePath: chrome, args: flags });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.request().url() === 'http://localhost/'
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><canvas></canvas>' }) : route.abort());
  await page.goto('http://localhost/');
  const ready = await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()));
  if (!ready && !process.env.RIFFGLASS_WEBGPU_TEST) {
    t.skip('No WebGPU adapter on this host.');
    return;
  }
  assert.ok(ready, 'WebGPU adapter required');
  return page;
}

test('WGSL stage variants compile for solid, shaded, charted and shadow draws', webgpu, async t => {
  const page = await session(t);
  if (!page) return;
  const code = [['u'], ['v'], ['value', 23], ['noise', 0, 1, 2], ['wave', 3]];
  const graph = { code, out: [0, 1, 4, 0, 1, 3, 4, 0] };
  const field = core.fieldTools.shader([graph], 'wgsl').source();
  const full = { field, textured: true, tangentData: true, channelData: true, maps: Array(5).fill(true), shadowed: true, lamps: 8 };
  const errors = await page.evaluate(async sources => {
    const device = await (await navigator.gpu.requestAdapter()).requestDevice();
    try {
      const output = [];
      for (const code of sources) {
        const module = device.createShaderModule({ code });
        const info = await module.getCompilationInfo();
        output.push(...info.messages.filter(m => m.type === 'error').map(m => m.lineNum + ' ' + m.message));
      }
      return [...new Set(output)];
    } finally { device.destroy(); }
  }, [{ lit: false }, { matte: true, faceted: true }, full, { ...full, shadow: true }].map(stageWGSL));
  assert.deepEqual(errors, []);
});

const demonstration = `
const origin = point3(0m, 0m, 0m)
const shape = roundedBox(0.72m, 0.82m, 0.7m, 0.16m, 2).paint("#de5838").material(0.25, 0.28).clearcoat()
const faces = [
    object3d("main", shape, point3(0.44m, 0m, 0m), yaw = 21deg, pitch = 15deg, roll = 6deg),
    object3d("second", shape, point3(-0.38m, 0m, 0m), yaw = 10deg, scale = 0.87),
    object3d("floor", box(3.6m, 0.1m, 3.6m).paint("#2f4e6b"), point3(0m, -0.57m, 0m))
]
const lens = perspective(point3(0.85m, 1.1m, 3m), origin, 39deg).rolled(-7deg)
const plain = scene3d(faces, lens, "#252330")
const lit = plain.lit(point3(-2m, 3m, 1m), "#fff7ee", 1.4, "#d0e7ff", 0.55).withGround("#ffcaa7")
const stage = lit.withShadows().graded(1.2, "aces").withFog("#ffffee", 2m, 9m, "display", "smooth")
const lamps = lit.withLamp(point3(0.7m, 0.5m, -0.7m), "#2299fd", 2, 6m)
    .withSpot(point3(-0.8m, 1.8m, 1.6m), origin, "#ffa329", 4, 4m, 23deg, 0.38).graded(0.79, "neutral")
const across = fieldInput("u").scale(5).add(fieldInput("time")).wave()
const look = surface(colorField("#2078cb").mix(colorField("#cbc74c"), across))
    .withMetallic(across).withRoughness(fieldInput("v").scale(0.5, 0.2))
const animated = scene3d([object3d("a", shape.withSurface(look), origin)], lens).lit(point3(1m, 2m, 1m))
`;
function cases(source = demonstration) {
  const { declarations } = compile('test.rg', () => source);
  const evaluator = core.createEvaluator([...declarations]);
  return (name, seconds = 0) => core.sampleScene(evaluator.evaluate('test.rg#' + name), core.decimal(seconds));
}

async function setup(t, antialias = false, readback = false) {
  const page = await session(t);
  if (!page) return;
  await page.addScriptTag({ content: `
    window.renderer = (${createGPUStage})(document.querySelector('canvas'),
      (${createGraphics})(undefined, undefined, undefined, (${createFields})()), ${stageWGSL}, { antialias: ${antialias}, readback: ${readback} });
  ` });
  const profile = await page.evaluate(async () => (await window.renderer).profile);
  assert.equal(profile.samples, antialias ? 4 : 1);
  t.diagnostic(profile.device);
  return page;
}
function packed(scene) {
  const meshes = [];
  const objects = scene.objects.map(o => {
    const { mesh, spin } = o.instance ?? o;
    if (!meshes.includes(mesh)) meshes.push(mesh);
    return { mesh: meshes.indexOf(mesh), spin, position: o.position, yaw: o.yaw, scale: o.scale };
  });
  return { ...scene, objects, meshes };
}
async function picture(page, scene, width = 192, height = 144) {
  const result = await page.evaluate(async ({ scene, width, height }) => {
    const renderer = await window.renderer;
    const { canvas } = renderer;
    const copy = document.createElement('canvas');
    copy.width = canvas.width = width;
    copy.height = canvas.height = height;
    for (const obj of scene.objects) obj.mesh = scene.meshes[obj.mesh];
    const stats = renderer.render(scene);
    copy.getContext('2d').drawImage(canvas, 0, 0);
    const png = copy.toDataURL().split(',')[1];
    await renderer.ready();
    const repeated = renderer.render(scene);
    await renderer.ready();
    return { stats, repeated, png };
  }, { scene: packed(scene), width, height });
  const pixels = graphics.raster(width, height);
  graphics.draw(pixels, scene);
  const delta = pictureDifference(decodeStill(Buffer.from(result.png, 'base64'), width).pixels, pixels.pixels);
  return { ...result, delta };
}

test('WebGPU draws instanced spins, lamps, sun shadows and moving fields and retains unchanged resources', webgpu, async t => {
  const page = await setup(t);
  if (!page) return;
  const get = cases();
  const report = [];
  for (const [i, name] of ['plain', 'lit', 'stage', 'lamps', 'animated', 'animated'].entries()) {
    const scene = get(name, i / 8);
    const { stats, repeated, delta } = await picture(page, scene, i === 5 ? 240 : 192);
    report.push([name, delta.meanRGB.toFixed(4), delta.p95MaxRGB, delta.shareOver8.toFixed(4)]);
    assert.equal(stats.draws, i > 3 ? 1 : 2);
    assert.ok(stats.triangles > 50 && stats.geometryBytes > 0);
    assert.equal(stats.shadowPasses, i === 2 ? 1 : 0);
    assert.equal(repeated.reusedShadowMaps, stats.shadowPasses);
    assert.equal(repeated.shadowPasses + repeated.geometryBytes + repeated.poseBytes + repeated.compilations, 0);
  }
  t.diagnostic(JSON.stringify(report));
  assert.ok(report.every(row => +row[1] < 1 && +row[3] < 0.02), JSON.stringify(report));
});

function example(t, source, name) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-gpu-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  const target = project.target(name);
  return { project, target, timeline: core.timeline(project.plan(target).value) };
}

const plaque = `
input accent: Texture = bricks(64, 4, "#b8bc93", "#db934c")
input reliefMap: Texture = relief(accent, 0.1)
const tile = box(0.62m, 0.42m, 0.2m).withTexture(accent).withNormalMap(reliefMap)
    .placeTexture("normal", scaleU = 2, scaleV = 2, rotation = 15deg, repeat = true)
    .material(0.05, 0.7, "#422413").withSurfaceMap(accent).withGlowMap(accent).unwrapShade().withShadeMap(accent)
const frame = scene3d([object3d("tile", tile, point3(0m, 0m, 0m))],
    perspective(point3(0.3m, 0.1m, 1.5m), point3(0m, 0m, 0m), 30deg)).lit(point3(0m, 1m, 2m))
video Tile { sequence [sceneShot(frame, 1s)] }
export Tile to "tile.mp4" at 24fps
`;
test('WebGPU maps, independent charts, 4x resolves, padded export rows and shadow invalidation', webgpu, async t => {
  const page = await setup(t, true, true);
  if (!page) return;
  const scene = example(t, plaque, 'Tile').timeline.sample(core.zero);
  const width = 241, height = 178;
  const { first, png, stats } = await page.evaluate(async ({ tile, stage, width, height }) => {
    const renderer = await window.renderer;
    const { canvas } = renderer;
    canvas.width = width;
    canvas.height = height;
    const unpack = scene => {
      for (const obj of scene.objects) obj.mesh = scene.meshes[obj.mesh];
      return scene;
    };
    const first = await renderer.capture(unpack(tile));
    const png = canvas.toDataURL().split(',')[1];
    const stats = [await renderer.capture(tile)];
    unpack(stage);
    const [, second] = stage.objects;
    second.position = [-20, 0, 0];
    stats.push(await renderer.capture(stage));
    stage.view.eye[0] += 0.05;
    stats.push(await renderer.capture(stage));
    second.yaw += 30;
    stats.push(await renderer.capture(stage));
    second.position = [-0.38, 0, 0];
    stats.push(await renderer.capture(stage));
    renderer.dispose();
    return { first, png, stats };
  }, { tile: packed(scene), stage: packed(cases()('stage')), width, height });
  const pixels = graphics.raster(width, height);
  graphics.draw(pixels, scene);
  const delta = pictureDifference(decodeStill(Buffer.from(png, 'base64'), width).pixels, pixels.pixels);
  t.diagnostic('five maps, 4x MSAA against single-sample software ' + JSON.stringify(delta));
  assert.ok(delta.meanRGB < 2 && delta.shareOver8 < 0.04);
  assert.equal(first.imageBytes, 3 * (64 ** 2 * 4 - 1) / 3 * 4);
  assert.equal(stats[0].imageBytes + stats[0].compilations, 0);
  const [, hidden, camera, moved, returned] = stats;
  assert.equal(hidden.culled, 1);
  assert.ok(hidden.shadowTriangles > hidden.triangles);
  assert.equal(camera.poseBytes + camera.shadowPasses + camera.compilations, 0);
  assert.ok(camera.reusedShadowMaps > 0);
  assert.ok(moved.poseBytes > 0 && moved.shadowPasses > 0);
  assert.equal(returned.culled, 0);
  assert.equal(returned.shadowTriangles, returned.triangles);
});
