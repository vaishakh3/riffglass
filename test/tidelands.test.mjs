import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { graphics, mixWav } from '../src/artifacts.mjs';
import { createGameInput } from '../src/game-input.mjs';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

const source = new URL('../docs/examples/tidelands/', import.meta.url);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-tidelands-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(source, root, {
    recursive: true,
    filter: path => !['takes', 'build'].includes(basename(path)) &&
      (statSync(path).isDirectory() || path.endsWith('.rg') ||
        ['riffglass.json', 'riffglass.lock.json', 'route.json'].includes(basename(path))),
  });
  return { root, project: loadProject(root) };
}

function hold(game, input, ticks) {
  for (let i = 0; i < ticks; i++) game.step(input);
  return game.snapshot();
}

test('the touch buttons and gamepad produce the same commands as the reference keyboard run', () => {
  const touch = createGameInput(false), pad = createGameInput(false);
  const controller = { index: 0, mapping: 'standard', connected: true, axes: [0, 0], buttons: [] };
  pad.usePad(controller);
  const buttons = pad.current().buttons;
  const { commands } = JSON.parse(readFileSync(new URL('route.json', source)));
  for (const { keys, ticks } of commands) {
    for (const action of touch.actions) {
      const active = keys.includes(action);
      touch.pointer(action, buttons[action], active);
      controller.buttons[buttons[action]] = { pressed: active };
    }
    pad.usePad(controller);
    for (let i = 0; i < ticks; ++i) {
      const actual = touch.sample();
      assert.deepEqual(actual, pad.sample());
      assert.deepEqual(touch.actions.filter(k => actual[k]), keys);
    }
  }
});

test('a ferry can stop, look around, back out and recover a missed buoy', t => {
  const { project } = fixture(t);
  const { value, evaluator } = project.game('Tidelands');
  const game = core.makeAuthoredGame(value, evaluator);
  const initial = game.snapshot();
  const deck = game.step({ action: true });
  assert.equal(deck.state.deck, true);
  assert.equal(deck.cues[0].id, 'score.rg#Whistle');
  const turn = hold(game, { action: true, axes: [0.5, 1] }, 56);
  assert.equal(turn.state.tilt, 51);
  assert.ok(turn.state.pan < -70 && turn.state.pan > -80);
  assert.deepEqual(turn.state.at, initial.state.at);
  assert.notDeepEqual(turn.scene.view, deck.scene.view);
  assert.ok(!turn.cues);
  const stern = hold(game, { down: true, right: true }, 55);
  assert.equal(stern.state.deck, false);
  assert.equal(stern.state.at.z, 26.93);
  assert.ok(stern.state.at.x > 4.4 && stern.state.at.x < 4.5);
  const missed = hold(game, { up: true }, 111);
  assert.ok(missed.state.at.z < 10);
  assert.equal(missed.state.rung, 0);
  assert.ok(!missed.result);
  assert.equal(missed.scene.objects.some(o => o.id === 'call0'), true);
  hold(game, { left: true }, 60);
  const recovered = hold(game, { down: true }, 127);
  assert.ok(recovered.state.at.z > 14);
  assert.equal(recovered.state.rung, 1);
  assert.ok(recovered.state.wheel > missed.state.wheel);
  assert.equal(recovered.scene.objects.some(o => o.id === 'call1'), true);
});

// Clip each face to a strip of the channel. Its lowest point must be an
// original vertex or an intersection with one of the two sides of the strip.
function clearance(mesh, halfWidth) {
  let bottom = Infinity;
  for (const part of mesh) for (const { points } of graphics.faces(part)) {
    for (const [i, [x, y]] of points.entries()) {
      const [u, v] = points[(i + 1) % points.length];
      if (Math.abs(x) <= halfWidth) bottom = Math.min(bottom, y);
      if (x === u) continue;
      for (const edge of [-halfWidth, halfWidth]) {
        const t = (edge - x) / (u - x);
        if (t > 0 && t < 1) bottom = Math.min(bottom, y + t * (v - y));
      }
    }
  }
  return bottom;
}

