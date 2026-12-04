import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { framePng } from '../src/artifacts.mjs';
import { execFileSync } from 'node:child_process';
import { capture, render } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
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

test('refuses view tracks that cannot be followed', t => {
  const refuse = (source, code, message) => {
    const root = workspace(t, 'stage', `${views}\nvideo Bad { sequence [${source}] }\n`);
    assert.throws(() => timeline(root, 'Bad'), { code, message }, source);
  };
  const shot = 'sceneShot(installation(far), duration = 2s)';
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
  assert.notEqual(at(edit, 17.1).camera.distance, at(edit, 20.9).camera.distance);
  const result = render(project, project.target('Trailer'));
  assert.equal(result.frames, 900);
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', join(root, result.output)]));
  const video = streams.find(stream => stream.codec_type === 'video');
  const audio = streams.find(stream => stream.codec_type === 'audio');
  assert.equal(video.nb_read_frames, '900');
  assert.equal(video.r_frame_rate, '30/1');
  assert.ok(Math.abs(Number(audio.duration) - 30) < 0.05);
});
