import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Box3, Ray, REVISION, Vector3 } from 'three';
import { createCollision3d } from '../src/collision3d.mjs';
import { hash, json, loadProject } from '../src/project.mjs';

const { values } = parseArgs({ options: { output: { type: 'string' } } });
const collision = createCollision3d((code, message) => { throw new Error(code + ': ' + message); });
const stage = loadProject(fileURLToPath(new URL('../templates/stage/', import.meta.url)));
const bay = stage.plan(stage.target('DockingBay')).collisionWorlds
  .find(([id]) => id.endsWith('#closedBay'))[1];
const layoutSeed = 428;
const batchSize = 512;
const warmupBatches = 12;
const measuredBatches = 30;
const epsilon = 1e-7;
const axes = ['x', 'y', 'z'];
const point = (x, y, z) => ({ x, y, z });
const meters = values => values.map(value => value / 1000);
const compact = value => Math.round(value * 1000) / 1000;

function repeatedBay(copies) {
  return collision.world(Array.from({ length: copies }, (_, index) => {
    const tile = String(index).padStart(2, '0');
    const offset = [index % 8 * 16_000, 0, Math.floor(index / 8) * 16_000];
    const shift = values => values.map((value, axis) => value + offset[axis]);
    return bay.colliders.map(collider => ({
      ...collider, id: tile + '_' + collider.id, low: shift(collider.low), high: shift(collider.high),
    }));
  }).flat());
}

function querySet(world) {
  let seed = layoutSeed;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  }
  return Array.from({ length: batchSize }, (_, index) => {
    const box = world.colliders[Math.floor(random() * world.colliders.length)];
    const [x, , z] = meters(box.low.map((value, axis) => (value + box.high[axis]) / 2));
    const span = index % 3 === 0 ? 20 : 0.06;
    const start = point(compact(x + span * (random() - 0.5)), 8, compact(z + span * (random() - 0.5)));
    const end = point(compact(x + span * (random() - 0.5)), index % 7 === 0 ? 2 : -2,
      compact(z + span * (random() - 0.5)));
    return { start, end, mask: [1, 4, 5, 5][index % 4], sensors: index % 5 !== 0 };
  });
}

function threeQueries(world, useEnvelope) {
  const boxes = world.colliders.map(({ id, low, high, layer, sensor }) => ({
    id, layer, sensor, box: new Box3(new Vector3(...meters(low)), new Vector3(...meters(high))),
  }));
  const ray = new Ray();
  const scratch = new Vector3();
  const bestPoint = new Vector3();
  const envelope = new Box3();
  return ({ start, end, mask, sensors }) => {
    ray.origin.set(start.x, start.y, start.z);
    ray.direction.set(end.x, end.y, end.z);
    if (useEnvelope) {
      envelope.min.copy(ray.origin).min(ray.direction);
      envelope.max.copy(ray.origin).max(ray.direction);
    }
    ray.direction.sub(ray.origin);
    const length = ray.direction.length();
    ray.direction.multiplyScalar(1 / length);
    let best;
    let bestSquared = length * length;
    for (const entry of boxes) {
      if (!(entry.layer & mask) || entry.sensor && !sensors) continue;
      if (useEnvelope && !envelope.intersectsBox(entry.box)) continue;
      if (!ray.intersectBox(entry.box, scratch)) continue;
      const squared = ray.origin.distanceToSquared(scratch);
      // Same-distance boxes are visited in canonical ID order.
      if (squared > length * length + 1e-10 || best && bestSquared - squared <= 1e-10) continue;
      bestSquared = squared;
      best = entry;
      bestPoint.copy(scratch);
    }
    if (!best) return { variant: 'None', values: [] };
    const normal = axes.map(axis => {
      if (ray.direction[axis] > 0 && Math.abs(bestPoint[axis] - best.box.min[axis]) < epsilon) return -1;
      if (ray.direction[axis] < 0 && Math.abs(bestPoint[axis] - best.box.max[axis]) < epsilon) return 1;
      return 0;
    });
    const [normalX, normalY, normalZ] = normal;
    return { variant: 'Some', values: [{ id: best.id, at: point(bestPoint.x, bestPoint.y, bestPoint.z),
      distance: Math.sqrt(bestSquared), normalX, normalY, normalZ }] };
  };
}

