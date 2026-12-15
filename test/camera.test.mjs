import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { framePng, mixWav } from '../src/artifacts.mjs';
import { execFileSync } from 'node:child_process';
import { capture, render, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { cameraCurve } from '../src/mcp/camera.mjs';
import { initializeProject } from '../src/templates.mjs';

function workspace(t, template, extra) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-camera-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, template);
  // Every video needs an export to be a target.
  const exports = [...extra.matchAll(/^video (\w+)/gm)].map(([, name]) => `export ${name} to "film/${name.toLowerCase()}.mp4" at 24fps`);
  appendFileSync(join(root, 'main.rg'), `${extra}\n${exports.join('\n')}\n`);
  return root;
}
function timeline(root, target) {
  const project = loadProject(root);
  return core.timeline(project.plan(project.target(target)).value);
}
const at = (edit, seconds) => edit.sample(core.decimal(seconds));
const near = (actual, expected, message) => {
  assert.equal(actual.length, expected.length);
  for (const [index, value] of actual.entries()) assert.ok(Math.abs(value - expected[index]) < 1e-9, `${message}: ${actual} vs ${expected}`);
};
// The four curves, written out again here rather than read from the implementation.
const curve = {
  linear: t => t, in: t => t ** 3, out: t => 1 - (1 - t) ** 3,
  inOut: t => t < 0.5 ? 4 * t ** 3 : 1 - ((2 - 2 * t) ** 3) / 2,
};

const views = `
const moveA = perspective(point3(8m, 5m, 9m), point3(0m, 1m, 0m), fov = 40deg)
const moveB = perspective(point3(-4m, 3m, 9m), point3(2m, 1m, 0m), fov = 60deg)
const moveC = perspective(point3(-4m, 9m, 1m), point3(2m, 0m, 0m), fov = 30deg)
fn moving(easing: String) -> Clip {
    return sceneShot(installation(far), duration = 6s).withViews([
        viewKey(1s, moveA), viewKey(3s, moveB, easing), viewKey(4s, moveC, "linear")])
}
video MoveLinear { sequence [moving("linear")] }
video MoveIn { sequence [moving("in")] }
video MoveOut { sequence [moving("out")] }
video MoveInOut { sequence [moving("inOut")] }
video MoveTrimmed { sequence [sceneShot(installation(far), duration = 1s), moving("inOut").trim(2s, 5s)] }
video MoveFast { sequence [moving("inOut").retime(2)] }
video MoveReplaced { sequence [moving("inOut").withView(moveC)] }
video MoveAgain { sequence [sceneShot(installation(far), duration = 2s).withView(moveC).withViews([viewKey(0s, moveA)])] }
video MoveDefault { sequence [sceneShot(installation(far), duration = 2s).withViews([viewKey(0s, moveA), viewKey(2s, moveB)])] }
`;

test('moves a scene shot camera between view keys with each easing, through trims and retimes', t => {
  const root = workspace(t, 'stage', views);
  const [a, b, c] = [
    { eye: [8, 5, 9], target: [0, 1, 0], size: 40 }, { eye: [-4, 3, 9], target: [2, 1, 0], size: 60 }, { eye: [-4, 9, 1], target: [2, 0, 0], size: 30 },
  ];
  const mix = (from, to, amount) => [...from.eye, ...from.target, from.size].map((value, index) => value + ([...to.eye, ...to.target, to.size][index] - value) * amount);
  const flat = view => [...view.eye, ...view.target, view.size];
  for (const [name, easing] of [['MoveLinear', 'linear'], ['MoveIn', 'in'], ['MoveOut', 'out'], ['MoveInOut', 'inOut']]) {
    const edit = timeline(root, name);
    near(flat(at(edit, 0).view), mix(a, a, 0), `${name} holds the first key before it`);
    near(flat(at(edit, 1).view), mix(a, a, 0), `${name} at key 1`);
    for (const seconds of [1.25, 1.5, 2, 2.75]) {
      near(flat(at(edit, seconds).view), mix(a, b, curve[easing]((seconds - 1) / 2)), `${name} at ${seconds}s`);
    }
    near(flat(at(edit, 3).view), mix(b, b, 0), `${name} at key 2`);
    near(flat(at(edit, 3.5).view), mix(b, c, 0.5), `${name} uses the later key's easing`);
    near(flat(at(edit, 5.5).view), mix(c, c, 0), `${name} holds the last key`);
    assert.equal(at(edit, 2).view.mode, 'perspective');
  }
  // The default easing is inOut.
  near(flat(at(timeline(root, 'MoveDefault'), 0.5).view), mix(a, b, curve.inOut(0.25)), 'default easing');

  // A trim keeps each key on the picture it was set on: output 1s is shot time 2s.
  const trimmed = timeline(root, 'MoveTrimmed');
  assert.equal(core.show(trimmed.duration), '4');
  near(flat(at(trimmed, 1).view), mix(a, b, curve.inOut(0.5)), 'trimmed start');
  near(flat(at(trimmed, 2.5).view), mix(b, c, 0.5), 'trimmed middle');
  // Played twice as fast, the move is twice as fast too.
  const fast = timeline(root, 'MoveFast');
  assert.equal(core.show(fast.duration), '3');
  near(flat(at(fast, 1).view), mix(a, b, curve.inOut(0.5)), 'retimed');
  // The scene's own motion is unchanged by the camera track.
  assert.deepEqual(at(timeline(root, 'MoveInOut'), 2).objects, at(timeline(root, 'KineticSignal'), 2).objects);
  // The later of withView and withViews wins.
  near(flat(at(timeline(root, 'MoveReplaced'), 2).view), flat(c), 'withView after withViews');
  near(flat(at(timeline(root, 'MoveAgain'), 1).view), flat(a), 'withViews after withView');
  // The move changes the picture.
  const edit = timeline(root, 'MoveInOut');
  assert.notDeepEqual(framePng(at(edit, 1), 160, 90), framePng(at(edit, 2), 160, 90));
});