test('the route rings three bells in order, clears the span and restores a mid-turn save', t => {
  const { project } = fixture(t);
  const { value, evaluator } = project.game('Tidelands');
  const game = core.makeAuthoredGame(value, evaluator);
  const codec = createGameSaveCodec(project.program.declarations, value, core, evaluator);
  const { commands } = JSON.parse(project.read('route.json'));
  const tones = [], events = [];
  const underside = clearance(project.plan(project.target('Arch')).value, 4.5);
  assert.ok(Number.isFinite(underside) && underside > 3.2);
  let restored, active = 0, full = 0, passing = 0;
  const detail = new Map(['workshop', 'loft', 'tower', 'bridge'].map(id => [id, new Set()]));
  for (const { ticks, keys } of commands) {
    const input = Object.fromEntries(keys.map(key => [key, true]));
    for (let i = 0; i < ticks; ++i) {
      const frame = game.step(input);
      const { state, scene, tick } = frame;
      assert.equal(!!frame.result, tick === 360);
      assert.ok(scene.objects.length <= 234);
      assert.ok(state.trail.length <= 11);
      for (const object of scene.objects) {
        // A rigid turn preserves topology. Count the instanced mesh without baking all vertices.
        const mesh = object.instance?.mesh ?? object.mesh;
        const tris = core.triangleCount(mesh);
        active += tris;
        full += core.triangleCount(object.full ?? mesh);
        detail.get(object.id)?.add(tris);
      }
      // Include the bow and stern in the approach. Posed mesh bounds
      // already include pitch and roll. Apply heading and translation here.
      if (Math.abs(state.at.z) <= 4.6) {
        passing++;
        for (const id of ['ferry', 'leftPaddle', 'rightPaddle']) {
          const part = scene.objects.find(o => o.id === id);
          const [xs, ys, zs] = graphics.bounds(part.mesh);
          const angle = part.yaw * Math.PI / 180;
          for (const x of xs) for (const z of zs) {
            const side = x * Math.cos(angle) + z * Math.sin(angle);
            assert.ok(Math.abs(part.position[0] + part.scale * side) < 4.5);
          }
          assert.ok(underside - part.position[1] - part.scale * ys[1] > 0.6);
        }
      }
      const [x, y, z] = scene.view.eye;
      if (Math.abs(z) <= 1.5) assert.ok(Math.abs(x) < 4.5 && y + 0.2 < underside);
      for (const e of frame.events) {
        events.push([e.tick, e.id]);
        if (e.id === 'main.rg#Toll') {
          const mark = scene.objects.find(o => o.id === 'bell' + (e.fields.index - 1));
          const d = Math.hypot(mark.position[0] - state.at.x, mark.position[2] - state.at.z);
          assert.ok(d < 3.89 && Math.abs(d - e.fields.distance) < 1e-10);
        }
      }
      for (const c of frame.cues ?? []) tones.push([c.tick, c.id]);
      if (tick === 97) {
        const saved = codec.encode(frame);
        assert.ok(saved.length < 8192);
        restored = core.makeAuthoredGame(value, evaluator, codec.decode(saved));
      } else if (restored) {
        const other = restored.step(input);
        assert.deepEqual(other.state, state);
        assert.deepEqual(other.events, frame.events);
        assert.deepEqual(other.cues, frame.cues);
      }
    }
  }
  assert.ok(passing > 40);
  assert.deepEqual(events, [[55, 'main.rg#Toll'], [129, 'main.rg#Toll'], [198, 'main.rg#Toll'], [284, 'main.rg#Arrived']]);
  assert.deepEqual(tones, [[1, 'score.rg#Whistle'], [55, 'score.rg#BellWest'], [129, 'score.rg#BellEast'],
    [198, 'score.rg#BellNorth'], [284, 'score.rg#Landing'], [284, 'score.rg#Fenders']]);
  for (const [id, levels] of detail) assert.equal(levels.size, 2, id);
  assert.ok(active < full * 0.85, 'selecting distant scenery must save at least 15% of stage triangles');
  const last = game.snapshot();
  assert.equal(last.tick, 360);
  assert.equal(last.state.at.z, -24.06);
  assert.ok(Math.abs(last.state.at.x - 1.61) <= 1.122);
  assert.equal(last.state.trail.length, 0);
  assert.equal(last.result.title, 'Evening express');
  assert.equal(last.result.score, 284 / 30);
});

