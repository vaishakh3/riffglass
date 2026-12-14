import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { graphics } from '../src/artifacts.mjs';
import { capture } from '../src/jobs.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const world = `
const zero = point3(0m, 0m, 0m)
const eye = point3(0m, 0m, 6m)
const camera = perspective(eye, zero)
const tilted = camera.rolled(90deg)
const lantern = object3d("lantern", box(1m, 1m, 1m), zero)
    .motion([poseKey(0s, zero), poseKey(1s, point3(2m, 0m, 0m))])
const setup = scene3d([lantern], camera)
const lit = setup.lit(point3(0m, 2m, 3m)).withLamp(eye, "#ed0083", 3, 10m)
const shot = sceneShot(lit, 1s)
`;
function film(expression) {
  const { declarations } = compile('main.rg', () => world + `
video Edit { sequence [${expression}] }
`);
  return core.timeline(core.createEvaluator([...declarations]).evaluate('main.rg#Edit'));
}
const close = (a, b) => assert.ok(Math.hypot(...a.map((v, i) => v - b[i])) < 1e-8, a + ' vs ' + b);

test('camera-mounted lamps and aim-relative spots follow the final tracked, rolled view', () => {
  const movie = film(`shot.withLamp(point3(2m, 3m, -2m), space = "camera")
    .withSpot(point3(1m, 2m, 3m), point3(1m, 2m, 1m), space = "target")
    .withLamp(point3(1m, 2m, 3m))
    .travelingWith("lantern").withView(tilted).withLens(0.1m)
    .withGround("#d1d2d3").withBloom(0.2, 1.4).graded(1.5, "neutral"), shot`);
  for (const t of [0.5, 0.3, 0.8, 0, 0.5]) {
    const { view, light } = movie.sample(core.decimal(t));
    close(view.eye, [t * 2, 0, 6]);
    close(light.lamps[0].at, [0, 0, 6]);
    close(light.lamps[1].at, [2 * t - 3, 2, 4]);
    close(light.lamps[2].at, [2 * t - 2, 1, 3]);
    close(light.lamps[2].toward, [0, 0, -1]);
    close(light.lamps[3].at, [1, 2, 3]);
    assert.equal(light.lamps[2].space, undefined);
    assert.equal(light.exposure, 1.5);
    assert.equal(light.ground, '#d1d2d3');
    assert.equal(light.tone, 'neutral');
    assert.deepEqual(light.bloom, { strength: 0.2, threshold: 1.4 });
  }
  const other = movie.sample(core.decimal(1.5));
  assert.equal(other.light.lamps.length, 1);
  assert.equal(other.light.tone, undefined);
  assert.equal(other.light.bloom, undefined);
});

test('a camera light tracks the optical axis at either roll and a mixed eye and aim', () => {
  const movie = film(`shot.withViews([viewKey(0s, camera), viewKey(1s, perspective(point3(4m, 3m, -3m), zero).rolled(-35deg))])
    .aimedAt("lantern", 0.21m, 60ms)
    .withSpot(zero, point3(0m, 0m, -1m), space = "camera")
    .withLamp(point3(-1m, 2m, 3m), space = "target")`);
  for (const n of [3, 7, 9, 0, 7]) {
    const { view, light } = movie.sample(core.fraction(BigInt(n), 10n), { animated: true });
    const { right, up, forward } = graphics.cameraBasis(view);
    close(light.lamps[1].at, view.eye);
    close(light.lamps[1].toward, forward);
    close(light.lamps[2].at, view.target.map((v, i) => v - right[i] + 2 * up[i] - 3 * forward[i]));
  }
});

test('the water clock, fog, exposure and shadow strength of adjacent edits are independent', () => {
  const movie = film(`shot.underwater(8m).withShadows(0.42).withShadowMaps(512).withFog("#afedff", 1m, 8m),
    shot.withHaze("#ffefd2", 0.07).graded(0.6).pathTraced(2), shot`);
  const a = movie.sample(core.decimal(0.4)), b = movie.sample(core.decimal(1.4));
  const c = movie.sample(core.decimal(2.4));
  assert.equal(a.light.shadowMaps.size, 512);
  assert.equal(a.light.shadows, 0.42);
  assert.equal(a.fieldTime, 0.4);
  assert.equal(a.light.fog.end, 8);
  assert.equal(b.fieldTime, undefined);
  assert.equal(b.light.shadows, undefined);
  assert.equal(b.light.fog.density, 0.07);
  assert.equal(b.tracing.samples, 2);
  assert.equal(c.light.fog, undefined);
  assert.equal(c.light.exposure, undefined);
});

test('the combined original and shot lighting budgets apply at the sampled tick', () => {
  assert.throws(() => film('sceneShot(setup, 1s).graded(1)'), { code: 'RG308', message: /lit/ });
  assert.throws(() => film('shot.withLamp(eye, space = "bad")'), { code: 'RG308', message: /space/ });
  assert.throws(() => film('card("a", "b", 1s).withLamp(eye)'), { code: 'RG305', message: /lighting/ });
  assert.throws(() => film('shot' + '.withLamp(eye)'.repeat(8)).sample(core.zero), { code: 'RG308', message: /together/ });
  const shadows = 'lit.withLamp(eye, shadows = 0.3).withLamp(eye, shadows = 1)';
  assert.throws(() => film(`sceneShot(${shadows}, 1s).withLamp(eye, shadows = 1)`).sample(core.zero),
    { code: 'RG308', message: /together/ });
});

test('relighting a stage clip keeps its original lamps and the baked take bytes', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-light-take-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), world + `
record State(t: Int)
system step(s: State, input: WorldInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> Scene3D {
    return lit.withLamp(point3(1m * s.t, 2m, 0m))
}
game Light { initial = State(0) step = step draw = draw tickRate = 10 }
export Light to "light.html"
input run = takeFile("takes/light.take")
video Cut {
    let source = run.window(0s, 400ms).interpolated()
    sequence [source.graded(1.2).withLamp(zero, space = "camera").withView(tilted).travelingWith("lantern"), source]
}
export Cut to "cut.mp4" at 30fps
`);
  writeFileSync(join(root, 'test.json'), JSON.stringify({ commands: [{ ticks: 4, keys: [] }] }));
  const info = capture(loadProject(root), 'Light', 'takes/light.take', undefined, 'test.json');
  const loaded = loadProject(root);
  const movie = core.timeline(loaded.plan(loaded.target('Cut')).value);
  const scene = movie.sample(core.decimal(0.2));
  close(scene.light.lamps[1].at, [2, 2, 0]);
  close(scene.light.lamps[2].at, scene.view.eye);
  assert.equal(scene.light.exposure, 1.2);
  assert.equal(movie.sample(core.decimal(0.6)).light.lamps.length, 2);
  assert.equal(hash(readFileSync(join(root, info.output))), info.content);
});
