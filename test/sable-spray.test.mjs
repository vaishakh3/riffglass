import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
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