test('the standalone player and nine GLB targets build before any take exists', async t => {
  const { root, project } = fixture(t);
  const page = build(project, project.target('Tidelands'));
  assert.ok(statSync(join(root, page.output)).size < 3 * 1024 * 1024);
  const heights = {}, models = [...project.program.exports.values()].filter(item => item.type === 'Mesh');
  assert.equal(models.length, 9);
  for (const target of models) {
    const { output, manifest } = build(project, target);
    const { info, issues } = await validator.validateBytes(readFileSync(join(root, output)));
    assert.equal(issues.numErrors + issues.numWarnings, 0, target.name);
    const { asset } = JSON.parse(project.read(manifest));
    assert.equal(info.totalTriangleCount, asset.triangles);
    assert.ok(asset.triangles > 100 && asset.triangles < 13_000);
    assert.ok(asset.parts.length > 0);
    heights[target.name] = asset.bounds[1][1];
    if (target.name === 'Arch') assert.ok(asset.bounds[0][0] < -9 && asset.bounds[0][1] > 9);
    if (target.name === 'Packet') assert.ok(asset.parts.some(p => p.key === 'starboard/blades'));
  }
  assert.ok(heights.Workshop < heights.Loft && heights.Loft < heights.Tower);
});

test('standalone recipes support seeded, scaled, recoloured and lightweight variants', t => {
  const { root } = fixture(t);
  const recipes = `use "wharf.rg"
use "ferry.rg"
use "headland.rg"
const Shed = StiltHouse(HouseKind.Loft(), 7.1m, Lacquer(wall = "#215249"))
const Jetty = Pier(4m, 2.7m, "#67403a")
const Span = MoonBridge(14m, 3.14m, "#198f84")
const LaunchKit = Ferry("#118ece", "#ffb321")
const Sapling = ShorePine(44, 2.85m)
const Tree = ShorePine(44, 5.7m)
const Grove = ShorePine(92, 5.7m)
const Rock = Stack(12, 3.8m, 3.3m)
const Shore = Sedge(173)
const Ridge = Headland(43, 7.2m)
const Light = Ferry("#118ece", "#ffb321", false)
const Sparse = ShorePine(44, 5.7m, detailed = false)
const Quick = MoonBridge(14m, 3.14m, "#198f84", false)
const Far = StiltHouse(HouseKind.Loft(), 7.1m, detailed = false)
`;
  const names = [...recipes.matchAll(/^const (\w+) =/gm)].map(match => match[1]);
  const exports = names.map(name => 'export ' + name + ' to "' + name + '.glb"').join('\n');
  const project = loadProject(root, new Map(), { overlay: new Map([['main.rg', recipes + exports]]) });
  const asset = name => project.plan(project.target(name)).value;
  const meshes = Object.fromEntries(names.map(name => [name, asset(name)]));
  assert.ok(meshes.LaunchKit.some(p => p.key === 'hull' && p.color === '#118ece'));
  assert.ok(meshes.Shed.some(p => p.color === '#215249'));
  assert.ok(meshes.Span.some(p => p.color === '#198f84'));
  const top = mesh => graphics.bounds(mesh)[1][1];
  assert.ok(Math.abs(2 * top(meshes.Sapling) - top(meshes.Tree)) < 1e-8);
  assert.deepEqual(asset('Tree'), meshes.Tree);
  assert.notDeepEqual(graphics.bounds(meshes.Tree), graphics.bounds(meshes.Grove));
  assert.ok(Math.abs(top(meshes.Jetty) - 1.4) < 1e-9);
  for (const [near, far] of [['LaunchKit', 'Light'], ['Tree', 'Sparse'], ['Span', 'Quick'], ['Shed', 'Far']]) {
    assert.ok(core.triangleCount(meshes[near]) > 2 * core.triangleCount(meshes[far]), near);
  }
});