test('moveView spans the current scene shot with the same easing and pictures as two straight keys', t => {
  const root = workspace(t, 'stage', views + `
const push = sceneShot(installation(far), 2s).withView(moveC).moveView(from = moveA, to = moveB)
video Push { sequence [push] }
video PushCut { sequence [push.trim(500ms, 1500ms).retime(2)] }
video Locked { sequence [push.withView(moveC)] }
video Level { sequence [push.moveView(near.rolled(-8deg), near, easing = "out")] }
`);
  const push = timeline(root, 'Push'), manual = timeline(root, 'MoveDefault');
  for (const frame of [47, 12, 0, 24]) {
    const time = core.fraction(BigInt(frame), 24n);
    assert.deepEqual(push.cameraAt(time), manual.cameraAt(time));
    assert.deepEqual(framePng(push.sample(time), 96, 54), framePng(manual.sample(time), 96, 54));
  }
  near(at(push, 0.5).view.eye, [7.25, 4.875, 9], 'default inOut at a quarter');
  assert.deepEqual(at(timeline(root, 'PushCut'), 0).view, at(push, 0.5).view);
  near(at(timeline(root, 'Locked'), 0.25).view.eye, [-4, 9, 1], 'later withView wins');
  const level = at(timeline(root, 'Level'), 1).view;
  assert.equal(level.mode, 'orthographic');
  assert.equal(level.roll, -1);
});

