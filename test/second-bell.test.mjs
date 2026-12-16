import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stageCut } from '../docs/examples/tidelands/create-cut.mjs';
import { encodeGlb, graphics, meshBuffers, mixWav, sampleBoundary } from '../src/artifacts.mjs';
import { applyControlPatch } from '../src/control-value.mjs';
import { framing } from '../src/framing.mjs';
import { proposeControl } from '../src/project-controls.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

const source = new URL('../docs/examples/tidelands/', import.meta.url);
const at = frame => core.tickTime(frame, 24);
const plan = (p, name) => p.plan(p.target(name));
const takePath = 'takes/evening.take';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-second-bell-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function checkClocks(project, delay) {
  const trailer = plan(project, 'SecondBell');
  const film = core.timeline(trailer.value);
  assert.deepEqual(trailer.fps, core.fraction(24n));
  assert.deepEqual(film.duration, at(96));
  assert.deepEqual(film.shots.map(s => s.name), ['paddle', 'buoy', 'bridge', 'quay']);
  const take = film.segments[0].clip.take;
  const bells = take.events.filter(e => e.id === 'main.rg#Toll');
  const arrival = take.events.find(e => e.id === 'main.rg#Arrived');
  const beats = [bells[1], bells[0], bells[1], arrival];
  assert.deepEqual(beats.map(e => e.tick), [129, 55, 129, 284].map(tick => tick + delay));
  const attacks = film.audio.filter(s => /^score\.rg#(Bell|Landing|Fenders)/.test(s.media.id)
    && s.sourceStart.n === 0n && s.gain && !s.envelopes.some(e => e.gain === 0));
  assert.deepEqual(attacks.map(s => s.media.id), ['BellEast', 'BellWest', 'BellEast', 'Landing', 'Fenders']
    .map(id => 'score.rg#' + id));
  assert.deepEqual(attacks.map(s => Number(sampleBoundary(s.start))), [24000, 72000, 120000, 168000, 168000]);
  assert.ok(attacks.every(s => core.compare(s.speed, core.one) === 0));
  assert.equal(film.segments.length, 4);
  for (const [i, { clip, start, end }] of film.segments.entries()) {
    assert.ok(clip.take === take);
    assert.ok(clip.interpolation);
    assert.deepEqual(start, at(i * 24));
    assert.deepEqual(end, at((i + 1) * 24));
    assert.deepEqual(clip.speed, i ? core.one : core.fraction(1n, 4n));
    const middle = at(i * 24 + 12);
    assert.deepEqual(attacks[i].start, middle);
    const tick = core.add(clip.start, core.mul(core.sub(middle, start), clip.speed));
    assert.deepEqual(tick, core.tickTime(beats[i].tick, take.tickRate));
    const before = film.sample(at(i * 24 + 11)), here = film.sample(middle);
    if (i < 3) {
      const ring = 'chime' + (beats[i].fields.index - 1);
      assert.ok(!before.objects.some(o => o.id === ring));
      assert.ok(here.objects.some(o => o.id === ring));
    } else {
      const z = frame => frame.objects.find(o => o.id === 'ferry').position[2];
      assert.ok(z(before) > -24.06);
      assert.equal(z(here), -24.06);
    }
  }
  return film;
}

function checkCameras(timeline) {
  const film = { details: { target: 'SecondBell' }, timeline, fps: core.fraction(24n), width: 480, height: 270 };
  // The waterline insert deliberately fills the frame with one wheel.
  for (const [first, last, subject, margin] of [[0, 24, 'rightPaddle', 0.05], [0, 24, 'ferry'], [24, 96, 'ferry', 0.05]]) {
    const report = framing({ ...film, first, last }, { subject, margin });
    assert.equal(report.flagged, 0, subject);
  }
  // Clip each side of each face to the ferry channel. An edge's minimum
  // lies at one of its ends or at its intersection with a channel boundary.
  const bridge = timeline.sample(at(48)).objects.find(o => o.id === 'bridge');
  let bottom = Infinity;
  for (const part of bridge.mesh) for (const { points } of graphics.faces(part)) {
    for (const [i, [x, y]] of points.entries()) {
      const [u, v] = points[(i + 1) % points.length];
      if (Math.abs(x) <= 4.5) bottom = Math.min(bottom, y);
      if (x === u) continue;
      for (const side of [-4.5, 4.5]) {
        const t = (side - x) / (u - x);
        if (t > 0 && t < 1) bottom = Math.min(bottom, y + t * (v - y));
      }
    }
  }
  assert.ok(Number.isFinite(bottom) && bottom > 3.2);
  for (let i = 48; i < 72; ++i) {
    const { objects } = timeline.sample(at(i));
    for (const id of ['ferry', 'leftPaddle', 'rightPaddle']) {
      const body = objects.find(o => o.id === id);
      const [xs, ys, zs] = graphics.bounds(body.mesh);
      const heading = body.yaw * Math.PI / 180;
      for (const x of xs) for (const z of zs) {
        const side = x * Math.cos(heading) + z * Math.sin(heading);
        assert.ok(Math.abs(body.position[0] + body.scale * side) < 4.5);
      }
      assert.ok(bottom - body.position[1] - body.scale * ys[1] > 0.6);
    }
  }
}

