import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { initializeProject } from '../src/templates.mjs';
import { stateChanges } from '../src/trace.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const run = (root, ...args) => spawnSync(process.execPath, [cli, '--project', root, ...args], { encoding: 'utf8' });
const fresh = (t, template) => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-trace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, template);
  return root;
};

test('a change deep in a record or list is named by its path', () => {
  assert.deepEqual(stateChanges({ a: 1, crew: [{ hp: 3 }, { hp: 2 }], gone: true, empty: [] },
    { a: 1, crew: [{ hp: 3 }, { hp: 1 }, { hp: 5 }], empty: [] }), [
    { field: 'crew[1].hp', before: 2, after: 1 },
    { field: 'crew[2].hp', after: 5 },
    { field: 'gone', before: true },
  ]);
});

test('trace tells each tick of the Switchyard solution: keys, state changes, events and step time', t => {
  const root = fresh(t, 'game');
  const result = run(root, 'trace', 'Switchyard', '--input', 'solve.json', '--json');
  assert.equal(result.status, 0, result.stderr);
  const traced = JSON.parse(result.stdout);
  assert.deepEqual(traced.state, { x: 2, y: 4, north: false, south: false, moves: 0, done: false });
  assert.equal(traced.ticks.length, 24);
  assert.deepEqual({ ...traced.ticks[0], milliseconds: 0 }, { tick: 1, keys: ['up'], milliseconds: 0, events: [],
    changes: [{ field: 'y', before: 4, after: 3 }, { field: 'moves', before: 0, after: 1 }] });
  assert.deepEqual(traced.ticks[7].events, [{ id: 'main.rg#GateOpened', fields: { moves: 6 } }]);
  assert.deepEqual(traced.ticks[15].changes.at(-1), { field: 'done', before: false, after: true });
  assert.ok(traced.ticks.slice(16).every(({ changes, events }) => !changes.length && !events.length));
  // Applying every change in order to the first state gives the last one.
  const state = { ...traced.state };
  for (const { changes } of traced.ticks) for (const { field, after } of changes) state[field] = after;
  assert.deepEqual(state, traced.end);
  assert.equal(traced.timing.allowance, 125);
  assert.ok(traced.timing.median > 0 && traced.timing.median <= traced.timing.p95 && traced.timing.p95 <= traced.timing.slowest);

  const text = run(root, 'trace', 'Switchyard', '--input', 'solve.json').stdout;
  assert.match(text, /tick 8 {2}keys action\n {2}south {2}false → true\n {2}event main\.rg#GateOpened \{"moves":6\}/);
  assert.match(text, /ticks 17 to 24 {2}no change\nStep time: median /);

  const part = JSON.parse(run(root, 'trace', 'Switchyard', '--input', 'solve.json', '--range', '8:9', '--json').stdout);
  assert.deepEqual(part.ticks.map(({ tick }) => tick), [8, 9]);
  assert.deepEqual(part.state, { x: 2, y: 6, north: true, south: false, moves: 6, done: false });
  assert.deepEqual(part.ticks[0].changes, traced.ticks[7].changes);
});

test('trace plays a stage game and refuses a rally game, a bad range and a missing script', t => {
  const stage = fresh(t, 'stage');
  const traced = JSON.parse(run(stage, 'trace', 'DockingBay', '--input', 'solve.json', '--json').stdout);
  assert.equal(traced.kind, 'stage');
  assert.ok(traced.ticks.some(({ changes }) => changes.length));
  for (const [args, code] of [
    [['trace', 'DockingBay', '--input', 'solve.json', '--range', '0:3'], 'RG405'],
    [['trace', 'DockingBay', '--input', 'solve.json', '--range', '5:999999'], 'RG405'],
    [['trace', 'DockingBay'], 'RG405'],
    [['trace', 'DockingBay', '--input', '../solve.json'], 'RG401'],
  ]) {
    const refused = run(stage, ...args);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, new RegExp(code), args.join(' '));
  }
  const rally = fresh(t, 'rover-rally');
  const refused = run(rally, 'trace', 'TimeTrial3D', '--input', 'solve.json');
  assert.match(refused.stderr, /RG404/);
});

test('a step that fails ends the trace at that tick with the error and the state it was given', t => {
  const root = fresh(t, 'game');
  const path = join(root, 'main.rg');
  const source = readFileSync(path, 'utf8');
  const broken = source.replace('    if state.done { return state }\n', '    if state.done { return state }\n    let bad = 10 / (state.moves - 3)\n');
  assert.notEqual(broken, source);
  writeFileSync(path, broken);
  const result = run(root, 'trace', 'Switchyard', '--input', 'solve.json', '--json');
  assert.equal(result.status, 1);
  const traced = JSON.parse(result.stdout);
  assert.equal(traced.ticks.length, 4);
  assert.deepEqual(traced.failed, { tick: 5, keys: ['down'], state: { x: 2, y: 3, north: true, south: false, moves: 3, done: false },
    code: 'RG301', message: 'Arithmetic result is out of range or divides by zero.', location: traced.failed.location });
  assert.deepEqual([traced.failed.location.file, traced.failed.location.line], ['main.rg', 11]);
  assert.match(run(root, 'trace', 'Switchyard', '--input', 'solve.json').stdout, /tick 5 {2}keys down\n {2}stopped at main\.rg:11:18: RG301: /);
});
