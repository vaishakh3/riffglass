import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { createMist } from '../src/mist.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { pathConcurrency, traceExposure } from '../src/path-workers.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { stageForGlb } from '../src/scene-glb.mjs';
import { shutterPose } from '../src/render-quality.mjs';
import { initializeProject } from '../src/templates.mjs';

const chrome = process.env.RIFFGLASS_CHROME;
const mist = createMist();

test('mist thickness and its inverse agree across the full layer, the fade and clear air', t => {
  let largest = 0, rays = 0;
  for (const y of [-5, 0, 0.5, 2, 3, 10]) for (const rise of [-1, -0.4, -1e-10, 0, 1e-9, 0.24, 1]) {
    for (const fade of [0, 2]) for (const end of [0.7, 4, 23]) {
      const path = mist.column(y, rise, end, 0, fade);
      let reference = 0;
      const steps = 4096;
      for (let i = 0; i < steps; i++) {
        const h = y + rise * end * (i + 0.5) / steps;
        reference += fade ? Math.min(1, Math.max(0, 1 - h / fade)) : 1;
      }
      const error = Math.abs(reference * end / steps - path.total);
      assert.ok(error < 3e-6, JSON.stringify({ y, rise, fade, end, path, error }));
      if (!path.total) continue;
      for (let i = 0; i < 64; i++) {
        const mass = path.total * (i + 0.5) / 64;
        const s = mist.locate(path, mass);
        assert.ok(s > 0 && s < end);
        const diff = Math.abs(mist.column(y, rise, s, 0, fade).total - mass);
        largest = Math.max(largest, diff);
        assert.ok(diff < 1e-11, JSON.stringify({ y, rise, end, path, mass, s, diff }));
      }
      rays++;
    }
  }
  t.diagnostic(`${rays} rays through mist, maximum inverse error ${largest}m`);
});

test('forward and backward scattering have the same total energy as isotropic scattering', () => {
  assert.equal(mist.phase(0, 0), 0.25);
  assert.ok(mist.phase(1, 0.8) > mist.phase(0, 0.8));
  for (const g of [-0.9, -0.4, 0, 0.35, 0.9]) {
    let integral = 0;
    const n = 65536;
    for (let i = 0; i < n; i++) integral += mist.phase((i + 0.5) * 2 / n - 1, g);
    assert.ok(Math.abs(integral * 4 / n - 1) < 2e-6);
  }
});

function shot(source, id = 'world') {
  const { declarations } = compile('test.rg', () => source);
  return core.createEvaluator([...declarations]).evaluate('test.rg#' + id);
}
function sample(source, id) {
  return core.sampleScene(shot(source, id), core.fraction(0n));
}
function draw(scene, width = 1, height = 1) {
  const frame = graphics.raster(width, height);
  graphics.draw(frame, scene);
  return frame.pixels;
}
const wall = `const origin = point3(0m, 0m, 0m)
const eye = orthographic(point3(0m, 0m, 11m), origin, 4m)
const world = scene3d([object3d("wall", box(10m, 10m, 2m).paint("#ffffff"), origin)], eye, "#000000")`;
const sun = wall + '.lit(point3(0m, 0m, 1m), skyStrength = 0)';
const tracing = { samples: 1, bounces: 0, seed: 8, denoise: false, clamp: 0 };

test('mist needs a lit scene, physical lengths, a bounded phase and a fixed step budget', () => {
  assert.throws(() => sample(wall + '.withMist(5m)'), /lit/);
  assert.throws(() => sample(sun + '.withMist(1s)'), /Length/);
  for (const [args, reason] of [['0m', /distance/], ['50001m', /distance/], ['5m, "teal"', /tint/],
    ['5m, anisotropy = 1', /anisotropy/], ['5m, anisotropy = -1', /anisotropy/],
    ['5m, steps = 0', /steps/], ['5m, steps = 65', /steps/], ['5m, level = -50001m', /level/],
    ['5m, fade = 0.001m', /fade/], ['5m, fade = -1m', /fade/]]) {
    assert.throws(() => sample(sun + `.withMist(${args})`), { code: 'RG308', message: reason });
  }
  const clip = shot(sun + `
const edit = sceneShot(world, 1s).withMist(2m, "#80ffff", -0.2, 7, -1m, 3m)`, 'edit');
  assert.equal(clip.scene.light.mist, undefined);
  assert.deepEqual(core.timeline([clip]).sample(core.fraction(0n)).light.mist,
    { distance: 2, tint: '#80ffff', anisotropy: -0.2, steps: 7, level: -1, fade: 3 });
});

