import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { graphics } from '../src/artifacts.mjs';
import { capture } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const yard = `
const origin = point3(0m, 0m, 0m)
const camera = perspective(point3(0m, 2m, 3m), origin)
const slab = box(96m, 0.1m, 96m)
const cast = box(0.6m, 1m, 0.6m)
const base = scene3d([
    object3d("ground", slab, origin),
    object3d("block", cast, point3(0m, 0.55m, 0m))
], camera)
const field = base.lit(point3(-1m, 2m, -1m)).withShadows(0.8)
`;

function evaluate(expression) {
  const { declarations } = compile('main.rg', () => yard + 'const expression = ' + expression);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#expression');
}

test('sun map budgets limit coverage levels and resolution independently of light strength', () => {
  const frame = expression => graphics.shadowFrame(core.sampleScene(evaluate(expression), core.zero));
  const entire = frame('field');
  assert.equal(entire.size, 2048);
  assert.ok(entire.focus && entire.around);
  for (const size of [256, 512, 1024, 2048]) for (const levels of [1, 2, 3]) {
    const reduced = frame(`field.withShadowMaps(${size}, levels = ${levels})`);
    assert.equal(reduced.size, size);
    assert.equal(Boolean(reduced.focus), levels >= 2);
    assert.equal(Boolean(reduced.around), levels >= 3);
    assert.deepEqual(reduced.center, entire.center);
    assert.equal(reduced.deep, entire.deep);
  }
  assert.throws(() => evaluate('base.withShadowMaps()'), { code: 'RG308', message: /lit/ });
  for (const args of ['0', '513', '4096', '256, 0', 'levels = 4']) {
    assert.throws(() => evaluate(`field.withShadowMaps(${args})`), { code: 'RG308', message: /cells/ });
  }
  assert.throws(() => evaluate('field.withShadowMaps(256m)'), /Int/);
});

test('a film can raise captured sun map detail per clip without changing gameplay or adjacent shots', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-shadow-maps-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), yard + `
const world = field.withShadowMaps(256, 2)
record State(t: Int)
system tick(s: State, keys: WorldInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> Scene3D { return world }
game Yard { initial = State(0) step = tick draw = draw tickRate = 30 }
export Yard to "yard.html"
input run = takeFile("takes/walk.take")
video Film {
    let track = run.window(0s, 100ms)
    sequence [
        track.withShadowMaps(),
        track,
        sceneShot(world, 100ms).withShadowMaps(512, 1),
        sceneShot(world, 100ms)
    ]
}
export Film to "film.mp4" at 30fps
`);
  writeFileSync(join(root, 'keys.json'), JSON.stringify({ commands: [{ ticks: 3, keys: [] }] }));
  const info = capture(loadProject(root), 'Yard', 'takes/walk.take', undefined, 'keys.json');
  const loaded = loadProject(root);
  const film = core.timeline(loaded.plan(loaded.target('Film')).value);
  const frames = [0, 1, 2, 3, 0].map(t => film.sample(core.fraction(BigInt(t), 10n)));
  assert.deepEqual(frames.map(({ light }) => [light.shadowMaps.size, light.shadowMaps.levels, light.shadows]),
    [[2048, 3, 0.8], [256, 2, 0.8], [512, 1, 0.8], [256, 2, 0.8], [2048, 3, 0.8]]);
  const raster = graphics.raster(128, 72);
  const pictures = frames.map(frame => {
    graphics.draw(raster, frame);
    return Buffer.from(raster.pixels);
  });
  assert.ok(pictures[0].equals(pictures[4]));
  assert.ok(pictures[1].equals(pictures[3]));
  assert.ok(!pictures[0].equals(pictures[1]));
  const take = JSON.parse(readFileSync(join(root, info.output)));
  for (const bad of [null, { size: 2048 }, { size: 512, levels: 1, extra: true }, { size: 65536, levels: 3 }, { size: 256, levels: -1 }]) {
    take.samples[0][3].shadowMaps = bad;
    assert.throws(() => validateTake(take, 'changed.take'), { code: 'RG305', message: /light/ });
  }
});
