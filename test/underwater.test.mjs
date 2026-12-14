import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { graphics } from '../src/artifacts.mjs';
import { createGamePictureKey } from '../src/authored-player.mjs';
import { compile } from '../src/compiler.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, hash, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { createUnderwater } from '../src/underwater.mjs';

const chrome = process.env.RIFFGLASS_CHROME;
const width = 128, height = 72;
function sample(source, time = 0) {
  const { declarations } = compile('main.rg', () => source);
  const value = core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#world');
  return core.sampleScene(value, core.decimal(time));
}
function draw(scene, w = width, h = height) {
  const surface = graphics.raster(w, h);
  graphics.draw(surface, scene);
  return surface.pixels;
}

const wall = `const front = box(40m, 40m, 2m).paint("#ffffff")
const eye = orthographic(point3(0m, 0m, 11m), point3(0m, 0m, 0m), 8m)
const world = scene3d([object3d("wall", front, point3(0m, 0m, 0m))], eye)`;
const dark = '.lit(point3(0m, 3m, 4m), skyStrength = 0)';
const lit = wall + dark;

test('the water layer checks physical units, optical parameters and light setup', () => {
  assert.throws(() => sample(wall + '.underwater(6m)'), { code: 'RG308', message: /lit/ });
  assert.throws(() => sample(lit + '.underwater(1s)'), /Length/);
  for (const [args, reason] of [['60000m', /surface/], ['2m, 0m', /visibility/], ['2m, scatter = "blue"', /scatter/],
    ['2m, shafts = -1', /strength/], ['2m, caustics = 5', /strength/], ['2m, scale = 0.001m', /scale/], ['2m, speed = 19', /speed/]]) {
    assert.throws(() => sample(lit + '.underwater(' + args + ')'), { code: 'RG308', message: reason });
  }
  const scene = sample(lit + '.underwater(1m, speed = 0)', 7.3);
  assert.equal(scene.fieldTime, undefined);
  assert.deepEqual(scene.light.water, { surface: 1, visibility: 18, scatter: '#08677d', caustics: 1, shafts: 1, scale: 5, speed: 0 });
});

test('two Beer–Lambert segments include the slanted sun and camera on raster and traced rays', () => {
  const scene = sample(lit + '.underwater(6m, 10m, "#000000", 0, 0)');
  // Ten metres down from the interface along (0, .6, .8), ten to the eye.
  const expected = [2.4, 1, 0.75].map(k => Math.round(graphics.srgb(0.8 * Math.exp(-2 * k))));
  assert.deepEqual([...draw(scene, 1, 1).slice(0, 3)], expected);
  const tracing = { samples: 1, bounces: 0, seed: 8, denoise: false, clamp: 0 };
  assert.deepEqual([...draw({ ...scene, tracing }, 1, 1).slice(0, 3)], expected);
  assert.deepEqual(draw(sample(lit + '.underwater(-5m)')), draw(sample(lit)));
});

test('only submerged distance counts in either direction and grazing rays stay finite', () => {
  const layer = createUnderwater();
  const { light } = sample(lit + '.underwater(0m, 5m, "#000000", 0, 0)');
  const medium = layer.prepare(light, 0, graphics.linear, [0, 0, 0]);
  for (const [y, axis] of [[-2, 1], [8, -1], [-2, 0]]) {
    const actual = medium.sight([1, 1, 1], [0, y, 0], [0, axis, axis ? 0 : 1], 10);
    const length = axis === 0 ? 10 : 2;
    for (const [i, k] of [2.4, 1, 0.75].entries()) assert.ok(Math.abs(actual[i] - Math.exp(-k * length / 5)) < 1e-12);
  }
});


test('averaged light shafts agree with a dense independent midpoint integral', () => {
  const { light } = sample(lit + '.underwater(2m, 31m, "#ffffff", 0, 1, 4m)');
  const time = 0.73;
  const medium = createUnderwater().prepare(light, time, graphics.linear, [1, 1, 1]);
  function pulse(x, width) {
    const t = Math.min(1, Math.abs(x - Math.round(x)) / width);
    return (1 - t * t * (3 - 2 * t)) / width;
  }
  // Horizontal rays stay at constant depth and cross the shafts in both directions.
  for (const delta of [-100, -3.5, 8, 161]) {
    const travel = Math.abs(delta), at = [1.7, -1.25, 3.6];
    const actual = medium.sight([1, 1, 1], at, [Math.sign(delta), 0, 0], travel);
    const height = (2 - at[1]) / 0.6;
    const z = (at[2] + height * 0.8) / 4;
    const samples = 65536;
    let beams = 0;
    for (let i = 0; i < samples; i++) {
      const x = (at[0] + delta * (i + 0.5) / samples) / 4;
      beams += 0.47 * pulse(0.51 * x + 0.26 * z + 0.057 * time, 0.16)
        + 0.31 * pulse(0.84 * x - 0.61 * z + 0.28 - 0.036 * time, 0.094)
        + 0.22 * pulse(1.47 * x + 0.57 * z + 0.61 + 0.085 * time, 0.064);
    }
    const expected = 1 + 0.14 * beams / samples * Math.exp(-height / 31) / 1.42 ** 1.5 * (1 - Math.exp(-travel / 31));
    assert.ok(Math.abs(actual[1] - expected) < 1e-7);
  }
});

