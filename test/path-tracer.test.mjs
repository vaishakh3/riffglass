import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createGraphics } from '../src/graphics.mjs';
import { traceScene } from '../src/path-tracer.mjs';
import { graphics, framePng } from '../src/artifacts.mjs';
import { capture, estimateRender, prepareRender, render, renderWebGL } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { environment } from '../src/path-lights.mjs';
import { sampledPng, sharedExposure } from '../src/render-quality.mjs';
import { traceExposure } from '../src/path-workers.mjs';
import { samples } from '../src/path-sampling.mjs';

const matte = { kind: 'box', size: [8, 8, 0.05], center: [0, 0, -0.025], color: '#ffffff' };
const dark = { toSun: [0, 0, 1], sun: '#ffffff', sunStrength: 0, sky: '#ffffff', skyStrength: 0 };
const view = { mode: 'orthographic', eye: [0, 0, 1], target: [0, 0, 0], size: 0.01 };
function frame(parts, light = {}, tracing = {}, overrides = {}) {
  return { kind: 'scene3d', view, background: '#171928', light: { ...dark, ...light },
    objects: parts.map((part, i) => ({ id: String(i), mesh: [part], position: [0, 0, 0], scale: 1, yaw: 0 })),
    tracing: { samples: 8, seed: 212, bounces: 2, denoise: false, clamp: 0, ...tracing }, ...overrides };
}
function picture(scene, width = 1, height = 1) {
  const surface = graphics.raster(width, height);
  graphics.draw(surface, scene);
  return surface.pixels;
}
const pixel = (...args) => Array.from(picture(...args).slice(0, 3));
const linear = code => ((code / 255 + 0.055) / 1.055) ** 2.4;
const near = (actual, expected, limit = 0.015) => assert.ok(Math.abs(actual - expected) < limit, `${actual} vs ${expected}`);

test('light transport preserves matte colors and refuses hidden light', () => {
  assert.deepEqual(pixel(frame([])), [23, 25, 40]);
  const wall = { ...matte, color: '#a2b3c4' };
  for (const setup of [{ skyStrength: 1 }, { sunStrength: 1 }]) {
    assert.deepEqual(pixel(frame([wall], setup)), [162, 179, 196]);
  }
  const obstruction = { ...matte, color: '#000000', center: [0, 0, 1.5] };
  assert.deepEqual(pixel(frame([wall, obstruction], { sunStrength: 1 })), [0, 0, 0]);
  const lamp = { at: [0, 0, 1.2], strength: 1.44, reach: 100, color: '#ffffff' };
  assert.deepEqual(pixel(frame([wall, obstruction], { lamps: [lamp] })), [162, 179, 196]);
  const spot = { ...lamp, toward: [1, 0, 0], angle: 45, soft: 0.1 };
  assert.deepEqual(pixel(frame([wall], { lamps: [spot] })), [0, 0, 0]);
  assert.deepEqual(pixel(frame([wall], { lamps: [{ ...spot, toward: [0, 0, -1] }] })), [162, 179, 196]);
});

const panel = {
  kind: 'solid', size: [2, 2, 0], center: [0, 0, 2], color: '#000000',
  material: { metallic: 0, roughness: 1, emissive: '#ffffff' },
  polygons: [[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]],
};
test('the two direct estimators share one unit of light from an emissive square', () => {
  // Exact projected solid angle divided by pi for two perpendicular half-extents
  // of 1 at distance 2. Adding the two estimators unweighted would double it.
  const expected = 4 / Math.PI / Math.sqrt(5) * Math.atan(1 / Math.sqrt(5));
  const direct = frame([matte, panel], {}, { samples: 1024, bounces: 0 });
  near(linear(pixel(direct)[0]), expected, 0.007);
  const boosted = { ...panel, material: { ...panel.material, emissiveStrength: 2.5 } };
  near(linear(pixel(frame([matte, boosted], {}, { samples: 1024, bounces: 0 }))[0]), expected * 2.5, 0.012);
  const blocked = { ...matte, color: '#000000', center: [0, 0, 1.3] };
  assert.deepEqual(pixel(frame([matte, panel, blocked])), [0, 0, 0]);
});

