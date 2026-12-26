import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { framePng } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { capture } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

const source = `
use "spray.rg"

const zero = point3(0m, 0m, 0m)
const eye = perspective(point3(2m, 1.1m, 6m), zero)
const road = object3d("road", sheet(100m, 100m, 1, 1), zero)
record Pass(tick: Int, trail: List<TireSpraySource>)

system step(s: Pass, input: WorldInput) -> Pass {
    let tick = s.tick + 1
    var heading = 0deg
    if input.left { heading = -90deg }
    let contact = point3(0m, 0m, -0.65m * tick)
    return Pass(tick, pushTireSpray(s.trail, TireSpraySource(contact, heading, 15.6), 24))
}
fn draw(s: Pass) -> Scene3D {
    return scene3d([road].concat(tireSprayAt(s.tick, 24, s.trail)), eye)
}
game Drive { initial = Pass(0, []) step = step draw = draw tickRate = 24 }
export Drive to "play/drive.html"
input turning = takeFile("takes/turn.take")
input straight = takeFile("takes/straight.take")
video Turn { sequence [turning.window(0s, 1s).interpolated()] }
video Straight { sequence [straight.window(0s, 1s).interpolated()] }
export Turn to "film/turn.mp4" at 24fps
export Straight to "film/straight.mp4" at 24fps

const burst = tireSprayTracks([TireSprayKey(0.2s, TireSpraySource(zero, 0deg, 15))])
video Burst { sequence [sceneShot(scene3d([road].concat(burst), eye), 1s)] }
export Burst to "film/burst.mp4" at 24fps
`;

test('Sable Pass seeds spray by its birth pose, retaining paths in a take through steering', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-sable-spray-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(new URL('../docs/examples/sable-pass/spray.rg', import.meta.url), join(root, 'spray.rg'));
  writeFileSync(join(root, 'main.rg'), source);
  writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, name: 'Spray', entry: 'main.rg' }));
  writeFileSync(join(root, 'riffglass.lock.json'), JSON.stringify({ format: 1, toolchain: '0.1.0', dependencies: [] }));
  for (const [name, keys] of [['turn', ['left']], ['straight', []]]) {
    const path = name + '.json';
    writeFileSync(join(root, path), JSON.stringify({ commands: [{ ticks: 5, keys: [] }, { ticks: 24, keys }] }));
    const record = capture(loadProject(root), 'Drive', 'takes/' + name + '.take', undefined, path, { compact: true });
    assert.ok(record.content.length > 0);
  }
  const project = loadProject(root);
  function read(target) {
    const plan = project.plan(project.target(target));
    const timeline = core.timeline(plan.value);
    return frame => [...timeline.sample(core.frameTime(frame, plan.fps)).objects].slice(1);
  }

  const turn = read('Turn');
  const straight = read('Straight');
  const byId = (objects, id) => objects.find(object => object.id === id);
  const old = 'tire-spray-4-0';
  const newDrop = 'tire-spray-6-0';
  const at7 = turn(7);
  assert.ok(byId(at7, old).position[1] > 0.2);
  assert.deepEqual(byId(at7, old).position, byId(straight(7), old).position);
  assert.notDeepEqual(byId(at7, newDrop).position, byId(straight(7), newDrop).position);
  assert.ok(!byId(turn(15), old));
  assert.deepEqual(turn(0), []);
  assert.deepEqual(turn(7), at7);
  const latest = turn(23);
  assert.ok(latest.length <= 12);
  assert.equal(new Set(latest.map(({ id }) => id)).size, latest.length);

  const burst = read('Burst');
  const spray = burst(8);
  assert.equal(spray.length, 3);
  assert.ok(spray.every(({ position, scale }) => position[1] > 0.15 && scale > 0.1));
  assert.ok(burst(20).every(({ scale }) => scale === 0.001));
  assert.ok(burst(0).every(({ scale }) => scale === 0.001));
  assert.deepEqual(burst(8), spray);
});

test('the film spray keeps soft coverage, droplets and gravel at their own seekable positions', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-film-spray-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['spray.rg', 'spray-detail.rg']) {
    copyFileSync(new URL('../docs/examples/sable-pass/' + name, import.meta.url), join(root, name));
  }
  writeFileSync(join(root, 'main.rg'), `
use "spray.rg"
use "spray-detail.rg"
const origin = point3(0m, 0m, 0m)
const eye = point3(2m, 1.5m, 7m)
const keys = [TireSprayKey(100ms, TireSpraySource(origin, 0deg, 15)),
    TireSprayKey(220ms, TireSpraySource(point3(0.6m, 0m, -1.5m), 21deg, 15)),
    TireSprayKey(340ms, TireSpraySource(point3(0.7m, 0m, -3.4m), 44deg, 15))]
const spray = cinematicTireSpray(keys, cameraOffset = eye)
const world = scene3d(spray, perspective(eye, origin, 44deg), "#000000")
    .lit(point3(1m, 2m, 0m), sunStrength = 0.4, skyStrength = 0.3)
const shot = sceneShot(world, 1.5s)
video Spray { sequence [shot] }
video Veil { sequence [shot.onlyObjects(["film-spray-0-2-veil"])] }
video Slow { sequence [shot.trim(250ms, 750ms).retime(1, 2)] }
export Spray to "film/spray.mp4" at 24fps
export Veil to "film/veil.mp4" at 24fps
export Slow to "film/slow.mp4" at 24fps
`);
  writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, name: 'Film spray', entry: 'main.rg' }));
  writeFileSync(join(root, 'riffglass.lock.json'), JSON.stringify({ format: 1, toolchain: '0.1.0', dependencies: [] }));
  const project = loadProject(root);
  function sample(target, seconds) {
    return core.timeline(project.plan(project.target(target)).value).sample(core.decimal(seconds));
  }
  const preview = sample('Spray', 0.375);
  const particle = suffix => preview.objects.find(({ id }) => id === 'film-spray-0-' + suffix);
  const veil = particle('2-veil');
  const fan = particle('2-fan');
  const gravel = particle('gravel');
  assert.equal(preview.objects.length, 14);
  assert.equal(new Set(preview.objects.map(({ id }) => id)).size, 14);
  assert.ok([veil, fan, gravel].every(object => object.position[1] > 0.1 && object.scale > 0.1));
  assert.ok(fan.position[2] < veil.position[2], 'Airborne droplets carry more of the car’s forward speed');
  assert.ok(veil.position[2] < gravel.position[2], 'Gravel is thrown behind the finer spray');
  assert.ok(sample('Spray', 1.25).objects.every(({ scale }) => scale === 0.001));
  assert.deepEqual(sample('Slow', 0.25).objects, preview.objects);
  assert.deepEqual(sample('Spray', 0.375).objects, preview.objects);

  const width = 320, height = 180;
  const image = framePng(sample('Veil', 0.375), width, height);
  const { pixels } = decodeStill(image, width);
  const reds = new Set(pixels.filter((_, index) => index % 4 === 0));
  assert.ok(reds.size >= 10, 'One veil shows a falloff over multiple opacity levels');
  assert.ok(Math.max(...reds) < 110 && reds.has(0), 'The veil lets the dark background through');
  assert.deepEqual(framePng(sample('Veil', 0.375), width, height), image);
});
