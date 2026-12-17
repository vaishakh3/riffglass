// Usage: node --expose-gc --max-old-space-size=112 --max-semi-space-size=4 ./benchmarks/skin-history.mjs
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';

if (!global.gc) throw new Error('Use node --expose-gc for this retained-heap check.');
const source = `
const shape = box(0.42m, 0.18m, 0.32m).at(0m, 1.3m, 0m)
const variant = box(0.50m, 0.24m, 0.32m).at(0m, 1.10m, 0m)
const face = shape.withShape("drop", variant).morphNormals().row(20, 0.01m)
    .skinned(skeleton([joint("jaw", point3(0m, 1.3m, 0m))]))
    .withClip("turn", jointMotion(1s, [
        jointKey(0s, "jaw"), jointKey(1s, "jaw", roll = 28deg)
    ]))
const lens = orthographic(point3(0m, 0.7m, 5m), point3(0m, 0.7m, 0m), 2.2m)
const subject = scene3d([object3d("mouth", face, point3(0m, 0m, 0m)).playing("turn")
    .shaping("drop", [shapeKey(0s, 0.1), shapeKey(1s, 0.2)])], lens)
`;
const { declarations } = compile('history.rg', () => source);
const evaluator = core.createEvaluator([...declarations]);
const subject = evaluator.evaluate('history.rg#subject');
const rest = subject.nodes[0].mesh;
const triangles = core.triangleCount(rest);
const budget = Math.max(1, Math.min(64, Math.floor(65536 / triangles)));
const held = 14, times = 14;
const scenes = Array.from({ length: held }, (_, n) => ({
  ...subject, nodes: [{ ...subject.nodes[0], shaping: [
    { shape: 'drop', keys: [{ time: 0, amount: (n + 1) / held }], easing: 'linear' },
  ] }],
}));
const refs = [], digest = createHash('sha256');
function draw(row, frame) {
  const t = core.fraction(BigInt(frame), BigInt(times));
  const { actor } = core.sampleScene(scenes[row], t).objects[0];
  const pose = actor.pose, mesh = pose.mesh;
  const peer = core.sampleScene(scenes[row], t).objects[0].actor.pose;
  assert.equal(peer, pose);
  assert.equal(peer.mesh, mesh);
  refs.push(new WeakRef(mesh));
  for (const part of mesh) {
    digest.update(JSON.stringify([part.center, part.size, part.polygons[0], part.normals[0]]));
  }
}
async function collect() {
  for (let n = 0; n < 3; n++) { await tick(); global.gc(); }
  return process.memoryUsage().heapUsed;
}
const initial = await collect();
const start = process.cpuUsage();
for (let i = 0; i < held; i++) for (let j = 0; j < times; j++) draw(i, j);
const cpu = process.cpuUsage(start);
const final = await collect();
const retained = refs.filter(ref => ref.deref()).length;
assert.equal(core.triangleCount(subject.nodes[0].mesh), triangles); // Keep the actor live across collection.
console.log(JSON.stringify({ node: process.version, triangles, held, times, budget, retained,
  retainedTriangles: retained * triangles, cpuMs: (cpu.user + cpu.system) / 1000, heapGrowth: final - initial,
  peakKiB: process.resourceUsage().maxRSS, sampledGeometry: digest.digest('hex') }));