test('indirect light takes the color of the reflecting wall even when it is behind the camera', () => {
  const front = { ...matte, size: [60, 60, 0.05], center: [0, 0, 1.24], color: '#db0000' };
  const light = { lamps: [{ at: [0, 0, 0.7], strength: 0.15, reach: 0.65, color: '#ffffff' }] };
  const scene = frame([matte, front], light, { samples: 1024, bounces: 0 });
  assert.deepEqual(pixel(scene), [0, 0, 0]);
  const [r, g, b] = pixel({ ...scene, tracing: { ...scene.tracing, bounces: 1 } });
  assert.ok(r > 8);
  assert.equal(g + b, 0);
});

test('an environment importance density integrates to one and handles the longitude seam and poles', () => {
  const width = 24, height = 12;
  const pixels = new Float32Array(width * height * 4);
  pixels[0] = 30;
  pixels[width * 4 * 7 + 2] = 2;
  const sky = environment({ sky: [1, 1, 1], image: { width, height, pixels }, skyAt: () => [1, 1, 1] }, { image: { strength: 1 } });
  let integral = 0;
  for (let y = 0; y < height; y++) {
    const a = (y + 0.5) / height * Math.PI;
    const solidAngle = 2 * Math.PI * (Math.cos(y * Math.PI / height) - Math.cos((y + 1) * Math.PI / height)) / width;
    for (let x = 0; x < width; x++) {
      const b = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      integral += solidAngle * sky.density([Math.sin(a) * Math.sin(b), Math.cos(a), -Math.sin(a) * Math.cos(b)]);
    }
  }
  near(integral, 1, 1e-10);
  for (const d of [[0, 1, 0], [0, -1, 0], [0, 0, 1], [-0, 0, 1]]) assert.ok(sky.density(d) > 0);
  const seq = samples({ samples: 1024, bounces: 0, seed: 2 });
  let north = 0;
  for (let i = 0; i < 1024; i++) {
    seq.begin(0, i);
    const { direction, pdf } = sky.sample(seq.pair(2)[0], ...seq.pair(3));
    near(pdf, sky.density(direction), 1e-9);
    if (direction[1] > Math.cos(Math.PI / height)) north++;
  }
  assert.ok(north > 850);
});

test('HDR sky, independent backdrop, glow, linear and display fog use the film color pipeline', () => {
  const rgbe = Buffer.from(Array.from({ length: 32 }, () => [128, 64, 32, 130]).flat()).toString('base64');
  const texture = { width: 8, height: 4, rgbe };
  const sky = { skyStrength: 1, image: { texture, strength: 0.25, shown: true, shownAt: 0.125 } };
  const surface = pixel(frame([matte], sky, { samples: 1024, bounces: 0 }));
  const background = pixel(frame([], sky));
  for (let c = 0; c < 3; c++) {
    near(linear(surface[c]), 0.5 / (2 ** c));
    near(linear(background[c]), 0.25 / (2 ** c));
  }
  for (const space of ['linear', 'srgb', 'display']) {
    const fog = { color: '#00a0ee', space, start: 0.1, end: 0.5 };
    assert.deepEqual(pixel(frame([matte], { fog, sunStrength: 1 })), [0, 160, 238]);
  }
  const lamp = { ...matte, material: { emissive: '#ff0000', emissiveStrength: 8, metallic: 0, roughness: 1 } };
  assert.deepEqual(pixel(frame([lamp], { exposure: 0.125 })), [255, 0, 0]);
  near(linear(pixel(frame([lamp], { exposure: 0.125 }, { clamp: 1 }))[0]), 0.125);
});


const projectCode = `
const pinhole = perspective(point3(0m, 0m, 3m), point3(0m, 0m, 0m), 40deg)
const prop = object3d("sample", sphere(0.7m, 12).smooth().paint("#c1a844").material(0.7, 0.39).clearcoat(0.9), point3(0m, 0m, 0m))
    .motion([poseKey(0s, point3(-0.25m, 0m, 0m)), poseKey(1s, point3(0.4m, 0m, 0m))])
const field = scene3d([prop], pinhole, "#110e07")
const baseClip = sceneShot(field.lit(point3(1m, 1m, 1m)), 1s)
const traced = baseClip.withLens(0.08m, samples = 32).focusedOn("sample").pathTraced(4, 1, 737, 12, true)
video Traced { sequence [traced] }
video Both { sequence [traced.trim(250ms, 750ms).retime(2), baseClip] }
video Inset { sequence [baseClip.overlay(traced, at = 0s, width = 0.5, height = 0.5)] }
video RecordedTrace { sequence [docking.window(0s, 1s).interpolated().pathTraced(2)] }
`;
function example(t, extra = '', lit = true) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-path-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'stage');
  const file = join(root, 'main.rg');
  if (lit) writeFileSync(file, readFileSync(file, 'utf8').replace('return scene3d(nodes, bayView, background = "#171121")',
    'return scene3d(nodes, bayView, background = "#171121").lit(point3(0m, 1m, 1m))'));
  const code = projectCode + extra;
  const exports = [...code.matchAll(/^video (\w+)/gm)].map(([, name]) => `export ${name} to "film/${name.toLowerCase()}.mp4" at 8fps`);
  appendFileSync(file, `\n${code}\n${exports.join('\n')}\n`);
  const project = loadProject(root);
  return { project, root, prepare: (name, options) => prepareRender(project, project.target(name), options) };
}