test('shore and paint controls keep other models and the course intact', t => {
  const { root, project } = fixture(t);
  const overlay = new Map([
    ['inlet.rg', project.read('inlet.rg').toString().replace('control(625,', 'control(9999,')
      .replace('#d43320', '#255848')],
    ['ferry.rg', project.read('ferry.rg').toString().replace('#ec481a', '#2e69a3')],
  ]);
  const variant = loadProject(root, new Map(), { overlay });
  for (const name of ['Packet', 'Arch', 'Workshop', 'Loft', 'Tower', 'Tree', 'Basalt', 'Grass', 'Summit']) {
    const before = project.plan(project.target(name));
    const after = variant.plan(variant.target(name));
    if (name === 'Packet' || name === 'Arch') {
      assert.notEqual(after.fingerprint, before.fingerprint);
      const paint = name === 'Packet' ? '#2e69a3' : '#255848';
      assert.equal(after.parameters[0].value, paint);
      assert.ok(after.value.some(part => part.color === paint));
      assert.equal(core.triangleCount(after.value), core.triangleCount(before.value));
    } else {
      assert.equal(after.fingerprint, before.fingerprint, name);
    }
  }
  function stage(p) {
    const { value, evaluator } = p.game('Tidelands');
    return new Map(core.makeAuthoredGame(value, evaluator).snapshot().scene.objects.map(o => [o.id, o.position]));
  }
  const original = stage(project), changed = stage(variant);
  assert.deepEqual([...changed.keys()], [...original.keys()]);
  for (const id of ['pine0', 'cliff5', 'islet4']) assert.notDeepEqual(changed.get(id), original.get(id));
  for (const id of ['ferry', 'bridge', 'workshop', 'loft', 'tower', 'bell0', 'bell1', 'bell2']) {
    assert.ok(original.has(id));
    assert.deepEqual(changed.get(id), original.get(id));
  }
});

test('the captured arrival and its sound survive six camera shots on one unbroken clock', t => {
  const { root, project } = fixture(t);
  const saved = capture(project, 'Tidelands', 'takes/evening.take', undefined, 'route.json', { compact: true });
  assert.equal(saved.events, 4);
  assert.equal(saved.audioCues, 6);
  assert.equal(saved.ticks, 360);
  const packed = JSON.parse(project.read(saved.output));
  assert.equal(packed.format, 'riffglass.stage-take/3');
  assert.ok(statSync(join(root, saved.output)).size < 22 * 1024 * 1024);
  const rows = packed.samples.flatMap(frame => frame[2]);
  assert.ok(rows.filter(row => row === null || Number.isInteger(row)).length > rows.length * 0.8);
  const proof = replay(project, 'Tidelands', saved.replay);
  assert.equal(proof.ticks, 360);
  const ready = loadProject(root);
  const film = core.timeline(ready.plan(ready.target('EveningService')).value);
  assert.deepEqual(film.duration, core.fraction(12n));
  assert.deepEqual(film.shots.map(s => s.name), ['inlet', 'signal', 'bridge', 'loft', 'mooring', 'evening']);
  const take = film.segments[0].clip.take;
  const landing = film.audio.find(item => item.media.id === 'score.rg#Landing');
  const arrival = take.events.find(e => e.id === 'main.rg#Arrived');
  assert.deepEqual(landing.start, core.tickTime(arrival.tick, take.tickRate));
  for (const { start } of film.shots) {
    const frame = film.sample(start);
    assert.ok(frame.objects.find(o => o.id === 'ferry'));
    assert.ok(frame.objects.find(o => o.id === 'leftPaddle'));
    assert.ok(frame.objects.find(o => o.id === 'bridge'));
  }
  const exact = core.asNumber(landing.start) * 24;
  const prior = film.sample(core.frameTime(Math.ceil(exact) - 1, core.fraction(24n)));
  assert.ok(prior.objects.find(o => o.id === 'ferry').position[2] > -24.06);
  const dock = film.sample(core.frameTime(Math.ceil(exact), core.fraction(24n)));
  assert.equal(dock.objects.find(o => o.id === 'ferry').position[2], -24.06);
  const full = core.timeline([{ kind: 'take', take, start: core.zero, end: film.duration, duration: film.duration }]);
  const wav = mixWav(film);
  assert.equal(wav.length, 44 + 4 * 576_000);
  assert.equal(wav.compare(mixWav(full)), 0);
});

