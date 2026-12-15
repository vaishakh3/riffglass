import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { selectFrames } from '../src/inspect-frames.mjs';
import { capture } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

// The puck switches draw slots on every tick. A camera pan and moving
// backdrop occupy more pixels than the puck's one-frame reversal.
const game = `
const origin = point3(0m, 0m, 0m)
const wide = perspective(point3(0m, 0m, 6m), origin, 32deg)
const side = perspective(point3(1m, 0m, 6m), origin, 32deg)
const puck = box(0.24m, 0.36m, 0.2m).paint("#ff735a")
const banner = box(1m, 4m, 0.2m).paint("#112d80")
record State(t: Int, x: Length)
system tick(s: State, input: WorldInput) -> State {
    var x = s.x
    if input.right { x = x + 1m }
    if input.left { x = x - 1m }
    return State(s.t + 1, x)
}
fn draw(s: State) -> Scene3D {
    let actor = object3d("puck", puck, point3(s.x, 0m, 0m))
    let stripe = object3d("stripe", banner, point3(s.t * 0.06m - 3m, 0m, -0.6m))
    if s.t % 2 == 0 { return scene3d([actor, stripe], wide, "#cfd3a5") }
    return scene3d([stripe, actor], wide, "#cfd3a5")
}
game ReturnShot { initial = State(0, 0m) tickRate = 20 step = tick draw = draw }
export ReturnShot to "return-shot.html"
input match = takeFile("takes/run.take")
video Turn { sequence [match.window(0s, 5s).interpolated().withViews([viewKey(0s, wide), viewKey(5s, side)])] }
video Held { sequence [match.window(0s, 5s)] }
video Hidden { sequence [match.window(0s, 5s).interpolated().withoutObjects(["puck"])] }
video Jump { sequence [match.window(0s, 5s).interpolated(maxDistance = 0.5m)] }
video Faster {
    let edit = match.window(0s, 5s).interpolated()
    sequence [edit.trim(2s, 3s), edit.trim(250ms, 3250ms).retime(2).shot("point")]
}
video Skip { sequence [match.window(0s, 5s).interpolated().retime(2)] }
video Cut {
    let edit = match.window(0s, 5s).interpolated()
    sequence [edit.trim(0s, 850ms), edit.trim(850ms, 900ms), edit.trim(900ms, 5s)]
}
export Turn to "turn.mp4" at 20fps
export Held to "held.mp4" at 20fps
export Hidden to "hidden.mp4" at 20fps
export Jump to "jump.mp4" at 20fps
export Faster to "fast.mp4" at 20fps
export Skip to "skip.mp4" at 20fps
export Cut to "cut.mp4" at 20fps
`;

const turns = tiles => tiles.filter(tile => tile.reasons.includes('subject-turn')).map(tile => tile.frame);

test('captured gameplay finds an actual output-frame turn across trim, retime and camera moves', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-turn-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), game);
  const commands = [{ ticks: 16, keys: [] }, { ticks: 1, keys: ['right'] },
    { ticks: 1, keys: ['left'] }, { ticks: 82, keys: [] }];
  writeFileSync(join(root, 'moves.json'), JSON.stringify({ commands }));
  capture(loadProject(root), 'ReturnShot', 'takes/run.take', undefined, 'moves.json', { compact: true });
  const p = openProject(root);
  const inspect = (name, options) => p.inspect(name, { size: '112x64', subject: 'puck', ...options }).report;
  for (const count of [3, 6]) {
    const r = inspect('Turn', { count });
    assert.equal(r.probes, 16);
    assert.equal(r.cameraStates, count);
    assert.equal(r.subjectPoses, 2);
    assert.equal(r.subjectTravel, 2);
    assert.deepEqual(turns(r.tiles), [17]);
    assert.deepEqual(r.tiles.find(t => t.frame === 17).pose.position, [1, 0, 0]);
  }
  const fast = inspect('Faster', { count: 3, shot: 'point' });
  assert.deepEqual(fast.tiles.map(t => t.frame), [20, 26, 49]);
  assert.deepEqual(turns(fast.tiles), [26]);
  for (const name of ['Cut', 'Jump', 'Skip']) {
    const r = inspect(name);
    assert.equal(r.subjectTravel, 0);
    assert.deepEqual(turns(r.tiles), []);
  }
  for (const name of ['Held', 'Hidden']) assert.equal(inspect(name).subjectTravel, undefined);
  assert.equal(inspect('Turn', { subject: 'absent' }).subjectTravel, undefined);
  assert.equal(inspect('Turn', { frames: [99, 17, 0] }).subjectTravel, undefined);
});