test('raster and traced primary segments match Beer–Lambert and the integral of constant sunlight', () => {
  for (const steps of [1, 7, 64]) for (const tint of ['#000000', '#ffffff']) {
    const scene = sample(sun + `.withMist(10m, "${tint}", 0, ${steps})`);
    // Ten metres of unit density, unit white Lambertian response and
    // isotropic scattering of irradiance pi gives a source term of 1/4.
    const expected = Math.round(graphics.srgb(Math.exp(-1) + (1 - Math.exp(-1)) * (tint === '#ffffff' ? 0.25 : 0)));
    for (const frame of [scene, { ...scene, tracing }]) {
      assert.deepEqual([...draw(frame)], [expected, expected, expected, 255]);
    }
  }
});

test('orthographic rays include the camera offset and clear the top of the bank', () => {
  const scene = sample(sun + '.withMist(10m, "#000000", level = -1m, fade = 2m)');
  // Pixel centers lie at heights 1.6, 0.8, 0, -0.8, -1.6.
  const expected = [0, 0.1, 0.5, 0.9, 1].map(x => Math.round(graphics.srgb(Math.exp(-x))));
  for (const frame of [scene, { ...scene, tracing }]) {
    assert.deepEqual([...draw(frame, 1, 5)].filter((_, i) => i % 4 === 0), expected);
  }
});

const width = 96, height = 54;
const room = `const center = point3(0m, 0m, 0m)
const shade = object3d("roof", box(1.8m, 0.1m, 5m).paint("#612a24"), point3(0.3m, 2m, -1.5m))
const bed = object3d("floor", sheet(48m, 48m, 3, 3).paint("#817673"), point3(0m, -2m, -3m))
const lens = perspective(point3(0.16m, 0.75m, 4.1m), point3(0m, 0m, -1.5m), 50deg)
const world = scene3d([bed, shade], lens, "#638094")
    .lit(point3(0.5m, 1m, -0.45m), "#ffdfbe", 2.1, "#8be6ff", 0.2).withGround("#907164")
    .graded(0.73, "aces")`;
const air = '.withMist(6m, "#fcefd9", 0.58, 13, -1.1m, 3.6m)';
const sunlit = room + air + '.withShadows(0.91).withShadowMaps(256, 1)';
const spot = '.withSpot(point3(-0.4m, 3.5m, -2.5m), center, "#d15141", 12, 12m, 24deg, 0.16, 0.75)';
const lamp = '.withLamp(point3(0.4m, 1.8m, -1.6m), "#6299fa", 1.8, 8m, 0.6)';

const gameSource = room + air + `
record State(n: Int)
system step(s: State, keys: WorldInput) -> State { return State(s.n + 1) }
fn draw(s: State) -> Scene3D { return world }
game House { initial = State(0) step = step draw = draw tickRate = 12 }
export House to "house.html"
input run = takeFile("takes/run.take")
video Playback { sequence [run.window(0s, 1s).interpolated()] }
export Playback to "playback.mp4" at 24fps
`;

test('mist survives a game build, a take and a replay and appears in the GLB omission report', t => {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-mist-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeProject(dir, 'stage');
  writeFileSync(join(dir, 'main.rg'), gameSource);
  writeFileSync(join(dir, 'moves.json'), '{"commands":[{"keys":[],"ticks":12}]}');
  const project = loadProject(dir);
  const game = build(project, project.target('House'));
  assert.match(readFileSync(join(dir, game.output), 'utf8'), /function createMist/);
  const saved = capture(project, 'House', 'takes/run.take', undefined, 'moves.json');
  assert.equal(replay(project, 'House', saved.replay).ticks, 12);
  const loaded = loadProject(dir);
  const movie = core.timeline(loaded.plan(loaded.target('Playback')).value);
  const between = movie.sample(core.fraction(1n, 24n));
  assert.deepEqual(between.light.mist, sample(room + air).light.mist);
  assert.deepEqual(draw(between, width, height), draw(sample(room + air), width, height));
  assert.ok(stageForGlb(between, width, height).description.omitted.includes('volumetric mist'));
  const data = JSON.parse(readFileSync(join(dir, saved.output)));
  for (const [key, bad] of [['distance', 0], ['tint', '#1'], ['anisotropy', '0'], ['steps', 7.5], ['fade', -1], ['level', 50001], ['extra', 0]]) {
    const copy = structuredClone(data);
    copy.samples[0][3].mist[key] = bad;
    assert.throws(() => validateTake(copy, 'changed.take'), { code: 'RG305', message: /light/ });
  }
});

