import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { framePng } from '../src/artifacts.mjs';
import { capture } from '../src/jobs.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = `
const at = point3(10m, 0m, -4m)
const boat = box(0.5m, 0.3m, 1m).paint("#ff6633")
const race = object3d("launch", boat, at).motion([
    poseKey(0s, point3(7m, 0m, -5m)),
    poseKey(0.5s, point3(10m, 0m, -3m)),
    poseKey(1s, point3(13m, 0m, -5m))
], "smooth")
const waterRig = rigidRig("pond", [socket3d("middle", point3(0m, 0m, 0m))])
const sheetMesh = sheet(8m, 8m, 24, 24).paint("#2f758a")
const view = perspective(point3(8m, 7m, 2m), at, 55deg)
const original = sheetMesh.stepped([wakeOf(race, 0.5m, 1m, 10m, -4m)], 8m, 8m, 2, 4s, 64)
const pond = object3d("pool", original, at).withRig(waterRig)
const study = scene3d([pond, race.floating(pond)], view).lit(point3(3m, 4m, 1m))
video Preview { sequence [sceneShot(study, 2s)] }
export Preview to "preview.mp4" at 24fps
record Count(n: Int)
system tick(s: Count, input: WorldInput) -> Count { return Count(s.n + 1) }
fn layout(s: Count) -> Scene3D { return study }
game Trial {
    initial = Count(0)
    step = tick
    draw = layout
    tickRate = 12
}
export Trial to "trial.html"
input run = takeFile("takes/trial.take")
video Replay { sequence [run.window(0s, 1s)] }
video Premiere {
    let trail = run.wakeOf("launch", 0.5m, 1m, waterX = 10m, waterZ = -4m)
    let detail = sheet(8m, 8m, 32, 32).paint("#2f758a").stepped([trail], 8m, 8m, 2, 4s, 64)
    let take = run.rebind(run.object("pool"), detail, waterRig)
    sequence [take.window(0s, 1s).interpolated()]
}
export Replay to "replay.mp4" at 24fps
export Premiere to "premiere.mp4" at 24fps
`;

const sample = (clip, seconds) => clip.sample(core.decimal(seconds));
function project(t, text = source) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-wake-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), text);
  writeFileSync(join(root, 'commands.json'), '{"commands":[{"ticks":12,"keys":[]}]}');
  function edit(id) {
    const loaded = loadProject(root);
    return core.timeline(loaded.plan(loaded.target(id)).value);
  }
  const record = () => {
    const result = capture(loadProject(root), 'Trial', 'takes/trial.take', undefined, 'commands.json');
    const path = join(root, result.output);
    return { path, data: JSON.parse(readFileSync(path)) };
  };
  return { edit, record };
}

test('one disturbance follows the full eased path in pool coordinates and the captured path in a detailed replay', t => {
  const { record, edit } = project(t);
  const { data } = record();
  const preview = edit('Preview'), replay = edit('Replay'), film = edit('Premiere');
  const before = sample(preview, 0.125);
  const direct = before.objects[0].waved[0].waves[1];
  assert.equal(direct.smooth, true);
  assert.deepEqual(direct.path, [[0, -3, -1], [0.5, 0, 1], [1, 3, -1]]);
  const track = sample(film, 0).objects[0].waved[0].waves[1];
  assert.equal(track.path.length, 13);
  for (const [tick, [, , poses]] of data.samples.entries()) {
    const row = poses.find(([name]) => name === 'launch');
    assert.deepEqual(track.path[tick], [tick / 12, row[2] - 10, row[4] + 4]);
  }
  const measured = (frame, x, z) => {
    const part = frame.objects[0].mesh[0];
    const points = part.polygons.flat().map(p => p.map((v, i) => v + part.center[i]));
    return points.sort((a, b) => Math.hypot(a[0] - x, a[2] - z) - Math.hypot(b[0] - x, b[2] - z))[0][1];
  };
  for (const time of [0.5, 0.75, 0, 0.25, 0.5]) {
    const frame = sample(preview, time);
    const held = sample(replay, time);
    assert.deepEqual(framePng(held, 128, 72), framePng(frame, 128, 72));
    const cut = sample(film, time);
    assert.equal(cut.objects[0].mesh[0].polygons.length, 1024);
    assert.equal(held.objects[0].mesh[0].polygons.length, 576);
    assert.deepEqual(cut.objects[1].position, frame.objects[1].position);
  }
  for (const clip of [film, preview]) {
    assert.ok(measured(sample(clip, 0.5), 0, 1) < -0.12, 'the driver is at the bend, away from the straight chord');
    assert.ok(Math.abs(measured(sample(clip, 0.5), 0, -1)) < 0.01);
  }
});

test('a wake refuses paths outside the water, parented motion, missing drivers and gaps in the take', t => {
  for (const [text, message] of [
    [source.replace('10m, 0m, -3m', '10m, 0m, 1m'), /between the walls/],
    [source.replace('boat, at).motion', 'boat, at, "parent").motion'), /unparented/],
    [source.replace('wakeOf(race,', 'wakeOf(object3d("still", boat, at),'), /motion track/],
    [source.replace('wakeOf(race, 0.5m', 'wakeOf(race, -0.3m'), /wake is above/],
  ]) assert.throws(() => project(t, text).edit('Preview'), { code: 'RG302', message });
  const gone = project(t, source.replace('run.wakeOf("launch"', 'run.wakeOf("lost"'));
  gone.record();
  assert.throws(() => gone.edit('Premiere'), { code: 'RG305', message: /lost/ });
  const gap = project(t);
  const { data, path } = gap.record();
  data.samples[3][2].pop();
  writeFileSync(path, JSON.stringify(data));
  assert.throws(() => gap.edit('Premiere'), { code: 'RG305', message: /gap/ });
});

test('a recording rejects bad pool sizes, forcing values and wake paths before simulation', t => {
  const { data } = project(t).record();
  for (const change of [
    ([first]) => { first.pool.cells = 512000; }, ([first]) => { first.pool.width = 0; },
    ([first]) => { first.pool.plain = 'yes'; }, ([first]) => { first.pool.fade = 0; },
    ([, wake]) => { wake.path[1][0] = 0; }, ([, wake]) => { wake.path[1][1] = 9; },
    ([, wake]) => { wake.path.length = 1; }, ([, wake]) => { wake.path = 20; },
    ([, wake]) => { wake.amplitude = '1'; }, ([, wake]) => { wake.reach = -3; },
    waves => { waves[1] = null; }, waves => { waves.length = 0; },
  ]) {
    const bad = structuredClone(data);
    change(bad.scene.assets[0][0].waves);
    assert.throws(() => validateTake(bad, 'bad.take'), { code: 'RG305', message: /stage mesh/ });
  }
});

test('offline WebGL replay solves the recorded wake in either order', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 120_000,
}, async t => {
  const { record, edit } = project(t);
  record();
  const renderer = await openOfflineWebGL(160, 90, process.env.RIFFGLASS_CHROME);
  t.after(() => renderer.close());
  const film = edit('Premiere');
  const scenes = [0.75, 0.125, 0.5, 0.75].map(t => sample(film, t));
  let reads = 0;
  for (const { objects: [pond] } of scenes) {
    const { get } = Object.getOwnPropertyDescriptor(pond, 'mesh');
    assert.ok(get, 'the rest mesh and time are available without a second grid solve in Node');
    Object.defineProperty(pond, 'mesh', { get() { reads++; return get(); } });
  }
  const rendered = await renderer.render(scenes);
  assert.equal(reads, 0);
  const baked = await renderer.render(scenes.map(scene => ({ ...scene, objects: scene.objects.map(({ waved, wave, ...o }) => o) })));
  assert.ok(reads >= scenes.length);
  assert.deepEqual(rendered, baked);
  assert.deepEqual(rendered[0], rendered[3]);
  assert.notDeepEqual(rendered[0], rendered[1]);
});