test('moveView on an edited recording keeps the exact cut, score, tracking and camera report', t => {
  const root = workspace(t, 'stage', views + `
fn arrivalLeg() -> Clip {
    return docking.window(250ms, 1250ms).interpolated().trim(250ms, 1s)
        .fitDuration(seconds(31, 24fps)).score(tone(440, 100ms), 500ms).shot("arrival")
}
video Track { sequence [arrivalLeg().moveView(moveA, moveB, "linear").travelingWith("cargo")] }
video Keys {
    let leg = arrivalLeg()
    sequence [leg.withViews([viewKey(0s, moveA), viewKey(leg.duration(), moveB, "linear")]).travelingWith("cargo")]
}
`);
  capture(loadProject(root), 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const project = loadProject(root);
  function report(name) {
    const item = project.target(name);
    return cameraCurve({ item, plan: project.plan(item) }, 12, false);
  }
  const track = timeline(root, 'Track'), manual = timeline(root, 'Keys');
  const camera = report('Track');
  assert.deepEqual(camera.keys.map(key => key.filmTime), ['0', '31/24']);
  assert.deepEqual(camera, { ...report('Keys'), target: 'Track' });
  assert.deepEqual(track.shots.map(shot => [shot.name, core.show(shot.end)]), [['arrival', '31/24']]);
  assert.equal(track.audio.length > 0, true);
  assert.deepEqual(mixWav(track), mixWav(manual));
  const mid = track.sample(core.fraction(31n, 48n));
  const cargo = mid.objects.find(object => object.id === 'cargo');
  near(mid.view.eye.map((v, i) => v - cargo.position[i]), [2, 4, 9], 'halfway through the edit');
});

test('refuses view tracks that cannot be followed', t => {
  const refuse = (source, code, message) => {
    const root = workspace(t, 'stage', `${views}\nvideo Bad { sequence [${source}] }\n`);
    assert.throws(() => timeline(root, 'Bad'), { code, message }, source);
  };
  const shot = 'sceneShot(installation(far), duration = 2s)';
  refuse(`${shot}.moveView(moveA, moveB, "constructor")`, 'RG308', /Camera easing/);
  refuse(`${shot}.moveView(moveA, near)`, 'RG308', /same projection/);
  refuse(`${shot}.moveView(moveA, perspective(point3(0m, 1m, 0m), point3(8m, 5m, 9m)))`, 'RG308', /through its target/);
  refuse('card("A", "B", 2s).moveView(moveA, moveB)', 'RG305', /scene shot or a captured 3D game clip/);
  refuse(`${shot}.withViews([])`, 'RG308', /1–64 keys with increasing times/);
  refuse(`${shot}.withViews([viewKey(1s, moveA), viewKey(1s, moveB)])`, 'RG308', /increasing times/);
  refuse(`${shot}.withViews([viewKey(0s, moveA, "bounce")])`, 'RG308', /"linear", "in", "out" or "inOut"/);
  refuse(`${shot}.withViews([viewKey(0s - 1s, moveA)])`, 'RG308', /nonnegative/);
  refuse(`${shot}.withViews([viewKey(0s, moveA), viewKey(1s, orthographic(point3(1m, 1m, 1m), point3(0m, 0m, 0m), 4m))])`, 'RG308', /same projection/);
  refuse(`${shot}.withViews([viewKey(0s, perspective(point3(0m, 1m, 4m), point3(0m, 1m, 0m))), viewKey(1s, perspective(point3(0m, 1m, 0m), point3(0m, 1m, 4m)))])`,
    'RG308', /view key 2 passes the camera through its target/);
  refuse('card("A", "B", 2s).withViews([viewKey(0s, moveA)])', 'RG305', /scene shot or a captured 3D game clip/);
  refuse(`${shot}.withCameras([])`, 'RG308', /1–64 keys/);
});

test('moves the camera over a captured 3D game clip on the take clock', t => {
  const root = workspace(t, 'stage', `${views}
video DockMove {
    let shot = docking.window(250ms, 1250ms).withViews([viewKey(0s, moveA, "linear"), viewKey(1s, moveB, "linear")])
    sequence [shot.trim(500ms, 1s)]
}
`);
  const project = loadProject(root);
  capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const edit = timeline(root, 'DockMove');
  const eye = seconds => at(edit, seconds).view.eye;
  // Output 0s is half a second into the window, where a linear move from x = 8 to x = -4 has reached 2.
  near(eye(0), [2, 4, 9], 'start of the trimmed clip');
  near(eye(0.25), [-1, 3.5, 9], 'quarter second later');
  assert.equal(at(edit, 0.25).objects.length > 0, true);
});

test('orbits and pulls back a Rally follow camera, keeping the socket', t => {
  const root = workspace(t, 'rover-rally', `
video Orbit {
    let racer = race.entity("Scout")
    let clip = race.window(1s, 5s)
    sequence [
        clip.withCameras([cameraKey(0s, follow(racer, distance = 4m, angle = 0deg)), cameraKey(2s, follow(racer, distance = 8m, angle = 90deg), "linear"),
            cameraKey(4s, follow(racer, distance = 8m, angle = 180deg), "out")]),
        clip.withCameras([cameraKey(1s, follow(racer, distance = 3m, socket = "roof")), cameraKey(3s, follow(racer, distance = 5m, angle = 40deg, socket = "roof"))]).trim(1s, 3s),
        clip.withCameras([cameraKey(0s, follow(racer, distance = 4m))]).withCamera(follow(racer, distance = 9m)).trim(0s, 1s)
    ]
}
video MixedSockets {
    let racer = race.entity("Scout")
    sequence [race.window(1s, 2s).withCameras([cameraKey(0s, follow(racer, distance = 4m)), cameraKey(1s, follow(racer, distance = 4m, socket = "roof"))])]
}
video NoSocket {
    let racer = race.entity("Scout")
    sequence [race.window(1s, 2s).withCameras([cameraKey(0s, follow(racer, distance = 4m, socket = "hood"))])]
}
`);
  capture(loadProject(root), 'TimeTrial3D', 'takes/final.take');
  const edit = timeline(root, 'Orbit');
  const camera = seconds => at(edit, seconds).camera;
  assert.deepEqual([camera(0).distance, camera(0).angle], [4, 0]);
  assert.deepEqual([camera(1).distance, camera(1).angle], [6, 45]);
  assert.deepEqual([camera(2).distance, camera(2).angle], [8, 90]);
  assert.ok(Math.abs(camera(3).angle - (90 + 90 * curve.out(0.5))) < 1e-9);
  assert.equal(camera(3).distance, 8);
  // The second clip starts one second into its window, on its first key, and eases to the second.
  assert.deepEqual([camera(4).distance, camera(4).angle, camera(4).socket, camera(4).socketOffset], [3, 0, 'roof', [0, 0.62, 0.12]]);
  assert.ok(Math.abs(camera(5).distance - 4) < 1e-9 && Math.abs(camera(5).angle - 20) < 1e-9);
  assert.deepEqual(camera(5).socketOffset, [0, 0.62, 0.12]);
  assert.equal(camera(6.5).distance, 9, 'withCamera after withCameras wins');
  assert.notDeepEqual(framePng(at(edit, 0), 160, 90), framePng(at(edit, 2), 160, 90));
  assert.throws(() => timeline(root, 'MixedSockets'), { code: 'RG305', message: /same socket/ });
  assert.throws(() => timeline(root, 'NoSocket'), { code: 'RG305', message: /no camera socket named hood/ });
});

test('builds the 30-second Rover Rally trailer from a captured take and decodes every frame', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 240_000,
}, t => {
  const root = workspace(t, 'rover-rally', '');
  const project = loadProject(root);
  capture(project, 'TimeTrial3D', 'takes/final.take');
  const edit = timeline(root, 'Trailer');
  assert.equal(core.show(edit.duration), '30');
  // Both camera moves are in the cut: the follow distance differs between the ends of each.
  assert.notEqual(at(edit, 8.1).camera.distance, at(edit, 9.9).camera.distance);
  assert.notEqual(at(edit, 19.1).camera.distance, at(edit, 21.4).camera.distance);
  // The same cut holds for the run the template's script drives, which weaves, boosts and finishes sooner.
  const driven = capture(loadProject(root), 'TimeTrial3D', 'takes/final.take', undefined, 'drive.json');
  assert.deepEqual([driven.ticks, driven.finishTick, driven.events], [460, 400, 5]);
  assert.equal(replay(loadProject(root), 'TimeTrial3D', driven.replay).ticks, 460);
  const weaving = timeline(root, 'Trailer');
  assert.equal(core.show(weaving.duration), '30');
  assert.deepEqual(weaving.shots.map(({ name }) => name), edit.shots.map(({ name }) => name));
  assert.throws(() => capture(loadProject(root), 'TimeTrial3D', 'takes/final.take', 30, 'drive.json'), { code: 'RG405' });
  const result = render(project, project.target('Trailer'));
  assert.equal(result.frames, 900);
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', join(root, result.output)]));
  const video = streams.find(stream => stream.codec_type === 'video');
  const audio = streams.find(stream => stream.codec_type === 'audio');
  assert.equal(video.nb_read_frames, '900');
  assert.equal(video.r_frame_rate, '30/1');
  assert.ok(Math.abs(Number(audio.duration) - 30) < 0.05);
});

test('names shots and reports where each lands after trims and retimes', t => {
  const root = workspace(t, 'stage', `
fn plain(length: Time) -> Clip { return sceneShot(installation(far), duration = length) }
video Named {
    sequence [
        plain(1s),
        plain(4s).shot("wide").trim(1s, 3s),
        plain(2s).shot("inner").retime(2).shot("pair")
    ]
}
video Twice { sequence [plain(1s).shot("a"), plain(1s).shot("a")] }
video BadName { sequence [plain(1s).shot("Wide Shot")] }
`);
  const shots = timeline(root, 'Named').shots.map(({ name, start, end }) => [name, core.show(start), core.show(end)]);
  assert.deepEqual(shots, [['wide', '1', '3'], ['inner', '3', '4'], ['pair', '3', '4']]);
  assert.throws(() => timeline(root, 'Twice'), { code: 'RG308', message: /more than one shot named a/ });
  assert.throws(() => timeline(root, 'BadName'), { code: 'RG308', message: /lowercase/ });
});

