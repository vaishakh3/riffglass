import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { initializeProject } from '../src/templates.mjs';
import { core, loadProject, hash } from '../src/project.mjs';
import { framing } from '../src/framing.mjs';
import { framePng } from '../src/artifacts.mjs';

function turn(t, model, args, extra = '') {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-table-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `
const Figure = ${model}
export Figure to "figure.glb"
video Film { sequence [Figure.turntable(${args})${extra}] }
export Film to "film.mp4" at 24fps
`);
  const p = loadProject(root);
  const asset = p.plan(p.target('Figure')).value;
  const { value, fps } = p.plan(p.target('Film'));
  const timeline = core.timeline(value);
  return { timeline, fps, asset, scene: i => timeline.sample(core.frameTime(i, fps)) };
}

const asymmetric = 'merge([cylinder(0.4m, 0.32m).at(0m, 0.5m, 0m), box(0.2m, 0.45m, 0.2m).at(0.6m, 0.7m, 0.4m)])';

test('the default is a lit linear 360 degree scene shot of the unmodified mesh', t => {
  const { timeline, scene, asset } = turn(t, asymmetric, '2250ms');
  assert.equal(core.show(timeline.duration), '9/4');
  const views = new Set(), initial = hash(framePng(scene(9), 160, 90));
  for (const i of [0, 9, 18, 27, 36, 45, 53]) {
    const view = scene(i), product = view.objects[0];
    assert.equal(view.kind, 'scene3d');
    assert.equal(view.objects.length, 1);
    assert.equal(product.id, 'product');
    assert.deepEqual(product.mesh, asset);
    assert.deepEqual(product.position, [0, 0, 0]);
    assert.equal(product.scale, 1);
    assert.ok(Math.abs(product.yaw - i * 360 / 54) < 1e-9);
    assert.ok(view.light.sunStrength > 0 && view.light.skyStrength > 0);
    assert.deepEqual(view.view, scene(0).view);
    views.add(hash(framePng(view, 160, 90)));
  }
  assert.equal(views.size, 7);
  assert.equal(hash(framePng(scene(9), 160, 90)), initial);
});

test('fit at every frame for wide, high, off-axis, near-plane and portrait models', t => {
  for (const [model, width, height, tilt, projection] of [
    [asymmetric, 320, 180, 12, 'perspective'],
    [asymmetric, 180, 320, -41, 'perspective'],
    ['box(6m, 0.16m, 0.3m)', 128, 128, 1, 'perspective'],
    ['box(0.45m, 2.4m, 0.5m).at(-0.35m, 3m, 0m)', 180, 320, 89, 'perspective'],
    ['sphere(0.003m, 12)', 320, 180, 18, 'orthographic'],
  ]) {
    const { timeline, fps, scene } = turn(t, model, `1s, aspect = ${width / height}, elevation = ${tilt}deg, padding = 0.14`);
    assert.equal(scene(0).view.mode, projection);
    const scan = framing({ timeline, fps, details: { target: 'Film' }, width, height, first: 0, last: 24 },
      { subject: 'product', clearance: 0, margin: 0.14 });
    for (const sample of scan.samples) {
      assert.deepEqual(sample.subject.extent.outside, [], model + ' at frame ' + sample.frame);
      assert.ok(sample.subject.extent.depth[0] >= 0.05);
    }
  }
});

test('a reverse turn keeps multiple revolutions and composes with ordinary clip edits', t => {
  const { timeline, scene } = turn(t, asymmetric, '4s, yaw = -720deg, background = "#fff7ed", id = "vase"',
    '.fitDuration(2s).shot("return").withGround("#333c49")');
  assert.equal(core.show(timeline.duration), '2');
  assert.equal(timeline.shots[0].name, 'return');
  const frame = scene(6);
  assert.equal(frame.background, '#fff7ed');
  assert.equal(frame.objects[0].id, 'vase');
  assert.equal(frame.objects[0].yaw, 270);
  assert.ok(frame.light.ground);
});

test('invalid turntable dimensions and framing fail at the method', t => {
  for (const [args, why] of [['0s', /positive duration/], ['1s, aspect = 0', /aspect/],
    ['1s, padding = 0.51', /padding/], ['1s, elevation = -90deg', /elevation/],
    ['1s, id = "??"', /IDs/], ['1s, background = "red"', /hex/]]) {
    assert.throws(() => turn(t, asymmetric, args), e => e.code === 'RG308' && e.location?.line === 4 && why.test(e.message));
  }
  assert.throws(() => turn(t, 'box(1m, 1m, 1m).at(8500m, 0m, 0m)', '1s'), /scene limits/);
  assert.throws(() => turn(t, asymmetric, '1s, yaw = 10m'), e => e.context?.expected === 'Angle');
});