test('tracing follows source time, the focus plane and layer bounds with an exact primary budget', t => {
  const { prepare } = example(t);
  const options = { size: '128x72', temporal: 2, spatial: 2 };
  const both = prepare('Both', options);
  const full = prepare('Traced', options);
  const inset = prepare('Inset', options);
  const budget = estimateRender(both).work;
  assert.equal(budget.primaryRays, 2 * 4 * 2 * 256 * 144);
  assert.equal(budget.lensViews, undefined);
  assert.equal(estimateRender(full).work.primaryRays, 8 * 4 * 2 * 256 * 144);
  assert.equal(estimateRender(inset).work.primaryRays, 8 * 4 * 2 * 128 * 72);
  const first = both.timeline.sample(core.zero);
  assert.deepEqual(first.tracing, { samples: 4, bounces: 1, seed: 737, clamp: 12, denoise: true });
  assert.equal(first.view.lens.focus, 3);
  assert.deepEqual(framePng(first, 32, 18), framePng(full.timeline.sample(core.decimal(0.25)), 32, 18));
  assert.equal(both.timeline.sample(core.decimal(0.25)).tracing, undefined);
  assert.ok(framePng(inset.timeline.sample(core.zero), 64, 64).length > 400);
});

test('caustic photons count once per exposed subframe and independently of pixel and path counts', t => {
  const { prepare } = example(t, 'video Sun { sequence [baseClip.pathTraced(24, photons = 8192, radius = 0.015m, sunAngle = 0.53deg)] }');
  const work = prepare('Sun', { size: '128x72', temporal: 3, spatial: 2 });
  assert.equal(estimateRender(work).work.causticPhotons, 8 * 3 * 8192);
  assert.equal(work.timeline.sample(core.zero).tracing.radius, 0.015);
  assert.equal(work.timeline.sample(core.zero).tracing.sunAngle, 0.53);
});

test('invalid targets and ray budgets are diagnosed at the call', t => {
  const cases = [
    ['card("HELLO", "FILM", 1s).pathTraced()', 'RG305', /scene shot/],
    ['sceneShot(field, 1s).pathTraced()', 'RG305', /lit\(\)/],
    ['baseClip.pathTraced(0)', 'RG308', /samples/],
    ['baseClip.pathTraced(1025)', 'RG308', /samples/],
    ['baseClip.pathTraced(bounces = -1)', 'RG308', /bounces/],
    ['baseClip.pathTraced(bounces = 13)', 'RG308', /bounces/],
    ['baseClip.pathTraced(seed = -1)', 'RG308', /seed/],
    ['baseClip.pathTraced(clamp = -0.2)', 'RG308', /clamp/],
    ['baseClip.pathTraced(clamp = 65505)', 'RG308', /clamp/],
    ['baseClip.pathTraced(photons = 1)', 'RG308', /photons/],
    ['baseClip.pathTraced(photons = 524289)', 'RG308', /photons/],
    ['baseClip.pathTraced(radius = 0m)', 'RG308', /radius/],
    ['baseClip.pathTraced(sunAngle = -1deg)', 'RG308', /diameter/],
    ['baseClip.pathTraced(sunAngle = 46deg)', 'RG308', /diameter/],
  ];
  const { prepare } = example(t, cases.map(([call], i) => `video Invalid${i} { sequence [${call}] }`).join('\n'));
  for (const [i, [, code, message]] of cases.entries()) assert.throws(() => prepare(`Invalid${i}`), { code, message });
});