test('delivers one named shot whose frames and sound equal that stretch of the whole film', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 240_000,
}, t => {
  const root = workspace(t, 'rover-rally', '');
  const project = loadProject(root);
  capture(project, 'TimeTrial3D', 'takes/final.take');
  const target = project.target('Trailer');
  assert.deepEqual(timeline(root, 'Trailer').shots.map(({ name, start, end }) => [name, core.show(start), core.show(end)]),
    [['launch', '8', '10'], ['slalom', '10', '13'], ['checkpoint', '13', '16'], ['pull-back', '19', '43/2']]);
  const size = { size: '160x90' };
  const shot = render(project, target, { ...size, shot: 'launch' });
  assert.equal(shot.output, 'build/film/trailer.launch.mp4');
  assert.deepEqual(shot.range, [240, 300]);
  // Only the shot's own frames were drawn.
  const frames = readdirSync(join(root, shot.sequence)).filter(name => name.endsWith('.png')).sort();
  assert.deepEqual([frames.length, frames[0], frames.at(-1)], [60, 'frame-000240.png', 'frame-000299.png']);
  const decode = (file, ...range) => execFileSync('ffmpeg', ['-v', 'error', ...range, '-i', join(root, file), '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
    { maxBuffer: 1 << 28 });
  const probe = file => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', join(root, file)])).streams;
  const video = probe(shot.output).find(stream => stream.codec_type === 'video');
  assert.equal(video.nb_read_frames, '60');
  const pcm = file => { const bytes = readFileSync(join(root, file)); return bytes.subarray(bytes.indexOf('data') + 8); };
  assert.equal(pcm(shot.audio).length, 2 * 48_000 * 4);
  assert.equal(render(project, target, { ...size, shot: 'launch' }).reusedDelivery, true);

  const whole = render(project, target, size);
  assert.equal(whole.reusedFrames, 60);
  assert.deepEqual(pcm(shot.audio), pcm(whole.audio).subarray(8 * 48_000 * 4, 10 * 48_000 * 4));
  // The shot is encoded separately, so its pictures differ slightly from the film's. They must match the same frames far better than the neighbouring ones.
  const mine = decode(shot.output);
  const theirs = decode(whole.output).subarray(240 * 160 * 90, 300 * 160 * 90);
  assert.equal(mine.length, theirs.length);
  let total = 0;
  for (let index = 0; index < mine.length; index++) total += Math.abs(mine[index] - theirs[index]);
  const off = offset => {
    const other = decode(whole.output).subarray((240 + offset) * 160 * 90, (300 + offset) * 160 * 90);
    let sum = 0;
    for (let index = 0; index < mine.length; index++) sum += Math.abs(mine[index] - other[index]);
    return sum / mine.length;
  };
  // Measured here: mean difference 1.4 of 255 in step, 9.5 when one frame out of step either way.
  const mean = total / mine.length;
  assert.ok(mean < 3 && mean * 3 < off(-1) && mean * 3 < off(1), `mean ${mean}, one frame early ${off(-1)}, late ${off(1)}`);
  // The whole film is still on disk beside the shot.
  assert.equal(probe(whole.output).find(stream => stream.codec_type === 'video').nb_read_frames, '900');
  assert.throws(() => render(project, target, { shot: 'finale' }), { code: 'RG405', message: /no shot named finale/ });
  assert.throws(() => render(project, target, { shot: 'launch', frame: '3' }), { code: 'RG405' });
});

