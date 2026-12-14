import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openProject } from 'riffglass';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { framingText } from '../src/framing.mjs';
import { core } from '../src/project.mjs';
import { rayScene } from '../src/ray-scene.mjs';
import { voice } from './fixtures/expressions.mjs';
import { positionRays } from '../src/ray-poses.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-framing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `
const origin = point3(0m, 0m, 0m)
const eye = point3(0m, 0m, 5m)
const view = orthographic(eye, origin, 4m)
const front = perspective(eye, origin, 90deg)
const actor = object3d("performer", box(2m, 2m, 0.2m).paint("#ff00ff"), origin)
const wall = object3d("wall", box(3m, 3m, 0.1m), point3(0m, 0m, 2m))
const flag = object3d("flag", box(1.5m, 2m, 0.05m), point3(-0.25m, 0m, 3m))
const dust = object3d("dust", box(2m, 2m, 0.01m), point3(0m, 0m, 4.97m))
const lamp = object3d("lamp", box(0.5m, 0.5m, 0.25m), point3(1m, 0m, 0m))
const alley = sceneShot(scene3d([actor, wall, flag], view), 250ms)
const lead = alley.onlyObjects(["performer"])
const close = sceneShot(scene3d([actor, dust], front), 250ms).withLens(0.5m)
video Reel { sequence [
    lead.shot("one"), alley.shot("two"),
    alley.withoutObjects(["wall"]).shot("three"),
    close.shot("four"), card("The", "End", 250ms)
] }
video Switch { sequence [
    sceneShot(scene3d([lamp], view.rolled(90deg)), 250ms),
    sceneShot(scene3d([lamp], front), 250ms),
    sceneShot(scene3d([lamp], perspective(eye, point3(0m, 0m, 10m), 45deg)), 250ms),
    lead.overlay(alley, at = 0s, x = 0, y = 0, width = 1, height = 1)
] }
video Through { sequence [
    sceneShot(scene3d([object3d("bee", box(0.1m, 0.1m, 0.2m), eye)], front), 250ms)
] }
export Through to "through.mp4" at 12fps
export Reel to "reel.mp4" at 12fps
export Switch to "switch.mp4" at 12fps
`);
  return { root, film: name => openProject(root).film(name) };
}

test('occlusion uses only the subject silhouette, identifies each foreground object and respects the shot selection', t => {
  const { film } = setup(t);
  const report = film('Reel').framing({ subject: 'performer', stride: 3, size: '360x360' });
  assert.equal(report.flagged, 4);
  const [one, two, three, four, end] = report.samples;
  assert.deepEqual(one.subject, { depth: 5, anchor: [0.5, 0.5], visible: 627, potential: 627,
    coverage: Number((627 / 2405).toFixed(6)), visibility: 1, blockers: [] });
  assert.deepEqual(two.flags, ['blocked']);
  assert.deepEqual(two.subject.blockers, [{ object: 'flag', count: 475 }, { object: 'wall', count: 152 }]);
  assert.equal(two.subject.visibility, 0);
  assert.deepEqual(three.flags, ['mostly-blocked']);
  assert.equal(three.subject.visible, 152);
  assert.equal(three.subject.potential, 627);
  assert.deepEqual(three.subject.blockers, [{ object: 'flag', count: 475 }]);
  assert.deepEqual(four.flags, ['clearance']);
  assert.deepEqual(four.nearest, { object: 'dust', depth: 0.025 });
  assert.equal(four.close, 2405);
  assert.equal(four.subject.visibility, 1, 'the near plane clips the dust');
  assert.deepEqual(end, { frame: 12, flags: ['no-camera'] });
  assert.equal(film('Reel').framing({ shot: 'four', clearance: 0 }).flagged, 0);
  assert.match(framingText(report), /frame 9 · four · clearance · near dust/);
});

test('rolled and perspective cameras report normalized coordinates, even when the origin leaves the picture', t => {
  const reel = setup(t).film('Switch');
  const [bank, front, back, layered] = reel.framing({ subject: 'lamp', stride: 3, size: '360x360' }).samples;
  assert.deepEqual(bank.subject.anchor, [0.5, 0.75]);
  assert.deepEqual(front.subject.anchor, [0.6, 0.5]);
  assert.equal(back.subject.depth, -5);
  assert.equal(back.subject.anchor, undefined);
  assert.equal(back.subject.visibility, null);
  assert.deepEqual(back.flags, ['unsampled']);
  assert.deepEqual(layered.flags, ['missing']);
  const portrait = reel.framing({ frame: 3, subject: 'lamp', portrait: true, preset: '1080p' });
  assert.deepEqual(portrait.grid, [37, 65]);
  assert.deepEqual(portrait.samples[0].subject.anchor, [0.677778, 0.5]);
  assert.equal(reel.framing({ range: [9, 12], subject: 'performer' }).flagged, 0, 'overlays do not occlude the base track');
});

test('a margin measures the posed subject beyond the picture even when every on-screen sample is visible', t => {
  const { film } = setup(t);
  const reel = film('Reel');
  const lead = { subject: 'performer', size: '360x360', shot: 'one' };
  const fits = reel.framing({ ...lead, margin: 0.25 });
  assert.equal(fits.flagged, 0);
  assert.deepEqual(fits.samples[0].subject.extent, { rect: [0.25, 0.25, 0.75, 0.75], depth: [4.9, 5.1], outside: [] });
  const tight = reel.framing({ ...lead, margin: 0.25000001 });
  assert.equal(tight.flagged, 3, 'compare before rounding');
  assert.deepEqual(tight.samples[0].subject.extent.outside, ['left', 'top', 'right', 'bottom']);
  const crop = reel.framing({ subject: 'performer', shot: 'one', size: '180x720', margin: 0 });
  assert.equal(crop.margin, 0);
  assert.deepEqual(crop.samples[0].flags, ['margin']);
  assert.equal(crop.samples[0].subject.visibility, 1);
  assert.deepEqual(crop.samples[0].subject.extent.rect, [-0.5, 0.25, 1.5, 0.75]);
  assert.ok(framingText(crop).includes('frames 0–2 · one · margin · left/right'));
  assert.deepEqual(reel.framing({ ...lead, shot: 'two', margin: 0 }).samples[0].subject.extent,
    fits.samples[0].subject.extent, 'obstructions do not shrink the rectangle');
  const plain = reel.framing(lead);
  assert.ok(!('margin' in plain || 'extent' in plain.samples[0].subject));
});

test('margin uses camera roll and depth, flags near clips and omits a rectangle behind the eye', t => {
  const { film } = setup(t);
  const [bank, front, back] = film('Switch').framing({ subject: 'lamp', size: '360x360', margin: 0.2, stride: 3 }).samples;
  assert.deepEqual(bank.subject.extent, {
    depth: [4.875, 5.125], rect: [0.4375, 0.6875, 0.5625, 0.8125], outside: ['bottom'],
  });
  assert.deepEqual(front.subject.extent, {
    depth: [4.875, 5.125], rect: [0.573171, 0.474359, 0.628205, 0.525641], outside: [],
  });
  assert.deepEqual(back.subject.extent, { depth: [-5.125, -4.875], outside: ['near'] });
  const [cross] = film('Through').framing({ frame: 0, subject: 'bee', margin: 0 }).samples;
  assert.deepEqual(cross.subject.extent, { depth: [-0.1, 0.1], outside: ['near'] });
  const [dust] = film('Reel').framing({ frame: 9, subject: 'dust', margin: 0, clearance: 0 }).samples;
  assert.deepEqual(dust.subject.extent.outside, ['near', 'left', 'top', 'right', 'bottom']);
  assert.deepEqual(dust.flags, ['margin', 'unsampled']);
});

test('CLI framing is read-only and --check fails on flagged samples while preserving the JSON report', t => {
  const { root, film } = setup(t);
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  const blocked = run('framing', 'Reel', '--check', '--shot', 'two', '--subject', 'performer', '--json');
  assert.equal(blocked.status, 1, blocked.stderr);
  const reel = film('Reel');
  assert.deepEqual(JSON.parse(blocked.stdout), reel.framing({ shot: 'two', subject: 'performer' }));
  const crop = run('framing', 'Reel', '--subject', 'performer', '--shot', 'one', '--margin', '.26', '--check', '--json');
  assert.equal(crop.status, 1, crop.stderr);
  assert.deepEqual(JSON.parse(crop.stdout), reel.framing({ shot: 'one', subject: 'performer', margin: 0.26 }));
  const blockedText = run('framing', 'Reel', '--range', '3:6', '--subject', 'performer');
  assert.equal(blockedText.status, 0);
  assert.match(blockedText.stdout, /frames 3–5 · two · blocked · behind flag/);
  assert.equal(run('framing', 'Reel', '--frame', '9', '--check', '--clearance', '.02').status, 0);
  for (const [args, word] of [[['framing', '--stride', '0'], 'stride'], [['framing', '--clearance', 'nan'], 'clearance'],
    [['render', '--subject', 'a'], 'subject'], [['render', '--margin', '0'], 'margin'], [['framing', '--margin', 'x'], 'margin']]) {
    const failure = run(args[0], 'Reel', ...args.slice(1));
    assert.equal(failure.status, word === 'stride' ? 1 : 2, failure.stderr);
    assert.match(failure.stderr, new RegExp(word));
  }
  for (const options of [{ frame: -1 }, { range: [-1, 1] }, { range: [1, 2], frame: 0 }, { frame: 0, shot: 'one' },
    { margin: 0 }, { margin: 0.5, subject: 'actor' }, { margin: -0.1, subject: 'actor' }, { margin: NaN, subject: 'actor' },
    { margin: '0.1', subject: 'actor' }, { stride: 0.5 }, { clearance: NaN }, { subject: '' }, { range: [0, 1, 2] }]) {
    assert.throws(() => reel.framing(options), { code: 'RG405' });
  }
  assert.equal(existsSync(join(root, 'build')), false);
});


test('ray refits apply shape tracks before skinning, keep pose matrices separate and never read baked normals', () => {
  const { declarations } = compile('faces.rg', () => `
