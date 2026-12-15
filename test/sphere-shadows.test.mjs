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
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { stageForGlb } from '../src/scene-glb.mjs';
import { initializeProject } from '../src/templates.mjs';

const chrome = process.env.RIFFGLASS_CHROME;
const width = 128, height = 72;
const study = `const zero = point3(0m, 0m, 0m)
const eye = orthographic(point3(0m, 0m, 4m), zero, 1.82m)
const wall = box(24m, 21m, 0.05m).paint("#c8b7ad")
const pin = box(0.01m, 0.01m, 0.01m).paint("#020001")
const stage = scene3d([object3d("wall", wall, zero),
    object3d("left", pin, point3(-0.47m, -0.22m, 0.41m), roll = 23deg),
    object3d("right", pin, point3(0.63m, 0.26m, 0.28m))], eye)
    .lit(point3(0m, 0m, 1m), skyStrength = 0.34, sunStrength = 0)
const world = stage`;
const warm = '.withPanel(point3(0.65m, 0.48m, 1.4m), zero, 1.5m, 0.8m, "#ffcc99", 2.3, 22deg)';
const blue = '.withPanel(point3(-2.5m, 0m, 0.4m), zero, 3.7m, 1m, "#428cee", 1.65, 63deg)';
const both = '.withShadowSphere("left", 0.38m).withShadowSphere("right", 0.25m, 0.87)';
function sample(material, lights) {
  const source = study.replace('.paint("#c8b7ad")', '$&' + material) + lights;
  const { declarations } = compile('main.rg', () => source);
  const value = core.createEvaluator([...declarations]).evaluate('main.rg#world');
  return core.sampleScene(value, core.zero);
}

const near = (a, b, tol = 1e-10) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const { sphereShadows: shadows } = graphics;
const origin = [0, 0, 0], above = [0, 0, 1];
const place = (p, r, strength = 1) => [...p, r, strength, 0, 0, 0];

test('the disk projection of a sphere clips smoothly at the sky horizon', () => {
  for (const t of [0.01, 0.3, 0.5, 0.999, 1]) {
    const open = c => shadows.sky(place([Math.sqrt(1 - c * c), 0, c], t), origin, above);
    near(open(1), 1 - t * t);
    near(open(-1), 1);
    near(open(0), 1 - (Math.asin(t) - t * Math.sqrt(1 - t * t)) / Math.PI);
    for (const c of [0.1, 0.25, 0.7, t, 0.99]) {
      // Projected area signed across both hemispheres.
      near(open(-c) - open(c), t * t * c);
    }
  }
  near(shadows.sky(place(above, 0.5, 0.7), origin, above), 0.825);
  near(shadows.sky(place(origin, 1), origin, above), 1);
  near(shadows.sky(place([Math.sqrt(0.99), 0, -0.1], 1), origin, above), 0.55);
});

test('casters move and scale with their objects even outside the camera volume', () => {
  const proxy = { subject: 'pearl', radius: 0.25, strength: 0.75 };
  const caster = { id: 'pearl', position: [13, -47, 9], scale: 1.5, mesh: [{}, { noShadow: true }] };
  const uniforms = objects => Array.from(shadows.uniforms([proxy], objects));
  assert.deepEqual(uniforms([caster]), place(caster.position, 0.375, 0.75));
  for (const channel of [{ instance: { mesh: caster.mesh } }, { morph: { rest: caster.mesh } }, { actor: { rest: caster.mesh } },
    { actor: { pose: { geometry: caster.mesh } } }]) {
    const live = { ...caster, ...channel, get mesh() { assert.fail('baked animated geometry'); } };
    assert.deepEqual(uniforms([live]), uniforms([caster]));
  }
  const key = createGamePictureKey();
  const light = { spheres: [proxy] };
  const swap = (one, two) => key({ light, objects: [
    { ...caster, id: one }, { ...caster, id: two, position: origin },
  ] });
  assert.notEqual(swap('pearl', 'amber'), swap('amber', 'pearl'));
  assert.deepEqual(uniforms([]), Array(8).fill(0));
  assert.deepEqual(uniforms([{ ...caster, mesh: [{ noShadow: true }] }]), uniforms([]));
});

function panelVisibility(at, r, u, caster) {
  let light;
  graphics.panels.prepare([{ at, right: r, up: u, radiance: [1, 1, 1] }], null, (...args) => {
    light = shadows.panel(caster, ...args);
    return light;
  })([0, 0, 0], origin, above, [1, 0, 0], [1, 1, 1]);
  return light ?? 1;
}

