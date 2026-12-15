import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { createZephyr } from '../docs/examples/zephyr/create.mjs';
import { graphics } from '../src/artifacts.mjs';
import { commandInput, validateCommands } from '../src/game-recording.mjs';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { core, loadProject } from '../src/project.mjs';

let plan, inputs, flight;
const world = saved => core.makeAuthoredGame(plan.value, plan.evaluator, saved);
const vertices = o => (o.full ?? o.mesh).flatMap(part => graphics.faces(part).flatMap(face => face.points));

before(() => {
  const temp = mkdtempSync(join(tmpdir(), 'riffglass-zephyr-'));
  after(() => rmSync(temp, { recursive: true, force: true }));
  const root = createZephyr(join(temp, 'game'));
  plan = loadProject(root).game('Zephyr');
  const { commands } = JSON.parse(readFileSync(join(root, 'flight.json')));
  assert.equal(validateCommands(commands), 224);
  inputs = commands.flatMap(c => Array(c.ticks).fill(commandInput(c)));
  const run = world();
  function sample({ tick, state, events, cues, result, scene }) {
    const object = id => scene.objects.find(o => o.id === id);
    return { tick, state, events, cues, result, letter: object('letter'), bells: ['bell0', 'bell1', 'bell2'].map(object) };
  }
  flight = [sample(run.snapshot()), ...inputs.map(input => sample(run.step(input)))];
});

test('Zephyr idles until lift, scores at each crossing and grades the settled delivery', () => {
  assert.equal(plan.value.tickRate, 30);
  assert.ok(flight.slice(0, 16).every(f => !f.state.age && !f.state.force && f.state.height === 0.237));
  assert.notEqual(flight[15].state.phase, flight[0].state.phase);
  const events = flight.flatMap(f => f.events);
  assert.deepEqual(events.map(e => [e.tick, e.id]), [
    [16, 'main.rg#Launch'], [54, 'main.rg#Chime'], [106, 'main.rg#Chime'], [160, 'main.rg#Chime'], [197, 'main.rg#Delivered'],
  ]);
  assert.deepEqual(events[0].fields, { attempt: 1 });
  let score = 0;
  for (const [i, { tick, fields }] of events.slice(1, 4).entries()) {
    const [x, y] = flight[tick].bells[i].position;
    const [ax, ay] = flight[tick - 1].letter.position;
    const [bx, by] = flight[tick].letter.position;
    const t = (x - ax) / (bx - ax), offset = ay + (by - ay) * t - y;
    assert.ok(t > 0 && t < 1 && Math.abs(fields.fraction - t) < 1e-12);
    assert.ok(Math.abs(flight[tick].cues[0].fraction - t) < 1e-9);
    assert.ok(Math.abs(fields.offset - offset) < 1e-12);
    assert.equal(fields.index, i + 1);
    assert.equal(fields.points, 500 - Math.round(250 * Math.abs(offset) / 0.065));
    score += fields.points;
    assert.equal(flight[tick].state.total, score);
  }
  assert.deepEqual(events[4].fields, { score: 1484, attempts: 1 });
  assert.ok(flight.slice(0, -1).every(f => !f.result));
  const { result, state } = flight.at(-1);
  assert.deepEqual([result.title, result.score, result.unit], ['First class', score, 'pts']);
  assert.match(result.detail, /One flight/);
  const grade = total => plan.evaluator.layout(plan.value.result, { ...state, total }).values[0].title;
  assert.equal(grade(1399), 'Special delivery');
  assert.equal(grade(1400), 'First class');
});

test('lift sources can alternate mid-flight and a paused save resumes on the second chime', () => {
  const pointer = phase => ({ pointer: { x: 0.8, y: 0.2, phase } });
  for (const input of [{}, { down: true }, { axes: [1, 0.4] }, pointer('hover')]) {
    assert.deepEqual(world().step(input).state, flight[1].state);
  }
  const codec = createGameSaveCodec(JSON.parse(plan.language), plan.value, core);
  const lift = [{ up: true }, { axes: [0, 0.401] }, pointer('press'), pointer('hold'), { action: true, down: true }];
  for (const input of lift) assert.deepEqual(world(flight[15]).step(input).state, flight[16].state);
  let run = world(flight[100]);
  for (let i = 100; i < 136; i++) {
    if (i === 105) {
      const save = codec.encode(run.snapshot());
      run = world(codec.decode(save));
      assert.equal(codec.encode(run.snapshot()), save);
    }
    const next = run.step(inputs[i].action ? lift[i % lift.length] : pointer('hover'));
    const expected = flight[i + 1];
    assert.deepEqual(next.state, expected.state);
    assert.deepEqual(next.events, expected.events);
    assert.deepEqual(next.cues, expected.cues);
    assert.deepEqual(next.result, expected.result);
  }
});

