import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { createAudioMeter, describeAudioMeter, graphics, mixWav } from '../src/artifacts.mjs';
import { build } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { frameExposure } from '../src/render-quality.mjs';
import { rayScene } from '../src/ray-scene.mjs';

function projectCopy(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-runout-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../docs/examples/runout/', import.meta.url), root, {
    recursive: true, filter: path => /\.(rg|json)$/.test(path) || /runout[/\\]?$/.test(path),
  });
  return { root, project: loadProject(root) };
}

const ms = t => core.tickTime(t, 1000);
const item = (frame, name) => frame.objects.find(obj => obj.id === name);

function projected(view, point) {
  const { right, up, forward } = graphics.cameraBasis(view);
  const delta = point.map((p, i) => p - view.eye[i]);
  const dot = axis => axis.reduce((v, a, i) => v + a * delta[i], 0);
  assert.ok(dot(forward) > 0);
  const f = 0.5 / Math.tan(view.size * Math.PI / 360) / dot(forward);
  return [0.5 + 9 / 16 * f * dot(right), 0.5 - f * dot(up)];
}

function checkCamera(film) {
  for (const shot of film.shots) {
    if (!['swing', 'label', 'side-a'].includes(shot.name)) continue;
    for (let i = 0; i < 240; i++) {
      const time = core.add(shot.start, core.mul(core.fraction(BigInt(i), 240n), core.sub(shot.end, shot.start)));
      const frame = film.sample(time);
      if (shot.name === 'label') {
        const turn = item(frame, 'disc').yaw * Math.PI / 180;
        const [x, y] = projected(frame.view, [0.265 * Math.sin(turn), 0.004, 0.265 * Math.cos(turn)]);
        assert.ok(Math.abs(x - 0.5) * 1920 < 1e-5 && y > 0.67 && y < 0.68);
      } else {
        // Conservative cabinet bounds, including the chamfers.
        for (const x of [-1.844, 2.726]) for (const y of [-0.442, -0.916]) for (const z of [-1.843, 1.807]) {
          assert.ok(projected(frame.view, [x, y, z]).every(v => v > 0.05 && v < 0.95));
        }
      }
    }
  }
}

// Reconstruct the UV at the actual contact triangle on the turning disc.
// This is a spiral in the roughness map, with 125 µm per cycle at 1:10.
function checkGroove(t, film) {
  const cache = new WeakMap(), gather = part => graphics.faces(part, true);
  const pickup = time => item(film.sample(ms(time)), 'cartridge');
  assert.ok(pickup(1500).position[1] > 0.04);
  const point = pickup(2100).mesh[0];
  const vertices = graphics.faces(point, true).flatMap(face => face.points);
  const bottom = vertices.reduce((a, b) => a[1] < b[1] ? a : b);
  assert.ok(Math.hypot(...bottom) < 1e-8);
  let drift = 0;
  for (let i = 0; i < 1100; i++) {
    const frame = film.sample(ms(2100 + i * 9));
    const record = item(frame, 'disc');
    const [x, y, z] = item(frame, 'cartridge').position;
    const ray = rayScene([record], gather, cache, false);
    const hit = {};
    const d = ray.cast([x, 0.1, z], [0, -1, 0], 0, 0.3, hit);
    assert.ok(Math.abs(d - 0.1 + y) < 1e-10);
    assert.ok(Math.abs(Math.hypot(x, z) - (1.44 - 0.00125 * i / 200)) < 0.000002);
    const { triangle: index, instance: { mesh }, u: a, v: b } = hit;
    const uv = mesh.polygons[index].channels.surfaceMap;
    const corner = mesh.corners[index], part = mesh.parts[index];
    const [u, v] = [0, 1].map(j => uv[0][j] * (1 - a - b) + uv[corner][j] * a + uv[corner + 1][j] * b);
    const phase = (u + 128 * v + 0.10298457) % 1;
    drift = Math.max(drift, Math.abs(phase - 0.75) * 125);
    const contact = [], ridge = [];
    graphics.sampleMap(contact, part.surfaceMap, u, v, part, 'surfaceMap');
    graphics.sampleMap(ridge, part.surfaceMap, u, v + 0.5 / 128, part, 'surfaceMap');
    assert.ok(contact[1] + 18 < ridge[1]);
  }
  t.diagnostic('Largest offset from the centre of the scribed spiral in µm ' + drift);
  assert.ok(drift < 1.5);
}