test('only lit stage takes can be traced and the same recorded tick stays identical after a seek', t => {
  for (const lit of [false, true]) {
    const { root, project } = example(t, '', lit);
    capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
    const built = loadProject(root);
    const read = () => prepareRender(built, built.target('RecordedTrace')).timeline.sample(core.zero);
    if (!lit) {
      assert.throws(read, { code: 'RG305', message: /lit\(\)/ });
      continue;
    }
    const edit = prepareRender(built, built.target('RecordedTrace')).timeline;
    const scene = read();
    assert.equal(scene.tracing.samples, 2);
    const first = framePng(scene, 48, 27);
    assert.notDeepEqual(framePng(edit.sample(core.decimal(0.5)), 48, 27), first);
    assert.deepEqual(framePng(read(), 48, 27), first);
  }
});

test('a resumed multi-worker render matches a fresh sequential render and changes with its seed', t => {
  const { root, project } = example(t);
  const item = project.target('Traced');
  const workers = process.env.RIFFGLASS_RENDER_WORKERS;
  t.after(() => {
    if (workers === undefined) delete process.env.RIFFGLASS_RENDER_WORKERS;
    else process.env.RIFFGLASS_RENDER_WORKERS = workers;
  });
  const range = { size: '64x64', range: '0:6' };
  process.env.RIFFGLASS_RENDER_WORKERS = '2';
  const result = render(project, item, range);
  const files = Array.from({ length: 6 }, (_, i) => join(root, result.sequence, `frame-00000${i}.png`));
  const images = files.map(file => readFileSync(file));
  assert.equal(render(project, item, range).reusedFrames, 6);
  for (const i of [3, 5, 0, 1, 4, 2]) writeFileSync(files[i], 'short');
  process.env.RIFFGLASS_RENDER_WORKERS = '1';
  assert.equal(render(project, item, range).reusedFrames, 0);
  for (let i = 0; i < 6; i++) assert.deepEqual(readFileSync(files[i]), images[i]);
  const entry = join(root, 'main.rg');
  writeFileSync(entry, readFileSync(entry, 'utf8').replace('737, 12', '738, 12'));
  const changed = loadProject(root);
  const other = render(changed, changed.target('Traced'), { size: '64x64', frame: '3' });
  assert.equal(other.reusedFrames, 0);
  assert.notDeepEqual(readFileSync(join(root, other.output)), images[3]);
});

test('WebGL delivery of a traced frame and a cut-safe shutter needs no browser', async t => {
  const { project, root } = example(t);
  const options = { size: '64x64', frame: '1', temporal: 2 };
  const item = project.target('Both');
  const delivered = await renderWebGL(project, item, { ...options, chrome: 'no-such-browser' });
  assert.equal(delivered.browserStarted, false);
  assert.equal(delivered.renderer.backend, 'software');
  const plain = render(project, item, options);
  assert.equal(plain.reusedFrames, 1);
  assert.deepEqual(readFileSync(join(root, delivered.output)), readFileSync(join(root, plain.output)));
});

test('mixed delivery uses WebGL only after the cut to a raster clip', {
  skip: !process.env.RIFFGLASS_CHROME,
}, async t => {
  const { project, root } = example(t);
  const options = { size: '64x64', temporal: 2, chrome: process.env.RIFFGLASS_CHROME };
  const item = project.target('Both');
  const pair = await renderWebGL(project, item, { ...options, range: '1:3' });
  assert.equal(pair.browserStarted, true);
  const traced = render(project, item, { ...options, frame: '1' });
  const raster = await renderWebGL(project, item, { ...options, frame: '2' });
  assert.equal(raster.browserStarted, false);
  assert.deepEqual(readFileSync(join(root, pair.sequence, 'frame-000001.png')), readFileSync(join(root, traced.output)));
  assert.equal(join(root, pair.sequence, 'frame-000002.png'), join(root, raster.output));
});