function verify(queries, riffglass, three, colliders) {
  const sensors = new Set(colliders.filter(box => box.sensor).map(box => box.id));
  let hits = 0;
  let sensorHits = 0;
  let maxDifferenceMeters = 0;
  const results = queries.map((query, index) => {
    const a = riffglass(query);
    const b = three(query);
    assert.equal(a.variant, b.variant, 'hit or miss at segment ' + index);
    if (a.variant === 'None') return null;
    const [first] = a.values;
    const [second] = b.values;
    assert.equal(first.id, second.id, 'nearest collider at segment ' + index);
    for (const axis of ['normalX', 'normalY', 'normalZ']) {
      assert.equal(first[axis], second[axis], 'contact normal at segment ' + index);
    }
    for (const difference of [Math.abs(first.distance - second.distance),
      ...axes.map(axis => Math.abs(first.at[axis] - second.at[axis]))]) {
      assert.ok(difference <= epsilon, 'contact position or distance at segment ' + index);
      maxDifferenceMeters = Math.max(maxDifferenceMeters, difference);
    }
    hits++;
    if (sensors.has(first.id)) sensorHits++;
    return first;
  });
  assert.ok(hits > 0 && hits < queries.length && sensorHits > 0);
  return { hits, misses: queries.length - hits, sensorHits, maxDifferenceMeters, hitsSha256: hash(JSON.stringify(results)) };
}

function runBatch(query, samples) {
  let hits = 0;
  const start = performance.now();
  for (const sample of samples) hits += query(sample).values.length;
  return { hits, elapsed: performance.now() - start };
}

function report(name, world) {
  const queries = querySet(world);
  const engines = {
    riffglass: ({ start, end, mask, sensors }) => collision.ray(world, start, end, mask, sensors),
    threeFlat: threeQueries(world, false),
    threeEnvelope: threeQueries(world, true),
  };
  const verification = verify(queries, engines.riffglass, engines.threeFlat, world.colliders);
  assert.deepEqual(verify(queries, engines.riffglass, engines.threeEnvelope, world.colliders), verification);
  for (let index = 0; index < warmupBatches; index++) {
    for (const engine of Object.values(engines)) runBatch(engine, queries);
  }
  const names = Object.keys(engines);
  const samplesMs = Object.fromEntries(names.map(name => [name, []]));
  for (let index = 0; index < measuredBatches; index++) {
    const offset = index % names.length;
    const order = [...names.slice(offset), ...names.slice(0, offset)];
    for (const engine of order) {
      const { hits, elapsed } = runBatch(engines[engine], queries);
      assert.equal(hits, verification.hits);
      samplesMs[engine].push(elapsed);
    }
  }
  const timings = Object.fromEntries(Object.entries(samplesMs).map(([engine, samples]) => {
    const ordered = samples.toSorted((a, b) => a - b);
    return [engine, { p50: ordered[Math.ceil(ordered.length * 0.5) - 1],
      p95: ordered[Math.ceil(ordered.length * 0.95) - 1] }];
  }));
  return { name, colliders: world.colliders.length, ...verification, timingsMsPerBatch: timings, samplesMs };
}

const results = [report('Docking Bay', bay), report('Docking Bay ×46', repeatedBay(46))];
const measurement = {
  three: 'r' + REVISION, node: process.versions.node,
  host: { platform: platform(), arch: arch(), release: release(), cpu: cpus()[0]?.model },
  layoutSeed, batchSize, warmupBatches, measuredBatches, epsilonMeters: epsilon,
  runOrder: 'Round-robin rotation of the starting adapter',
  results,
};
if (values.output) writeFileSync(values.output, json(measurement));
console.log(json({ ...measurement, results: results.map(({ samplesMs, ...result }) => result) }));
