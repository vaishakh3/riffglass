import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { selectFrames } from '../src/inspect-frames.mjs';
import { capture } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = `
const zero = point3(0m, 0m, 0m)
const eye = point3(0m, 0m, 5m)
const lamp = point3(0m, 0m, 2m)
const lens = orthographic(eye, zero, 3m)
const actor = object3d("actor", box(1m, 1m, 1m), zero)
const stage = scene3d([actor], lens).lit(eye, sunStrength = 0.05, skyStrength = 0.05)
const pulse = [
    panelKey(800ms, lamp, zero, 2m, 2m, strength = 0),
    panelKey(850ms, lamp, zero, 2m, 2m, strength = 4),
    panelKey(900ms, lamp, zero, 2m, 2m, strength = 0)
]
const shot = sceneShot(stage, 5s)
const lit = shot.withPanelTrack(pulse)
video Pulse { sequence [lit] }
video Before { sequence [shot.trim(0s, 1s), lit.trim(150ms, 3150ms).retime(2).shot("cue")] }
video After { sequence [shot.trim(250ms, 4250ms).retime(2).withPanelTrack(pulse)] }
video Dropped { sequence [lit.retime(2)] }
video Away { sequence [shot.withPanelTrack([
    panelKey(800ms, lamp, eye, 2m, 2m, strength = 0),
    panelKey(850ms, lamp, eye, 2m, 2m, strength = 4),
    panelKey(900ms, lamp, eye, 2m, 2m, strength = 0)
])] }
record State(t: Int)
system tick(s: State, input: WorldInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> Scene3D { return stage }
game Still { initial = State(0) tickRate = 20 step = tick draw = draw }
export Still to "still.html"
input match = takeFile("takes/run.take")
video Recorded { sequence [match.window(500ms, 5s).withPanelTrack(pulse)] }
export Pulse to "pulse.mp4" at 20fps
export Before to "before.mp4" at 20fps
export After to "after.mp4" at 20fps
export Dropped to "dropped.mp4" at 20fps
export Away to "away.mp4" at 20fps
export Recorded to "recorded.mp4" at 20fps
`;

test('visible panel flashes follow the attachment clock on shots and nonzero take windows', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-pulse-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  writeFileSync(join(root, 'moves.json'), JSON.stringify({ commands: [{ ticks: 100, keys: [] }] }));
  capture(loadProject(root), 'Still', 'takes/run.take', undefined, 'moves.json', { compact: true });
  const p = openProject(root);
  const inspect = (name, options) => p.inspect(name, { size: '96x64', count: 3, ...options }).report;
  for (const [name, expected, options] of [
    ['Pulse', [0, 17, 99], { subject: 'actor' }],
    ['Before', [20, 27, 49], { shot: 'cue' }],
    ['After', [0, 17, 39]],
    ['Recorded', [0, 17, 89]],
  ]) {
    const r = inspect(name, options);
    assert.deepEqual(r.tiles.map(t => t.frame), expected, name);
    assert.equal(r.cameraStates, 1);
    assert.equal(r.distinctImages, 2);
    assert.equal(r.probes, 16);
    assert.deepEqual(r.tiles[1].reasons, ['change']);
    assert.ok(r.tiles[1].change > 0);
    if (options?.subject) assert.equal(r.subjectTravel, 0);
  }
  for (const name of ['Away', 'Dropped']) {
    const r = inspect(name);
    assert.equal(r.distinctImages, 1);
    assert.deepEqual(r.tiles[1].reasons, ['spacing']);
  }
  const manual = inspect('Pulse', { frames: [17, 16], count: undefined });
  assert.deepEqual(manual.tiles.map(t => t.frame), [17, 16]);
  assert.equal(manual.probes, 0);
  assert.equal(inspect('Pulse', { count: 2 }).probes, 0);
});

const fps = core.fraction(20n);
const time = frame => core.frameTime(frame, fps);
const panel = frames => ({
  origin: core.zero, speed: core.one,
  keys: frames.map(frame => ({ time: time(frame) })),
});

function run(segments, last, options = {}, position) {
  const sampled = new Set();
  const timeline = { shots: [], segments };
  const result = selectFrames({ timeline, first: 0, last, fps }, { count: 3, ...options }, i => {
    assert.ok(i >= 0 && i < last && !sampled.has(i));
    sampled.add(i);
    return { pixels: new Uint8Array(4), position: position?.(i) };
  });
  assert.ok(result.probes === sampled.size && sampled.size <= 16);
  return { ...result, sampled };
}

test('clustered keys stay local and cannot displace a cut, a captured event or a subject turn', () => {
  const segment = {
    start: core.zero, end: time(100),
    clip: { kind: 'scene3d', start: core.zero, speed: core.one, scene: { nodes: [] } },
  };
  const original = run([segment], 100);
  segment.clip.lighting = { panels: [panel([0, 1, 2, 3, 4, 5, 6, 7, 8, 99])] };
  const dense = run([segment], 100);
  assert.equal(dense.probes, original.probes);
  assert.ok(dense.sampled.has(7) && dense.sampled.has(8));
  for (const frame of original.sampled) if (frame >= 20) assert.ok(dense.sampled.has(frame));
  assert.equal(dense.selection[1].change, 0);

  const position = frame => [Number(frame === 17), 0, 0];
  segment.clip.scene.nodes.push({ id: 'actor', mesh: true, keys: [16, 17, 18].map(index => ({
    time: time(index), pose: { position: position(index) },
  })) });
  segment.clip.lighting.panels.push(panel([0, 15, 19, 20, 99]));
  const tail = { start: time(100), end: time(120), clip: {
    kind: 'take', start: core.zero, end: time(20), speed: core.one,
    take: { tickRate: 20, events: [{ id: 'Score', tick: 8, fields: {} }] },
  } };
  const mixed = run([segment, tail], 120, { subject: 'actor', count: 6 }, position);
  assert.deepEqual(mixed.selection.map(t => t.frame), [0, 17, 99, 100, 108, 119]);
  assert.ok(mixed.selection[1].reasons.includes('subject-turn'));
  assert.equal(mixed.selection[4].event.id, 'Score');
  assert.equal(mixed.subjectTravel, 2);
});

test('panel key scans are bounded independently and skipped on exact or endpoint-only requests', () => {
  let reads = 0;
  const track = panel(Array.from({ length: 64 }, (_, i) => i));
  for (const key of track.keys) {
    const at = key.time;
    Object.defineProperty(key, 'time', { get() { reads++; return at; } });
  }
  const segments = Array.from({ length: 67 }, (_, i) => ({
    start: time(i * 64), end: time((i + 1) * 64),
    clip: { kind: 'scene3d', start: core.zero, speed: core.one, scene: { nodes: [] }, lighting: { panels: [track] } },
  }));
  const last = segments.length * 64;
  for (const options of [{ count: 2 }, { frames: [1, 0] }]) {
    assert.equal(run(segments, last, options).probes, 0);
    assert.equal(reads, 0);
  }
  const r = run(segments, last);
  assert.equal(r.markerLimit, 4096);
  assert.equal(reads, 4096);
  assert.equal(r.cuts, 66);
});
