// CPU playback and palette packing only. One fresh Node process per observation.
// Run from a checkout with --reference pointing at another trusted source root.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { deserialize, serialize } from 'node:v8';
import { paired, percentile } from './paired-samples.mjs';

const root = resolve(import.meta.dirname, '..'), actors = 72, cycle = 144, frames = 432;
const order = ['current', 'reference', 'reference', 'current'];
const allocationPlan = { warmup: 864, frames: 1440 };
const sources = ['graphics', 'morph-stream', 'core', 'shape-motion', 'skin-motion', 'skeleton'];
const cases = ['moth-even', 'moth-stagger', 'manta-even', 'manta-stagger',
  'split-even', 'split-stagger', 'control-even', 'allocation-even', 'allocation-stagger'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const moduleAt = (tree, name) => import(pathToFileURL(join(tree, 'src', name + '.mjs')));
const hashes = tree => Object.fromEntries(sources.map(name => [name, hash(readFileSync(join(tree, 'src', name + '.mjs')))]));

export function summarize(blocks) {
  return Object.fromEntries(Object.keys(blocks[0][0]).map(key => {
    const { riffglass: current, three: reference, ...scores } = paired(blocks, run => run[key]);
    return [key, { current, reference, ...scores }];
  }));
}

export function allocationTotals(trace) {
  const window = trace.split(/^BEGIN\r?$/m);
  assert.equal(window.length, 2, 'Expected one allocation start marker.');
  const parts = window[1].split(/^END\r?$/m);
  assert.equal(parts.length, 2, 'Expected one allocation end marker.');
  const entries = [...parts[0].matchAll(/\ballocated=(\d+)\b/g)];
  assert.ok(entries.length, 'This Node version does not report V8 allocation counters.');
  return { events: entries.length, bytes: entries.reduce((sum, m) => sum + Number(m[1]), 0) };
}

export function allocationSummary(blocks) {
  const describe = side => {
    const values = blocks.flatMap(block => block.filter((_, i) => order[i] === side).map(r => r.bytes / allocationPlan.frames));
    return { mean: values.reduce((sum, x) => sum + x, 0) / values.length, min: Math.min(...values), max: Math.max(...values) };
  };
  const current = describe('current'), reference = describe('reference');
  return { current, reference, ratio: current.mean / reference.mean };
}

// Diagnostics are separate from the unmodified pose-sampling.mjs --sample path.
async function diagnostic(tree, reference, name) {
  const allocation = name.startsWith('allocation'), stagger = name.endsWith('stagger');
  const mesh = deserialize(readFileSync(0));
  const core = (await moduleAt(allocation ? reference : tree, 'core')).createCore();
  const pack = (await moduleAt(tree, 'graphics')).createGraphics().stageSkins();
  const { tracks } = mesh[0].shapeClips.find(clip => clip.name === 'flight');
  const duration = Math.max(...tracks.map(track => track.keys.at(-1).time));
  const nodes = Array.from({ length: actors }, (_, i) => ({
    id: 'actor-' + i, mesh, pose: { position: [i % 12, 0, Math.floor(i / 12)], yaw: 12 * i, scale: 1 },
    shaping: tracks, shapePeriod: duration, shapingFrom: core.decimal(stagger
      ? -duration * (i * 0.61803398875 % 1) : -duration * (i * 257 % actors) / actors),
  }));
  const world = { kind: 'scene3d', nodes };
  const sample = i => core.sampleScene(world, core.fraction(BigInt(i), 60n)).objects;
  if (allocation) {
    const saved = Array.from({ length: cycle }, (_, i) => sample(i));
    const repeat = count => {
      let poses = 0;
      for (let i = 0; i < count; i++) poses += pack(saved[i % cycle]).poses;
      assert.equal(poses, count * actors);
    };
    repeat(allocationPlan.warmup);
    global.gc();
    writeSync(1, 'BEGIN\n');
    repeat(allocationPlan.frames);
    global.gc();
    writeSync(1, 'END\n');
    return;
  }
  let continuous = 0, sampled;
  const tick = i => {
    const objects = sample(stagger ? continuous++ : i);
    sampled = performance.now();
    return pack(objects);
  };
  const palette = createHash('sha256'), bounds = createHash('sha256');
  for (let i = 0; i < cycle; i++) {
    const ready = tick(i);
    assert.deepEqual([ready.poses, ready.joints, ready.morphs.morphTargets, ready.morphs.morphMeshes], [actors, 0, 4, 1]);
    if (!i) palette.update(ready.data.subarray(0, ready.morphs.morphBytes / 4));
    else assert.equal(ready.morphs.morphBytes, 0);
    for (const { jointBase } of ready.objects) {
      const at = (-jointBase - 2) * 12;
      assert.ok(at >= 0 && at + 12 <= ready.data.length);
      palette.update(ready.data.subarray(at, at + 12));
    }
    bounds.update(new Float64Array(ready.objects.flatMap(({ skinBox: { center, half, reach }, jointBase }) =>
      [...center, ...half, reach, jointBase])));
  }
  function measure() {
    const times = [], scene = [], stage = [];
    const cpu = process.cpuUsage(), start = performance.now();
    for (let i = 0; i < frames; i++) {
      const before = performance.now();
      tick(i % cycle);
      const end = performance.now();
      times.push(end - before);
      scene.push(sampled - before);
      stage.push(end - sampled);
    }
    const elapsed = performance.now() - start, used = process.cpuUsage(cpu);
    return { sample: percentile(scene, 0.5), stage: percentile(stage, 0.5), sampleP95: percentile(scene, 0.95),
      stageP95: percentile(stage, 0.95), msPerFrame: elapsed / frames, cpuPerFrame: (used.user + used.system) / 1000 / frames,
      median: percentile(times, 0.5), p95: percentile(times, 0.95), p99: percentile(times, 0.99) };
  }
  measure();
  console.log(JSON.stringify({ paletteSHA256: palette.digest('hex'), boundsSHA256: bounds.digest('hex'), stats: measure() }));
}

async function run(args) {
  const { values } = parseArgs({ args, options: {
    reference: { type: 'string' }, output: { type: 'string', default: 'build/rigid-poses.json' },
    case: { type: 'string' }, blocks: { type: 'string' }, diagnostic: { type: 'string' }, fixture: { type: 'string' },
  } });
  assert.ok(values.reference, 'Supply --reference <trusted checkout containing src and docs/examples>.');
  const reference = resolve(values.reference);
  if (values.case !== undefined) assert.ok(cases.includes(values.case), 'Select one of ' + cases.join(', '));
  if (values.blocks !== undefined) assert.ok(/^(?:[1-9]\d?|100)$/.test(values.blocks), 'Use 1–100 paired blocks.');
  if (values.diagnostic) {
    assert.match(values.case ?? '', /^(split|control|allocation)-/);
    return diagnostic(resolve(values.diagnostic), reference, values.case);
  }
  if (values.fixture) {
    assert.ok(['moth', 'manta'].includes(values.fixture));
    const moth = values.fixture === 'moth';
    const { loadProject } = await moduleAt(reference, 'project');
    const project = loadProject(join(reference, 'docs/examples', moth ? 'vesper' : 'pelagic'));
    process.stdout.write(serialize(project.plan(project.target(moth ? 'Luna' : 'Manta')).value));
    return;
  }
  const report = { node: process.version, platform: process.platform, cpu: cpus()[0].model,
    actors, verificationFrames: cycle, warmupFrames: frames, frames, order, allocation: allocationPlan,
    sources: { current: hashes(root), reference: hashes(reference) }, fixtures: {}, runs: {} };
  const inputs = new Map();
  const output = resolve(values.output);
  mkdirSync(dirname(output), { recursive: true });
  const child = (args, input) => execFileSync(process.execPath, args, { input, maxBuffer: 8 * 1024 * 1024 });
  for (const name of values.case ? [values.case] : cases) {
    const [mode, phase] = name.split('-'), model = mode === 'manta' ? 'manta' : 'moth';
    const allocation = mode === 'allocation', full = mode === model;
    if (!inputs.has(model)) {
      const input = child([import.meta.filename, '--reference', reference, '--fixture', model]);
      const file = model === 'moth' ? 'vesper/moth.rg' : 'pelagic/manta.rg';
      report.fixtures[model] = { sourceSHA256: hash(readFileSync(join(reference, 'docs/examples', file))), inputSHA256: hash(input) };
      inputs.set(model, input);
    }
    const expected = !allocation && JSON.parse(readFileSync(join(root, 'docs/benchmarks',
      'pose-pack-' + (model === 'moth' ? 'moth' : 'rig') + '-' + phase + '.json')));
    const blocks = [], count = Number(values.blocks ?? (allocation ? 3 : 10));
    for (let i = 0; i < count; i++) {
      blocks.push(order.map(side => {
        const tree = mode === 'control' || side === 'reference' ? reference : root;
        const command = full
          ? [join(import.meta.dirname, 'pose-sampling.mjs'), '--reference', join(tree, 'src'), '--sample', '--scene',
            ...model === 'moth' ? ['--morph'] : [], ...phase === 'stagger' ? ['--stagger'] : []]
          : [...allocation ? ['--expose-gc', '--trace-gc-nvp'] : [], import.meta.filename,
            '--reference', reference, '--diagnostic', tree, '--case', name];
        const result = child(command, inputs.get(model)).toString();
        if (allocation) return allocationTotals(result);
        const sample = JSON.parse(result);
        for (const key of ['paletteSHA256', 'boundsSHA256']) assert.equal(sample[key], expected[key], name + ' ' + key);
        return sample.stats;
      }));
    }
    const row = report.runs[name] = allocation ? { blocks, summary: allocationSummary(blocks) } : {
      paletteSHA256: expected.paletteSHA256, boundsSHA256: expected.boundsSHA256, blocks, summary: summarize(blocks),
    };
    if (mode === 'control') row.order = order.map(() => 'reference');
    console.log(name, allocation ? row.summary : (row.summary.stage ?? row.summary.median));
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) await run(process.argv.slice(2));