test('keeps the camera aimed at a moving object in a scene shot and a captured 3D game clip', t => {
  const root = workspace(t, 'stage', `
const aimBall = sphere(0.3m).paint("#ffffff")
const aimWide = perspective(point3(0m, 2m, 10m), point3(0m, 0m, 0m), fov = 40deg)
const aimClose = perspective(point3(4m, 2m, 10m), point3(0m, 0m, 0m), fov = 30deg)
const aimCarrier = object3d("carrier", box(1m, 0.2m, 1m).paint("#808080"), at = point3(0m, 1m, 0m), yaw = 90deg).motion([
    poseKey(0s, at = point3(-4m, 1m, 0m), yaw = 90deg), poseKey(2s, at = point3(4m, 1m, 0m), yaw = 90deg)])
const aimRider = object3d("rider", aimBall, at = point3(0m, 0.5m, 1m), parent = "carrier")
fn aimScene() -> Clip { return sceneShot(scene3d([aimCarrier, aimRider], aimWide), duration = 2s) }
video AimCarrier { sequence [aimScene().aimedAt("carrier")] }
video AimRider { sequence [aimScene().withViews([viewKey(0s, aimWide, "linear"), viewKey(2s, aimClose, "linear")]).aimedAt("rider", lift = 0.25m).trim(1s, 2s)] }
video AimTravel { sequence [aimScene().travelingWith("carrier")] }
video AimBoth { sequence [aimScene().withViews([viewKey(0s, aimWide, "linear"), viewKey(2s, aimClose, "linear")]).travelingWith("carrier").aimedAt("rider")] }
video AimLag { sequence [aimScene().aimedAt("carrier", lag = 250ms)] }
video AimDockLag { sequence [docking.window(250ms, 1250ms).aimedAt("cargo", 1m, 200ms)] }
video AimDock { sequence [docking.window(250ms, 1250ms).aimedAt("cargo", 1m)] }
`);
  const project = loadProject(root);
  capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const carrier = timeline(root, 'AimCarrier');
  near(at(carrier, 0).view.target, [-4, 1, 0], 'start');
  near(at(carrier, 0.5).view.target, [-2, 1, 0], 'half a second in');
  near(at(carrier, 0.5).view.eye, [0, 2, 10], 'the eye stays');
  // The rider sits 1 m along its carrier's turned Z, which a 90° yaw points along world X; output 0.5s is 1.5s into the shot.
  const rider = at(timeline(root, 'AimRider'), 0.5);
  near(rider.view.target, [3, 1.75, 0], 'a child, lifted');
  near(rider.view.eye, [3, 2, 10], 'the eye follows its keys');
  assert.equal(rider.view.size, 32.5);
  // The view is measured from the carrier, which is at x = -2, y = 1 half a second in.
  const travel = at(timeline(root, 'AimTravel'), 0.5).view;
  near(travel.eye, [-2, 3, 10], 'the eye travels');
  near(travel.target, [-2, 1, 0], 'and so does its target');
  // At 1s the carrier is at the origin's x and the keyed eye is 2 m to its right; the rider is 1 m further along x.
  const both = at(timeline(root, 'AimBoth'), 1).view;
  near(both.eye, [2, 3, 10], 'keys measured from the carrier');
  near(both.target, [1, 1.5, 0], 'aimed at the rider');
  const dock = timeline(root, 'AimDock');
  for (const seconds of [0, 0.5]) {
    const sample = at(dock, seconds);
    const [x, y, z] = sample.objects.find(({ id }) => id === 'cargo').position;
    near(sample.view.target, [x, y + 1, z], `take clip at ${seconds}s`);
  }
  // A lagging aim starts on the object, trails steady motion (4 m/s here) by the lag, and its speed never jumps.
  const lag = timeline(root, 'AimLag');
  near(at(lag, 0).view.target, [-4, 1, 0], 'starts on the object');
  near(at(lag, 1).view.target, [-1, 1, 0], 'trails by a quarter second of travel');
  near(at(lag, 0.25).view.target, [-3.75, 1, 0], 'one lag in, half of the window is still the start');
  const xs = [0, 1, 2, 3, 4, 5, 6].map(step => at(lag, step / 20).view.target[0]);
  const steps = xs.slice(1).map((x, index) => x - xs[index]);
  assert.ok(steps.every((step, index) => step > 0 && (!index || step >= steps[index - 1] - 1e-9)), `The aim speeds up smoothly: ${steps.map(step => step.toFixed(3)).join(' ')}`);
  assert.ok(steps[0] < 0.03 && steps[5] > 0.09, 'from near rest toward the object\'s speed, which it reaches after two lags');
  near([at(lag, 0.6).view.target[0] - at(lag, 0.55).view.target[0]], [0.2], 'full speed after two lags');
  // In a take the aim is the average of the recorded places over the last two lags.
  const dockLag = timeline(root, 'AimDockLag');
  const take = JSON.parse(readFileSync(join(root, capture(project, 'DockingBay', 'takes/lag.take', undefined, 'solve.json').object), 'utf8'));
  const cargoAt = seconds => take.samples[Math.max(0, Math.floor(seconds * take.tickRate + 1e-9) - take.startTick)][2].find(([id]) => id === 'cargo').slice(2, 5);
  const mean = [0, 0, 0];
  for (let step = 0; step <= 16; step++) cargoAt(0.25 + 0.5 - 0.2 * step / 8).forEach((value, axis) => { mean[axis] += value * (step % 16 ? 1 : 0.5) / 16; });
  near(at(dockLag, 0.5).view.target, [mean[0], mean[1] + 1, mean[2]], 'take clip with a lag');
  const bad = (clip, code, message) => {
    writeFileSync(join(root, 'main.rg'), readFileSync(join(root, 'main.rg'), 'utf8').replace(/video AimDock \{.*\}/, `video AimDock { sequence [${clip}] }`));
    assert.throws(() => timeline(root, 'AimDock'), error => {
      assert.equal(error.code, code);
      assert.match([error.message, ...error.notes ?? []].join(' '), message);
      return true;
    });
  };
  bad('docking.window(250ms, 1250ms).aimedAt("crate")', 'RG305', /no object named crate\. It has .*cargo/);
  bad('aimScene().aimedAt("ball")', 'RG305', /no object named ball\. It has carrier, rider\./);
  bad('aimScene().aimedAt("rider", 2000m)', 'RG308', /lift/);
  bad('aimScene().aimedAt("rider", lag = 6s)', 'RG308', /lag must be between 0s and 5s/);
  bad('aimScene().aimedAt("rider", lag = 0s - 1s)', 'RG308', /lag/);
  bad('aimScene().travelingWith("ball")', 'RG305', /no object named ball/);
  bad('card("A", "B", 1s).aimedAt("rider")', 'RG305', /scene shot or a captured 3D game clip/);
});

