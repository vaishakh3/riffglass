import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { compile } from '../src/compiler.mjs';
import { build, render, renderBrowser } from '../src/jobs.mjs';
import { validateJob } from '../src/workspace-input.mjs';
import { graphics } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { createFields } from '../src/fields.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { createGPUStage } from '../src/stage-gpu.mjs';
import { stageWGSL } from '../src/stage-wgsl.mjs';

const chrome = process.env.RIFFGLASS_CHROME;
const webgpu = { skip: !chrome, timeout: 150000 };
const flags = process.platform === 'linux' ? ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'] : [];

async function session(t, embedded) {
  const browser = await chromium.launch({ executablePath: chrome, args: flags });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.request().url() === 'http://localhost/' || embedded && route.request().url().startsWith('http://localhost/game')
    ? route.fulfill({ contentType: 'text/html', body: route.request().url() === 'http://localhost/' ? '<!doctype html><canvas></canvas>' : embedded }) : route.abort());
  await page.goto('http://localhost/');
  const ready = await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()));
  if (!ready && !process.env.RIFFGLASS_WEBGPU_TEST) {
    t.skip('No WebGPU adapter on this host.');
    return;
  }
  assert.ok(ready, 'WebGPU adapter required');
  return page;
}

test('WGSL stage variants compile for solid, vertex-lit, shaded, charted and shadow draws', webgpu, async t => {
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
  }, [{ lit: false }, { matte: true, faceted: true }, { vertexLight: true, spinning: false },
    { vertexLight: true, shadowed: true }, { imaged: true, raw: true, glass: true }, { glass: true }, { composite: true },
    { ...full, mirror: true }, { ...full, mirror: true, imaged: true, drift: true }, { ...full, capture: 'reflection', raw: true },
    { ...full, capture: 'below', raw: true, localShadows: true, filtered: true },
    { ...full, shadow: 'local' }, { ...full, shadow: 'local', veil: true }, { maps: [false, true], mirror: true, drift: true },
    ...['first', 'half', 'horizontal', 'vertical'].map(bloomStep => ({ bloomStep })), full, { ...full, shadow: true }].map(stageWGSL));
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
    return { mesh: meshes.indexOf(mesh), spin, drift: o.drift, position: o.position, yaw: o.yaw, scale: o.scale };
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

const preview = demonstration + `
video Study { sequence [sceneShot(animated, 1s).withLens(0.08m, 2.4m, 4)] }
export Study to "optics.mp4" at 24fps
`;
test('WebGPU jobs require the GPU capability and do not accept software-only outputs', async t => {
  const { project, target } = example(t, preview, 'Study');
  const request = { renderer: 'webgpu', size: '160x90', frame: '4' };
  assert.throws(() => validateJob(request, false), { code: 'RG414', message: /WebGPU/ });
  validateJob(request, true);
  assert.throws(() => validateJob({ ...request, exr: true }, true), { code: 'RG405', message: /OpenEXR/ });
  await assert.rejects(renderBrowser(project, target, { ...request, exr: true }), { code: 'RG405', message: /OpenEXR/ });
  await assert.rejects(renderBrowser(project, target, { ...request, audioOnly: true }), { code: 'RG405', message: /WebGPU/ });
});

test('WebGPU delivery combines timed lens and shutter samples, isolates the cache and recovers a damaged PNG', webgpu, async t => {
  const { project, target } = example(t, preview, 'Study');
  const options = { renderer: 'webgpu', size: '160x90', frame: '4', chrome, temporal: 4, spatial: 2 };
  const run = () => renderBrowser(project, target, options);
  const delivery = await run().catch(error => {
    if (!process.env.RIFFGLASS_WEBGPU_TEST && error.notes?.some(note => note.includes('open a WebGPU adapter'))) return;
    throw error;
  });
  if (!delivery) return t.skip('No WebGPU adapter on this host.');
  assert.equal(delivery.renderer.backend, 'webgpu');
  assert.equal(delivery.renderer.samples, 4);
  assert.equal(delivery.sampleTimes.length, 4);
  const software = render(project, target, { ...options, renderer: 'software' });
  assert.notEqual(delivery.output, software.output);
  const from = file => readFileSync(join(project.root, file));
  const original = from(delivery.output);
  const delta = pictureDifference(decodeStill(original, 160).pixels, decodeStill(from(software.output), 160).pixels);
  t.diagnostic('depth of field × shutter ' + JSON.stringify(delta));
  assert.ok(delta.meanRGB < 1.25 && delta.p95MaxRGB < 5);
  const reused = await run();
  assert.equal(reused.reusedFrames, 1);
  assert.equal(reused.browserStarted, false);
  writeFileSync(join(project.root, delivery.output), 'incomplete');
  const refreshed = await run();
  assert.equal(refreshed.reusedFrames, 0);
  assert.deepEqual(from(refreshed.output), original);
  const gl = await renderBrowser(project, target, { ...options, renderer: 'webgl' });
  assert.notEqual(gl.output, delivery.output);
  assert.equal(gl.renderer.backend, 'webgl2');
  assert.equal((await run()).browserStarted, false);
});