function verifyCut(project, roll, bridge, quay) {
  const film = checkClocks(project, 0);
  checkCameras(film);
  assert.equal(film.sample(at(12)).view.roll, roll);
  for (const [frame, color] of [[60, bridge], [84, quay]]) {
    const lamps = film.sample(at(frame)).light.lamps;
    assert.deepEqual(lamps.slice(-2).map(l => l.color), [color, color]);
  }
  return mixWav(film);
}

// Encode the actual models without generating their sprite sheets.
function models(project) {
  const rows = [];
  for (const item of project.program.exports.values()) if (item.type === 'Mesh') {
    const { fingerprint, value } = project.plan(item);
    const bytes = encodeGlb(meshBuffers(value), item.name);
    const { meshes } = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    const parts = meshes.flatMap(m => m.primitives.map(p => p.extras?.riffglassPart)).filter(Boolean);
    assert.ok(parts.length, item.name);
    rows.push([item.name, fingerprint, hash(bytes), parts]);
  }
  assert.equal(rows.length, 9);
  return rows;
}

test('one crossing survives three cumulative lighting and camera edits', t => {
  const dir = fixture(t);
  const { project, recording, game, evening } = stageCut(join(dir, 'cut'));
  assert.equal(recording.ticks, 360);
  assert.equal(hash(project.read(recording.object)), recording.content);
  assert.throws(() => stageCut(project.root), { code: 'EEXIST' });
  assert.equal(project.read('main.rg').toString(), readFileSync(new URL('main.rg', source), 'utf8') + '\n'
    + readFileSync(new URL('second-bell.rg', source), 'utf8'));
  const original = models(loadProject(source));
  assert.deepEqual(models(project), original);
  const wav = verifyCut(project, 3, '#ff773a', '#65a9ff');
  assert.equal(wav.length, 44 + 4 * 192000);
  let main = project.read('main.rg').toString();
  for (const [request, value] of [
    ['Set bridge light to turquoise', '#24e4d2'],
    ['Set opening roll to −6 degrees', -6],
    ['Set quay light to apricot', '#ff9657'],
  ]) {
    const sources = new Map();
    const current = loadProject(project.root, sources, { overlay: new Map([['main.rg', main]]) });
    const edit = proposeControl(current, sources, 'SecondBell', request);
    assert.equal(edit.status, 'proposed', request);
    assert.equal(edit.value, value);
    assert.deepEqual(edit.affectedTargets, ['SecondBell']);
    main = applyControlPatch(main, edit);
  }
  const sources = new Map();
  const revised = loadProject(project.root, sources, { overlay: new Map([['main.rg', main]]) });
  assert.equal(proposeControl(revised, sources, 'SecondBell', 'Set opening roll to 90 degrees').status, 'declined');
  const remix = verifyCut(revised, -6, '#24e4d2', '#ff9657');
  assert.equal(wav.compare(remix), 0);
  assert.equal(revised.game('Tidelands').fingerprint, game);
  assert.equal(plan(revised, 'EveningService').fingerprint, evening);
  assert.equal(hash(revised.read(takePath)), recording.content);
  assert.deepEqual(models(revised), original);
});

test('moving departure by thirteen ticks moves the source windows but keeps all four cues centered', t => {
  const { commands } = JSON.parse(readFileSync(new URL('route.json', source)));
  const { project } = stageCut(join(fixture(t), 'late'), { commands: [{ keys: [], ticks: 13 }, ...commands] });
  checkClocks(project, 13);
  // Move just the declared events in separate test fixtures. Both still
  // fit EveningService but have one tick too little for the new windows.
  const original = JSON.parse(project.read(takePath));
  for (const side of ['before', 'after']) {
    const events = structuredClone(original.events);
    if (side === 'before') events[0].tick = original.startTick + 14;
    else events.at(-1).tick = original.endTick - 14;
    const take = join(project.root, side + '.take');
    writeFileSync(take, JSON.stringify({ ...original, events }) + '\n');
    assert.throws(() => stageCut(join(project.root, side), { take }), { code: 'RG307', message: /take window/ });
  }
});