// Integrate rays across the physical rectangle. Lambertian irradiance
// weights each sample by the receiver cosine, emitter cosine and inverse
// square distance. The plane distance cancels in the visible fraction.
function reference(at, r, u, [cx, cy, cz, radius]) {
  let all = 0, open = 0;
  const c = cx * cx + cy * cy + cz * cz - radius * radius;
  const n = 1536;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const a = (2 * i + 1) / n - 1, b = (2 * j + 1) / n - 1;
    const x = at[0] + r[0] * a + u[0] * b;
    const y = at[1] + r[1] * a + u[1] * b;
    const z = at[2] + r[2] * a + u[2] * b;
    if (z <= 0) continue;
    const d = x * x + y * y + z * z, projection = cx * x + cy * y + cz * z;
    const w = z / (d * d);
    all += w;
    const disc = projection * projection - c * d;
    if (projection < 0 || disc < 0 || projection - Math.sqrt(disc) > d) open += w;
  }
  return all ? open / all : 1;
}

test('clipping against the light and horizon matches independent segment tests', () => {
  const square = [[0, 0, 2], [1, 0, 0], [0, 1, 0]];
  const strip = [[0.45, -0.18, 1.6], [0.75, 1.5, 0], [-0.04, 0.02, 0]];
  const tilted = [[1.2, 0.4, 0.3], [0.4, 0, -1.2], [0, 0.53, 0]];
  const grazing = [[1.3, -0.14, 0.46], [0, 1, 0], [-0.2, 0, 0.87]];
  for (const args of [
    [...square, place([0, 0, 1], 0.14)], [...square, place([0.28, -0.44, 1], 0.41)],
    [...square, place([0.6, 0.6, 1], 0.4)], [...square, place([0, 0, 1], 0.54)],
    [...strip, place([0.07, -0.224, 0.61], 0.138)], [...strip, place([-0.1, 0.2, 0.53], 0.396)],
    [...tilted, place([0.44, 0.128, 0.135], 0.132)], [...grazing, place([0.24, 0.15, -0.07], 0.156)],
    [...grazing, place([0.55, 0.2, 0.22], 0.338)],
  ]) near(panelVisibility(...args), reference(...args), 0.0005);
  near(panelVisibility(...square, place([0, 0, 1], 0.8)), 0);
  near(panelVisibility(...square, place([0, 0, 1], 0.8, 0.4)), 0.6);
  near(panelVisibility(...square, place([0, 0, 3], 0.3)), 1);
  near(panelVisibility(...square, place([0, 0, -3], 0.3)), 1);
});

function shot(revise = '', source = study + both) {
  const film = source + `\nvideo Study { sequence [sceneShot(world, 1s)${revise}] }`;
  const { declarations } = compile('main.rg', () => film);
  return core.timeline(core.createEvaluator([...declarations]).evaluate('main.rg#Study')).sample(core.zero);
}

test('shot lighting overrides one caster by id and obeys selection and combined limits', () => {
  const edit = '.shot("take").trim(0s, 500ms).withShadowSphere("left", 0.05m, 0.2)';
  const scene = shot(edit + '.withoutObjects(["right"])');
  assert.deepEqual(scene.light.spheres, [
    { subject: 'right', radius: 0.25, strength: 0.87 }, { subject: 'left', radius: 0.05, strength: 0.2 },
  ]);
  const balls = shadows.uniforms(scene.light.spheres, scene.objects);
  assert.equal(balls[3], 0);
  near(balls[11], 0.05, 1e-7);
  for (const args of ['"left", 0m', '"left", 0.0009m', '"left", 1001m', '"left", 1m, -1',
    '"left", 1m, 1.1', '"1invalid", 0.05m', '"missing", 0.1m']) {
    assert.throws(() => shot(`.withShadowSphere(${args})`), { code: 'RG308' });
  }
  const keys = Array.from({ length: 9 }, (_, i) => 'lamp' + i);
  const extra = keys.map(key => `object3d("${key}", pin, zero), `).join('');
  const many = study.replace('object3d("wall"', extra + '$&') +
    keys.slice(0, 8).map(key => `.withShadowSphere("${key}", 0.01m)`).join('');
  assert.equal(shot('.withShadowSphere("lamp0", 0.2m)', many).light.spheres.length, 8);
  assert.throws(() => shot('.withShadowSphere("lamp8", 0.2m)', many), /together can use eight/);
  assert.throws(() => shot('', many + '.withShadowSphere("lamp8", 0.2m)'), /at most eight/);
});

