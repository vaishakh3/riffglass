// Isolate the CPU work that produces the browser's joint or shape buffer. Supply
// a local copy of src/skeleton.mjs or use --scene --reference old/src.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { deserialize, serialize } from 'node:v8';
import { paired, percentile } from './paired-samples.mjs';

const { values } = parseArgs({ options: {
  blocks: { type: 'string', default: '6' }, output: { type: 'string', default: 'build/pose-sampling.json' },
  current: { type: 'string' }, reference: { type: 'string' }, sample: { type: 'boolean' },
  morph: { type: 'boolean' }, scene: { type: 'boolean' }, stagger: { type: 'boolean' },
} });
assert.ok(values.reference, 'Supply --reference old-skeleton.mjs or --scene --reference old/src');
assert.ok(values.scene || !values.stagger, 'Use --stagger with --scene.');
assert.ok(values.scene || !values.morph, 'Use --morph with --scene.');
const count = Number(values.blocks);
assert.ok(Number.isInteger(count) && count > 0 && count <= 100);
const hash = data => createHash('sha256').update(data).digest('hex');
const root = resolve(import.meta.dirname, '../docs/examples', values.morph ? 'vesper' : 'pelagic');
const order = ['current', 'reference', 'reference', 'current'];
const actors = 72, cycle = 144, frames = cycle * 3;

function test(mesh, { jointTransforms, sampleMotion }, graphics) {
  const { joints, clips: [clip] } = mesh[0].skin;
  // Feed the rest surface once and use the same bounds, padding and
  // upload comparison on both sides. No mesh build or GL draw is timed.
  const stage = graphics.stageSkins();
  const phase = Array.from({ length: actors }, (_, i) => clip.duration * (i * 257 % actors) / actors);
  const tick = i => {
    const objects = phase.map(t => {
      const transforms = jointTransforms(joints, sampleMotion(joints, clip, i / 60 + t));
      return { actor: { pose: { geometry: mesh, transforms } } };
    });
    return stage(objects);
  };
  return check(joints, tick);
}

// Include scene playback, bounds and actual GPU packing when comparing
// complete source trees. Both versions share the same immutable asset.
async function scene(mesh, dir) {
  const module = file => import(pathToFileURL(join(dir, file)));
  const { createCore } = await module('core.mjs');
  const { createGraphics } = await module('graphics.mjs');
  const core = createCore(), stage = createGraphics().stageSkins();
  const flight = values.morph && mesh[0].shapeClips.find(clip => clip.name === 'flight');
  const { joints, clips: [clip] } = flight ? { joints: [], clips: [flight] } : mesh[0].skin;
  const duration = flight ? Math.max(...flight.tracks.map(track => track.keys.at(-1).time)) : clip.duration;
  const nodes = Array.from({ length: actors }, (_, i) => {
    const from = core.decimal(values.stagger ? -duration * (i * 0.61803398875 % 1)
      : -duration * (i * 257 % actors) / actors);
    return { id: 'actor-' + i, mesh, pose: { position: [i % 12, 0, Math.floor(i / 12)], yaw: 12 * i, scale: 1 },
      ...(flight ? { shaping: flight.tracks, shapingFrom: from, shapePeriod: duration }
        : { play: { clip: clip.name, from } }) };
  });
  const world = { kind: 'scene3d', nodes };
  // Unevenly spaced starts and a continuous clock prevent repeats in
  // the bounded history, including between warmup and timed windows.
  let continuous = 0;
  return check(joints, i => stage(core.sampleScene(world,
    core.fraction(BigInt(values.stagger ? continuous++ : i), 60n)).objects));
}

