import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { openProject } from '../src/api.mjs';
import { graphics } from '../src/artifacts.mjs';
import { capture, replay } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { createGamePictureKey } from '../src/authored-player.mjs';

const setup = `
const origin = point3(0m, 0m, 0m)
const rig = skeleton([joint("base", origin), joint("end", point3(0m, 1m, 0m), "base")])
const bend = jointMotion(1s, [jointKey(0s, "base"), jointKey(1s, "base", roll = 60deg)])
const dip = jointMotion(1s, [jointKey(0s, "base"), jointKey(1s, "base", roll = -60deg)])
const rod = wheel(0.4m, 1m, 32).at(0m, 0.5m, 0m).material(0.1, 0.35).skinned(rig)
const high = rod.withClip("move", bend)
const backwards = rod.withClip("move", dip)
const low = box(0.45m, 1m, 0.44m).at(0m, 0.5m, 0m).material(0.1, 0.35).skinned(rig)
const forward = object3d("a", high, point3(-0.5m, 0m, 0m), pitch = 15deg)
    .withDetail(6m, low).playing("move")
const reverse = object3d("b", backwards, point3(0.5m, 0m, 0m))
    .playing("move").withDetail(6m, low)
const near = perspective(point3(0m, 0m, 4m), origin, 28deg)
const far = perspective(point3(0m, 0m, 8m), origin, 16deg)
const action = scene3d([forward, reverse], far)
video Turn { sequence [sceneShot(action, 1s).withViews([viewKey(0s, near), viewKey(1s, far, "linear")])] }
export Turn to "turn.mp4" at 24fps
const dolly = scene3d([forward, group3d("rail", point3(0m, 0m, -4m))], far)
video Travel { sequence [sceneShot(dolly, 1s).travelingWith("rail")] }
export Travel to "travel.mp4" at 24fps
record State(n: Int)
system walk(state: State, input: WorldInput) -> State { return State(state.n + 1) }
fn show(state: State) -> Scene3D {
    if state.n < 5 { return action }
    return scene3d([forward, reverse], near)
}
game Test { initial = State(0) step = walk draw = show tickRate = 12 }
export Test to "test.html"
input take = takeFile("takes/action.take")
video Cut { sequence [take.window(0s, 1s).interpolated()] }
export Cut to "cut.mp4" at 24fps
`;
function fixture(t, text = setup) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-detail-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), text);
  writeFileSync(join(root, 'input.json'), '{"commands":[{"keys":[],"ticks":12}]}');
  const project = loadProject(root);
  const edit = key => core.timeline(project.plan(project.target(key)).value);
  return { root, project, edit };
}
const count = object => core.triangleCount(object.actor.rest);
test('switch animated mesh density without replacing clip identity, phase or a banked instance', t => {
  const { edit } = fixture(t);
  const movie = edit('Turn');
  const sample = time => movie.sample(core.decimal(time));
  const near = sample(0.25), far = sample(0.75);
  const full = count(near.objects[0]);
  assert.ok(full > 100);
  const carried = edit('Travel').sample(core.zero);
  assert.equal(carried.view.eye[2], 4);
  assert.equal(count(carried.objects[0]), full);
  assert.deepEqual(far.objects.map(count), [12, 12]);
  const [a, b] = far.objects;
  assert.equal(a.actor.rest, b.actor.rest);
  assert.equal(a.actor.full, near.objects[0].actor.rest);
  assert.equal(a.actor.seconds, 0.75);
  assert.equal(a.actor.rest[0].skin.clips.length, 0);
  assert.notEqual(a.actor.clip, b.actor.clip);
  assert.notEqual(a.actor.pose, b.actor.pose);
  assert.equal(a.actor.clip.name, b.actor.clip.name);
  assert.equal(graphics.stageSkins()(far.objects).poses, 2);
  assert.ok(a.actor.pose.transforms[0][0][3] > 0 && b.actor.pose.transforms[0][0][3] < 0);
  assert.equal(core.triangleCount(a.instance.mesh), 12);
  assert.equal(core.triangleCount(a.full), full);
  assert.equal(core.triangleCount(b.full), full);
  const again = sample(0.25);
  assert.equal(again.objects[0].actor.rest, near.objects[0].actor.rest);
  // A stationary clip must still redraw if a camera selects another mesh.
  const key = createGamePictureKey();
  const original = key({ ...far, objects: [a] });
  const changed = Object.create(a, { actor: { value: { rest: a.actor.full, clip: a.actor.clip, seconds: a.actor.seconds } } });
  assert.notEqual(original, key({ ...far, objects: [changed] }));
  assert.notEqual(original, key({ ...far, objects: [Object.create(a, { actor: { value: b.actor } })] }));
});

