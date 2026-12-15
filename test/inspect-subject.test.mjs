import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { selectFrames } from '../src/inspect-frames.mjs';
import { core } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

// At 20 fps the actor moves for just one frame, F17. A high-contrast
// background stripe changes more pixels in each of the other probes.
const source = `
const home = point3(0m, 0m, 0m)
const eye = perspective(point3(0m, 0m, 6m), home, 32deg)
const item = box(0.22m, 0.38m, 0.22m).paint("#ff702e")
const still = object3d("actor", item, home)
const pulse = [
    poseKey(0s, home), poseKey(0.8s, home), poseKey(0.85s, point3(1m, 0m, 0m)),
    poseKey(0.9s, home), poseKey(1s, home), poseKey(1.5s, home),
    poseKey(2s, home), poseKey(2.6s, home), poseKey(3s, home),
    poseKey(3.5s, home), poseKey(4s, home), poseKey(4.5s, home), poseKey(5s, home)
]
const stripe = object3d("banner", box(1m, 4m, 0.2m).paint("#112d80"), home).motion([
    poseKey(0s, point3(-3m, 0m, -0.8m)), poseKey(5s, point3(3m, 0m, -0.8m))
])
const stage = scene3d([still.motion(pulse), stripe], eye, "#cfd3a5")
const sled = group3d("sled", home).motion(pulse)
const rider = object3d("actor", item, home, "sled")
const carried = scene3d([sled, rider, stripe], eye, "#cfd3a5")
const balanced = scene3d([sled, rider.motion([
    poseKey(0.8s, home), poseKey(0.85s, point3(-1m, 0m, 0m)), poseKey(0.9s, home)
]), stripe], eye)
const rest = scene3d([still], eye).lit(point3(0m, 1m, 0m), sunStrength = 0.05, skyStrength = 0.07)
const lights = [
    panelKey(0s, point3(-0.8m, 0m, 0.6m), home, 1m, 1m, "#ffe0b5", 8),
    panelKey(5s, point3(0.8m, 0m, 0.6m), home, 1m, 1m, "#57b8ff", 12)
]
const right = scene3d([object3d("actor", item, point3(1m, 0m, 0m))], eye)
video Turn { sequence [sceneShot(stage, 5s)] }
video Carried { sequence [sceneShot(carried, 5s)] }
video Faster { sequence [sceneShot(rest, 1s), sceneShot(stage, 5s).trim(0.25s, 3.25s).retime(2).shot("turn")] }
video Static { sequence [sceneShot(rest, 5s).withPanelTrack(lights)] }
video Cut { sequence [sceneShot(rest, 2s), sceneShot(right, 2s), sceneShot(rest, 1s)] }
video Fixed { sequence [sceneShot(balanced, 5s)] }
video Hidden { sequence [sceneShot(stage, 5s).withoutObjects(["actor"])] }
export Turn to "turn.mp4" at 20fps
export Carried to "cart.mp4" at 20fps
export Faster to "fast.mp4" at 20fps
export Static to "static.mp4" at 20fps
export Cut to "cut.mp4" at 20fps
export Fixed to "fixed.mp4" at 20fps
export Hidden to "hidden.mp4" at 20fps
`;

test('subject inspection catches a one-frame reversal, tracks attached actors and skips false motion', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-turn-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  writeFileSync(join(root, 'main.rg'), source);
  const p = openProject(root);
  const inspect = (name, options) => p.inspect(name, { size: '112x64', subject: 'actor', ...options }).report;
  const turns = r => r.tiles.filter(tile => tile.reasons.includes('subject-turn')).map(tile => tile.frame);
  for (const name of ['Turn', 'Carried']) {
    for (const count of [3, 6]) {
      const r = inspect(name, { count });
      assert.deepEqual(turns(r), [17]);
      assert.equal(r.subjectTravel, 2);
      assert.equal(r.subjectPoses, 2);
      assert.equal(r.probes, 16);
    }
  }
  const faster = inspect('Faster', { count: 3, shot: 'turn' });
  assert.deepEqual(faster.tiles.map(tile => tile.frame), [20, 26, 49]);
  assert.deepEqual(turns(faster), [26]);

  for (const name of ['Static', 'Cut', 'Fixed']) {
    const r = inspect(name);
    assert.ok(r.distinctImages > 1);
    assert.equal(r.subjectTravel, 0);
    assert.deepEqual(turns(r), []);
  }
  assert.equal(inspect('Hidden').subjectTravel, undefined);
  assert.equal(inspect('Turn', { count: 2 }).subjectTravel, undefined);
  assert.equal(inspect('Turn', { subject: undefined }).subjectTravel, undefined);
  const exact = inspect('Turn', { frames: [99, 17, 0] });
  assert.deepEqual(exact.tiles.map(tile => tile.frame), [99, 17, 0]);
  assert.equal(exact.subjectTravel, undefined);
  assert.equal(exact.probes, 0);
});

test('take events survive selection and recorded positions do not imply continuous motion', () => {
  const fps = core.fraction(20n);
  const clip = { kind: 'take', start: core.zero, end: core.one, speed: core.one,
    take: { tickRate: 20, events: [{ id: 'Touch', tick: 8, fields: {} }] } };
  const timeline = { shots: [], segments: [{ start: core.zero, end: core.one, clip }] };
  const result = selectFrames({ timeline, first: 0, last: 20, fps }, { count: 4, subject: 'actor' },
    i => ({ position: [i % 2, 0, 0], pixels: new Uint8Array(4) }));
  assert.ok(result.selection.some(entry => entry.event?.id === 'Touch'));
  assert.equal(result.subjectTravel, undefined);
});