test('Runout keeps picture, spiral and music together through eight cuts', t => {
  const { project } = projectCopy(t);
  const film = core.timeline(project.plan(project.target('Runout')).value);
  assert.equal(core.compare(film.duration, ms(12000)), 0);
  assert.deepEqual(film.shots.map(shot => shot.name), [
    'swing', 'contact', 'spindle', 'meter', 'strobe', 'diamond', 'label', 'side-a',
  ]);
  checkGroove(t, film);
  checkCamera(film);
  assert.deepEqual(film.audioBuses.map(b => b.name), ['brushes', 'lead', 'mechanics', 'surface', 'tines', 'upright']);
  const surface = film.audio.filter(e => e.bus.name === 'surface');
  assert.ok(surface.every(e => core.compare(e.start, ms(2100)) >= 0));
  assert.ok(surface.some(e => core.compare(e.start, ms(2100)) === 0));
  for (let turn = 0; turn < 6; turn++) {
    assert.ok(surface.some(e => core.compare(e.start, ms(2294 + turn * 1800)) === 0));
  }
  assert.equal(film.audio.length, 175);
  const angles = Array.from({ length: 400 }, (_, i) => (item(film.sample(ms(i * 30)), 'level').yaw + 540) % 360 - 180);
  assert.ok(angles.slice(0, 70).every(a => Math.abs(a - 58) < 1e-6));
  assert.ok(angles.every(a => Math.abs(a) <= 58.001));
  assert.ok(Math.min(...angles) < -40 && angles.at(-1) > 57);
  const meter = createAudioMeter();
  const pcm = mixWav(film, 48000, core.zero, film.duration, { meter });
  assert.equal(pcm.length, 44 + 48000 * 12 * 4);
  assert.deepEqual(describeAudioMeter(meter).clippedSamples, [0, 0]);
});

test('the five turntable assemblies export as standalone glTF models', async t => {
  const { root, project } = projectCopy(t);
  for (const id of ['LP', 'Wheel', 'base', 'wand', 'cart']) {
    const { output } = build(project, project.target(id));
    const { issues, info } = await validator.validateBytes(readFileSync(join(root, output)));
    assert.equal(issues.numErrors + issues.numWarnings, 0, id);
    assert.ok(info.totalTriangleCount > 4000);
  }
});

test('Slip repeats one camera and one platter pose as the exposure opens', t => {
  const { project } = projectCopy(t);
  const { value, fps } = project.plan(project.target('Slip'));
  const film = core.timeline(value);
  const clock = frameExposure(film, fps, { temporal: 8, shutterDegrees: 108 });
  assert.equal(core.show(fps), '30');
  assert.equal(core.show(film.duration), '27/5');
  const pose = time => item(film.sample(time), 'disc').yaw;
  for (const [i, angle] of [[0, 0], [54, 180], [108, 360], [156, 0]]) {
    const time = core.frameTime(i, fps);
    assert.equal(film.shutterAt(time), angle);
    assert.deepEqual(film.cameraAt(time), film.cameraAt(core.zero));
    if (i !== 156) assert.ok(Math.abs(pose(time) % 360) < 1e-8);
    const times = clock(i);
    assert.equal(times.length, 8);
    const delta = core.show(core.sub(times[7], times[0]));
    assert.equal(delta, angle === 0 ? '0' : angle === 180 ? '7/480' : '7/240');
    const swept = (pose(times[0]) - pose(times[7]) + 360) % 360;
    assert.ok(Math.abs(swept - 200 * 7 / 8 / 30 * (angle / 360)) < 1e-8);
  }
});
