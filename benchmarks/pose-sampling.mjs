// Isolate the CPU work that produces the browser's joint buffer. Supply
// a local copy of src/skeleton.mjs from the release to compare against.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { graphics } from '../src/artifacts.mjs';
import { loadProject } from '../src/project.mjs';
import * as engine from '../src/skeleton.mjs';
import { paired } from './paired-samples.mjs';

const { values } = parseArgs({ options: {
  blocks: { type: 'string', default: '6' }, output: { type: 'string', default: 'build/pose-sampling.json' },
  reference: { type: 'string' }, block: { type: 'boolean' },
} });
assert.ok(values.reference, 'Supply --reference path/to/old-skeleton.mjs');
const count = Number(values.blocks);
assert.ok(Number.isInteger(count) && count > 0 && count <= 100);
const hash = data => createHash('sha256').update(data).digest('hex');
const root = resolve(import.meta.dirname, '../docs/examples/pelagic');
const order = ['current', 'reference', 'reference', 'current'];
const actors = 72, frames = 144;

function test(mesh, { jointTransforms, sampleMotion }) {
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
  const digest = createHash('sha256');
  for (let i = 0; i < frames; i++) {
    const ready = tick(i);
    assert.equal(ready.joints, joints.length * actors);
    digest.update(ready.data.subarray(0, ready.joints * 12));
  }
  return { sha256: digest.digest('hex'), measure() {
    const cpu = process.cpuUsage(), start = performance.now();
    for (let i = 0; i < frames; i++) tick(i);
    const elapsed = performance.now() - start;
    const used = process.cpuUsage(cpu);
    return { msPerFrame: elapsed / frames, cpuPerFrame: (used.user + used.system) / 1000 / frames };
  } };
}

if (values.block) {
  const project = loadProject(root);
  const data = project.plan(project.target('Manta')).value;
  const previous = await import(pathToFileURL(resolve(values.reference)));
  const paths = { current: test(data, engine), reference: test(data, previous) };
  assert.equal(paths.current.sha256, paths.reference.sha256);
  const block = order.map(name => paths[name].measure());
  console.log(JSON.stringify({ paletteSHA256: paths.current.sha256, joints: data[0].skin.joints.length, block }));
} else {
  const report = { version: process.version, host: platform(), cpu: cpus()[0].model, actors, frames, order,
    currentSHA256: hash(readFileSync(new URL('../src/skeleton.mjs', import.meta.url))),
    referenceSHA256: hash(readFileSync(values.reference)), sourceSHA256: hash(readFileSync(join(root, 'manta.rg'))), blocks: [] };
  for (let i = 0; i < count; i++) {
    const { block, paletteSHA256, joints } = JSON.parse(execFileSync(process.execPath,
      [import.meta.filename, '--reference', values.reference, '--block']));
    if (i) assert.equal(report.paletteSHA256, paletteSHA256);
    Object.assign(report, { paletteSHA256, joints });
    report.blocks.push(block);
  }
  for (const name of ['msPerFrame', 'cpuPerFrame']) {
    const { riffglass: current, three: reference, ...rest } = paired(report.blocks, sample => sample[name]);
    report[name] = { current, reference, ...rest };
    console.log(name, report[name]);
  }
  const output = resolve(values.output);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
}
