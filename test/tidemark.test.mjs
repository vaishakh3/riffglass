import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-tidemark-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../docs/examples/tidemark/', import.meta.url), root, {
    recursive: true, filter: path => statSync(path).isDirectory() || /\.(?:rg|json)$/.test(path),
  });
  return { root, project: loadProject(root) };
}

test('Tidemark scores at the crossing, adds a penalty per miss and ends coasting', t => {
  const { project } = fixture(t);
  const { value, evaluator } = project.game('Tidemark');
  const world = core.makeAuthoredGame(value, evaluator);
  const start = world.snapshot();
  assert.equal(start.music.length, 4);
  assert.equal(start.scene.objects.find(o => o.id === 'foil').mesh.length, 42);
  // Enter inside the gate and leave outside in the same tick. The inverse case is a miss.
  for (const [x, drift, expected] of [[2.214, 10, true], [2.29, -10, false]]) {
    const state = { ...start.state, tick: 48, x, progress: 25.99, speed: 16, drift };
    const turn = core.makeAuthoredGame(value, evaluator, { state, tick: state.tick });
    const frame = turn.step({ right: drift > 0, left: drift < 0, up: true });
    const { clean, offset } = frame.events[0].fields;
    assert.equal(clean, expected);
    assert.equal(frame.state.x > 2.25, expected);
    const fraction = (26 - state.progress) / (frame.state.progress - state.progress);
    assert.ok(Math.abs(offset - (x + fraction * (frame.state.x - x))) < 1e-10);
    assert.equal(frame.state.trail.length, 1);
    assert.equal(frame.cues.length, clean ? 1 : 2);
  }

  let last;
  for (let tick = 1; tick <= 650; tick++) {
    last = world.step({ up: true, right: true });
    assert.ok(last.state.trail.length <= 14);
    if (last.result) break;
  }
  assert.equal(last.state.clean, 0);
  assert.equal(last.state.gate, 9);
  assert.equal(last.tick - last.state.last, 96);
  assert.equal(last.state.trail.length, 0);
  assert.equal(last.result.title, 'Finish');
  assert.equal(last.result.score, last.state.elapsed + 18);
});

// Intersect the eye-to-canopy line with each hoop's plane. Test the annular
// frame, coloured bands and footings with clearance at twice the delivery rate.
function checkGateSightlines(sample, time) {
  const { view, objects } = sample(time);
  const [bx, by, bz] = objects.find(o => o.id === 'foil').position;
  const [x, y, z] = view.eye;
  for (const { id, position: [gx, gy, gz] } of objects) {
    if (!id.startsWith('gate') || bz === z) continue;
    const fraction = (gz - z) / (bz - z);
    if (fraction < 0 || fraction > 1) continue;
    const ix = x + fraction * (bx - x) - gx;
    const iy = y + fraction * (by + 0.43 - y) - gy;
    const radius = Math.hypot(ix, iy - 0.68);
    const hoop = radius > 3.1 && radius < 4.22;
    const post = Math.abs(Math.abs(ix) - 3.66) < 0.88 && iy < 1.65;
    assert.ok(!hoop && !post, `${id} obstructs the boat at ${core.show(time)} seconds`);
  }
}

test('the recorded route clears all nine gates, replays and cuts a 12 second film with a path-driven wake', t => {
  const { root, project } = fixture(t);
  const info = capture(project, 'Tidemark', 'takes/trial.take', undefined, 'trial.json');
  assert.equal(info.ticks, 486);
  assert.ok(statSync(join(root, info.output)).size < 24 * 1024 * 1024);
  const take = JSON.parse(readFileSync(join(root, info.output)));
  const gates = take.events.filter(event => event.id.endsWith('#Crossing'));
  assert.equal(gates.length, 9);
  assert.ok(gates.every(({ fields }, i) => fields.clean && fields.gate === i + 1));
  const finish = take.events.at(-1);
  assert.ok(finish.id.endsWith('#Finish'));
  assert.equal(finish.tick, 390);
  assert.equal(finish.fields.seconds.toFixed(2), '12.98');
  assert.equal(take.audio.sounds.length, 10);
  assert.equal(take.audio.cues.length, 24);
  const digest = replay(loadProject(root), 'Tidemark', info.replay);
  assert.equal(digest.ticks, info.ticks);
  assert.equal(digest.digest, JSON.parse(readFileSync(join(root, info.replay))).checkpoints.at(-1)[1]);

  const ready = loadProject(root);
  const film = core.timeline(ready.plan(ready.target('Strait')).value);
  assert.deepEqual(film.duration, core.fraction(12n));
  assert.deepEqual(film.shots.map(({ name }) => name), ['ignition', 'into-the-sun', 'viaduct', 'cross-current', 'sprint', 'finish']);
  assert.deepEqual(film.audioBuses.map(bus => bus.name), ['air', 'drums', 'live', 'score']);
  const frame = film.sample(core.decimal(5.5));
  assert.equal(frame.objects.find(o => o.id === 'foil').mesh.length, 52);
  const sea = frame.objects.find(o => o.id === 'sea');
  const wake = sea.waved[0].waves[1];
  assert.equal(wake.path.length, take.samples.length);
  for (const [tick, [, , poses]] of take.samples.entries()) {
    const boat = poses.find(row => row[0] === 'foil');
    assert.deepEqual(wake.path[tick], [tick / 30, boat[2], boat[4] + 125]);
  }
  for (let i = 0; i < 576; i++) checkGateSightlines(film.sample, core.fraction(BigInt(i), 48n));
});

test('Tidemark ships a compact offline game and five glTF assets with two levels of boat detail', async t => {
  const { root, project } = fixture(t);
  const html = build(project, project.target('Tidemark'));
  assert.ok(statSync(join(root, html.output)).size < 2.5 * 1024 * 1024);
  const models = {};
  for (const name of ['Racer', 'Hydrofoil', 'Halo', 'Tower', 'Wheel']) {
    const result = build(project, project.target(name));
    const glb = readFileSync(join(root, result.output));
    const { issues, info } = await validator.validateBytes(glb);
    assert.equal(issues.numErrors, 0, name);
    assert.equal(issues.numWarnings, 0, name);
    models[name] = info.totalTriangleCount;
    assert.ok(models[name] > 0);
  }
  assert.equal(models.Racer, 2944);
  assert.equal(models.Hydrofoil, 12048);
});