// Skip rendering intermediate steps on branches.
function advance(state, keys) {
  for (const action of keys) {
    state = plan.evaluator.stepSystem(plan.value.step, state, { action, axisY: 0, pointerDown: false }, () => {});
    assert.equal(state.result, 0);
  }
  return world({ state, tick: state.tick });
}

// Alternate held and released runs, observing the last step with its events.
function branch(...lengths) {
  const keys = lengths.flatMap((n, i) => Array(n).fill(i % 2 === 0));
  const action = keys.pop();
  const run = advance(plan.value.initial, keys);
  return { run, frame: run.step({ action }) };
}

test('missing either side of the band, the floor or the ceiling ends the flight, even at the finish', () => {
  for (const [hold, points] of [[16, 278], [28, 251]]) {
    assert.equal(branch(hold, 39 - hold).frame.events[0].fields.points, points);
  }
  const misses = [
    [0, 15, 24], [0, 29, 10], // A tick less or more of lift misses the first bell.
    [1, 16, 65], [1, 28, 11, 26], // Floor and ceiling after one chime.
    [3, 21, 49, 50, 22, 35, 5], // Hits the ceiling on the very tick that would deliver the letter.
  ];
  for (const [where, ...lengths] of misses) {
    const { frame } = branch(...lengths);
    assert.equal(frame.state.result, -1);
    assert.equal(frame.state.lost, 1);
    assert.deepEqual(frame.events.map(e => [e.id, e.fields]), [['main.rg#Dropped', { where }]]);
    assert.equal(frame.cues.length, 1);
  }
});

test('holding through a miss cannot auto-launch and retrying costs the first-class grade', () => {
  const { run } = branch(28, 11, 26);
  for (let i = 0; i < 22; i++) assert.equal(run.step({ action: true }).state.result, -1);
  const reset = run.step({ action: true }).state;
  assert.deepEqual([reset.result, reset.age, reset.passed, reset.total, reset.lost], [0, 0, 0, 0, 1]);
  assert.equal(run.step({ action: true }).state.age, 0);
  run.step({});
  const again = run.step({ up: true });
  assert.deepEqual(again.events[0].fields, { attempt: 2 });
  const end = advance(again.state, inputs.slice(16, 196).map(input => !!input.action));
  assert.deepEqual(end.step(inputs[196]).events[0].fields, { score: 1484, attempts: 2 });
  for (const input of inputs.slice(197)) end.step(input);
  const { result } = end.snapshot();
  assert.deepEqual([result.title, result.score], ['Special delivery', 1484]);
  assert.match(result.detail, /2 flights/);
});

// Every point of the folded sheet lies in a sphere about its pivot, regardless
// of bank. Its centre sweeps a line segment between ticks. Check both endpoints
// whenever the sphere could overlap the rim along the flight axis.
function clearance(bell) {
  const paper = flight[0].letter;
  const radius = paper.scale * Math.max(...vertices(paper).map(p => Math.hypot(...p)));
  const rim = vertices(bell);
  const reach = radius + bell.scale * Math.max(...rim.map(([x]) => Math.abs(x)));
  // The inradius accounts for the straight facets of the 72-sided hoop.
  const bore = bell.scale * Math.min(...rim.map(([, y, z]) => Math.hypot(y, z))) * Math.cos(Math.PI / 72);
  const [x, y, z] = bell.position;
  const offset = p => Math.hypot(p[1] - y, p[2] - z);
  let margin = Infinity;
  for (let i = 1; i < flight.length; i++) {
    const a = flight[i - 1].letter.position, b = flight[i].letter.position;
    if (Math.min(a[0], b[0]) > x + reach || Math.max(a[0], b[0]) < x - reach) continue;
    margin = Math.min(margin, bore - radius - Math.max(offset(a), offset(b)));
  }
  return margin;
}

test('the entire folded glider clears all three bells and lands on its nose, keel and wingtip', () => {
  for (const bell of flight[0].bells) {
    const gap = clearance(bell);
    assert.ok(Number.isFinite(gap) && gap > 0.015, bell.id + ' clearance was ' + gap + ' m');
  }
  const sheet = vertices(flight[0].letter);
  let points;
  for (const frame of flight.slice(197)) {
    const { position, scale, yaw, turns } = frame.letter;
    const rotation = core.rotation(yaw, turns?.tilt);
    points = sheet.map(p => core.rotated(rotation, p).map((n, i) => position[i] + scale * n));
    assert.ok(points.every(([, y]) => y >= -1e-7), 'paper pierced the desk at tick ' + frame.tick);
  }
  for (const [x, z] of [[1.14687433, -0.00439129], [1.0446874, -0.00416444], [1.04109664, 0.0436296]]) {
    assert.ok(points.some(([a, b, c]) => Math.hypot(a - x, b, c - z) < 1e-6), 'missing contact at x=' + x);
  }
});
