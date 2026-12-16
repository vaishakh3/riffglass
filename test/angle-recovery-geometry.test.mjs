import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyOrbit } from '../benchmarks/angle-recovery/geometry.mjs';
import { framing } from '../src/framing.mjs';
import { prepareTimeline } from '../src/jobs.mjs';
import { loadProject } from '../src/project.mjs';

// Synthetic prop independent of the registered cases. A narrow stripe
// hides part of a curved surface in front and falls behind it in reverse.
function setup(start, yaw, size, aspect, tiny = false) {
  const part = 'badge/ink';
  const source = `const ink = merge([
    sphere(0.057m, 12).at(-0.07m, 0.01m, 0m),
    box(0.08m, 0.13m, 0.03m).at(0.08m, 0.03m, 0m)
]).namedPart("badge/ink")
const stripe = box(0.066m, 0.3m, 0.02m).at(-0.07m, 0m, 0.09m).namedPart("stripe")
const Badge = merge([ink, stripe])${tiny ? '.fitSize(0.008m)' : ''}
video Study {
    sequence [
        Badge.orbit(0.25s).shot("lead"),
        Badge.orbit(1s, start = ${start}deg, yaw = ${yaw}deg, elevation = 8deg,
            padding = 0.12, aspect = ${aspect}, part = "badge/ink").shot("detail"),
        Badge.orbit(0.25s).shot("tail")
    ]
}
export Study to "study.mp4" at 8fps`;
  const root = fileURLToPath(new URL('../templates/asset/', import.meta.url));
  const project = loadProject(root, new Map(), { overlay: new Map([['main.rg', source]]) });
  const prepared = prepareTimeline(project, project.target('Study'), { shot: 'detail', size });
  const { samples } = framing(prepared, { subject: 'product', part, margin: 0.12, clearance: 0.05 });
  const spec = { part, start, yaw };
  return { prepared, spec, samples, check: () => verifyOrbit(prepared, spec, samples) };
}

test('face projection checks signed sweeps across zero and 180 degrees at true frame starts', () => {
  const front = setup(351, 24, '160x128', 1.25);
  const reverse = setup(191, -24, '128x160', 0.8);
  const a = front.check(), b = reverse.check();
  assert.deepEqual(a.grid, [65, 37]);
  assert.deepEqual(b.grid, [37, 65]);
  assert.equal(a.pieces, 2);
  assert.equal(a.meshSha256, b.meshSha256);
  assert.deepEqual(a.headings, [-9, -6, -3, 0, 3, 6, 9, 12]);
  assert.deepEqual(b.headings, [-169, -172, -175, -178, 179, 176, 173, 170]);
  assert.ok(a.minBorder >= 0.12 && a.areas.every(x => x > 0));
  assert.ok(front.samples.every(row => row.subject.blockers[0]?.part === 'stripe'));
  assert.ok(reverse.samples.every(row => row.subject.visibility === 1));
  const tiny = setup(30, -16, '128x128', 1, true).check();
  assert.equal(tiny.camera.mode, 'orthographic');
  assert.ok(tiny.depth[0] >= 0.05);
});

test('independent geometry rejects missing frames, relabelled blockers, shifted cameras and false bounds', () => {
  const { prepared, spec, samples } = setup(351, 24, '160x128', 1.25);
  function reject(change, reason) {
    const data = structuredClone(samples);
    change(data, data[0].subject);
    assert.throws(() => verifyOrbit(prepared, spec, data), reason);
  }
  reject(rows => rows.pop(), /detail frames/);
  reject(rows => rows[1].frame++, /frame identity/);
  reject((rows, s) => s.extent.rect[2] -= 0.02, /projected rect/);
  reject((rows, s) => s.extent.depth[0] += 0.01, /projected depth/);
  reject((rows, s) => s.blockers[0].part = 'stripe2', /blocking parts/);
  reject((rows, s) => s.visible++, /first hits/);
  reject((rows, s) => s.potential--, /isolated grid/);
  assert.throws(() => verifyOrbit(prepared, { ...spec, part: 'badge' }, samples), /exact named part/);
  assert.throws(() => verifyOrbit(prepared, { ...spec, yaw: -24 }, samples), /heading/);
  const { timeline } = prepared;
  const altered = edit => () => verifyOrbit({ ...prepared, timeline: { ...timeline, sceneAt(time) {
    const scene = structuredClone(timeline.sceneAt(time));
    edit(scene);
    return scene;
  } } }, spec, samples);
  assert.throws(altered(s => s.objects[0].position[1] = 0.02), /actor pose/);
  assert.throws(altered(s => s.view.eye[1] += 0.05), /elevation/);
  assert.throws(altered(s => s.objects[0].mesh[0].key = 'badge/other'), /detail centre/);
  assert.throws(altered(({ view }) => {
    view.eye = view.target.map((v, i) => v + (view.eye[i] - v) * 0.08);
  }), /clipped vertex/);
});
