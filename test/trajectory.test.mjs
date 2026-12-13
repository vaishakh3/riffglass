import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { recordAuthoredGame, verifyAuthoredReplay } from '../src/game-recording.mjs';

const fixture = `
record State(tick: Int, flash: Bool)
const lamp = box(1m, 1m, 1m).paint("#ff4848")
const off = box(1m, 1m, 1m)
system step(s: State, input: WorldInput) -> State {
    return State(input.tick, input.action)
}
fn draw(s: State) -> Scene3D {
    var block = off
    if s.flash { block = lamp }
    let view = perspective(point3(2m, 3m, 4m), point3(0m, 0m, 0m))
    return scene3d([object3d("flash", block, point3(0m, 0m, 0m), roll = 6deg * s.tick)], view)
}
game Lantern { initial = State(0, false) step = step draw = draw tickRate = 10 }
`;
function plan(source = fixture) {
  const { declarations } = compile('main.rg', () => source);
  const evaluator = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])));
  const id = 'main.rg#Lantern';
  return { game: { ...evaluator.evaluate(id), id, version: 'a'.repeat(64) }, evaluator };
}
const commands = [{ ticks: 13, keys: [] }, { ticks: 1, keys: ['action'] }, { ticks: 8, keys: [] }];

test('one tick of light between checkpoints changes the next and all later stage digests', () => {
  const { game, evaluator } = plan();
  const { replay } = recordAuthoredGame(game, evaluator, commands);
  assert.equal(replay.checkpointHash, 'trajectory/1');
  assert.deepEqual(replay.checkpoints.map(([tick]) => tick), [10, 20, 22]);
  assert.equal(verifyAuthoredReplay(game, evaluator, replay).ticks, 22);
  const off = [{ ticks: 22, keys: [] }];
  const dark = recordAuthoredGame(game, evaluator, off);
  const blue = plan(fixture.replace('#ff4848', '#4848ff'));
  const changed = recordAuthoredGame(blue.game, blue.evaluator, commands);
  for (const other of [dark, changed]) {
    assert.deepEqual(other.replay.checkpoints.map(([, hash], index) => replay.checkpoints[index][1] === hash), [true, false, false]);
  }
  assert.throws(() => verifyAuthoredReplay(game, evaluator, { ...replay, commands: off }),
    { code: 'RG406', message: /tick 20/ });
  assert.throws(() => verifyAuthoredReplay(blue.game, blue.evaluator, replay), { code: 'RG406', message: /tick 20/ });
  assert.throws(() => verifyAuthoredReplay(game, evaluator, { ...replay, checkpointHash: 'unknown' }), { code: 'RG405' });
});

test('legacy snapshots remain verifiable, and new captures preserve the logical take', () => {
  const { game, evaluator } = plan();
  const legacy = recordAuthoredGame(game, evaluator, commands, [], true);
  assert.equal(legacy.replay.checkpointHash, undefined);
  assert.equal(verifyAuthoredReplay(game, evaluator, legacy.replay).ticks, 22);
  const current = recordAuthoredGame(game, evaluator, commands);
  assert.deepEqual(current.take, legacy.take);
  assert.deepEqual(recordAuthoredGame(game, evaluator, commands).replay, current.replay);
  assert.notDeepEqual(current.replay.checkpoints, legacy.replay.checkpoints);
});

