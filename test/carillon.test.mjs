import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { createAudioMeter, describeAudioMeter, graphics, mixWav } from '../src/artifacts.mjs';
import { poseIndex } from '../src/ray-index.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-bells-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../docs/examples/carillon/', import.meta.url), root, {
    recursive: true, filter: path => !path.endsWith('build') && !path.endsWith('takes') && !path.endsWith('cache'),
  });
  const project = loadProject(root);
  const { value, evaluator } = project.game('Carillon');
  return { project, root, game: core.makeAuthoredGame(value, evaluator), targets: value.presentation.taps };
}

// Direct triangle-to-triangle distance on the hollow shell. The
// rendered meshes have already applied their relative turns. Both parts
// share a heading, so transform the axle displacement back into that frame.
function surface(parts) {
  const xyz = [];
  for (const { center, polygons } of parts) for (const poly of polygons) {
    for (let i = 2; i < poly.length; i++) for (const index of [0, i - 1, i]) {
      for (let axis = 0; axis < 3; axis++) xyz.push(center[axis] + poly[index][axis]);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(xyz), 3));
  geo.boundsTree = new MeshBVH(geo);
  return geo;
}
function gap(frame, number) {
  const item = id => frame.scene.objects.find(o => o.id === id + number);
  const bell = item('bell'), tongue = item('tongue');
  assert.equal(bell.yaw, tongue.yaw);
  assert.equal(bell.scale, tongue.scale);
  const shell = surface(bell.mesh.filter(m => m.key === 'bell/shell'));
  const clapper = surface(tongue.mesh);
  const delta = new Vector3(...tongue.position).sub(new Vector3(...bell.position))
    .applyAxisAngle(new Vector3(0, 1, 0), -bell.yaw * Math.PI / 180).divideScalar(bell.scale);
  const matrix = new Matrix4().makeTranslation(delta.x, delta.y, delta.z);
  const contact = shell.boundsTree.closestPointToGeometry(clapper, matrix);
  return contact.distance * bell.scale;
}

test('the clapper approaches the sound bow at the instant of each audible and visible strike', t => {
  const { root, game, targets } = fixture(t);
  const { commands } = JSON.parse(readFileSync(join(root, 'melody.json')));
  let count = 0, frame, maximum = 0;
  const answer = [], calls = [];
  const strikes = new Map();
  for (const { ticks, pointer } of commands) for (let i = 0; i < ticks; i++) {
    frame = game.step({ pointer });
    const event = frame.events.find(e => e.id === 'main.rg#Strike');
    assert.equal(frame.cues?.length ?? 0, event ? 1 : 0);
    if (!event) continue;
    const { key, source, correct } = event.fields;
    const [sound] = frame.cues;
    assert.ok(correct);
    assert.equal(sound.tick, frame.tick);
    assert.equal(sound.id, 'main.rg#' + targets[key - 1].label);
    assert.ok(frame.scene.objects.some(o => o.id === 'flash' + key));
    if (source === 'call') calls.push(key);
    if (source === 'echo') {
      const { x, y } = targets[key - 1];
      assert.deepEqual(pointer, { x, y, phase: 'press' });
      answer.push(key);
    }
    const distance = gap(frame, key);
    maximum = Math.max(maximum, distance);
    assert.ok(distance > 0 && distance < 0.0001, [frame.tick, key, distance].join(' '));
    count++;
    strikes.set(key, new Set([...(strikes.get(key) ?? []), source]));
  }
  assert.equal(count, 29);
  assert.deepEqual(calls, [1, 3, 5, 4, 2, 3, 1, 1, 2, 4, 5, 3]);
  assert.deepEqual(answer, calls);
  assert.ok([...strikes.values()].every(s => s.size === 3));
  assert.equal(frame.result.title, 'Perfect echo');
  assert.equal(frame.result.score, 1200);
  assert.equal(frame.tick, 432);
  t.diagnostic('Largest clapper clearance on a strike in millimeters ' + maximum * 1000);
});

test('a reminder keeps the solved prefix and a held key cannot repeat a strike', t => {
  const { game, targets } = fixture(t);
  const tap = i => game.step({ pointer: { x: targets[i].x, y: targets[i].y, phase: 'press' } });
  // Ignore notes during the call and taps outside the five instruments.
  assert.equal(tap(3).state.misses, 0);
  while (game.snapshot().tick < 60) game.step({});
  assert.deepEqual(game.step({ pointer: { x: 0.7, y: 0.88, phase: 'press' } }).events, []);
  const first = tap(0);
  assert.equal(first.state.answer, 1);
  assert.equal(first.state.points, 100);
  const wrong = tap(1);
  assert.equal(wrong.state.answer, 1);
  assert.equal(wrong.state.misses, 1);
  assert.equal(wrong.events[0].fields.correct, false);
  const ask = game.step({ pointer: { x: 0.5, y: 0.08, phase: 'press' } });
  assert.equal(ask.state.replay, 1);
  assert.equal(ask.state.answer, 1);
  const again = [];
  for (let i = 0; i < 48; i++) for (const e of game.step({}).events) again.push(e.fields.key);
  assert.deepEqual(again, [1, 3, 5]);
  const selection = game.step({ right: true });
  assert.equal(selection.state.cursor, 2);
  assert.equal(game.step({ right: true }).state.cursor, 2);
  const next = game.step({ action: true });
  assert.equal(next.state.answer, 2);
  assert.equal(next.state.points, 180);
  assert.deepEqual(game.step({ action: true }).events, []);
  const end = tap(4);
  assert.equal(end.state.bar, 1);
  assert.equal(end.events.find(e => e.id.endsWith('Answered')).fields.points, 240);
});

