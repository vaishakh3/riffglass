import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { recordAuthoredGame, verifyAuthoredReplay } from '../src/game-recording.mjs';
import { capture, replay } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

// The cue returns to the origin every tick, after hitting both rails and
// making a full turn. A movie built from just the tick poses would be still.
const source = `
const home = point3(0m, 0m, 0m)
const size = point3(0.001m, 1m, 1m)
const room = collisionWorld([
    boxCollider("east", point3(1.101m, 0m, 0m), size),
    boxCollider("west", point3(-1.101m, 0m, 0m), size)
])
const cue = sphereBody("cue", home, 0.1m, bounce = 1, friction = 0)
    .withVelocity(point3(16m, 0m, 0m)).withSpin(0deg, 1440deg, 0deg)
const rotor = sphereBody("rotor", point3(0m, 0m, 3m), 0.1m).withSpin(-2880deg, 0deg, 0deg)
const still = sphereBody("still", point3(0m, 0m, 4m), 0.1m)
const marked = box(0.03m, 0.04m, 0.05m).at(0.08m, 0m, 0m).paint("#fac319")
const view = perspective(point3(0m, 3m, 7m), home)
const local = perspective(point3(0m, 0m, 1m), home, 52deg)
record Table(balls: List<SphereBody>)
system tick(old: Table, input: WorldInput) -> Table {
    return Table(room.simulateSpheres(old.balls, input.dt, gravity = 0))
}
fn draw(table: Table) -> Scene3D {
    var pieces: List<Node3D> = []
    for b in table.balls { pieces = pieces.append(b.node(marked)) }
    return scene3d(pieces, view)
}
game Cue {
    initial = Table([cue, rotor, still])
    tickRate = 4
    step = tick
    draw = draw
}
export Cue to "cue.html"
input run = takeFile("takes/run.take")
video Held { sequence [run.window(0s, 1s)] }
video Flow { sequence [run.window(0s, 1s).interpolated()] }
video Ride {
    sequence [run.window(0s, 1s).interpolated().withView(local).mountedOn("cue").withoutObjects(["cue"])]
}
export Held to "held.mp4" at 24fps
export Flow to "flow.mp4" at 24fps
export Ride to "ride.mp4" at 24fps
`;

function fixture(t, compact = false, scene = source) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-sweep-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), scene);
  writeFileSync(join(root, 'moves.json'), '{"commands":[{"ticks":4,"keys":[]}]}');
  const project = loadProject(root);
  const saved = capture(project, 'Cue', 'takes/run.take', undefined, 'moves.json', { compact });
  const read = path => JSON.parse(readFileSync(join(root, path)));
  assert.equal(replay(project, 'Cue', saved.replay).ticks, 4);
  const loaded = loadProject(root);
  const film = id => core.timeline(loaded.plan(loaded.target(id)).value);
  return { film, project, recording: read(saved.replay), data: read(saved.output) };
}

const at = (film, n, d = 64) => film.sample(core.fraction(BigInt(n), BigInt(d)));
const near = (v, target) => assert.ok(Math.abs(v - target) < 1e-9, `${v} vs ${target}`);
const checkTurn = (object, axis, angle) => {
  const q = new Quaternion().setFromAxisAngle(new Vector3(...axis), angle);
  const got = new Quaternion(...object.instance.spin);
  near(Math.abs(got.dot(q)), 1);
};

for (const compact of [false, true]) {
  test(`${compact ? 'compact' : 'plain'} take keeps both rebounds and all turns through seeks and a camera mount`, t => {
    const { film, recording, data } = fixture(t, compact);
    assert.equal(recording.checkpointHash, 'trajectory/3');
    const { samples } = validateTake(data, 'cue.take');
    assert.ok(samples[0][2].every(row => !row[8].sweep));
    for (const [, , [cue, rotor, still]] of samples.slice(1)) {
      const steps = cue[8].sweep;
      assert.equal(steps.length, 3);
      for (const [index, phase] of [0.25, 0.75, 1].entries()) near(steps[index][0], phase);
      // Unrelated collisions should not split a stationary or free-spinning path.
      assert.equal(rotor[8].sweep.length, 1);
      assert.equal(still[8].sweep, undefined);
    }
    const held = film('Held'), flow = film('Flow'), ride = film('Ride');
    for (const n of [52, 1, 63, 32, 4, 16, 0, 8, 12, 3, 35, 6, 39, 61, 55, 12]) {
      const phase = n / 16 % 1;
      const turn = phase * 2 * Math.PI;
      const x = phase < 0.25 ? 4 * phase : phase < 0.75 ? 2 - 4 * phase : 4 * phase - 4;
      const [cue, rotor] = at(flow, n).objects;
      near(cue.position[0], x);
      near(at(held, n).objects[0].position[0], 0);
      checkTurn(cue, [0, 1, 0], turn);
      checkTurn(rotor, [1, 0, 0], -2 * turn);
      const onboard = at(ride, n);
      assert.equal(onboard.objects.length, 2);
      near(onboard.view.target[0], x);
      near(onboard.view.eye[0], x + Math.sin(turn));
      near(onboard.view.eye[2], Math.cos(turn));
    }
  });
}

