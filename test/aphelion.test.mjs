import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { createAudioMeter, describeAudioMeter, graphics, mixWav } from '../src/artifacts.mjs';
import { commandInput } from '../src/game-recording.mjs';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-aphelion-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of ['main.rg', 'table.rg', 'riffglass.json', 'riffglass.lock.json', 'route.json']) {
    cpSync(new URL('../docs/examples/aphelion/' + file, import.meta.url), join(root, file));
  }
  const project = loadProject(root);
  const { language, value, evaluator } = project.game('Aphelion');
  const start = saved => core.makeAuthoredGame(value, evaluator, saved);
  return { project, root, start, value, evaluator, language };
}

function project(view, vector, radius = 0) {
  const basis = graphics.cameraBasis(view);
  const look = side => side.reduce((sum, c, i) => sum + c * (vector[i] - view.eye[i]), 0);
  const depth = look(basis.forward), x = look(basis.right), y = look(basis.up);
  const lens = view.mode === 'perspective';
  const z = lens ? depth : 1;
  const height = lens ? 2 * Math.tan(view.size * Math.PI / 360) : view.size;
  const width = height * 16 / 9;
  // Extrema of the tangent rays in each camera plane for an actual sphere.
  const d = z * z - radius * radius;
  const extent = p => lens ? (Math.abs(p) * z + radius * Math.sqrt(d + p * p)) / d : Math.abs(p) + radius;
  const margin = Math.min(0.5 - extent(x) / width, 0.5 - extent(y) / height);
  return { x: 0.5 + x / (z * width), y: 0.5 - y / (z * height), margin, depth };
}


const position = (scene, id) => scene.objects.find(o => o.id === id).position;
const near = (a, b, epsilon = 1e-8) => assert.ok(Math.abs(a - b) < epsilon, `${a} vs ${b}`);

function aim(view, from, angle) {
  const radians = Math.PI * angle / 180;
  const { x, y } = project(view, [from[0] + 0.56 * Math.cos(radians), 0.145, from[2] + 0.56 * Math.sin(radians)]);
  return { x, y, phase: 'press' };
}

test('the projected guide predicts every center through the final bank, including a save mid-roll', t => {
  const { root, value, evaluator, language, start } = fixture(t);
  const codec = createGameSaveCodec(JSON.parse(language), value, core, evaluator);
  const game = start();
  const { commands } = JSON.parse(readFileSync(join(root, 'route.json')));
  let frame = game.snapshot(), dots, saved, index = 0;
  const stops = [], rails = [];
  for (const command of commands) for (let i = 0; i < command.ticks; i++) {
    const input = commandInput(command);
    if (input.action) {
      dots = frame.hud.slice(5);
      assert.equal(dots.at(-1).color, '#94ffcc');
      index = 0;
    }
    frame = game.step(input);
    if (saved) {
      const restored = saved.step(input);
      assert.deepEqual(restored.state, frame.state);
      assert.deepEqual(restored.events, frame.events);
      assert.deepEqual(restored.cues, frame.cues);
    }
    if (dots) {
      const dot = dots[index++];
      const p = project(frame.scene.view, position(frame.scene, 'moon'));
      near(p.x, dot.x + dot.width / 2);
      near(p.y, dot.y + dot.height / 2);
      if (frame.state.judge) {
        assert.equal(index, dots.length);
        stops.push(index);
        dots = undefined;
      }
    }
    for (const { id, fields } of frame.events) {
      const bank = id === 'main.rg#Bank';
      if (!bank && id !== 'main.rg#Touch') continue;
      const cue = frame.cues.find(c => c.id === (bank ? 'main.rg#Knock' : 'main.rg#Click'));
      near(cue.fraction, fields.fraction);
      assert.ok(fields.fraction > 0 && fields.fraction < 1);
      if (bank) {
        rails.push(fields.rail);
        if (fields.rack === 3 && fields.number === 1) saved = start(codec.decode(codec.encode(frame)));
      } else assert.ok(fields.won);
    }
  }
  assert.deepEqual(rails, ['north', 'south', 'north']);
  assert.deepEqual(stops, [16, 23, 44]);
  assert.equal(frame.result.title, 'Perfect orbit');
  assert.equal(frame.result.score, 3000);
  assert.deepEqual(saved.snapshot().result, frame.result);
});