test('a take stores only full resolution, with both independent clips, even when its first frame was distant', async t => {
  const { root, project } = fixture(t);
  const shot = capture(project, 'Test', 'takes/action.take', undefined, 'input.json');
  assert.equal(replay(project, 'Test', shot.replay).ticks, 12);
  const take = JSON.parse(readFileSync(join(root, shot.output)));
  validateTake(take, shot.output);
  assert.equal(take.scene.assets.length, 2);
  assert.ok(take.scene.assets.every(mesh => mesh[0].skin?.clips[0]?.name === 'move'));
  assert.ok(take.samples.every(([, , objects]) => objects.every((row, i) => row[1] === i)));
  const loaded = loadProject(root);
  const cut = core.timeline(loaded.plan(loaded.target('Cut')).value);
  const early = cut.sample(core.decimal(0.125)), late = cut.sample(core.decimal(0.75));
  assert.ok(early.objects.every(o => count(o) > 100 && o.actor.seconds === 0.125));
  assert.equal(early.objects[1].actor.rest, late.objects[1].actor.rest);
  const file = openProject(root).film('Turn').animationGlb();
  const { issues, info } = await validator.validateBytes(file);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  assert.equal(info.totalTriangleCount, 2 * count(early.objects[0]));
});

test('a skinned detail level must have corresponding joints with the same rest transforms', t => {
  for (const bad of ['box(1m, 1m, 1m)', 'box(1m, 1m, 1m).skinned(skeleton([joint("base", origin)]))',
    'box(1m, 1m, 1m).skinned(skeleton([joint("base", origin), joint("end", point3(1m, 1m, 0m), "base")]))']) {
    assert.throws(() => fixture(t, setup.replace('.withDetail(6m, low)', '.withDetail(6m, ' + bad + ')')).edit('Turn'),
      { code: 'RG308', message: /ordered joints/ });
  }
});

const mixing = setup.slice(0, setup.indexOf('const high')) + `
const flat = jointMotion(1s, [jointKey(0s, "base", roll = 172deg), jointKey(1s, "base", roll = 168deg)])
const over = jointMotion(1s, [jointKey(0s, "base", roll = -172deg), jointKey(1s, "base", roll = -168deg)])
const hero = rod.withClip("dip", dip).withClip("bend", bend).withClip("flat", flat).withClip("over", over)
const low = box(0.45m, 1m, 0.44m).at(0m, 0.5m, 0m).skinned(rig)
const near = perspective(point3(0m, 0m, 4m), origin, 28deg)
fn showAt(amount: Float) -> Scene3D {
    return scene3d([
        object3d("a", hero, point3(-0.5m, 0m, 0m)).playing("bend").blendClip("dip", amount, 0.125s),
        object3d("b", hero, point3(0.5m, 0m, 0m)).playing("bend").crossfade("dip", 250ms, 500ms),
        object3d("c", hero, origin).withDetail(3m, low).playing("flat").blendClip("over", 0.5)
    ], near)
}
video Turn { sequence [sceneShot(showAt(0.5), 1s)] }
export Turn to "turn.mp4" at 24fps
record State(n: Int)
system walk(state: State, input: WorldInput) -> State { return State(state.n + 1) }
fn show(state: State) -> Scene3D { return showAt(state.n / 12) }
game Test { initial = State(0) step = walk draw = show tickRate = 12 }
export Test to "test.html"
input take = takeFile("takes/action.take")
video Cut { sequence [take.window(0s, 1s).interpolated()] }
video Held { sequence [take.window(0s, 1s)] }
export Cut to "cut.mp4" at 24fps
export Held to "held.mp4" at 24fps
`;
const angle = value => Math.sin(value * Math.PI / 180);
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-10, `${value} / ${expected}`);
test('mix local rotations on the shortest arc and evaluate a timed fade from the exact scene clock', t => {
  const { edit } = fixture(t, mixing);
  const film = edit('Turn');
  const key = createGamePictureKey();
  for (const seconds of [0, 0.125, 0.25, 0.375, 0.5, 0.75, 0.8125]) {
    const frame = film.sample(core.decimal(seconds));
    const [a, b, c] = frame.objects.map(o => o.actor);
    const mix = Math.min(1, Math.max(0, 2 * (seconds - 0.25)));
    const weight = mix * mix * (3 - 2 * mix);
    close(a.pose.transforms[0][0][3], angle(30 * Math.min(seconds, 0.125)));
    close(b.blend.amount, weight);
    close(b.pose.transforms[0][0][3], angle(60 * ((1 - weight) * seconds - weight * Math.max(0, seconds - 0.25))));
    close(c.pose.transforms[0][0][0], -1);
    close(c.pose.transforms[0][0][3], 0);
    assert.equal(count(frame.objects[2]), 12);
    assert.equal(core.triangleCount(frame.objects[2].full), core.triangleCount(c.full));
    assert.notEqual(a.pose, b.pose);
    const changed = { ...a, blend: { ...a.blend, amount: 0.125 } };
    assert.notEqual(key({ ...frame, objects: [{ actor: a }] }), key({ ...frame, objects: [{ actor: changed }] }));
  }
});