const puppet = ${voice}
const mask = box(1m, 0.4m, 0.5m).withShape("slide", box(0.3m, 1m, 0.5m).at(0.3m, 0m, 0m)).morphNormals()
const frames = scene3d([
    object3d("call", puppet, point3(-1m, 0m, 0m), roll = 21deg).playing("call"),
    object3d("smile", puppet, point3(0m, 0m, 0m)).playing("call", 125ms)
        .shaping("wide", [shapeKey(0s, -0.2), shapeKey(2s, 1)]).crossfade("rest", 1s, 500ms),
    object3d("mask", mask, point3(1m, 0m, 0m), yaw = 19deg)
        .shaping("slide", [shapeKey(0s, 0), shapeKey(2s, 1.4)]),
    object3d("copy", puppet, point3(2m, 0m, 0m)).playing("call")
], perspective(point3(0m, 0m, 5m), point3(0m, 0m, 0m), 45deg))
`);
  const scene = core.createEvaluator([...declarations]).evaluate('faces.rg#frames');
  const rays = positionRays(graphics.faces);
  const samples = [0, 0.5, 0.3, 1, 1.42, 1.5, 1.75, 1.01, 0].map(t => {
    const time = core.decimal(t);
    const direct = core.sampleScene(scene, time);
    const safe = direct.objects.map(object => {
      const { rest, amounts } = object.morph;
      return Object.create(object, { morph: { value: {
        rest, amounts, get mesh() { throw new Error('baked the full mesh'); },
      } } });
    });
    const quick = rays(safe);
    assert.equal(quick.instances[0].mesh, quick.instances[3].mesh);
    return [quick, rayScene(core.sampleScene(scene, time).objects, graphics.faces, new WeakMap(), false)];
  });
  let count = 0;
  for (const [quick, reference] of samples) for (let i = 0; i < quick.instances.length; i++) {
    const actual = quick.instances[i].mesh.data, expected = reference.instances[i].mesh.data;
    assert.equal(actual.length, expected.length);
    for (let j = 0; j < actual.length; j++) {
      assert.ok(Math.abs(actual[j] - expected[j]) < 1e-12);
      count++;
    }
  }
  assert.equal(count, 9 * 4 * 12 * 9);
});

test('coincident rest vertices can separate at a morph seam', () => {
  const a = [0, 0, 0], b = [1, 0, 0], c = [0, 1, 0], d = [-1, 0, 0];
  const rest = [{ kind: 'solid', center: a, size: [2, 1, 1], polygons: [[a, b, c], [a, c, d]],
    shapes: [{ name: 'lift', moves: [[a, a, a], [[0, 0, 1], a, a]] }] }];
  const instance = { position: a, yaw: 0, scale: 1, morph: { rest, amounts: [['lift', 0.75]] } };
  const { mesh } = positionRays(graphics.faces)([instance]).instances[0];
  assert.equal(mesh.data[2], 0);
  assert.equal(mesh.data[11], 0.75);
});

test('refit keeps shared poses and earlier frames intact and hits the same triangles as individually bent meshes', () => {
  const arm = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8').replace(/^export .*$/gm, '');
  const { declarations } = compile('test.rg', () => arm + `