const game = preview + `
record State(count: Int)
system step(state: State, keys: WorldInput) -> State { return State(state.count + 1) }
fn draw(state: State) -> Scene3D { return animated }
game Demo { initial = State(0) step = step draw = draw tickRate = 12 }
export Demo to "demo.html"
`;
test('an offline stage upgrades on request, keeps running after device loss and handles missing WebGPU', webgpu, async t => {
  const { project } = example(t, game, 'Study');
  const result = build(project, project.target('Demo'));
  const page = await session(t, readFileSync(join(project.root, result.output), 'utf8'));
  if (!page) return;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    if (location.search.includes('missing')) {
      Object.defineProperty(navigator, 'gpu', { value: undefined });
      return;
    }
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...args) {
      return window.device = await request.apply(this, args);
    };
  });
  const player = kind => page.locator('canvas[data-renderer="' + kind + '"]');
  await page.goto('http://localhost/game');
  await player('webgl2').waitFor();
  assert.equal(await page.evaluate(() => !!window.device), false);
  await page.goto('http://localhost/game?renderer=webgpu');
  await page.waitForSelector('canvas[data-renderer-fallback], canvas[data-renderer="webgpu"]', { timeout: 30000 });
  const renderer = await page.evaluate(() => ({ ...document.querySelector('canvas').dataset }));
  assert.equal(renderer.renderer, 'webgpu', JSON.stringify(renderer));
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const ready = n => page.waitForFunction(n => Number(document.getElementById('ticks').value.split(' ')[1]) >= n, n);
  await ready(3);
  const first = await player('webgpu').screenshot();
  const tick = await page.locator('#ticks').evaluate(label => Number(label.value.split(' ')[1]));
  await ready(tick + 2);
  const second = await player('webgpu').screenshot();
  assert.notDeepEqual(first, second);
  await page.evaluate(() => window.device.destroy());
  await player('webgl2').waitFor();
  assert.ok(await player('webgl2').getAttribute('data-renderer-fallback'));
  await ready(tick + 6);
  await page.goto('http://localhost/game?renderer=webgpu&missing');
  await page.locator('canvas[data-renderer-fallback="WebGPU unavailable"]').waitFor();
  assert.equal(await player('webgl2').count(), 1);
  assert.deepEqual(errors, []);
});

const skyFilm = demonstration + `
input clouds: Texture = noise(128, 4, 3, "#203060", "#fff0c0")
input sunset: Texture = daylight(point3(-0.3m, 0.19m, -1m), 8, 1.75, 0.005, 0.26)
const chrome = sphere(0.64m, sides = 24).paint("#ffc271").material(1, 0.18).clearcoat(0.45, 0.04)
const product = scene3d([object3d("gold", chrome, origin)], lens)
    .lit(point3(2m, 1m, 1m), sunStrength = 0).graded(0.56, "aces")
video Skies {
    sequence [
        sceneShot(stage.withSkyImage(clouds, 1.5), 1s),
        sceneShot(product.withSkyImage(clouds, 1.5, true, 0.43, 0.9), 1s),
        sceneShot(product.withSkyImage(sunset, 0.58, true, shownAt = 0.46), 1s),
        sceneShot(lamps.withSkyImage(sunset, 0.36, true, 0.14), 1s),
        sceneShot(lit, 1s)
    ]
}
export Skies to "skies.mp4" at 24fps
`;
test('RGBE and sRGB skies light matte and polished objects and leave the frame clean when removed', webgpu, async t => {
  const page = await setup(t);
  if (!page) return;
  const film = example(t, skyFilm, 'Skies').timeline;
  const results = [];
  for (const at of [0, 1, 2, 3, 4, 1]) {
    const { delta, stats, repeated } = await picture(page, film.sample(core.fraction(BigInt(at))));
    assert.equal(repeated.imageBytes, 0);
    results.push([delta.meanRGB.toFixed(4), delta.p95MaxRGB, delta.shareOver8.toFixed(4), stats.imageBytes]);
  }
  t.diagnostic('sky comparisons ' + JSON.stringify(results));
  assert.ok(results.every(([error, p95]) => +error < 0.75 && p95 <= 4));
  assert.ok(results[0][3] > 0 && results[2][3] > results[0][3]);
  assert.ok([1, 3, 4, 5].every(i => results[i][3] === 0));
  assert.deepEqual(results[1], results.at(-1));
});