test('carries the camera along a curved path through its view keys', t => {
  const corner = (x, z, fov) => `perspective(point3(${x}m, 2m, ${z}m), point3(0m, 1m, 0m), fov = ${fov}deg)`;
  const keys = `[viewKey(0s, ${corner(6, 0, 40)}, "linear"), viewKey(1s, ${corner(0, 6, 40)}, "linear"), viewKey(2s, ${corner(-6, 0, 20)}, "linear"), viewKey(3s, ${corner(0, -6, 20)}, "linear")]`;
  const root = workspace(t, 'stage', `
const roundBall = object3d("ball", sphere(0.5m).paint("#ffffff"), at = point3(0m, 1m, 0m))
fn roundShot() -> Clip { return sceneShot(scene3d([roundBall], ${corner(6, 0, 40)}), duration = 3s) }
video RoundCurved { sequence [roundShot().withViews(${keys}, "curved")] }
video RoundStraight { sequence [roundShot().withViews(${keys})] }
video RoundNamed { sequence [roundShot().withViews(${keys}, path = "straight")] }
video RoundEased { sequence [roundShot().withViews(${keys.replaceAll('"linear"', '"inOut"')}, "curved")] }
`);
  const curved = timeline(root, 'RoundCurved');
  const straight = timeline(root, 'RoundStraight');
  // Every key is passed through exactly, and the target, the same in every key, never moves.
  for (const [seconds, x, z] of [[0, 6, 0], [1, 0, 6], [2, -6, 0]]) near(at(curved, seconds).view.eye, [x, 2, z], `key at ${seconds}s`);
  for (const seconds of [0.3, 1.5, 2.9]) near(at(curved, seconds).view.target, [0, 1, 0], 'target');
  // Halfway between two inner keys a Catmull-Rom spline is (-p0 + 9 p1 + 9 p2 - p3) / 16; the chord's middle is (-3, 3).
  near(at(curved, 1.5).view.eye, [-3.75, 2, 3.75], 'inner move');
  near(at(straight, 1.5).view.eye, [-3, 2, 3], 'straight move');
  near(at(timeline(root, 'RoundNamed'), 1.5).view.eye, [-3, 2, 3], 'straight by name');
  // The first move starts at its own chord's speed and ends at the average of its neighbours'.
  near(at(curved, 0.5).view.eye, [3, 2, 3.75], 'first move');
  // The field of view goes straight from key to key on either path.
  assert.ok(Math.abs(at(curved, 1.5).view.size - at(straight, 1.5).view.size) < 1e-12);
  // Speed is the same just before and just after a key on the curve; a straight track turns a corner there.
  const turn = edit => {
    const step = 1 / 64;
    const [before, on, after] = [1 - step, 1, 1 + step].map(seconds => at(edit, seconds).view.eye);
    return Math.hypot(...on.map((value, axis) => after[axis] - 2 * value + before[axis])) / step;
  };
  // (The measure is the change in step between neighbours over the step: a jump in speed for a corner, near zero for a curve.)
  assert.ok(turn(curved) < 0.5, `curved turn ${turn(curved)}`);
  assert.ok(turn(straight) > 5, `straight turn ${turn(straight)}`);
  // Easing still shapes each move: an inOut move is at the same halfway point, and behind a linear one early on.
  const eased = timeline(root, 'RoundEased');
  near(at(eased, 1.5).view.eye, [-3.75, 2, 3.75], 'eased halfway');
  assert.ok(at(eased, 1.125).view.eye[0] > at(curved, 1.125).view.eye[0]);
  const refuse = (clip, message) => {
    writeFileSync(join(root, 'main.rg'), readFileSync(join(root, 'main.rg'), 'utf8').replace(/video RoundNamed \{.*\}/, `video RoundNamed { sequence [${clip}] }`));
    assert.throws(() => timeline(root, 'RoundNamed'), { code: 'RG308', message });
  };
  refuse(`roundShot().withViews(${keys}, "wavy")`, /"straight" or "curved", not "wavy"/);
});