test('the offline game stores the original setup and the film can change it', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-sphere-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const play = study + both + `
record State(n: Int)
system step(s: State, keys: WorldInput) -> State { return State(s.n + 1) }
fn draw(s: State) -> Scene3D { return world }
game Light { initial = State(0) step = step draw = draw tickRate = 12 }
export Light to "light.html"
`;
  const movie = `
input run = takeFile("takes/run.take")
video Replay { sequence [run.window(0s, 1s).withShadowSphere("left", 0.15m, 0)] }
export Replay to "replay.mp4" at 24fps
`;
  const main = join(root, 'main.rg');
  writeFileSync(main, play + movie);
  writeFileSync(join(root, 'moves.json'), '{"commands":[{"keys":[],"ticks":12}]}');
  const game = loadProject(root);
  const html = p => readFileSync(join(root, build(p, p.target('Light')).output), 'utf8');
  const page = html(game);
  assert.match(page, /function createSphereShadows/);
  assert.doesNotMatch(page, /function createPanels/);
  const saved = capture(game, 'Light', 'takes/run.take', undefined, 'moves.json');
  assert.equal(replay(game, 'Light', saved.replay).ticks, 12);
  const project = loadProject(root);
  const scene = core.timeline(project.plan(project.target('Replay')).value).sample(core.zero);
  const data = JSON.parse(readFileSync(join(root, saved.output)));
  const [left, right] = data.samples[0][3].spheres;
  assert.equal(left.strength, 1);
  assert.deepEqual(scene.light.spheres, [right, { subject: 'left', radius: 0.15, strength: 0 }]);
  assert.ok(stageForGlb(scene, width, height).description.omitted.includes('shadow settings'));
  for (const wrong of [false, [], [null], [left, left], ...[
    { strength: '1' }, { strength: 2 }, { radius: 0 }, { subject: 'absent' }, { ignored: 1 },
  ].map(patch => [{ ...left, ...patch }])]) {
    const bad = structuredClone(data);
    bad.samples[0][3].spheres = wrong;
    assert.throws(() => validateTake(bad, 'changed.take'), { code: 'RG305', message: /light/ });
  }
  writeFileSync(main, play + movie.replace('left', 'missing'));
  const invalid = loadProject(root);
  assert.throws(() => invalid.plan(invalid.target('Replay')), { code: 'RG305', message: /missing/ });
  writeFileSync(main, play.replace(both, ''));
  assert.doesNotMatch(html(loadProject(root)), /function createSphereShadows/);
});

test('traced shadows still use the actual mesh once, regardless of proxy size', () => {
  function trace(lights) {
    const scene = sample('', warm + lights);
    scene.tracing = { samples: 16, seed: 91, bounces: 1, denoise: false, clamp: 0 };
    const target = graphics.raster(8, 4);
    graphics.draw(target, scene);
    return target.pixels;
  }
  assert.deepEqual(trace(''), trace(both));
});

for (const backend of ['webgl', 'webgpu']) {
  test(backend + ' follows both moving sphere proxies across the horizon and strip lights',
    { skip: !chrome, timeout: 180000 }, async t => {
      const renderer = await openOfflineBrowser(width, height, chrome, { renderer: backend, antialias: false }).catch(error => {
        if (backend !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST ||
          !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
        t.skip('No WebGPU on this host.');
      });
      if (!renderer) return;
      t.after(() => renderer.close());
      const moved = sample('', warm + both);
      moved.objects.find(o => o.id === 'left').position = [0.12, -0.47, 0.57];
      const scenes = [
        sample('', ''), sample('', both), sample('', '.withShadowSphere("left", 0.38m)'),
        sample('.material(0, 0.25)', both),
        sample('.material(0.15, 0.8).clearcoat(0.7, 0.32)', blue + warm + both),
        sample('.material(1, 0.045)', warm + blue + both), sample('', warm + both), moved,
        ...[0, 45, 127, 214, 300].map(angle => sample('.material(0.54, 0.35)',
          blue.replace('63deg', angle + 'deg') + both)),
        sample('', both), sample('', ''),
      ];
      const images = await renderer.render(scenes);
      assert.notDeepEqual(images[6], images[7]);
      assert.deepEqual(images[0], images.at(-1));
      assert.deepEqual(images[1], images.at(-2));
      for (const [i, bytes] of images.entries()) {
        const target = graphics.raster(width, height);
        graphics.draw(target, scenes[i]);
        if (i > 0 && i + 1 < images.length) assert.notDeepEqual(bytes, images[0]);
        const diff = pictureDifference(decodeStill(bytes, width).pixels, target.pixels);
        t.diagnostic(JSON.stringify({ i, ...diff }));
        assert.ok(diff.meanRGB < 0.35 && diff.p95MaxRGB <= 2, JSON.stringify(diff));
      }
    });
}