test('shutter slots and lens samples visit distinct mist strata, then restart at the next output frame', () => {
  const flat = sample(sunlit), lens = { aperture: 0.018, focus: 6, samples: 7 };
  for (const t of [1, 3, 4, 8]) for (const pupil of [undefined, lens, { ...lens, joint: true }]) {
    const scene = pupil ? { ...flat, view: { ...flat.view, lens: pupil } } : flat;
    const count = pupil ? pupil.joint ? t * Math.ceil(pupil.samples / t) : t * pupil.samples : t;
    const phases = frame => Array.from({ length: t }, (_, slot) => {
      const { view } = shutterPose(scene, frame * t + slot, t);
      return graphics.apertureViews(view, false, scene.light.mist).map(pose => pose.mistSample ?? 0);
    }).flat();
    const order = phases(0);
    assert.deepEqual(order, Array.from({ length: count }, (_, i) => i));
    assert.deepEqual(order, phases(87));
    assert.equal(new Set(order.map(i => mist.jitter(3, 7, i))).size, count);
    assert.equal(scene.view.mistSample, undefined);
    const traced = { ...scene, tracing };
    assert.strictEqual(shutterPose(traced, 2, t), traced);
  }
});

test('stratified air samples follow moving slat shadows without stationary rings', t => {
  // Integrate the same moving slats independently at 1,024 equal
  // intervals of transmission. 4 x 4 box means measure broad bands
  // separately from fine sample noise, including a moving camera.
  const w = 96, h = 48, samples = 1024, distance = 9.3;
  const light = sample(sun + '.withShadows().withMist(9.3m, "#ffffff", 0, 16)').light;
  const scatter = mist.prepare(light, graphics.linear, [4, 4, 4], []);
  let midpoint = 0, shifted = 0, pixels = 0, blocks = 0, absolute = 0, integrated = 0;
  const out = [0, 0, 0];
  const mask = (x, y) => {
    const h = 4.6 - y;
    const u = x + h * 0.725;
    return +(h > 0 && u - Math.floor(u) > 0.72);
  };
  const visible = at => mask(at[0], at[1]);
  for (const move of [0.25, 0.34, 0.43, 0.52]) {
    const origin = [move, 1.22, 5];
    for (let by = 0; by < h; by += 4) for (let bx = 0; bx < w; bx += 4) {
      let error = 0, bands = 0;
      for (let y = by; y < by + 4; y++) for (let x = bx; x < bx + 4; x++) {
        const u = (x + 0.5 - w / 2) / 120, v = (h / 2 - y - 0.5) / 120 + 0.1;
        const f = 1 / Math.hypot(u, v, 1), ray = [u * f, v * f, -f];
        const reach = v < 0 ? Math.min(75, -origin[1] / ray[1]) : 75;
        const loss = 1 - Math.exp(-reach / distance);
        let sum = 0;
        for (let j = 0; j < samples; j++) {
          // The midpoint reference has no dependency on column() or locate().
          const at = -distance * Math.log(1 - loss * (j + 0.5) / samples);
          sum += mask(move + at * ray[0], origin[1] + at * ray[1]);
        }
        const expected = loss * sum / samples;
        out.fill(0);
        scatter(out, origin, ray, reach, undefined, visible);
        bands += out[0] - expected;
        out.fill(0);
        scatter(out, origin, ray, reach, undefined, visible, x, y);
        assert.ok(out[0] >= 0 && out[0] <= 1);
        error += out[0] - expected;
        absolute += Math.abs(out[0] - expected);
        let exposed = out[0];
        for (let k = 1; k < 8; k++) {
          out.fill(0);
          scatter(out, origin, ray, reach, undefined, visible, x, y, k);
          exposed += out[0];
        }
        integrated += Math.abs(exposed / 8 - expected);
        pixels++;
      }
      blocks++;
      midpoint += Math.abs(bands) / 16;
      shifted += Math.abs(error) / 16;
    }
  }
  t.diagnostic(JSON.stringify({ pixels, blocks, perPixel: absolute / pixels, exposed: integrated / pixels, midpoint: midpoint / blocks, shifted: shifted / blocks }));
  assert.ok(absolute / pixels < 0.05);
  assert.ok(integrated < absolute / 2);
  assert.ok(shifted < midpoint * 0.5);
});

function dome(shown = true) {
  const scene = sample(room + air);
  // Slant the camera up through the top of the layer so some rays see
  // the unattenuated panorama. Keep the sun, sky gain and grade distinct.
  scene.view = { ...scene.view, target: [0, 2.15, -0.7], shift: [0.025, -0.04] };
  const rgbe = Buffer.from(Array.from({ length: 128 }, (_, i) =>
    [i % 16 * 7 + 120, 80 + (i >> 4) * 14, 120, 130]).flat()).toString('base64');
  const texture = { width: 16, height: 8, rgbe };
  const image = { texture, strength: 0.68, ...(shown && { shown: true, shownAt: 0.39, blur: 0.2 }) };
  scene.light = { ...scene.light, image };
  return scene;
}