test('fine steering, button taps and a failed corner shot keep the player in control', t => {
  const { start, value } = fixture(t);
  const game = start();
  const tap = i => {
    const { x, y } = value.presentation.taps[i];
    return game.step({ pointer: { x, y, phase: 'press' } });
  };
  near(game.step({ up: true, left: true }).state.angle, 2.875);
  near(tap(2).state.angle, 3.375);
  near(tap(0).state.angle, 2.875);
  const scene = game.snapshot().scene;
  const moon = position(scene, 'moon');
  const corner = Math.atan2(-1.355 - moon[2], -2.855 - moon[0]) * 180 / Math.PI;
  const before = game.step({ pointer: aim(scene.view, moon, corner) });
  near(before.state.angle, corner);
  assert.equal(before.hud.at(-1).color, '#ff906a');
  let frame = tap(1);
  assert.equal(frame.events[0].id, 'main.rg#Release');
  const rails = [];
  while (frame.state.age && frame.tick < 85) {
    for (const event of frame.events) if (event.id.endsWith('#Bank')) rails.push(event.fields.rail);
    frame = game.step({ action: true });
  }
  assert.deepEqual(rails.sort(), ['north', 'west']);
  assert.equal(frame.state.errors, 1);
  assert.equal(frame.state.index, 0);
  assert.equal(frame.state.age, 0);
  assert.equal(game.step({ action: true }).state.age, 0);
  assert.deepEqual(frame.hud, before.hud);
  assert.equal(frame.result, undefined);
});

test('the standalone game and three GLBs build before any performance exists', async t => {
  const { root, project } = fixture(t);
  const game = build(project, project.target('Aphelion'));
  assert.ok(statSync(join(root, game.output)).size < 4 * 1024 * 1024);
  for (const [name, triangles] of [['Case', 24992], ['Moon', 4480], ['Sun', 4480]]) {
    const { output } = build(project, project.target(name));
    const { info, issues } = await validator.validateBytes(readFileSync(join(root, output)));
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    assert.equal(info.totalTriangleCount, triangles);
  }
});

const contacts = [66, 108, 150, 189, 225, 264];
const twoSubjects = ['meet', 'sundog', 'eclipse', 'meridian', 'cross', 'dusk'];

function checkCut(film, events, t) {
  assert.deepEqual(film.duration, core.fraction(13n));
  assert.deepEqual(film.shots.map(s => [s.name, core.asNumber(s.start) * 24]), [
    ['pearl', 0], ['breakaway', 30], ['meet', 54], ['meridian', 78],
    ['return', 96], ['fall', 120], ['sundog', 138], ['cross', 162],
    ['south', 180], ['climb', 198], ['north', 216], ['approach', 234],
    ['eclipse', 252], ['dusk', 276],
  ]);
  assert.equal(events.length, contacts.length);
  let minimum = 1;
  const frames = Array.from({ length: 624 }, (_, i) => i / 2);
  // The smallest margin can be between the last whole frame and the cut.
  for (const { end } of film.shots) frames.push(core.asNumber(end) * 24 - 0.0001);
  for (const frame of frames) {
    const time = core.fraction(BigInt(Math.round(frame * 10000)), 240000n);
    const shot = film.shots.findLast(s => core.compare(s.start, time) <= 0).name;
    const scene = film.sample(time);
    const moon = position(scene, 'moon'), sun = position(scene, 'sun');
    for (const p of twoSubjects.includes(shot) ? [moon, sun] : [moon]) {
      const { depth, margin } = project(scene.view, p, 0.145);
      assert.ok(depth > 0.145 && margin > 0.02, `${shot} at ${frame} margin ${margin}`);
      minimum = Math.min(minimum, margin);
    }
    const index = contacts.indexOf(frame);
    if (index === -1) continue;
    const { fields: { rail, x, z } } = events[index];
    const sound = rail ? 'main.rg#Knock' : 'main.rg#Click';
    for (const bus of ['ivory', 'wood']) {
      assert.ok(film.audio.some(c => c.bus.name === bus && c.media.id === sound &&
        core.compare(c.start, time) === 0 && core.compare(c.sourceStart, core.zero) === 0), `${bus} at ${frame}`);
    }
    if (rail) {
      near(Math.hypot(moon[0] - x, moon[2] - z), 0.145, 1e-6);
      near(['north', 'south'].includes(rail) ? Math.abs(z) : Math.abs(x), ['north', 'south'].includes(rail) ? 1.5 : 3);
    } else {
      near((moon[0] + sun[0]) / 2, x, 1e-6);
      near((moon[2] + sun[2]) / 2, z, 1e-6);
      near(Math.hypot(...moon.map((v, j) => v - sun[j])), 0.29, 1e-6);
    }
  }
  t.diagnostic('Minimum frame margin ' + (minimum * 100).toFixed(2) + '%');
}

