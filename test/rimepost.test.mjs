import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { mixWav } from '../src/artifacts.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-rimepost-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../docs/examples/rimepost/', import.meta.url), root, {
    recursive: true, filter: path => statSync(path).isDirectory() || /\.(?:rg|json)$/.test(path),
  });
  return { root, project: loadProject(root) };
}

test('Rimepost delivers the mail at the crossing and lands on the snow without drawing a bridge', t => {
  const { root, project } = fixture(t);
  const { value, evaluator } = project.game('Rimepost');
  const game = core.makeAuthoredGame(value, evaluator);
  let previous = game.snapshot(), jumps = 0, arrivals = 0;
  const { commands } = JSON.parse(readFileSync(join(root, 'route.json')));
  for (const { ticks, keys } of commands) {
    const input = Object.fromEntries(keys.map(key => [key, true]));
    for (let i = 0; i < ticks; i++) {
      const frame = game.step(input);
      const { path, rider, airTime, tick, next, stop } = frame.state;
      assert.ok(frame.scene.objects.length < 200);
      assert.ok(path.length <= 16);
      if (airTime > 0) assert.ok(path.every(k => k.tick < tick - airTime + 1));
      if (previous.state.airTime > 0 && rider.grounded) {
        jumps++;
        assert.equal(path.length, 1);
        assert.equal(path[0].tick, tick);
        assert.equal(frame.scene.objects.some(o => o.id === 'tracks'), false);
      }
      if (path.length && rider.grounded && stop < 0) {
        assert.ok(Math.abs(path.at(-1).at.y + rider.half.y - rider.at.y) < 1e-9);
      }
      if (next !== previous.state.next) {
        const { fields } = frame.events[0];
        assert.equal(fields.delivered, true);
        assert.equal(fields.number, next);
        assert.equal(fields.jump, next % 3 === 0);
        if (fields.jump) assert.ok(fields.gap > 1.2);
        else assert.ok(Math.abs(fields.gap) < 0.01);
      }
      if (stop === tick) {
        const fraction = (-118 - previous.state.rider.at.z) / (rider.at.z - previous.state.rider.at.z);
        assert.ok(fraction > 0 && fraction < 1);
        assert.equal(frame.state.time, (tick - 1 + fraction) / 30);
        assert.equal(frame.events[0].fields.letters, 9);
        arrivals++;
      }
      previous = frame;
    }
  }
  assert.equal(jumps, 3);
  assert.equal(arrivals, 1);
  assert.equal(previous.tick, 484);
  assert.equal(previous.result.title, 'Golden wings');
  assert.equal(previous.result.score.toFixed(2), '13.88');
});

test('a missed route stays within the banks and the camera comes around on the clear side', t => {
  const { project } = fixture(t);
  const { value, evaluator } = project.game('Rimepost');
  for (const dir of [-1, 1]) {
    const game = core.makeAuthoredGame(value, evaluator);
    let frame = game.snapshot(), misses = 0;
    for (let i = 0; !frame.result && i < 600; i++) {
      frame = game.step({ up: true, left: dir < 0, right: dir > 0 });
      const { rider, tick, stop } = frame.state;
      assert.ok(Math.abs(rider.at.x) < 8.857);
      if (stop < 0 && frame.events.length) {
        assert.equal(frame.events[0].fields.delivered, false);
        misses++;
      }
      if (stop >= 0 && tick - stop > 6) {
        assert.equal(frame.state.direction, dir);
        assert.ok((frame.scene.view.eye[0] - rider.at.x) * dir < 0);
      }
    }
    assert.equal(misses, 9);
    assert.equal(frame.result.title, 'Winter post');
    assert.equal(frame.result.score, frame.state.time + 18);
  }
});

test('the player and the three alpine assets build without a recorded run', async t => {
  const { root, project } = fixture(t);
  const player = build(project, project.target('Rimepost'));
  assert.ok(statSync(join(root, player.output)).size < 2.5 * 1024 * 1024);
  for (const name of ['Pip', 'Chalet', 'Car']) {
    const { output } = build(project, project.target(name));
    const bytes = readFileSync(join(root, output));
    const { issues, info } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    assert.ok(info.totalTriangleCount > 0);
    if (name === 'Pip') assert.equal(info.totalTriangleCount, 21320);
  }
});

test('First Light cuts one recording into ten shots with the original timing and sound', t => {
  const { root, project } = fixture(t);
  const info = capture(project, 'Rimepost', 'takes/sunrise.take', undefined, 'route.json');
  const saved = JSON.parse(readFileSync(join(root, info.output)));
  assert.equal(saved.format, 'riffglass.stage-take/3');
  assert.equal(info.events, 10);
  assert.equal(info.sounds, 10);
  assert.equal(info.audioCues, 22);
  assert.equal(replay(loadProject(root), 'Rimepost', info.replay).ticks, 484);
  const fresh = loadProject(root);
  const film = core.timeline(fresh.plan(fresh.target('FirstLight')).value);
  assert.deepEqual(film.duration, core.fraction(16n));
  assert.equal(film.shots.length, 10);
  const take = film.segments[0].clip.take;
  const whole = core.timeline([{ kind: 'take', take, start: core.fraction(0n),
    end: film.duration, duration: film.duration }]);
  const mix = mixWav(film);
  assert.equal(mix.length, 44 + 16 * 48_000 * 4);
  assert.equal(mix.compare(mixWav(whole)), 0, 'music phase and bell tails survive every cut');
  assert.equal(film.shots.at(-1).name, 'postmark');
  for (const { start } of film.shots) {
    const frame = film.sample(start);
    assert.ok(frame.objects.some(o => o.id === 'head'));
  }
});
