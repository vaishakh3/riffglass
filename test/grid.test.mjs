import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { framePng } from '../src/artifacts.mjs';
import { capture, replay, render } from '../src/jobs.mjs';
import { core, json, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-grid-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  return { root, project: loadProject(root) };
}

test('runs an authored puzzle with two switches, a blocking gate, and typed completion', t => {
  const { project } = fixture(t);
  const { value, evaluator } = project.game('Switchyard');
  const world = core.makeAuthoredGame(value, evaluator);
  const push = (key, times = 1) => {
    for (let index = 0; index < times; index++) world.step({ [key]: true });
    return world.snapshot();
  };
  push('up', 2);
  assert.equal(push('action').state.north, true);
  push('down', 2);
  const closed = push('right', 3);
  assert.equal(closed.state.x, 4);
  assert.equal(closed.state.south, false);
  push('left', 2);
  push('down', 2);
  const open = push('action');
  assert.equal(open.events[0].id, 'main.rg#GateOpened');
  assert.equal(open.state.south, true);
  push('up', 2);
  const solved = push('right', 6);
  assert.equal(solved.state.done, true);
  assert.equal(solved.events[0].id, 'main.rg#PuzzleSolved');
});

test('records, verifies, and seeks a grid take without rerunning the game', t => {
  const { root, project } = fixture(t);
  const result = capture(project, 'Switchyard', 'takes/final.take', undefined, 'solve.json');
  assert.equal(result.ticks, 24);
  assert.equal(result.events, 2);
  const load = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
  const take = load(result.object);
  assert.deepEqual(take.events.map(event => [event.id, event.tick]), [['main.rg#GateOpened', 8], ['main.rg#PuzzleSolved', 16]]);
  assert.equal(replay(project, 'Switchyard', result.replay).ticks, 24);

  const item = project.target('GateCut');
  const edit = core.timeline(project.plan(item).value);
  assert.equal(core.show(edit.duration), '2');
  const before = edit.sample(core.fraction(14n, 30n));
  const gate = edit.sample(core.fraction(15n, 30n));
  const atGate = scene => scene.tiles.filter(([x, y]) => x === 5 && y === 4).at(-1)[2];
  assert.equal(atGate(before), '#f576aa');
  assert.equal(atGate(gate), '#62e2cb');
  assert.deepEqual(framePng(gate, 320, 180), framePng(edit.sample(core.fraction(1n, 2n)), 320, 180));
  assert.equal(render(project, item, { frame: '15' }).frames, 60);
  take.samples[0].push([65, 1, '#000000']);
  assert.throws(() => validateTake(take, result.object), { code: 'RG305' });

  const badReplay = load(result.replay);
  badReplay.commands[0].keys = ['left'];
  writeFileSync(join(root, 'takes', 'drift.replay.json'), json(badReplay));
  assert.throws(() => replay(project, 'Switchyard', 'takes/drift.replay.json'), {
    code: 'RG406', message: 'Replay first diverges at checkpoint tick 8.',
  });
});