test('sharing a still across cores preserves posed geometry, fog and the full-frame filter', async t => {
  const { pathConcurrency } = await import('../src/path-workers.mjs');
  const { prepare } = example(t);
  const scene = prepare('Traced').timeline.sample(core.decimal(0.33));
  const prop = scene.objects[0];
  const mesh = prop.mesh;
  Object.defineProperty(prop, 'instance', { value: { mesh, spin: [0.6, 0, 0, 0.8] } });
  Object.defineProperty(prop, 'mesh', { enumerable: true, get() { throw new Error('Do not bake the pose twice'); } });
  scene.tracing.samples = 12;
  scene.light = { ...scene.light, fog: { color: '#7c9113', start: 1.8, end: 4.2, space: 'display' } };
  const asked = process.env.RIFFGLASS_RENDER_WORKERS;
  t.after(() => {
    if (asked === undefined) delete process.env.RIFFGLASS_RENDER_WORKERS;
    else process.env.RIFFGLASS_RENDER_WORKERS = asked;
  });
  process.env.RIFFGLASS_RENDER_WORKERS = '1';
  const one = framePng(scene, 128, 72);
  const shutter = { ...scene, shutter: [scene, { ...scene, objects: scene.objects.slice(1) }] };
  const moving = framePng(shutter, 128, 72);
  assert.notDeepEqual(moving, one);
  process.env.RIFFGLASS_RENDER_WORKERS = '2';
  assert.equal(pathConcurrency(scene, 128 * 72), 2);
  assert.deepEqual(framePng(scene, 128, 72), one);
  assert.deepEqual(framePng(shutter, 128, 72), moving);
});

test('a shutter accumulates bright paths before tone and skips incompatible grades', () => {
  const bright = frame([matte], { skyStrength: 4, tone: 'aces' });
  const dim = frame([matte], { skyStrength: 0, tone: 'aces' });
  const half = frame([matte], { skyStrength: 2, tone: 'aces' });
  const picture = (scenes, spatial = 1) => sampledPng({ sample: i => scenes[i] },
    scenes.map((_, i) => i), 16, 8, { spatial, rasterSize: [16 * spatial, 8 * spatial] });
  assert.ok(sharedExposure([dim, bright]));
  const browser = createGraphics(undefined, undefined, traceScene);
  const surface = browser.raster(16, 8);
  browser.draw(surface, { ...dim, shutter: [dim, bright] });
  const reference = graphics.raster(16, 8);
  graphics.draw(reference, half);
  assert.deepEqual(surface.pixels, reference.pixels);
  for (const spatial of [1, 2]) {
    assert.deepEqual(picture([dim, bright], spatial), picture([half], spatial));
    assert.deepEqual(picture([bright, dim], spatial), picture([half], spatial));
  }
  const other = { ...dim, light: { ...dim.light, exposure: 2 } };
  assert.equal(sharedExposure([bright, other]), false);
  assert.notDeepEqual(picture([bright, other]), picture([half]));
  assert.equal(sharedExposure([dim, { ...dim, kind: 'layered' }]), false);
  assert.equal(sharedExposure([dim, { ...dim, background: '#00ff00' }]), false);
  assert.equal(sharedExposure([dim, { ...dim, light: { ...dim.light, bloom: { strength: 1, threshold: 1 } } }]), false);
});

test('a stationary shutter gives exactly the same rays, coverage and guides as one longer exposure', () => {
  const scene = frame([{ ...matte, size: [0.0071, 0.0056, 0.05] }, panel], {
    skyStrength: 0.1, sunStrength: 0.7, fog: { color: '#ffeecc', start: 0.1, end: 3, space: 'display' },
  }, { samples: 1, denoise: true, sunAngle: 2 });
  const image = scenes => traceExposure(scenes, 23, 17, graphics.rayTools);
  const combined = image(Array(8).fill(scene));
  assert.ok(combined.coverage.some(c => c > 0 && c < 1));
  assert.deepEqual(combined, image([{ ...scene, tracing: { ...scene.tracing, samples: 8 } }]));
});