test('replay can still check trajectory/1 without paths and detects an altered trajectory/3', t => {
  const { project, recording } = fixture(t);
  const { value: game, evaluator, sounds } = project.game('Cue');
  const old = recordAuthoredGame(game, evaluator, recording.commands, sounds, false, true, false);
  assert.equal(old.replay.checkpointHash, 'trajectory/1');
  assert.ok(old.take.samples.every(([, , rows]) => rows.every(row => !row[8].sweep)));
  assert.notDeepEqual(old.replay.checkpoints, recording.checkpoints);
  assert.equal(verifyAuthoredReplay(game, evaluator, old.replay).ticks, 4);
  assert.throws(() => verifyAuthoredReplay(game, evaluator, {
    ...recording, checkpoints: old.replay.checkpoints,
  }), { code: 'RG406' });
});

test('a slowed, trimmed close-up and its lagged target sample the same impact clock', t => {
  const { film } = fixture(t, false, source + `
video Close {
    sequence [run.window(0s, 1s).interpolated().aimedAt("cue", lag = 25ms).trim(250ms, 500ms).retime(1, 8)]
}
export Close to "close.mp4" at 48fps
`);
  const close = film('Close');
  for (const n of [24, 12, 1, 71, 48, 73, 50, 95, 72]) {
    const scene = at(close, n, 48);
    const x = u => 1 - Math.abs((u + 0.25) % 1 - 0.5) * 4;
    near(scene.objects[0].position[0], x(n / 96));
    // The camera averages the preceding two lags with trapezoidal weights.
    let sum = 0;
    for (let i = 0; i < 16; i++) sum += (x(n / 96 - i / 80) + x(n / 96 - (i + 1) / 80)) / 2;
    near(scene.view.target[0], sum / 16);
  }
});

test('the distance limit still holds a fast pose and explicit teleports discard the trace', t => {
  const { film } = fixture(t, false, source.replace('16m', '14m') + `
video Cut { sequence [run.window(0s, 1s).interpolated(maxDistance = 0.3m)] }
export Cut to "cut.mp4" at 24fps
`);
  near(at(film('Flow'), 4).objects[0].position[0], 0.875);
  near(at(film('Cut'), 4).objects[0].position[0], 0);
  const warp = fixture(t, false, source.replace('b.node(marked)', 'b.movedTo(b.at).node(marked)'));
  assert.equal(warp.recording.checkpointHash, 'trajectory/1');
  near(at(warp.film('Flow'), 4).objects[0].position[0], 0);
  const swap = fixture(t, false, source
    .replace('balls: List<SphereBody>', 'balls: List<SphereBody>, opening: Bool')
    .replace('gravity = 0))', 'gravity = 0), false)')
    .replace('cue, rotor, still])', 'cue, rotor, still], true)')
    .replace('var pieces:', 'var paint = marked\n    if table.opening { paint = marked.paint("#ffffff") }\n    var pieces:')
    .replace('b.node(marked)', 'b.node(paint)'));
  const [, first, second] = swap.data.samples;
  assert.ok(first[2].every(row => !row[8].sweep));
  assert.equal(second[2][0][8].sweep.length, 3);
});

test('malformed paths cannot change the next tick, invent an origin or introduce extra turns', t => {
  const { data } = fixture(t);
  const bad = edit => {
    const copy = structuredClone(data);
    const [a, b] = copy.samples.map(([, , rows]) => rows[0]);
    edit(b[8].sweep, b, a);
    assert.throws(() => validateTake(copy, 'bad.take'), { code: 'RG305', message: /rotation/ });
  };
  bad(path => path.pop());
  bad(path => { path[0][0] = 0; });
  bad(path => { path[0][0] = path[1][0]; });
  bad(path => { path[1][3] = 20000; });
  bad(path => { path[1][2] = null; });
  bad(path => { path[1][4] = 6e6; });
  bad(path => { path[1][4] = 0.7; });
  bad(path => { path[2][1] += 0.001; });
  bad(path => { path[2].push(0); });
  bad(path => { path.push(...Array(62).fill(path[1])); });
  bad((path, row) => { row[5] = 30; });
  bad((path, row) => { row[8].tumble = [2, 3]; });
  bad((path, row) => { delete row[8].tilt; });
  bad((path, row, prior) => { prior[8].sweep = path; });
  bad((path, row, prior) => { prior[0] = 'gone'; });
});