test('a captured blend stores two exact origins, interpolates compatible weights and recomputes timed fades', t => {
  const { root, project } = fixture(t, mixing);
  const shot = capture(project, 'Test', 'takes/action.take', undefined, 'input.json');
  assert.equal(replay(project, 'Test', shot.replay).ticks, 12);
  const take = JSON.parse(readFileSync(join(root, shot.output)));
  validateTake(take, shot.output);
  assert.equal(take.scene.assets.length, 1);
  assert.deepEqual(take.samples[3][2][0][7].blend, { clip: 'dip', from: '1/8', amount: 0.25 });
  assert.deepEqual(take.samples[7][2][1][7].blend, { clip: 'dip', from: '1/4', duration: '1/2' });
  const sample = (name, time) => {
    const project = loadProject(root);
    return core.timeline(project.plan(project.target(name)).value).sample(core.decimal(time)).objects.map(o => o.actor);
  };
  const [a, b] = sample('Cut', 0.375);
  close(a.blend.amount, 0.375);
  close(a.blend.seconds, 0.25);
  close(b.blend.amount, 0.15625);
  close(b.blend.seconds, 0.125);
  const [held] = sample('Held', 0.375);
  close(held.blend.amount, 1 / 3);
  close(held.blend.seconds, 1 / 3 - 0.125);

  const action = take.samples[5][2][0][7];
  const original = action.blend;
  for (const bad of [null, true, {}, { clip: 'dip', from: '0' }, { duration: '1', ...original }, { ...original, clip: 'x' },
    { ...original, from: '1/0' }, { ...original, amount: 1.1 }, { ...original, amount: '0.5' }, { ...original, amount: NaN },
    ...['1/0', '-1', '0', '0/1', Infinity].map(duration => ({ clip: 'dip', from: '0', duration }))]) {
    action.blend = bad;
    assert.throws(() => validateTake(take, shot.output), { code: 'RG305', message: /skeletal/ });
  }
  for (const change of [{ clip: 'flat' }, { from: '0' }]) {
    action.blend = { ...original, ...change };
    writeFileSync(join(root, shot.output), JSON.stringify(take));
    close(sample('Cut', 0.375)[0].blend.amount, 1 / 3);
  }
});

test('reject unplayed, invalid and overloaded clip mixes', t => {
  const action = '.playing("bend").blendClip("dip", amount, 0.125s)';
  for (const [bad, code] of [
    ['.blendClip("dip", 0.5)', 'RG308'], ['.playing("bend").blendClip("missing", 1)', 'RG430'],
    ['.playing("bend").blendClip("dip", -0.01)', 'RG308'], ['.playing("bend").crossfade("dip", 0s, 0s)', 'RG308'],
    [action + '.crossfade("flat", 0s, 1s)', 'RG308'],
  ]) assert.throws(() => fixture(t, mixing.replace(action, bad)).edit('Turn'), { code });
});
