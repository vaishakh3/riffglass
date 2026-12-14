// Both sides start with the same triangle fans. Geometry conversion to
// each renderer's in-memory form is outside the query timer.
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial,
  PerspectiveCamera, Quaternion, Raycaster, REVISION, Vector2 } from 'three';
import { acceleratedRaycast, MeshBVH, ObjectBVH, CENTER, SAH } from './bvh.js';
import { createGraphics } from './graphics.mjs';
import { areaVector, poseIndex } from './ray-index.mjs';
import { createScreenTools } from './picking.mjs';

const aspect = 16 / 9;
const seed = 893741;
const empty = () => {};
function makeThree({ view, meshes, objects }) {
  const camera = new PerspectiveCamera(view.size, aspect, 0.05, 50000);
  camera.position.fromArray(view.eye);
  camera.lookAt(...view.target);
  camera.updateMatrixWorld(true);
  const caster = new Raycaster();
  caster.firstHitOnly = true;
  const pointer = new Vector2();
  const material = new MeshBasicMaterial({ side: DoubleSide });
  const graphics = createGraphics();
  const geometry = meshes.map(parts => {
    const xyz = [], uv = [], indices = [];
    for (const part of parts) for (const face of graphics.faces(part, true)) {
      const first = xyz.length / 3;
      for (let i = 0; i < face.points.length; i++) {
        xyz.push(...face.points[i]);
        uv.push(...(face.primary ?? face.uvs)[i]);
      }
      for (let i = 1; i + 1 < face.points.length; i++) indices.push(first, first + i, first + i + 1);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(Float64Array.from(xyz), 3));
    geo.setAttribute('uv', new BufferAttribute(Float64Array.from(uv), 2));
    geo.setIndex(indices);
    return geo;
  });
  const actors = objects.map(({ mesh, position, yaw, scale, spin, id }) => {
    const actor = new Mesh(geometry[mesh], material);
    actor.name = id;
    actor.position.fromArray(position);
    actor.scale.setScalar(scale);
    actor.rotation.y = yaw * Math.PI / 180;
    if (spin) actor.quaternion.multiply(new Quaternion().fromArray(spin));
    actor.updateMatrixWorld(true);
    return actor;
  });
  const matches = [];
  let index;
  return {
    build(strategy) {
      for (const geo of geometry) geo.boundsTree = new MeshBVH(geo, { strategy });
      for (const actor of actors) actor.raycast = acceleratedRaycast;
      index = new ObjectBVH(actors, { strategy });
    },
    query({ x, y }) {
      pointer.set(x * 2 - 1, 1 - y * 2);
      caster.setFromCamera(pointer, camera);
      matches.length = 0;
      return (index ? index.raycast(caster, matches) : caster.intersectObjects(actors, false, matches))[0];
    },
    triangles: objects.reduce((sum, item) => sum + geometry[item.mesh].index.count / 3, 0),
  };
}

function makeRiffglass({ view, meshes, objects }) {
  const actors = objects.map(({ mesh: i, spin, ...other }) => {
    const mesh = meshes[i];
    return { ...other, mesh, ...(spin && { instance: { spin, mesh } }) };
  });
  const scene = { view, nodes: actors, objects: actors };
  const counts = new WeakMap();
  const triangleCount = mesh => {
    if (!counts.has(mesh)) {
      let n = 0;
      for (const part of mesh) {
        if (part.kind === 'box') n += 12;
        else if (part.kind === 'wheel') n += part.sides * 4 - 4;
        else for (const p of part.polygons) n += p.length - 2;
      }
      counts.set(mesh, n);
    }
    return counts.get(mesh);
  };
  const tools = createScreenTools({
    graphics: createGraphics(), sampleScene: scene => scene, triangleCount, poseIndex, areaVector,
    zero: 0, compare: (a, b) => a - b, charge: empty, fault: (code, message) => { throw new Error(code + message); },
  });
  return ({ x, y }) => {
    tools.begin();
    return tools.pick(scene, x, y, 0, aspect).values[0];
  };
}

export async function measure({ order, batch, rounds, warmup, flip, center, direct }) {
  const input = await (await fetch('/fixture.json')).json();
  const three = makeThree(input);
  const queries = { riffglass: makeRiffglass(input), three: three.query };
  let state = seed;
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const rays = Array.from({ length: batch }, (_, i) => ({
    x: 0.5 + (i % 5 + rand() - 2.5) * 0.19, y: 0.20 + rand() * 0.516,
  }));
  const cold = {}, firstHit = {};
  for (const name of flip ? ['three', 'riffglass'] : ['riffglass', 'three']) {
    const start = performance.now();
    if (name === 'three' && !direct) three.build(center ? CENTER : SAH);
    const first = queries[name]({ x: 0.116, y: 0.485 });
    cold[name] = performance.now() - start;
    firstHit[name] = name === 'three' ? first?.object.name : first?.id;
    if (!firstHit[name]?.endsWith('1')) throw new Error('Missed the Sun bell.');
  }
  if (firstHit.three !== firstHit.riffglass) throw new Error(JSON.stringify(firstHit));
  let hits = 0, worstMetres = 0, worstUV = 0, checksum = 0;
  for (const point of rays) {
    const rg = queries.riffglass(point);
    const hit = three.query(point);
    if (rg?.id !== hit?.object.name) throw new Error(JSON.stringify({ point, rg, three: hit?.object.name }));
    if (!rg) continue;
    hits++;
    const gap = Math.abs(rg.distance - hit.distance);
    const uv = Math.hypot(rg.u - hit.uv.x, rg.v - hit.uv.y);
    if (!(gap < 1e-8 && uv < 1e-8)) throw new Error(JSON.stringify({ point, gap, uv }));
    worstMetres = Math.max(worstMetres, gap);
    worstUV = Math.max(worstUV, uv);
  }
  if (hits < batch / 5 || hits >= batch) throw new Error('Expected both hits and misses.');
  function run(query) {
    const start = performance.now();
    let sum = 0;
    for (const point of rays) sum += query(point)?.distance ?? 0;
    const elapsed = performance.now() - start;
    checksum += sum;
    return elapsed;
  }
  for (let i = 0; i < warmup; i++) for (const query of Object.values(queries)) run(query);
  const runs = order.map(name => Array.from({ length: rounds }, () => run(queries[name])));
  return { seed, three: REVISION, objects: input.objects.length, unique: input.meshes.length,
    triangles: three.triangles, cold, checksum, hits, worstMetres, worstUV, runs };
}
