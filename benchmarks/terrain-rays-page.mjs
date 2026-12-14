import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, REVISION, Vector3 } from 'three';
import { MeshBVH, SAH } from './bvh.js';
import { terrainRay } from './terrain.mjs';

const width = 257, depth = 193, height = 30;
const initialSeed = 73919;
let seed = initialSeed;
const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
const point = (x, y, z) => ({ x, y, z });
const relief = (x, z) => height * (0.47 + 0.14 * Math.sin(x * 0.089 + z * 0.021) + 0.17 * Math.cos(z * 0.122) +
  0.08 * Math.sin(0.185 * z - 0.163 * x) + 0.035 * Math.sin(0.64 * x + 0.72 * z));
const levels = [];
const positions = [];
const indices = [];
for (let row = 0; row < depth; row++) for (let col = 0; col < width; col++) {
  const x = col - (width - 1) / 2, z = row - (depth - 1) / 2;
  const gray = Math.round(255 * relief(x, z) / height);
  levels.push(gray, gray, gray, 255);
  positions.push(x, height * gray / 255, z);
  const i = row * width + col;
  if (col && row) indices.push(i - width - 1, i - 1, i - width, i - 1, i, i - width);
}
let binary = '';
for (let i = 0; i < levels.length; i += 8192) binary += String.fromCharCode(...levels.slice(i, i + 8192));
const image = { width, height: depth, rgba: btoa(binary) };
const field = { image, width: width - 1, depth: depth - 1, height };
const geometry = new BufferGeometry();
// Use doubles to compare the query algorithms on the same surface.
geometry.setAttribute('position', new BufferAttribute(new Float64Array(positions), 3));
geometry.setIndex(indices);
geometry.computeBoundingSphere();
geometry.computeBoundingBox();
const plain = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
function probe(label, i) {
  const x = 254 * (random() - 0.5), z = 190 * (random() - 0.5);
  const y = relief(x, z);
  const angle = 2 * Math.PI * random();
  const reach = 3 + 12 * random();
  const up = random() * 8 - 4;
  let a, b;
  if (label === 'foot') {
    a = point(x, y + 1.5, z);
    b = point(x, y - 1.5, z);
  } else if (label === 'camera') {
    a = point(x, y + 1.6, z);
    b = point(x + reach * Math.cos(angle), y + up, z + reach * Math.sin(angle));
  } else {
    a = point(-140, 35 * random(), z);
    b = point(140, 35 * random(), 192 * (random() - 0.5));
    if (i % 2) [a, b] = [b, a];
  }
  const direction = new Vector3().subVectors(b, a);
  const length = direction.length();
  // All conversions including ray normalization happen outside the timed region.
  const caster = new Raycaster(new Vector3().copy(a), direction.normalize(), 0, length);
  return { a, b, caster };
}

const close = (a, b) => {
  if (a === undefined && b === undefined) return 0;
  if (!(Math.abs(a - b) < 1e-6)) throw new Error(`Ray mismatch ${a} vs ${b}`);
  return Math.abs(a - b);
};

export function measure({ order, batch, rounds, warmup }) {
  const start = performance.now();
  const tree = new MeshBVH(geometry, { strategy: SAH });
  const buildMs = performance.now() - start;
  const queries = {
    riffglass: ({ a, b }) => terrainRay(field, a, b)?.distance,
    three: ({ caster }) => tree.raycastFirst(caster.ray, DoubleSide, 0, caster.far)?.distance,
  };
  const first = performance.now();
  terrainRay(field, point(-140, 35, 0), point(140, 0, 0));
  const firstRayMs = performance.now() - first;
  let checksum = 0;
  function run(probes, query) {
    const t = performance.now();
    let sum = 0;
    for (const probe of probes) sum += query(probe) ?? 0;
    const elapsed = performance.now() - t;
    checksum += sum;
    return elapsed;
  }
  function workload(label) {
    const probes = Array.from({ length: batch }, (_, i) => probe(label, i));
    let hits = 0, worstMetres = 0;
    for (const [i, probe] of probes.entries()) {
      const distance = queries.riffglass(probe);
      if (distance !== undefined) hits++;
      worstMetres = Math.max(worstMetres, close(distance, queries.three(probe)));
      // Also check a subset against stock Mesh.raycast without acceleration.
      if (i < 12) close(distance, probe.caster.intersectObject(plain, false)[0]?.distance);
    }
    for (let i = 0; i < warmup; i++) {
      run(probes, queries.riffglass);
      run(probes, queries.three);
    }
    const runs = order.map(name => Array.from({ length: rounds }, () => run(probes, queries[name])));
    return { label, hits, worstMetres, runs };
  }
  return {
    three: REVISION, width, depth, triangles: indices.length / 3, seed: initialSeed,
    buildMs, firstRayMs, workloads: ['foot', 'camera', 'crossing'].map(workload), checksum,
  };
}
