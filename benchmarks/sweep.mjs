// Compare tessellation cost and positional error for the same two petal poses.
// Run once per CPU, with a quiet machine, for interpretable time measurements.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';

const source = readFileSync(new URL('../docs/examples/crown.rg', import.meta.url), 'utf8');
const levels = [[8, 2], [16, 5], [32, 10]];
const warmups = 6, batches = 23, repeats = 3;

function prepare([sides, steps]) {
  const { declarations } = compile('main.rg', () => source + `
const Bud = petal(0.0, ${sides}, ${steps})
const Spread = petal(1.0, ${sides}, ${steps})
`);
  // Fresh cache each time. Includes evaluation and mesh construction for two
  // poses. Excludes compilation, morph data, normals, texturing and export.
  function run() {
    const runtime = core.createEvaluator(declarations);
    return [runtime.evaluate('main.rg#Bud')[0], runtime.evaluate('main.rg#Spread')[0]];
  }
  const poses = run().map(part => graphics.faces(part));
  const triangles = poses[0].length;
  assert.equal(triangles, poses[1].length);
  const segments = triangles / (2 * sides) - 1;
  assert.equal(segments, 6 * steps);
  return { run, poses, sides, steps, segments, triangles, wall: [], cpu: [] };
}

// Sample each reference ring corner at the same span distance and angle on
// the coarser triangles. This measures the side surface in meters. Caps are
// omitted. A dense tessellation is still an approximation to a smooth petal.
function difference({ poses, sides, segments }, reference) {
  let sum = 0, max = 0, count = 0;
  for (const [pose, faces] of poses.entries()) {
    for (let i = 0; i <= reference.segments; i++) {
      const y = i * segments / reference.segments, row = Math.min(Math.floor(y), segments - 1), v = y - row;
      for (let j = 0; j < reference.sides; j++) {
        const x = j * sides / reference.sides, col = Math.floor(x), u = x - col;
        const end = i === reference.segments, k = 2 * ((i - Number(end)) * reference.sides + j);
        const target = reference.poses[pose][end ? k + 1 : k].points[end ? 2 : 0];
        const offset = 2 * (row * sides + col);
        const [a, b, c] = faces[v <= u ? offset : offset + 1].points;
        const p = v <= u ? u - v : u, q = v <= u ? v : v - u;
        const d = Math.hypot(...target.map((n, k) => n - (a[k] + p * (b[k] - a[k]) + q * (c[k] - a[k]))));
        sum += d * d;
        max = Math.max(max, d);
        count++;
      }
    }
  }
  return { samples: count, rmsMetres: Math.sqrt(sum / count), maxMetres: max };
}

const cases = levels.map(prepare);
for (let i = 0; i < warmups; i++) for (const item of cases) item.run();
for (let i = 0; i < batches; i++) {
  for (let n = 0; n < cases.length; n++) {
    const item = cases[(i + n) % cases.length];
    const before = process.cpuUsage(), start = performance.now();
    for (let j = 0; j < repeats; j++) item.run();
    item.wall.push((performance.now() - start) / repeats);
    const { user, system } = process.cpuUsage(before);
    item.cpu.push((user + system) / (1000 * repeats));
  }
}
const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const reference = cases.at(-1);
const report = cases.map(item => ({
  sides: item.sides, steps: item.steps, trianglesPerPetal: item.triangles,
  medianPairWallMs: median(item.wall), medianPairCpuMs: median(item.cpu),
  ...(item !== reference && { difference: difference(item, reference) }),
}));
assert.ok(report[1].difference.rmsMetres < report[0].difference.rmsMetres);
console.log(JSON.stringify({ node: process.version, cpu: cpus()[0]?.model, warmups, batches, repeats, report }, null, 2));