test('stage interpolation follows matching poses, camera and tracking at fractional ticks without moving events, gates or sounds', t => {
  const root = workspace(t, 'stage', `
video Original { sequence [docking.window(0s, 1s)] }
video Motion { sequence [docking.window(0s, 1s).interpolated()] }
video Locked { sequence [docking.window(0s, 1s).interpolated(camera = false)] }
video Jump { sequence [docking.window(0s, 1s).interpolated(maxDistance = 0.25m)] }
video Follow {
    sequence [docking.window(0s, 1s).interpolated().withView(reviewView).aimedAt("cargo").withLens(0.03m).focusedOn("cargo").retime(2)]
}
video Lost { sequence [sceneShot(installation(far), duration = 1s).interpolated()] }
video Outside { sequence [docking.window(0s, 1s).interpolated(0m)] }
`);
  const project = loadProject(root);
  const recording = capture(project, 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const path = join(root, recording.output);
  const take = JSON.parse(readFileSync(path));
  const row = (i, id = 'cargo') => take.samples[i][2].find(([name]) => name === id);
  // Alter two ticks of the fixture to include a wrap past zero, a dolly, a scale change and reordered rows.
  row(0)[5] = 350;
  row(1)[5] = 10;
  row(1)[6] = 1.5;
  take.samples[1][0].eye[0] += 1;
  take.samples[0][0].roll = -170;
  take.samples[1][0].roll = 170;
  take.samples[1][2].reverse();
  // One object changes its model and jumps during the same interval. It must not slide to the new pose.
  row(1, 'switch')[1] = row(1, 'dock')[1];
  row(1, 'switch')[2] += 0.4;
  // A reversal through the aim point would create an invalid view at half a tick.
  take.samples[3][0] = { mode: 'perspective', eye: [0, 0, 1], target: [0, 0, 0], size: 45 };
  take.samples[4][0] = { mode: 'perspective', eye: [0, 0, -1], target: [0, 0, 0], size: 45 };
  writeFileSync(path, JSON.stringify(take));
  const held = timeline(root, 'Original');
  const smooth = timeline(root, 'Motion');
  const sample = (clip, frame, rate = 24) => clip.sample(core.fraction(BigInt(frame), BigInt(rate)));
  const object = (picture, id = 'cargo') => picture.objects.find(item => item.id === id);
  const half = sample(smooth, 1);
  assert.deepEqual(object(half).position, [-2.5, 0.02, 2]);
  assert.equal(object(half).yaw, 0);
  assert.equal(object(half).scale, 1.25);
  assert.deepEqual(object(half, 'switch'), object(sample(held, 1), 'switch'));
  assert.equal(half.view.roll, -180);
  assert.equal(half.view.eye[0], take.samples[0][0].eye[0] + 0.5);
  assert.deepEqual(sample(timeline(root, 'Locked'), 1).view, sample(held, 1).view);
  assert.deepEqual(sample(timeline(root, 'Jump'), 1), sample(held, 1));
  assert.ok(object(sample(smooth, 5), 'gate'));
  assert.equal(object(sample(smooth, 6), 'gate'), undefined);
  assert.deepEqual(sample(smooth, 7).view, take.samples[3][0]);
  const tracked = sample(timeline(root, 'Follow'), 1, 48);
  near(tracked.view.target, object(half).position, 'aimed at the interpolated position');
  near([tracked.view.lens.focus], [Math.hypot(...tracked.view.target.map((x, i) => x - tracked.view.eye[i]))], 'focus follows aim');
  for (const i of [11, 5, 0, 9, 1, 4]) assert.deepEqual(sample(smooth, i, 12), sample(held, i, 12));
  assert.deepEqual(sample(smooth, 1), half);
  assert.deepEqual(smooth.segments[0].clip.take.events, held.segments[0].clip.take.events);
  assert.deepEqual(mixWav(smooth), mixWav(held));
  assert.deepEqual(JSON.parse(readFileSync(path)), take);
  assert.throws(() => timeline(root, 'Lost'), { code: 'RG305', message: /captured 3D/ });
  assert.throws(() => timeline(root, 'Outside'), { code: 'RG308', message: /distance/ });
});

const rails = `
const lensView = perspective(point3(0m, 2m, 12m), point3(0m, 0m, 0m), 48deg).rolled(-7deg)
const railEye = curve3d([point3(0m, 2m, 3m), point3(0m, 2m, 3.5m), point3(0m, 2m, 13m)])
const railAim = curve3d([point3(0m, 2m, 0m), point3(0m, 2m, -2m)])
const eyeBall = object3d("p", sphere(0.3m), point3(0m, 2m, 0m)).withDetail(6m, box(1m, 1m, 1m))
const railWorld = scene3d([eyeBall], lensView)
fn pathClip() -> Clip { return sceneShot(railWorld, 4s) }
`;
test('distance rails drive the film, Studio and MCP cameras, including focus, detail and aim overrides', t => {
  const root = workspace(t, 'stage', rails + `
video Dolly { sequence [pathClip().onRail(railEye).aimOnRail(railAim, easing = "in").withLens(0.04m)] }
video Reverse { sequence [pathClip().onRail(railEye, from = 1, to = 0).aimOnRail(railAim).aimedAt("p").retime(2).trim(0.5s, 1s)] }
video Offset { sequence [pathClip().travelingWith("p").onRail(railEye, 0.25, 0.75).aimedAt("p").aimOnRail(railAim)] }
`);
  const project = loadProject(root);
  const item = project.target('Dolly'), plan = project.plan(item);
  const dolly = core.timeline(plan.value);
  const first = at(dolly, 0);
  assert.ok(first.objects[0].mesh[0].polygons.length > 100);
  assert.equal(first.view.lens.focus, 3);
  const snapshot = at(dolly, 2);
  assert.equal(snapshot.objects[0].mesh[0].kind, 'box');
  near(snapshot.view.eye, [0, 2, 8]);
  near(snapshot.view.target, [0, 2, -0.25]);
  assert.ok(Math.abs(snapshot.view.lens.focus - 8.25) < 1e-9);
  assert.equal(snapshot.view.roll, -7);
  assert.deepEqual(dolly.cameraAt(core.decimal(2)), snapshot.view);
  const summary = cameraCurve({ item, plan }, 48, false);
  assert.equal(summary.path, 'rail');
  assert.deepEqual(summary.rail, { length: 10, closed: false, from: 0, to: 1, easing: 'linear', distance: 10 });
  assert.equal(summary.aimRail.easing, 'in');
  near(summary.current.eye, [0, 2, 8]);
  near(summary.current.aim, [0, 2, -0.25]);
  const reverse = at(timeline(root, 'Reverse'), 0.25);
  near(reverse.view.eye, [0, 2, 9.25]);
  near(reverse.view.target, [0, 2, 0]);
  const offset = at(timeline(root, 'Offset'), 1);
  near(offset.view.eye, [0, 4, 6.75]);
  near(offset.view.target, [0, 4, -0.5]);
});

test('a rail attached after a retime uses the source window origin and can sample between game ticks', t => {
  const root = workspace(t, 'stage', rails + `
video Ride { sequence [docking.window(250ms, 1250ms).withView(lensView).retime(1, 2)
    .onRail(railEye).aimOnRail(railAim).trim(500ms, 1800ms)] }
`);
  capture(loadProject(root), 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const ride = timeline(root, 'Ride');
  for (const seconds of [0.001, 1.2, 0.378, 0]) {
    const view = at(ride, seconds).view;
    near(view.eye, [0, 2, 5.5 + 5 * seconds]);
    near(view.target, [0, 2, -0.5 - seconds]);
    assert.deepEqual(view, ride.cameraAt(core.decimal(seconds)));
  }
});

test('rail diagnostics reject incompatible clips, invalid fractions and intersecting eye and aim', t => {
  for (const [call, code, message] of [
    ['pathClip().onRail(railEye, 1.01)', 'RG308', /fractions/],
    ['pathClip().aimOnRail(railAim, easing = "unknown")', 'RG308', /easing/],
    ['pathClip().overlay(pathClip(), 0s).trim(0s, 1s).onRail(railEye)', 'RG305', /camera rail/],
    ['pathClip().onRail(railEye).aimOnRail(railEye)', 'RG308', /meets/],
  ]) {
    const root = workspace(t, 'stage', rails + `video Bad { sequence [${call}] }`);
    assert.throws(() => at(timeline(root, 'Bad'), 0), { code, message });
  }
});

test('directs an edited shot on its own clock while preserving the source performance, score and name', t => {
  const root = workspace(t, 'stage', rails + `
const traveller = object3d("move", sphere(0.1m).paint("#ddddee"), point3(0m, 0m, 0m)).motion([
    poseKey(0s, point3(0m, 0m, 0m)), poseKey(8s, point3(0m, 8m, 0m))])
const master = sceneShot(scene3d([eyeBall, traveller], lensView).lit(point3(0m, 4m, 3m)), 8s)
const finish = perspective(point3(4m, 2m, 12m), point3(0m, 0m, 0m), 48deg)
const moveKeys = [viewKey(0s, lensView), viewKey(2s, finish, "linear")]
const selected = master.retime(2).trim(500ms, 3500ms).retime(1, 2).trim(1s, 5s)
    .score(tone(200, 500ms), 1s).audioGain(0.9).shot("insert").retime(2)
const directed = selected.withViews(moveKeys).withLens(0.02m)
    .withShutterTrack([shutterKey(0s, 0deg), shutterKey(2s, 360deg, "linear")])
    .withFocus([focusKey(0s, 1m), focusKey(2s, 3m, "linear")])
    .withPanelTrack([
        panelKey(0s, point3(0m, 2m, 6m), point3(0m, 0m, 0m), 2m, 1m),
        panelKey(2s, point3(4m, 2m, 6m), point3(0m, 0m, 0m), 2m, 1m, easing = "linear")])
    .onlyObjects(["move"]).withShadowMaps(512, 2)
video Insert { sequence [directed] }
video Shorter { sequence [directed.trim(250ms, 1750ms).retime(3, 2)] }
video RailAfter { sequence [selected.onRail(railEye).aimOnRail(railAim)] }
video Slow { sequence [master.retime(1, 2).withViews(moveKeys)] }
video Fast { sequence [master.withViews(moveKeys).retime(2)] }
`);
  const insert = timeline(root, 'Insert');
  assert.deepEqual(insert.shots.map(shot => [shot.name, core.show(shot.end)]), [['insert', '2']]);
  assert.equal(insert.audio.length, 1);
  near([at(timeline(root, 'Slow'), 1).view.eye[0], at(timeline(root, 'Fast'), 0.5).view.eye[0]], [2, 2]);
  const rail = timeline(root, 'RailAfter');
  const shorter = timeline(root, 'Shorter');
  for (const seconds of [1.8, 0, 1, 0.5, 0.001]) {
    const frame = at(insert, seconds);
    near(frame.view.eye, [2 * seconds, 2, 12]);
    near([frame.view.lens.focus], [1 + seconds]);
    near([insert.shutterAt(core.decimal(seconds))], [seconds * 180]);
    if (seconds < 1) near([shorter.shutterAt(core.decimal(seconds))], [(0.25 + 1.5 * seconds) * 180]);
    near(frame.light.panels[0].at, [2 * seconds, 2, 6]);
    assert.deepEqual(frame.light.shadowMaps, { size: 512, levels: 2 });
    assert.equal(frame.objects.length, 1);
    near(frame.objects[0].position, [0, 2 + 2 * seconds, 0]);
    near(at(rail, seconds).view.eye, [0, 2, 3 + 5 * seconds]);
    near(at(rail, seconds).view.target, [0, 2, -seconds]);
    if (seconds < 1) assert.deepEqual(at(shorter, seconds), at(insert, 0.25 + 1.5 * seconds));
  }
});

test('uses local key times on trimmed, slowed stage windows and retimed Rally cameras', t => {
  const stage = workspace(t, 'stage', views + `
video DockInsert {
    sequence [docking.window(250ms, 1250ms).trim(250ms, 1s).retime(1, 2)
        .withShutterTrack([shutterKey(0s, 17.5deg), shutterKey(1s, 117.5deg, "linear")])
        .interpolated().withViews([viewKey(0s, moveA), viewKey(1s, moveB, "linear")])]
}
video DockReference { sequence [docking.window(500ms, 1250ms).interpolated().retime(1, 2)] }
`);
  capture(loadProject(stage), 'DockingBay', 'takes/final.take', undefined, 'solve.json');
  const insert = timeline(stage, 'DockInsert');
  const reference = timeline(stage, 'DockReference');
  assert.deepEqual([0.5, 1, 0, 1.25].map(time => insert.shutterAt(core.decimal(time))), [67.5, 117.5, 17.5, 117.5]);
  assert.equal(reference.shutterAt(core.zero), undefined);
  const project = loadProject(stage), item = project.target('DockInsert');
  const report = cameraCurve({ item, plan: project.plan(item) }, 12, false);
  assert.equal(report.current.shutter, 67.5);
  assert.deepEqual(report.keys.filter(key => key.track === 'shutter').map(key => [key.frame, key.shutter]), [[0, 17.5], [24, 117.5]]);
  near(at(insert, 0).view.eye, [8, 5, 9]);
  near(at(insert, 0.5).view.eye, [2, 4, 9]);
  assert.deepEqual(at(insert, 0.123).objects, at(reference, 0.123).objects);

  const rally = workspace(t, 'rover-rally', `
video FollowInsert {
    let racer = race.entity("Scout")
    sequence [race.window(1s, 5s).retime(2).trim(500ms, 2s).shot("turn")
        .withCameras([cameraKey(0s, follow(racer, distance = 4m)),
            cameraKey(1s, follow(racer, distance = 8m), "linear")])]
}
`);
  capture(loadProject(rally), 'TimeTrial3D', 'takes/final.take');
  const follow = timeline(rally, 'FollowInsert');
  near([0, 0.5, 1].map(time => at(follow, time).camera.distance), [4, 6, 8]);
});