// Only captured transforms may be read for nomination. Thumbnail positions
// stand in for the actual rendered frames, including any interpolation.
function inspectRows(rows, { rate = 20, fps = rate, count = 3, position, events } = {}) {
  const end = core.tickTime(rows.length - 1, rate);
  const take = { format: 'riffglass.stage-take/1', tickRate: rate, startTick: 0, events,
    get scene() { assert.fail('read take assets'); },
    samples: rows.map(row => [null, null, row ? [row] : []]) };
  const clip = { kind: 'take', take, start: core.zero, end, speed: core.one, interpolation: { distance: 2 } };
  const timeline = { shots: [], segments: [{ clip, start: core.zero, end }], sample: assert.fail };
  const rateOut = core.fraction(BigInt(fps));
  const last = Number(core.ceil(core.mul(end, rateOut)));
  const r = selectFrames({ first: 0, last, timeline, fps: rateOut }, { count, subject: 'puck' },
    i => ({ pixels: new Uint8Array(4), position: position ? position(i) : rows[i]?.slice(2, 5) }));
  assert.ok(r.probes <= 16);
  return r;
}

const puck = (x = 0, mesh = 0) => ['puck', mesh, x, 0, 0, 0, 1];

test('one-tick gaps or mesh swaps break motion even when no thumbnail shows the boundary', () => {
  for (const missing of [undefined, puck(0, 1), puck(12)]) {
    const rows = Array.from({ length: 101 }, (_, i) => i === 17 || i === 47 ? missing : puck(i > 17 && i < 47 ? 1 : 0));
    const r = inspectRows(rows);
    assert.equal(r.subjectTravel, 0);
    assert.equal(r.cuts, 0);
    assert.deepEqual(turns(r.selection), []);
  }
});

test('a fractional sweep can reverse inside a tick, retaining the event slot and bounded scan', () => {
  const rebound = [...puck(), null, { tilt: [0, 0, 0, 1], sweep: [[0.5, 1, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]] }];
  const still = [...puck(), null, { tilt: [0, 0, 0, 1] }];
  const rows = Array(51).fill(still);
  rows[9] = rebound;
  const r = inspectRows(rows, { fps: 40, count: 4, events: [{ id: 'Score', tick: 22, fields: {} }],
    position: i => [i === 17 ? 1 : 0, 0, 0] });
  assert.deepEqual(turns(r.selection), [17]);
  assert.equal(r.subjectTravel, 2);
  assert.ok(r.selection.some(t => t.frame === 44 && t.event?.id === 'Score'));
  const limited = inspectRows([still, ...Array(2048).fill(rebound)], {
    fps: 40, position: i => [i % 2, 0, 0], events: [{ id: 'Score', tick: 22, fields: {} }], count: 4 });
  assert.equal(limited.markerLimit, 4096);
  assert.equal(limited.subjectTravel, undefined);
  assert.deepEqual(turns(limited.selection), []);
  assert.ok(limited.selection.some(t => t.event?.id === 'Score'));
});

test('sub-micrometre jitter does not become a turn', () => {
  const r = inspectRows([puck(), puck(0.0000002), puck(), puck()]);
  assert.equal(r.subjectTravel, 0);
  assert.deepEqual(turns(r.selection), []);
});

test('a late shot reads only the bounding ticks, and exact or endpoint requests read none', () => {
  const visited = [];
  const samples = new Proxy([], { get(_, tick) {
    visited.push(Number(tick));
    return [null, null, [puck()]];
  } });
  const end = core.tickTime(2048, 20);
  const take = { format: 'riffglass.stage-take/1', tickRate: 20, startTick: 0, samples };
  const clip = { kind: 'take', take, start: core.zero, end, speed: core.one, interpolation: { distance: 2 } };
  const timeline = { shots: [], segments: [{ clip, start: core.zero, end }] };
  const prepared = { first: 4089, last: 4096, fps: core.fraction(40n), timeline };
  const thumbnail = () => ({ pixels: new Uint8Array(4), position: [0, 0, 0] });
  const subject = 'puck';
  for (const options of [{ subject, frames: [4095] }, { subject, count: 2 }, {}]) {
    selectFrames(prepared, options, thumbnail);
    assert.deepEqual(visited, []);
  }
  const result = selectFrames(prepared, { subject }, thumbnail);
  assert.deepEqual(visited, [2044, 2045, 2046, 2047, 2048]);
  assert.equal(result.subjectTravel, 0);
});
