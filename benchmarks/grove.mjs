import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { core, loadProject } from '../src/project.mjs';

const root = new URL('../templates/stage/', import.meta.url);

// One mesh and one immutable object list. Both engines get the same poses
// and sampled camera. No per-frame transform expansion in the wire format.
export function groveFixture(count = 4096, three = 'chunks') {
  assert.ok(Number.isInteger(count) && count >= 1000 && count <= 4096, 'Choose --instances 1000 through 4096 for grove.');
  assert.ok(['chunks', 'single', 'stream'].includes(three), 'Choose --three chunks, single or stream.');
  const side = Math.ceil(Math.sqrt(count));
  const source = readFileSync(new URL('./grove.rg', import.meta.url), 'utf8')
    .replace('const Count = 4096', 'const Count = ' + count)
    .replace('const Side = 64', 'const Side = ' + side);
  const project = loadProject(fileURLToPath(root), new Map(), { overlay: new Map([['main.rg', source]]) });
  const plan = project.plan(project.target('Grove'));
  const frame = core.timeline(plan.value).sample(core.decimal(0));
  const mesh = frame.objects[0].mesh;
  assert.equal(frame.objects.length, count);
  assert.ok(frame.objects.every(o => o.mesh === mesh && o.scale === 1 && !o.spin));
  const props = frame.objects.map(({ position, yaw, scale }) => ({ position, yaw, scale, mesh: 0 }));
  const triangles = mesh.reduce((sum, part) => sum + (part.polygons?.reduce((n, face) => n + face.length - 2, 0) ?? 12), 0);
  const grove = { three, props, side, triangles };
  // Every 30-frame batch includes all four conditions. Keep the fully
  // offscreen check to one frame in 30 and label it separately.
  const span = 3 * side;
  const samples = Array.from({ length: 120 }, (_, i) => {
    const step = i % 30;
    const a = i * Math.PI / 60;
    let phase, eye, target;
    if (step < 10) {
      phase = 'wide';
      eye = [span * Math.sin(a), span, span * Math.cos(a)];
      target = frame.view.target;
    } else if (step < 20) {
      phase = 'crossing';
      eye = [span * Math.sin(a) * 0.25, 8, span * Math.cos(a) * 0.25];
      target = [0, 1.2, 0];
    } else if (step !== 28) {
      phase = 'edge';
      eye = [span * 0.39, 5, span * 0.38 * Math.sin(a)];
      target = [span * 0.54, 0, eye[2] + 2.5];
    } else {
      phase = 'away';
      eye = [span * 2, 5, -3];
      target = [span * 3, 5, 0];
    }
    return { phase, view: { ...frame.view, eye, target }, background: frame.background };
  });
  return { meshes: [mesh], samples, grove };
}

export function checkGrove(input, checks) {
  const { three, props } = input.grove;
  const phases = new Set();
  for (const { index, painted, riffglass: a, three: b, meanAbsoluteChannelError } of checks) {
    const { phase } = input.samples[index];
    phases.add(phase);
    assert.ok(meanAbsoluteChannelError <= 0.1, 'Grove pixel mismatch at camera ' + index);
    assert.equal(painted.length, 2);
    for (const pixels of painted) assert.equal(pixels > 0, phase !== 'away', 'Unexpected blank or nonempty camera ' + index);
    for (const stats of [a, b]) {
      assert.equal(stats.instances, props.length);
      assert.ok(stats.submitted <= props.length && Number.isInteger(stats.submitted));
      assert.equal(stats.submitted > 0, stats.calls > 0);
      assert.ok(stats.calls >= 0 && Number.isInteger(stats.calls));
      assert.equal(stats.triangles, stats.submitted * input.grove.triangles);
      if (phase === 'away') assert.equal(stats.submitted, 0);
      else assert.ok(stats.submitted > 0);
    }
    if (three === 'stream') assert.deepEqual(a, b);
    if (three === 'single') assert.ok(b.submitted === 0 || b.submitted === props.length);
    assert.ok(a.calls <= 1 && b.calls <= (three === 'chunks' ? Math.ceil(input.grove.side / 8) ** 2 : 1));
  }
  assert.deepEqual([...phases].sort(), ['away', 'crossing', 'edge', 'wide']);
}

export function groveOutcomes(input, comparison, runs, warmup, summarize) {
  checkGrove(input, comparison.checks);
  const { props, side, three, triangles } = input.grove;
  const getPhase = i => input.samples[(i + warmup) % input.samples.length].phase;
  const phaseCPU = Object.fromEntries([...new Set(input.samples.map(s => s.phase))].map(phase => [
    phase, Object.fromEntries(['riffglass', 'three'].map(name => [
      name, summarize(runs.filter(r => r.name === name).flatMap(r => r.cpu.filter((_, i) => getPhase(i) === phase))),
    ])),
  ]));
  return { count: props.length, side, three, triangles, ...(three === 'chunks' && { cellSide: 8 }), phaseCPU };
}