test('WebGPU compute bloom resolves HDR light, skips the backdrop and resizes all five levels', webgpu, async t => {
  const page = await setup(t);
  if (!page) return;
  const film = example(t, skyFilm.replace('1, 0.18)', '1, 0.18, "#ffc169", 4.8)'), 'Skies').timeline;
  const results = [];
  for (const [second, size, bloom] of [[1, 201, true], [2, 201, true], [2, 201, false], [2, 201, true], [3, 164, true]]) {
    const scene = film.sample(core.fraction(BigInt(second)));
    if (bloom) scene.light = { ...scene.light, bloom: { strength: 0.75, threshold: 0.6 } };
    const { png, delta, stats, repeated } = await picture(page, scene, size, 143);
    assert.equal(stats.dispatches, bloom ? 15 : 0);
    assert.equal(repeated.compilations, 0);
    results.push({ png, delta });
  }
  t.diagnostic('bloom comparisons ' + JSON.stringify(results.map(({ delta }) => delta)));
  for (const { delta } of results) assert.ok(delta.meanRGB < 1 && delta.p95MaxRGB <= 4);
  assert.equal(results[1].png, results[3].png);
  assert.notEqual(results[1].png, results[2].png);
});

test('transparent WebGPU instances sort their nearest surface and filter sunlight without self-shadowing', webgpu, async t => {
  const page = await setup(t);
  if (!page) return;
  const get = cases(demonstration + `
const window = box(1.4m, 0.9m, 0.12m).paint("#3af5ad").opacity(0.53)
const inset = merge([window, box(0.35m, 0.8m, 0.12m).paint("#d7ce47").opacity(0.8).at(0m, 0m, 0.2m)])
const plate = box(4m, 0.12m, 3.5m).paint("#aacacf")
const panes = scene3d([
    object3d("first", window, point3(0.1m, -0.05m, 0.52m)),
    object3d("floor", plate, point3(0m, -0.58m, 0m)),
    object3d("last", window, point3(-0.07m, 0.09m, -0.53m)),
    object3d("middle", inset, origin, yaw = 27deg, roll = -6deg)
], lens, "#110a21")
const sunlight = panes.lit(point3(-1m, 2m, 1m)).withShadows().graded(0.8, "aces")
const mist = sunlight.withBloom(0.22, 0.65).withFog("#aaccee", 3m, 10m)
`);
  for (const name of ['panes', 'sunlight', 'mist', 'lit']) {
    const { stats, repeated, delta } = await picture(page, get(name));
    t.diagnostic(name + ' ' + JSON.stringify(delta));
    assert.ok(delta.meanRGB < 0.65 && delta.shareOver8 < 0.016);
    if (name === 'sunlight' || name === 'mist') {
      assert.equal(stats.shadowDraws, 4);
      assert.equal(stats.shadowTriangles, stats.triangles);
      assert.equal(repeated.shadowDraws, 0);
      assert.equal(repeated.reusedShadowMaps, 1);
    }
  }
});

