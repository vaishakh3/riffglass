import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { graphics } from '../src/artifacts.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';

const seaSource = ({ sea = 'sheet(40m, 20m, 8, 4).waving([wave(10m, 1m, 0deg, 0, 2)])', sky = 'daylight(point3(-0.3m, 0.12m, -1m))', look = '.graded(0.3, "aces")', view = 'perspective(point3(6m, 5m, 30m), point3(0m, 1m, 0m), 55deg)' } = {}) => `input sky: Texture = ${sky}
const sea = ${sea}
const view = ${view}
const stage = scene3d([object3d("sea", sea.paint("#0a2f3c").material(0.0, 0.1), point3(0m, 0m, 0m)), object3d("crate", box(4m, 4m, 4m), point3(0m, 3m, 0m))], view)
    .lit(point3(-0.3m, 0.12m, -1m), "#fff4e0", 3, "#ffffff", 1).withSkyImage(sky, 1, true)${look}
video Sea { sequence [sceneShot(stage, duration = 4s)] }
export Sea to "sea.mp4" at 30fps
`;

function sea(t, options) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-ocean-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), seaSource(options));
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Sea')).value);
  return seconds => edit.sample(core.decimal(seconds));
}

// Every corner of a mesh of solid parts, in the object's own space.
const corners = mesh => mesh.flatMap(part => part.polygons.flatMap(polygon => polygon.map(point => point.map((value, axis) => value + part.center[axis]))));

test('a sheet is a flat grid of faces, split into parts a solid can hold', t => {
  const [water] = sea(t, { sea: 'sheet(40m, 20m, 8, 4)' })(0).objects;
  assert.equal(water.mesh.length, 1);
  assert.equal(water.mesh[0].polygons.length, 32);
  const points = corners(water.mesh);
  assert.ok(points.every(([x, y, z]) => y === 0 && Math.abs(x) <= 20 && Math.abs(z) <= 10));
  assert.equal(Math.max(...points.map(point => point[0])), 20);
  const large = sea(t, { sea: 'sheet(40m, 40m, 128, 128)' })(0).objects[0].mesh;
  assert.equal(large.reduce((count, part) => count + part.polygons.length, 0), 128 * 128);
  assert.ok(large.every(part => part.polygons.length <= 4096));
  for (const [source, message] of [['sheet(40m, 20m, 0, 4)', /1 to 128 faces/], ['sheet(40m, 20m, 8, 129)', /1 to 128 faces/], ['sheet(0m, 20m)', /Mesh dimensions/]]) {
    assert.throws(() => sea(t, { sea: source }), { code: 'RG302', message });
  }
});

test('a waving mesh stands where its waves put it at the scene time', t => {
  const at = sea(t);
  const still = corners(sea(t, { sea: 'sheet(40m, 20m, 8, 4)' })(0).objects[0].mesh);
  for (const seconds of [0, 0.5, 1.25]) {
    const [water] = at(seconds).objects;
    assert.equal(water.wave, seconds);
    assert.ok(water.waved[0].waves, 'The object keeps its mesh at rest for a recording and for WebGL delivery.');
    // One wave 10 m long and 1 m high toward +x at 2 m/s, with no steepness: points only rise and fall.
    for (const [index, [x, y, z]] of corners(water.mesh).entries()) {
      const [restX, , restZ] = still[index];
      assert.ok(Math.abs(x - restX) < 1e-9 && Math.abs(z - restZ) < 1e-9);
      assert.ok(Math.abs(y - 0.5 * Math.sin(2 * Math.PI / 10 * (restX - 2 * seconds))) < 1e-9, `Height ${y} at ${restX} after ${seconds}s`);
    }
  }
  assert.deepEqual(at(0.5).objects[0].mesh, at(0.5).objects[0].mesh);
  // The normal at a point leans against the slope there: d(height)/dx = amplitude * k * cos(phase).
  const { polygons, normals, center } = at(0).objects[0].mesh[0];
  const [x] = polygons[0][0].map((value, axis) => value + center[axis]);
  const slope = 0.5 * 2 * Math.PI / 10 * Math.cos(2 * Math.PI / 10 * x);
  const expected = [-slope, 1, 0].map(value => value / Math.hypot(slope, 1));
  for (const [axis, value] of normals[0][0].entries()) assert.ok(Math.abs(value - expected[axis]) < 1e-4, `Normal ${normals[0][0]} for ${expected}`);
  // Steepness draws points toward the crest; with no speed given a wave runs as fast as deep water carries it.
  const steep = corners(sea(t, { sea: 'sheet(40m, 20m, 8, 4).waving([wave(10m, 1m, 0deg, 1)])' })(0).objects[0].mesh);
  assert.ok(Math.abs(steep[0][0] - (still[0][0] + 10 / (2 * Math.PI) * Math.cos(2 * Math.PI / 10 * still[0][0]))) < 1e-9);
  const deep = sea(t, { sea: 'sheet(40m, 20m, 8, 4).waving([wave(10m, 1m)])' });
  const rate = Math.sqrt(9.81 * 2 * Math.PI / 10);
  assert.ok(Math.abs(corners(deep(1).objects[0].mesh)[0][1] - 0.5 * Math.sin(2 * Math.PI / 10 * still[0][0] - rate)) < 1e-9);
  // Another kind of part is waved too, as the solid it becomes.
  const ball = at => sea(t, { sea: 'sphere(4m).waving([wave(10m, 1m, 0deg, 0, 2)])' })(at).objects[0].mesh;
  assert.notDeepEqual(corners(ball(0)), corners(ball(1)));
  for (const [source, message] of [['sheet(4m, 4m).waving([])', /1 to 16 waves/], ['sheet(4m, 4m).waving([wave(10m, 3m)])', /quarter as high/],
    ['sheet(4m, 4m).waving([wave(0m, 0m)])', /0.01m to 10000m/], ['sheet(4m, 4m).waving([wave(10m, 1m, 0deg, 2)])', /steepness/]]) {
    assert.throws(() => sea(t, { sea: source }), { code: 'RG302', message });
  }
});