test('variance guidance removes noise on flat surfaces without crossing an albedo or depth edge', async () => {
  const { denoise, guideBuffer, record } = await import('../src/path-filter.mjs');
  const { hash32 } = await import('../src/path-sampling.mjs');
  const width = 64, height = 48, count = width * height;
  for (const boundary of ['depth', 'paint', 'normal']) {
    const guides = guideBuffer(count, size => new Float32Array(size));
    const rgb = new Float32Array(count * 3);
    const coverage = new Float32Array(count).fill(1);
    const value = i => i % width < width / 2 ? 0.2 : 0.8;
    for (let i = 0; i < count; i++) {
      const right = i % width >= width / 2;
      const attrs = { depth: right && boundary === 'depth' ? 3 : 1,
        normal: right && boundary === 'normal' ? [1, 0, 0] : [0, 1, 0],
        albedo: right && boundary === 'paint' ? [0.2, 0.1, 0.08] : [0.6, 0.7, 0.9] };
      for (let s = 1; s <= 8; s++) {
        const light = value(i) + (hash32(i * 8 + s) / 2 ** 32 - 0.5) * 0.4;
        record(guides, i, attrs, light, s);
        for (let c = 0; c < 3; c++) rgb[i * 3 + c] += light / 8;
      }
    }
    const error = a => a.reduce((sum, v, index) => sum + Math.abs(v - value(Math.floor(index / 3))), 0) / a.length;
    const before = error(rgb);
    const cleaned = denoise(rgb, guides, coverage, width, height);
    assert.ok(error(cleaned) < before * 0.25, boundary);
    for (const column of [31, 32]) {
      let sum = 0;
      for (let i = column; i < count; i += width) sum += cleaned[i * 3];
      near(sum / height, value(column), 0.01);
    }
  }
});

test('a lens can average noisy mixtures of two depths while retaining a sharp in-focus material edge', async () => {
  const { denoise, guideBuffer, record } = await import('../src/path-filter.mjs');
  const { hash32 } = await import('../src/path-sampling.mjs');
  const width = 48, height = 24, count = width * height;
  const g = guideBuffer(count, size => new Float32Array(size), true);
  const rgb = new Float32Array(3 * count), coverage = new Float32Array(count).fill(1);
  for (let i = 0; i < count; i++) {
    const x = i % width;
    for (let k = 1; k <= 24; k++) {
      const mixed = x < 24;
      const leaf = mixed ? hash32(i * 24 + k) < 2 ** 31 : x < 36;
      const value = leaf ? 0.8 : 0.1;
      const sample = {
        depth: mixed ? (leaf ? 1.2 : 4) : 2, normal: mixed && leaf ? [1, 0, 0] : [0, 0, 1],
        albedo: [value, value, value],
      };
      record(g, i, sample, value, k);
      for (let c = 0; c < 3; c++) rgb[3 * i + c] += value / 24;
    }
  }
  const previous = denoise(rgb.slice(), { ...g, depthVariance: undefined, directionVariance: undefined }, coverage, width, height);
  const filtered = denoise(rgb.slice(), g, coverage, width, height);
  const error = pixels => pixels.reduce((sum, value, i) => sum + (i % (3 * width) < 3 * 20 ? (value - 0.45) ** 2 : 0), 0);
  assert.ok(error(filtered) < 0.35 * error(previous));
  for (let y = 0; y < height; y++) {
    assert.ok(filtered[(y * width + 35) * 3] > 0.798);
    assert.ok(filtered[(y * width + 36) * 3] < 0.102);
  }
});

test('a shading direction crossing the horizon keeps its tangent component without lighting the underside', t => {
  const render = (angle, toSun, eye = view.eye) => {
    const rad = angle * Math.PI / 180, normal = [0, Math.sin(rad), Math.cos(rad)];
    const part = { kind: 'solid', color: '#ffffff', center: [0, 0, 0], size: [2, 2, 0.001],
      polygons: [[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]], normals: [Array(4).fill(normal)] };
    return pixel(frame([part], { sunStrength: 1, toSun }, { samples: 1, bounces: 1 }, { view: { ...view, eye } }))[0];
  };
  const ramp = toSun => Array.from({ length: 41 }, (_, i) => render(89 + i / 20, toSun));
  const front = ramp([0, 0, 1]);
  const high = ramp([0, 0.96, 0.28]);
  const change = values => Math.max(...values.slice(1).map((value, i) => Math.abs(value - values[i])));
  // The eye can be reached before the geometric horizon, too.
  const angled = Array.from({ length: 41 }, (_, i) => render(36 + i / 20, [0, 0, 1], [0, -0.8, 0.6]));
  assert.ok(change(angled) <= 1 && angled.at(-1) < 235);
  t.diagnostic(JSON.stringify({ front: change(front), side: change(high), minSide: Math.min(...high), end: front.at(-1) }));
  assert.ok(change(front) <= 4 && change(high) <= 1);
  assert.ok(front.at(-1) <= 1 && high.every(value => value > 245));
  for (const angle of [89, 90, 91]) assert.equal(render(angle, [0, 0.96, -0.28]), 0);
});