const layout = `const floor = object3d("sand", sheet(300m, 300m, 3, 3).paint("#e5c28a"), point3(0m, -3m, 0m))
const sun = point3(2m, 5m, -4m)
const angle = perspective(point3(-0.71m, 1.35m, 3.2m), point3(0m, -3m, -2m), 41deg)
const world = scene3d([floor], angle).lit(sun, sunStrength = 2.7)
    .underwater(5m, 17m, "#0a4566", 1.25, 0.83, 3m)
    .graded(0.87, "aces")
`;
const gameSource = layout + `record State(n: Int)
system step(s: State, keys: WorldInput) -> State { return State(s.n + 1) }
fn draw(s: State) -> Scene3D { return world }
game Pool { initial = State(0) step = step draw = draw tickRate = 12 }
export Pool to "pool.html"
input run = takeFile("takes/run.take")
video Playback { sequence [run.window(0s, 1s).interpolated()] }
export Playback to "playback.mp4" at 24fps
`;

test('animated water survives a game build, a recorded take, replay, clock subdivision and seeks', t => {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-water-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeProject(dir, 'stage');
  writeFileSync(join(dir, 'main.rg'), gameSource);
  writeFileSync(join(dir, 'moves.json'), '{"commands":[{"keys":[],"ticks":12}]}');
  const project = loadProject(dir);
  const game = build(project, project.target('Pool'));
  assert.match(readFileSync(join(dir, game.output), 'utf8'), /function createUnderwater/);
  const saved = capture(project, 'Pool', 'takes/run.take', undefined, 'moves.json');
  assert.equal(replay(project, 'Pool', saved.replay).ticks, 12);
  const loaded = loadProject(dir);
  const movie = core.timeline(loaded.plan(loaded.target('Playback')).value);
  const { value, evaluator } = project.game('Pool');
  const play = core.makeAuthoredGame(value, evaluator);
  const key = createGamePictureKey();
  const a = play.snapshot().scene, b = play.step({}).scene;
  assert.notEqual(key(a), key(b));
  assert.equal(hash(draw(b)), hash(draw(movie.sample(core.fraction(1n, 12n)))));
  const between = movie.sample(core.fraction(1n, 24n));
  assert.equal(between.fieldTime, 1 / 24);
  assert.equal(hash(draw(between)), hash(draw(sample(layout, 1 / 24))));
  assert.notEqual(hash(draw(between)), hash(draw(a)));
  assert.equal(hash(draw(a)), hash(draw(movie.sample(core.zero))));
  const data = JSON.parse(readFileSync(join(dir, saved.output)));
  for (const [key, bad] of [['speed', null], ['scatter', '#1'], ['visibility', '3'], ['shafts', 7], ['scale', -1], ['surface', 100000]]) {
    const copy = structuredClone(data);
    copy.samples[0][3].water[key] = bad;
    assert.throws(() => validateTake(copy, 'changed.take'), { code: 'RG305', message: /light/ });
  }
});

for (const backend of ['webgl', 'webgpu']) {
  test(backend + ' draws the same tilted bed, moving sunlight, shafts and air crossings as software',
    { skip: !chrome, timeout: 120000 }, async t => {
      const renderer = await openOfflineBrowser(width, height, chrome, { renderer: backend, antialias: false }).catch(error => {
        if (backend !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST ||
          !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
        t.skip('No WebGPU on this host.');
      });
      if (!renderer) return;
      t.after(() => renderer.close());
      const scenes = [
        sample(layout), sample(layout, 0.56), sample(lit), sample(lit + '.underwater(0m)', 1.3),
        sample(layout.replace('5m, 17m', '0m, 17m').replace('paint("#e5c28a")', 'paint("#e5c28a").material(0.2, 0.8).clearcoat(0.47)'), 2.9),
        sample(layout + '    .withFog("#456189", 2m, 32m).withBloom()\n', 3.7),
        sample(layout.replace('41deg)', '41deg).rolled(14deg)'), 2.3), sample(layout),
      ];
      const images = await renderer.render(scenes);
      assert.deepEqual(images[0], images.at(-1));
      assert.notDeepEqual(images[1], images[0]);
      for (const [i, bytes] of images.entries()) {
        const diff = pictureDifference(decodeStill(bytes, width).pixels, draw(scenes[i]));
        t.diagnostic(JSON.stringify({ i, ...diff }));
        assert.ok(diff.meanRGB < 0.35 && diff.p95MaxRGB <= 2, JSON.stringify(diff));
      }
    });
}

