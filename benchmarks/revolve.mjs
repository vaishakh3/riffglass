// Compare new and previous evaluator on exact deployment shapes. Set --reference
// to the src directory of the revision under comparison. No parsing or upload
// time inside the sample. Each draw evaluates from an empty declaration cache.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { core } from '../src/project.mjs';
import { compile } from '../src/compiler.mjs';
import { meshBuffers, encodeGlb } from '../src/artifacts.mjs';
import { paired, percentile } from './paired-samples.mjs';

const { values } = parseArgs({ options: {
  reference: { type: 'string' }, out: { type: 'string', default: 'build/revolve' },
  child: { type: 'boolean' }, blocks: { type: 'string', default: '8' },
} });
if (!values.reference) throw new Error('Supply --reference /path/to/previous/src');
const ref = resolve(values.reference);
const reference = (await import(pathToFileURL(join(ref, 'project.mjs')))).core;
const models = [
  'sphere(0.25m, 128, 32)',
  'cylinder(0.18m, 0.47m, 512)',
  'cone(1m, 0.62m, 512)',
  'torus(1m, 0.016m, 256, 16)',
  'revolve([point2(0m, 0m), point2(0.05m, 0m), point2(0.11m, 0.43m), point2(0.08m, 0.5m), point2(0m, 0.5m)], 347)',
];
const plans = models.map(expr => [...compile('study.rg', () => 'const Object = ' + expr).declarations]);
const build = native => plans.map(declarations => native.createEvaluator(declarations).evaluate('study.rg#Object')[0]);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const warm = 16, iterations = 48;
if (values.child) {
  const block = [core, reference, reference, core].map(native => {
    let mesh;
    for (let n = 0; n < warm; n++) mesh = build(native);
    // Count unique position and texture objects, independent of V8 heap layout.
    const count = key => mesh.reduce((n, part) => n + new Set(part[key].flat()).size, 0);
    const positions = count('polygons'), coordinates = count('uvs');
    let faces = 0;
    const times = [];
    global.gc();
    const cpu = process.cpuUsage();
    for (let n = 0; n < iterations; n++) {
      const tick = performance.now();
      mesh = build(native);
      times.push(performance.now() - tick);
      for (const part of mesh) faces += part.polygons.length;
    }
    const { user, system } = process.cpuUsage(cpu);
    return { positions, coordinates, faces: faces / iterations, cpuMs: (user + system) / iterations / 1000, times };
  });
  console.log(JSON.stringify(block));
} else {
  const blocks = [], count = Number(values.blocks);
  assert.ok(Number.isInteger(count) && count >= 5 && count <= 50);
  const actual = build(core), expected = build(reference);
  assert.deepEqual(actual, expected);
  const digests = models.map((expression, i) => {
    const glb = part => encodeGlb(meshBuffers([part]), 'Object');
    const bytes = glb(actual[i]);
    assert.deepEqual(bytes, glb(expected[i]));
    return { expression, faces: actual[i].polygons.length, glbBytes: bytes.length, sha256: sha(bytes) };
  });
  for (let i = 0; i < count; i++) {
    const child = execFileSync(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), '--child', '--reference', ref]);
    blocks.push(JSON.parse(child));
  }
  const results = {};
  for (const [name, score] of Object.entries({
    median: run => percentile(run.times, 0.5), p95: run => percentile(run.times, 0.95),
    positions: run => run.positions, coordinates: run => run.coordinates, cpuMs: run => run.cpuMs,
  })) {
    const { riffglass, three, ...pairedScores } = paired(blocks, score);
    results[name] = { current: riffglass, reference: three, ...pairedScores };
    console.log(name, riffglass.toFixed(4), three.toFixed(4), pairedScores.ratio.toFixed(4), pairedScores.interval);
  }
  const digest = path => sha(readFileSync(join(path, 'core.mjs')));
  const report = { version: process.version, cpu: cpus()[0].model, host: platform(), warm, iterations,
    current: digest(fileURLToPath(new URL('../src/', import.meta.url))), reference: digest(ref),
    digests, order: ['current', 'reference', 'reference', 'current'], results, blocks };
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, 'revolve.json'), JSON.stringify(report, null, 2)
    .replace(/"times": \[([^\]]+)\]/g, (_, group) => '"times": [' + group.replace(/\s+/g, '') + ']') + '\n');
}