function checkSound(film) {
  assert.deepEqual(film.audioBuses.map(b => b.name), ['felt', 'glass', 'ivory', 'piano', 'room', 'strings', 'wood']);
  const meter = createAudioMeter();
  const pcm = mixWav(film, 48000, core.zero, film.duration, { meter });
  assert.equal(pcm.length, 44 + 624000 * 4);
  assert.equal(pcm.readInt32LE(44), 0);
  assert.equal(pcm.readInt32LE(pcm.length - 4), 0);
  const levels = describeAudioMeter(meter);
  assert.deepEqual(levels.clippedSamples, [0, 0]);
  for (const peak of levels.truePeakDbtp) assert.ok(peak > -9 && peak < -3);
  // Sustain the musical voices over cuts. Test the retimed game stem
  // separately so its splice cannot hide behind an attack in the score.
  const stem = mixWav(film, 48000, core.zero, film.duration, { bus: 'ivory' });
  for (const shot of film.shots.slice(1)) {
    const offset = 44 + Math.round(48000 * core.asNumber(shot.start)) * 4;
    for (const channel of [0, 2]) {
      const p = offset + channel;
      assert.ok(Math.abs(stem.readInt16LE(p) - stem.readInt16LE(p - 4)) < 5, shot.name);
    }
  }
}

test('six recorded impacts hit their marks in the 312-frame cut and the stereo mix', t => {
  const { root, project } = fixture(t);
  const info = capture(project, 'Aphelion', 'takes/orbit.take', undefined, 'route.json', { compact: true });
  assert.deepEqual([info.ticks, info.events, info.audioCues], [252, 10, 18]);
  assert.equal(replay(loadProject(root), 'Aphelion', info.replay).ticks, 252);
  const fresh = loadProject(root);
  const film = core.timeline(fresh.plan(fresh.target('Eclipse')).value);
  const { events } = film.segments[1].clip.take;
  assert.equal(events.at(-1).fields.points, 3000);
  checkCut(film, events.filter(e => /#(Bank|Touch)$/.test(e.id)), t);
  checkSound(film);
});

test('the edit drops a miss and follows a grazing shot and three different banks', t => {
  const { root, project, start } = fixture(t);
  const view = start().snapshot().scene.view;
  const commands = [];
  for (const [from, angle] of [
    [[-1.94, 0, 0.68], 3], [[-1.94, 0, 0.68], -22.5],
    [[2.32, 0, 0.91], 145.875], [[-2.24, 0, -0.64], 27.5],
  ]) {
    commands.push({ ticks: 1, keys: ['action'], pointer: aim(view, from, angle) }, { ticks: 72, keys: [] });
  }
  writeFileSync(join(root, 'alternate.json'), JSON.stringify({ commands }));
  capture(project, 'Aphelion', 'takes/orbit.take', undefined, 'alternate.json', { compact: true });
  const fresh = loadProject(root);
  const film = core.timeline(fresh.plan(fresh.target('Eclipse')).value);
  const { events } = film.segments[1].clip.take;
  assert.equal(events.at(-1).fields.points, 2900);
  assert.equal(events.at(-1).fields.mistakes, 1);
  const hits = events.filter(e => e.tick > 73 && /#(Bank|Touch)$/.test(e.id));
  assert.deepEqual(hits.map(e => e.fields.rail ?? 'sun'), ['sun', 'south', 'sun', 'south', 'east', 'sun']);
  checkCut(film, hits, t);
});