test('a misty sky has the same rays across shutter slots, tiles and denoising workers', t => {
  const scene = { ...sample(sunlit + spot), tracing: { ...tracing, samples: 12, denoise: true } };
  const asked = process.env.RIFFGLASS_RENDER_WORKERS;
  t.after(() => {
    if (asked === undefined) delete process.env.RIFFGLASS_RENDER_WORKERS;
    else process.env.RIFFGLASS_RENDER_WORKERS = asked;
  });
  const split = { ...scene, tracing: { ...scene.tracing, samples: 3 } };
  const full = () => traceExposure([scene], 128, 72, graphics.rayTools);
  process.env.RIFFGLASS_RENDER_WORKERS = '1';
  const result = full();
  assert.ok(result.coverage.every(x => x === 1));
  assert.ok(result.rgb.every(Number.isFinite));
  assert.deepEqual(result, traceExposure(Array(4).fill(split), 128, 72, graphics.rayTools));
  process.env.RIFFGLASS_RENDER_WORKERS = '2';
  assert.equal(pathConcurrency(scene, 128 * 72), 2);
  assert.deepEqual(full(), result);
});

for (const backend of ['webgl', 'webgpu']) {
  test(backend + ' integrates a new mist phase per shutter and pupil sample and replays a still exactly',
    { skip: !chrome, timeout: 120000 }, async t => {
      const temporal = 3;
      const browser = await openOfflineBrowser(width, height, chrome, { renderer: backend, antialias: false, temporal }).catch(error => {
        if (backend !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST ||
          !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
        t.skip('No WebGPU on this host.');
      });
      if (!browser) return;
      t.after(() => browser.close());
      const still = sample(sunlit.replace('0.58, 13', '0.58, 1'));
      const lens = (samples, joint) => ({ ...still, view: { ...still.view,
        lens: { aperture: 0.04, samples, focus: 5, raw: true, joint, blades: 5 } } });
      const shots = [still, lens(3, false), lens(7, true), still];
      const render = scenes => browser.render(scenes.flatMap(scene => Array(temporal).fill(scene)));
      const photos = await render(shots);
      assert.equal(photos.length, shots.length);
      assert.deepEqual(photos[0], photos.at(-1));
      assert.deepEqual(photos[2], (await render([shots[2]]))[0]);
      for (let i = 0; i < 3; i++) {
        const exposure = graphics.exposure(width, height);
        for (let k = 0; k < temporal; k++) {
          exposure.add(draw(shutterPose(shots[i], k, temporal), width, height));
        }
        const pixels = decodeStill(photos[i], width).pixels;
        const delta = pictureDifference(pixels, exposure.resolve());
        const fixed = pictureDifference(pixels, draw(still, width, height));
        t.diagnostic(JSON.stringify({ i, delta, fixed: fixed.meanRGB }));
        assert.ok(delta.meanRGB < 0.6 && delta.p95MaxRGB <= 2, JSON.stringify(delta));
        assert.ok(fixed.meanRGB > delta.meanRGB + 1);
      }
    });

  test(backend + ' integrates lit air up to opaque hits and all the way to the horizon',
    { skip: !chrome, timeout: 120000 }, async t => {
      const renderer = await openOfflineBrowser(width, height, chrome, { renderer: backend, antialias: false }).catch(error => {
        if (backend !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST ||
          !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
        t.skip('No WebGPU on this host.');
      });
      if (!renderer) return;
      t.after(() => renderer.close());
      const scenes = [
        sample(room + air), sample(sun + air), sample(sunlit), sample(sunlit + spot),
        sample(sunlit + lamp), sample(room + air + spot + lamp + '.withBloom(0.2, 0.43)'),
        sample(room + air + '.withPanel(point3(0m, 2m, 0m), center, 3m, 1.5m)'),
        sample(room + air + '.underwater(-1.5m)'),
        sample(sunlit.replace('paint("#612a24")', 'paint("#612a24").opacity(0.32)') + spot),
        sample(sunlit.replace('256, 1', '1024, 2')),
        sample(room + air + '.withFog("#334766", 1m, 16m).withBloom(0.5, 0.16)'),
        dome(), dome(false), sample(room), sample(room + air)
      ];
      const images = await renderer.render(scenes);
      assert.deepEqual(images[0], images.at(-1));
      assert.notDeepEqual(images.at(-2), images[0]);
      for (const [i, bytes] of images.entries()) {
        const diff = pictureDifference(decodeStill(bytes, width).pixels, draw(scenes[i], width, height));
        t.diagnostic(JSON.stringify({ i, ...diff }));
        assert.ok(diff.meanRGB < 0.6 && diff.p95MaxRGB <= 2, JSON.stringify(diff));
      }
    });
}
