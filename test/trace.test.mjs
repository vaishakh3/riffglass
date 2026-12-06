import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { initializeProject } from '../src/templates.mjs';
import { stateChanges } from '../src/trace.mjs';
import { projectService } from '../src/mcp/project-service.mjs';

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
});

test('trace drives a rally game: its own straight run with no script, or a script of drive, steer and boost keys', t => {
  const rally = fresh(t, 'rover-rally');
  const straight = JSON.parse(run(rally, 'trace', 'TimeTrial3D', '--json').stdout);
  assert.equal(straight.kind, 'rally');
  assert.equal(straight.input, undefined);
  assert.deepEqual(straight.state, { x: 0, z: 0, next: 1, finishTick: null, speed: 0 });
  assert.deepEqual(straight.ticks[0].changes, [{ field: 'z', before: 0, after: 2 }, { field: 'speed', before: 0, after: 100 }]);
  const passed = straight.ticks.flatMap(({ events }) => events);
  assert.deepEqual(passed.map(({ id, fields }) => [id, fields.number]), [1, 2, 3, 4, 5].map(number => ['main.rg#CheckpointPassed', number]));
  assert.equal(straight.end.finishTick, 495);
  // The capture drives the same way, so the take it wrote finishes on the same tick.
  const captured = JSON.parse(run(rally, 'capture', 'TimeTrial3D', '--out', 'takes/again.take', '--json').stdout);
  assert.equal(captured.finishTick, straight.end.finishTick);

  const text = run(rally, 'trace', 'TimeTrial3D').stdout.trim().split('\n');
  assert.equal(text[0], 'TimeTrial3D · rally game · 60 ticks a second · ticks 1 to 540');
  assert.match(text[1], /^ticks 1 to \d+  keys up$/);
  assert.equal(text[2], `  z  0 → ${straight.ticks[Number(/to (\d+)/.exec(text[1])[1]) - 1].changes[0].after}`);
  assert.ok(text.includes('  finishTick  null → 495'));
  assert.equal(text.length, 40, 'steady driving is folded');

  writeFileSync(join(rally, 'drive.json'), JSON.stringify({ commands: [
    { ticks: 30, keys: ['up', 'action'] }, { ticks: 20, keys: ['up', 'right'] }, { ticks: 200, keys: ['down'] }, { ticks: 30, keys: [] },
  ] }));
  const driven = JSON.parse(run(rally, 'trace', 'TimeTrial2D', '--input', 'drive.json', '--json').stdout);
  assert.equal(driven.total, 280);
  assert.equal(driven.ticks[29].changes.find(({ field }) => field === 'speed').after, 3000, 'boost gathers 6 m/s over a second');
  assert.ok(driven.ticks[49].changes.find(({ field }) => field === 'x').after > 0, 'right steers to +x');
  assert.equal(driven.end.z, 0, 'reversing stops at the start line');
  assert.equal(driven.end.speed, 0);
  const part = JSON.parse(run(rally, 'trace', 'TimeTrial2D', '--input', 'drive.json', '--range', '31:50', '--json').stdout);
  assert.deepEqual(part.ticks.map(({ changes }) => changes), driven.ticks.slice(30, 50).map(({ changes }) => changes));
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

test('a kept game gives the picture of any tick, in any order, exactly as a game played from the start does', t => {
  for (const [template, target, order] of [
    ['game', 'Switchyard', [200, 201, 140, 0, 64, 300, 129, 128, 300]],
    ['stage', 'DockingBay', [150, 151, 70, 0, 300, 65]],
    ['rover-rally', 'TimeTrial3D', [150, 151, 70, 0, 300]],
  ]) {
    const root = fresh(t, template);
    writeFileSync(join(root, 'long.json'), JSON.stringify({ commands: [{ ticks: 7, keys: ['up'] }, { ticks: 140, keys: ['right'] }, { ticks: 3, keys: ['action'] }, { ticks: 150, keys: ['left', 'down'] }] }));
    const service = projectService(root);
    const picture = (from, tick) => { const { sha256, hud } = from.tracePicture(target, 'long.json', tick, 96, 64); return { sha256, hud }; };
    for (const tick of order) assert.deepEqual(picture(service, tick), picture(projectService(root), tick), `${target} tick ${tick}`);
    // Another script, or the same file rewritten, is played afresh rather than on from the kept game.
    const before = picture(service, 100);
    writeFileSync(join(root, 'long.json'), JSON.stringify({ commands: [{ ticks: 300, keys: [] }] }));
    assert.deepEqual(picture(service, 100), picture(projectService(root), 100));
    assert.notEqual(picture(service, 100).sha256, before.sha256, target);
  }
});

test('a rally game\'s trace picture tells the clock, the gates cleared and the speed', t => {
  const root = fresh(t, 'rover-rally');
  const service = projectService(root);
  const at = tick => service.tracePicture('TimeTrial3D', 'drive.json', tick, 96, 64).readout;
  assert.deepEqual(at(0), { seconds: 0, gate: 0, gates: 5, metersPerSecond: 0, finished: false });
  const [mid, end, later] = [at(200), at(400), at(410)];
  assert.ok(mid.gate > 0 && mid.gate < 5 && !mid.finished && mid.seconds === 200 / 60);
  // The clock stops at the finish line.
  assert.deepEqual([end.finished, end.gate, later.seconds], [true, 5, end.seconds]);
  assert.equal(projectService(fresh(t, 'game')).tracePicture('Switchyard', 'solve.json', 3, 96, 64).readout, undefined);
});

test('the project\'s input scripts are listed with their ticks, and built files, takes and other JSON are passed over', t => {
  const root = fresh(t, 'rover-rally');
  mkdirSync(join(root, 'runs'));
  writeFileSync(join(root, 'runs/short.json'), JSON.stringify({ commands: [{ ticks: 3, keys: ['up'] }, { ticks: 4, keys: [] }] }));
  mkdirSync(join(root, 'build'), { recursive: true });
  writeFileSync(join(root, 'build/hidden.json'), JSON.stringify({ commands: [] }));
  writeFileSync(join(root, 'notes.json'), '{ not json');
  writeFileSync(join(root, 'jump.json'), JSON.stringify({ commands: [{ ticks: 5, keys: ['jump'] }] }));
  // A recording names the game and build it was made of, and is offered only to that game.
  writeFileSync(join(root, 'other.json'), JSON.stringify({ format: 'riffglass.input/1', game: 'elsewhere', version: 1, commands: [{ ticks: 2, keys: [] }] }));
  const listed = [{ path: 'drive.json', ticks: 460 }, { path: 'runs/short.json', ticks: 7 }];
  assert.deepEqual(projectService(root).inputScripts('TimeTrial3D'), listed);
  assert.deepEqual(projectService(root).inputScripts(), [listed[0], { path: 'other.json', ticks: 2 }, listed[1]]);
  assert.throws(() => projectService(root).inputScripts('Nowhere'));
  assert.deepEqual(projectService(fresh(t, 'game')).inputScripts().map(({ path }) => path), ['solve.json']);
});
