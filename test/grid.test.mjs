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
  assert.deepEqual(open.hud, [
    { kind: 'text', text: `Moves ${open.state.moves}`, x: 0.03, y: 0.03, size: 20, color: '#ffffff', align: 'left' },
    { kind: 'bar', fill: 1, x: 0.72, y: 0.04, width: 0.25, height: 0.03, color: '#b28af0', back: '#202028' },
  ]);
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

test('refuses a HUD outside the view, a mistyped hud function, and formats numbers', t => {
  const { root } = fixture(t);
  const path = join(root, 'main.rg');
  const source = readFileSync(path, 'utf8');
  const hudOf = edited => {
    writeFileSync(path, edited);
    const { value, evaluator } = loadProject(root).game('Switchyard');
    return core.makeAuthoredGame(value, evaluator).snapshot().hud;
  };
  const numbered = hudOf(source.replace('"Moves " + text(state.moves)', 'text(-0.004, digits = 2) + "|" + text(2.5) + "|" + text(1.005m / 1m, digits = 1)'));
  assert.equal(numbered[0].text, '0.00|3|1.0');
  assert.throws(() => hudOf(source.replace('0.72, 0.04, 0.25', '0.82, 0.04, 0.25')), { code: 'RG302' });
  assert.throws(() => hudOf(source.replace('align = "center"', 'align = "middle"').replace('if state.done { items', 'if !state.done { items')), { code: 'RG308' });
  assert.throws(() => hudOf(source.replace('fn yardHud(state: Yard) -> List<HudItem>', 'fn yardHud(state: Yard, extra: Int = 0) -> List<HudItem>')), { code: 'RG203' });
  assert.throws(() => hudOf(source.replace('"Moves " + text(state.moves)', '"Moves " + state.moves')), { code: 'RG207' });
});