test('daylight is a sky worked out from where the sun stands', t => {
  const size = 160;
  const up = 'perspective(point3(0m, 5m, 30m), point3(0m, 60m, 0m), 70deg)';
  const frame = options => {
    const surface = graphics.raster(size, size);
    graphics.draw(surface, sea(t, options)(0));
    return (x, y) => [...surface.pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 3)];
  };
  // The view looks toward -z, where the low sun is: the sky is warm near the horizon there and blue overhead.
  const low = frame();
  const [top, horizon] = [low(140, 4), low(140, 60)];
  assert.ok(top[2] > top[0], `Overhead is blue: ${top}`);
  assert.ok(horizon[0] > horizon[2], `The horizon is warm: ${horizon}`);
  // With the sun behind the viewer the same sky is darker ahead; other air gives another sky.
  const behind = frame({ sky: 'daylight(point3(0.3m, 0.12m, 1m))' });
  assert.ok(behind(140, 60).reduce((sum, value) => sum + value) < horizon.reduce((sum, value) => sum + value));
  assert.notDeepEqual(frame({ sky: 'daylight(point3(-0.3m, 0.12m, -1m), 2, 1)' })(140, 4), top);
  assert.deepEqual(frame()(140, 4), top);
  // Clouds change the sky overhead and leave the same clouds each time.
  const cloudy = 'daylight(point3(-0.3m, 0.12m, -1m), 10, 2, 0.005, 0.9)';
  const [clear, clouded] = [frame({ view: up }), frame({ view: up, sky: cloudy })];
  let changed = 0;
  for (let y = 0; y < size; y += 4) for (let x = 0; x < size; x += 4) if (String(clear(x, y)) !== String(clouded(x, y))) changed++;
  assert.ok(changed > 200, `Clouds changed ${changed} of 1600 samples`);
  assert.deepEqual(frame({ view: up, sky: cloudy })(80, 40), clouded(80, 40));
  for (const [sky, message] of [['daylight(point3(0m, 0m, 0m))', /direction/], ['daylight(point3(0m, 1m, 0m), 0)', /turbidity/],
    ['daylight(point3(0m, 1m, 0m), 10, 5)', /rayleigh/], ['daylight(point3(0m, 1m, 0m), 10, 2, 1)', /haze/], ['daylight(point3(0m, 1m, 0m), 10, 2, 0.005, 2)', /clouds/]]) {
    assert.throws(() => sea(t, { sky }), { code: 'RG308', message });
  }
});

test('WebGL delivery waves the mesh in the page and draws the frame the sampled mesh gives', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const at = sea(t, { sea: 'sheet(40m, 20m, 16, 8).waving([wave(10m, 1m, 20deg, 0.6), wave(4m, 0.3m, 300deg, 0.4)])' });
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [at(0), at(1.5)];
  const inPage = await offline.render(scenes);
  // Without the mesh at rest, the page is sent each frame's points as the software renderer has them.
  const sent = await offline.render(scenes.map(scene => ({ ...scene, objects: scene.objects.map(({ waved, wave, ...object }) => object) })));
  assert.deepEqual(inPage, sent);
  assert.notDeepEqual(inPage[0], inPage[1]);
});