test('the offline instrument and the two bronze models build without a recording', async t => {
  const { project, root } = fixture(t);
  const player = build(project, project.target('Carillon'));
  assert.ok(statSync(join(root, player.output)).size < 3 * 1024 * 1024);
  for (const [name, triangles] of [['Bell', 12416], ['Tongue', 456]]) {
    const { output } = build(project, project.target(name));
    const { issues, info } = await validator.validateBytes(readFileSync(join(root, output)));
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    assert.equal(info.totalTriangleCount, triangles);
  }
});

function checkStrike(frame, shot, key, index) {
  const low = shot === 'tongues' || shot === 'bronze';
  const actor = frame.objects.find(o => o.id === (low ? 'tongue' : 'seal') + key);
  // Track the clapper ball in the low angles, the enamel in every other shot.
  const part = actor.mesh[low ? 1 : 0];
  const { eye, size } = frame.view;
  const { right, up, forward } = graphics.cameraBasis(frame.view);
  const axes = [right, up, forward].map(v => new Vector3(...v));
  const yaw = new Vector3(0, 1, 0);
  const delta = new Vector3(...actor.position).sub(new Vector3(...eye));
  const fromEye = p => new Vector3(...p).multiplyScalar(actor.scale)
    .applyAxisAngle(yaw, actor.yaw * Math.PI / 180).add(delta);
  const center = fromEye(part.center);
  const hit = {};
  index(frame.objects).cast(eye, center.clone().normalize().toArray(), 0.05, 50000, hit);
  assert.equal(hit.instance?.id, actor.id, `${shot} hides ${actor.id}`);
  const tangent = Math.tan(size * Math.PI / 360);
  let margin = Infinity;
  for (const face of graphics.faces(part)) for (const p of face.points) {
    const v = fromEye(p), height = v.dot(axes[2]) * 2 * tangent;
    assert.ok(height > 0);
    margin = Math.min(margin, 0.5 - Math.abs(v.dot(axes[0]) * 9 / 16 / height), 0.5 - Math.abs(v.dot(axes[1]) / height));
  }
  return margin;
}

test('Afterglow preserves the live performance across twelve cameras and scores each reply', t => {
  const { root, project } = fixture(t);
  const info = capture(project, 'Carillon', 'takes/bells.take', undefined, 'melody.json');
  assert.equal(info.ticks, 432);
  assert.equal(info.events, 33);
  assert.equal(info.audioCues, 29);
  assert.equal(replay(loadProject(root), 'Carillon', info.replay).ticks, info.ticks);
  const fresh = loadProject(root);
  const film = core.timeline(fresh.plan(fresh.target('Afterglow')).value);
  const take = film.segments[0].clip.take;
  assert.equal(film.shots.length, 12);
  assert.deepEqual(film.duration, core.fraction(18n));
  const strikes = take.events.filter(e => e.id === 'main.rg#Strike');
  const picks = film.audio.filter(e => e.bus.name === 'mandola');
  const index = poseIndex(part => graphics.faces(part, true), undefined, true, core.triangleCount);
  let minimum = 1;
  for (const { tick, fields } of strikes) {
    const time = core.fraction(BigInt(tick), 24n);
    const shot = film.shots.findLast(s => core.compare(s.start, time) <= 0);
    const frame = film.sample(time);
    assert.ok(!frame.objects.some(o => /^(choice|flash|rays)/.test(o.id)));
    minimum = Math.min(minimum, checkStrike(frame, shot.name, fields.key, index));
    if (fields.source === 'echo') {
      for (const ms of [12, 256]) {
        const start = core.add(time, core.fraction(BigInt(ms), 1000n));
        assert.ok(picks.some(e => !core.compare(e.start, start)), `Missing reply at ${tick} + ${ms} ms`);
      }
    }
  }
  assert.equal(strikes.length, 29);
  t.diagnostic('Smallest picture margin around a ringing emblem or clapper ' + minimum);
  assert.ok(minimum > 0.035);
  assert.deepEqual(film.audioBuses.map(b => b.name), ['mandola', 'strings', 'tower']);
  const whole = core.timeline([{ kind: 'take', take, start: core.zero, end: film.duration, duration: film.duration }]);
  const tower = mixWav(film, 48000, core.zero, film.duration, { bus: 'tower' });
  assert.equal(tower.compare(mixWav(whole)), 0);
  const meter = createAudioMeter();
  const pcm = mixWav(film, 48000, core.zero, film.duration, { meter });
  assert.equal(pcm.length, 44 + 48000 * 18 * 4);
  assert.equal(pcm.readUInt32LE(pcm.length - 4), 0);
  assert.deepEqual(describeAudioMeter(meter).clippedSamples, [0, 0]);
});