function check(joints, tick) {
  const digest = createHash('sha256'), bounds = createHash('sha256');
  for (let i = 0; i < cycle; i++) {
    const ready = tick(i);
    assert.equal(ready.joints, joints.length * actors);
    assert.equal(ready.poses, actors);
    if (values.morph) {
      assert.equal(ready.morphs.morphPoses, actors);
      assert.equal(ready.morphs.morphTargets, 4);
      assert.equal(ready.morphs.morphMeshes, 1);
      // Hash the shared target table on the first frame and every
      // actor's full weight record on every frame, in draw order.
      if (!i) digest.update(ready.data.subarray(0, ready.morphs.morphBytes / 4));
      else assert.equal(ready.morphs.morphBytes, 0);
      for (const { jointBase } of ready.objects) {
        const at = (-jointBase - 2) * 12;
        assert.ok(at >= 0 && at + 12 <= ready.data.length);
        digest.update(ready.data.subarray(at, at + 12));
      }
    } else digest.update(ready.data.subarray(0, ready.joints * 12));
    const boxes = ready.objects.flatMap(({ skinBox: { center, half, reach }, jointBase }) => [...center, ...half, reach, jointBase]);
    bounds.update(new Float64Array(boxes));
  }
  return { sha256: digest.digest('hex'), boxes: bounds.digest('hex'), measure() {
    const times = [];
    const cpu = process.cpuUsage(), start = performance.now();
    for (let i = 0; i < frames; i++) {
      const before = performance.now();
      tick(i % cycle);
      times.push(performance.now() - before);
    }
    const elapsed = performance.now() - start;
    const used = process.cpuUsage(cpu);
    return { msPerFrame: elapsed / frames, cpuPerFrame: (used.user + used.system) / 1000 / frames,
      median: percentile(times, 0.5), p95: percentile(times, 0.95), p99: percentile(times, 0.99) };
  } };
}

const src = resolve(import.meta.dirname, '../src'), reference = resolve(values.reference);
function digest(dir) {
  if (!values.scene) return hash(readFileSync(dir));
  const files = ['core.mjs', 'skin-motion.mjs', 'graphics.mjs', 'skeleton.mjs'];
  if (values.morph) files.push('shape-motion.mjs');
  if (existsSync(join(dir, 'morph-stream.mjs'))) files.push('morph-stream.mjs');
  return hash(Buffer.concat(files.map(file => readFileSync(join(dir, file)))));
}
// If two versions run in the same V8 isolate the first one can train
// optimizations on its own object shapes. Even two copies of identical
// code can then appear to have different costs. Compile one asset in the
// parent and give each timed run its own process and a fresh copy.
if (values.sample) {
  const data = deserialize(readFileSync(0));
  const path = values.scene
    ? await scene(data, reference)
    : test(data, await import(pathToFileURL(reference)), (await import('../src/artifacts.mjs')).graphics);
  path.measure(); // warm-up, after the verification cycle
  console.log(JSON.stringify({ paletteSHA256: path.sha256, boundsSHA256: path.boxes, stats: path.measure() }));
} else {
  const { loadProject } = await import('../src/project.mjs');
  const project = loadProject(root);
  const data = project.plan(project.target(values.morph ? 'Luna' : 'Manta')).value;
  const input = serialize(data);
  const current = values.current ? resolve(values.current) : values.scene ? src : join(src, 'skeleton.mjs');
  const report = { version: process.version, host: platform(), cpu: cpus()[0].model, actors, frames, order,
    processPerRun: true, verificationFrames: cycle, warmupFrames: frames, joints: data[0].skin?.joints.length ?? 0,
    ...(values.scene && { phases: values.stagger ? 'staggered' : 'even' }),
    mode: values.morph ? 'moon moth scene and GPU packing' : values.scene ? 'scene and GPU packing' : 'skeleton and GPU packing',
    currentSHA256: digest(current), referenceSHA256: digest(reference),
    sourceSHA256: hash(readFileSync(join(root, values.morph ? 'moth.rg' : 'manta.rg'))), blocks: [] };
  for (let i = 0; i < count; i++) {
    report.blocks.push(order.map(name => {
      const path = name === 'current' ? current : reference;
      const { stats, paletteSHA256, boundsSHA256 } = JSON.parse(execFileSync(process.execPath,
        [import.meta.filename, '--reference', path, '--sample', ...values.scene ? ['--scene'] : [],
          ...values.stagger ? ['--stagger'] : [], ...values.morph ? ['--morph'] : []], { input }));
      report.paletteSHA256 ??= paletteSHA256;
      report.boundsSHA256 ??= boundsSHA256;
      assert.equal(report.paletteSHA256, paletteSHA256);
      assert.equal(report.boundsSHA256, boundsSHA256);
      return stats;
    }));
  }
  for (const name of ['msPerFrame', 'cpuPerFrame', 'median', 'p95', 'p99']) {
    const { riffglass: current, three: reference, ...rest } = paired(report.blocks, sample => sample[name]);
    report[name] = { current, reference, ...rest };
    console.log(name, report[name]);
  }
  const output = resolve(values.output);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
}