const frames = scene3d([
    object3d("a", Arm, point3(-1m, 0m, 0m), roll = 12deg).playing("wave"),
    object3d("b", Arm, point3(0m, 0m, 0m), yaw = 45deg).playing("wave", 320ms),
    object3d("c", Arm, point3(1m, 0m, 0m), pitch = 18deg).playing("wave")
], perspective(point3(1.5m, 1.9m, 5m), point3(0m, 0.9m, 0m), 35deg))
`);
  const scene = core.createEvaluator([...declarations]).evaluate('test.rg#frames');
  const fast = positionRays(graphics.faces);
  const saved = [0, 0.57, 1, 1.78, 2].map(time => {
    const { objects } = core.sampleScene(scene, core.decimal(time));
    const index = fast(objects);
    const [a, b, c] = index.instances;
    assert.equal(a.mesh, c.mesh);
    if (time > 0) assert.notEqual(a.mesh, b.mesh);
    return [index, rayScene(objects, graphics.faces, new WeakMap(), false)];
  });
  let hits = 0;
  for (const [index, expected] of saved) {
    for (let i = 0; i < 2400; i++) {
      const origin = [4.1 * ((i * 0.6180339) % 1) - 2.1, i / 1000 - 0.23, 4];
      const direction = [0, 0, -1];
      const a = {}, b = {};
      const d = expected.cast(origin, direction, 0, 10, a);
      const got = index.cast(origin, direction, 0, 10, b);
      assert.ok(Math.abs(got - d) < 1e-10);
      if (got === 10) continue;
      hits++;
      assert.equal(a.instance.id, b.instance.id);
      assert.equal(a.triangle, b.triangle);
      assert.ok(Math.abs(a.u - b.u) < 1e-9 && Math.abs(a.v - b.v) < 1e-9);
    }
  }
  assert.ok(hits > 1500);
});