test('WebGPU mirrors a banked view, bends light through waves and moves fine ripples at the authored time', webgpu, async t => {
  const page = await setup(t);
  if (!page) return;
  const film = example(t, `
input chop: Texture = relief(noise(64, 8, 3, "#000000", "#ffffff", 3), 2)
input dome: Texture = daylight(point3(-0.3m, 0.17m, -1m))
const plain = sheet(32m, 30m, 22, 16).paint("#102a42").material(0.0, 0.1).mirroring(1.6)
const ripples = [wave(5m, 0.24m, 22deg, 0.2, 1)]
const low = point3(0m, -0.5m, 0m)
const post = object3d("post", box(2m, 6m, 2m).paint("#ff4020").material(0.05, 0.3), point3(0m, 1.1m, 0m))
const floor = object3d("tiles", box(28m, 0.2m, 21m).paint("#479e9f"), point3(0m, -2.2m, 0m))
const view = perspective(point3(2m, 5m, 14m), point3(0m, 0.2m, 0m), 42deg).rolled(5deg)
fn pond(water: Mesh) -> Scene3D {
    return scene3d([object3d("pool", water, low), post, floor], view)
        .lit(point3(1m, 2m, 3m), "#ffffff", 1, "#8090a0", 0.9)
}
video Pond {
    sequence [
        sceneShot(pond(plain), 1s),
        sceneShot(pond(plain.waving(ripples).clear(5m)).withShadows(), 1s),
        sceneShot(pond(plain.drifting(chop, 2, "#ffe8af").waving(ripples)), 1s),
        sceneShot(pond(plain.drifting(chop, 2).clear(4m)).withSkyImage(dome, 0.6, true).graded(0.4, "aces").withBloom(0.12, 0.9), 1s)
    ]
}
export Pond to "pond.mp4" at 24fps
`, 'Pond').timeline;
  const results = [];
  for (const [at, width, passes] of [[0, 181, 1], [1.3, 181, 2], [2, 196, 1], [2.85, 196, 1], [3.63, 196, 2], [0, 181, 1]]) {
    const { delta, stats, repeated, png } = await picture(page, film.sample(core.decimal(at)), width, 139);
    t.diagnostic(at + ' ' + JSON.stringify(delta));
    assert.equal(stats.waterPasses, passes);
    assert.equal(repeated.geometryBytes, 0);
    assert.ok(stats.waterTriangles >= 24);
    assert.ok(delta.meanRGB < 1 && delta.shareOver8 < 0.025, JSON.stringify(delta));
    results.push(png);
  }
  assert.notEqual(results[2], results[3]);
  assert.equal(results[0], results.at(-1));
});

test('WebGPU spot and point shadows match software, filter translucent casters and update individual lights', webgpu, async t => {
  const page = await setup(t);
  if (!page) return;
  const get = cases(demonstration + `
const spot = lit.withSpot(point3(-0.4m, 1.7m, 0.6m), point3(0.25m, -0.6m, 0m), "#ffe4a4", 7, 6m, 34deg, 0.3, 1)
const lantern = lit.withLamp(point3(-0.72m, 0.98m, 0.57m), "#72efff", 3.8, 5m, 1)
const both = spot.withLamp(point3(1.23m, 0.73m, -0.32m), "#b8c3ff", 6, 5m, 0.84).graded(0.7, "aces")
const mixed = both.withShadows(0.7)
`);
  const both = get('both');
  const filtered = { ...both, objects: both.objects.map((o, i) => i === 0 ?
    { ...o, instance: undefined, mesh: o.mesh.map(part => ({ ...part, opacity: 0.45 })) } : o) };
  for (const [scene, maps] of [[get('spot'), 1], [get('lantern'), 6], [both, 7], [get('mixed'), 8], [filtered, 7], [get('lit'), 0]]) {
    const { delta, stats, repeated } = await picture(page, scene);
    t.diagnostic(maps + ' ' + JSON.stringify(delta));
    if (maps) {
      const unshadowed = graphics.raster(192, 144);
      const lamps = scene.light.lamps.map(lamp => ({ ...lamp, shadows: 0 }));
      graphics.draw(unshadowed, { ...scene, light: { ...scene.light, lamps } });
      const reference = graphics.raster(192, 144);
      graphics.draw(reference, scene);
      const loss = pictureDifference(reference.pixels, unshadowed.pixels);
      assert.ok(loss.meanRGB > delta.meanRGB * 2, 'Fixture must reveal missing shadows ' + JSON.stringify(loss));
    }
    assert.ok(delta.meanRGB < 0.75 && delta.shareOver8 < 0.02, JSON.stringify(delta));
    assert.equal(stats.shadowPasses, maps);
    assert.equal(repeated.reusedShadowMaps, maps);
    assert.equal(repeated.shadowDraws, 0);
    assert.equal(repeated.poseBytes, 0);
  }
  const counts = await page.evaluate(async scene => {
    const renderer = await window.renderer;
    for (const obj of scene.objects) obj.mesh = scene.meshes[obj.mesh];
    const passes = [];
    const draw = async () => {
      const { shadowPasses, reusedShadowMaps } = renderer.render(scene);
      await renderer.ready();
      passes.push([shadowPasses, reusedShadowMaps]);
    };
    await draw();
    scene.light.lamps[0].shadows = 0.5;
    scene.light.lamps[1].color = '#5700ff';
    await draw();
    scene.light.lamps[0].at[1] += 0.4;
    await draw();
    scene.light.lamps[1].reach *= 1.1;
    await draw();
    scene.objects[0].position[1] += 0.08;
    await draw();
    return passes;
  }, packed(both));
  assert.deepEqual(counts, [[7, 0], [0, 7], [1, 6], [6, 1], [7, 0]]);
});