test('a longer crossing moves the camera cuts, landing cue and final frame together', t => {
  const { root, project } = fixture(t);
  const { commands } = JSON.parse(project.read('route.json'));
  const look = [{ keys: ['action'], ticks: 1 }, { keys: ['right', 'action'], ticks: 54 }, { keys: [], ticks: 5 }];
  project.write('tour.json', JSON.stringify({ commands: look.concat(commands) }));
  capture(project, 'Tidelands', 'takes/evening.take', undefined, 'tour.json', { compact: true });
  const cut = loadProject(root);
  const film = core.timeline(cut.plan(cut.target('EveningService')).value);
  assert.deepEqual(film.duration, core.fraction(14n));
  const landing = film.audio.find(item => item.media.id === 'score.rg#Landing');
  assert.deepEqual(landing.start, core.tickTime(344, 30));
  assert.deepEqual(film.shots[1].start, core.fraction(557n, 150n));
  assert.deepEqual(film.shots.at(-1).start, core.fraction(872n, 75n));
  assert.deepEqual(film.shots.at(-1).end, film.duration);
});

test('Evening Service ties the shipped movie to the downloaded 360-tick crossing', () => {
  const json = file => JSON.parse(readFileSync(new URL(file + '.json', source)));
  const { crossing, gameBytes, models, capture, cut, movie } = json('verified');
  const browser = json('browser'), shot = json('animation');
  const bytes = readFileSync(new URL('../../benchmarks/demos/tidelands/Evening.mp4', source));
  const { audio, comparison, sha256, video, warnings } = movie.verification;
  assert.equal(hash(bytes), sha256);
  assert.equal(browser.offline, true);
  assert.equal(browser.bytes, gameBytes);
  assert.equal(browser.tick, crossing.ticks);
  assert.equal(crossing.ticks, 360);
  assert.equal(browser.replay, capture.replayDigest);
  assert.equal(browser.recording.sha256, capture.sha256);
  assert.deepEqual(browser.recording.bells, [55, 129, 198]);
  assert.equal(browser.recording.arrival, cut.arrivalTick);
  assert.equal(browser.recording.shots, cut.shots.length);
  assert.equal(cut.shots.length, 6);
  assert.equal(Object.keys(browser.buffers).length, capture.sounds);
  assert.equal(cut.sightlines.flags, 0);
  assert.equal(cut.stereoPairs, video.frames * 2000);
  assert.deepEqual([video.frames, video.width, video.height, video.rate], [288, 480, 270, '24']);
  assert.equal(comparison.digestInManifest, true);
  assert.ok(comparison.meanSSIM >= 0.98);
  assert.equal(movie.landingLag.samples, 0);
  assert.ok(movie.landingLag.correlation > 0.99);
  assert.equal(audio.comparedSamples, cut.stereoPairs);
  assert.deepEqual(audio.decoded.clippedSamples, [0, 0]);
  assert.deepEqual(warnings, []);
  const count = values => Object.values(values).reduce((sum, model) => sum + model.triangles, 0);
  assert.equal(Object.keys(models).length, 9);
  assert.equal(count(models), count(json('blender').models));
  assert.equal(shot.poses, shot.frames * (shot.scene.objects + 1));
  assert.ok(shot.maxDistanceMetres < 0.00001);
});
