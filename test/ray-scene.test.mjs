import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, DoubleSide, Euler, Mesh, MeshBasicMaterial, Quaternion, Raycaster, Vector3 } from 'three';
import { graphics } from '../src/artifacts.mjs';
import { areaVector, rayScene, trianglePoint } from '../src/ray-scene.mjs';

const box = [{ kind: 'box', center: [0, 0, 0], size: [1, 2, 3], color: '#213141' }];
const pose = { id: 'box', position: [0, 0, 0], yaw: 0, scale: 1, mesh: box };

test('axis-aligned rays, grazing hits, interior origins and half-open shadow segments', () => {
  const { cast, instances } = rayScene([pose], graphics.faces);
  const hit = {};
  assert.equal(cast([0, 0, 3], [0, 0, -1], 0, Infinity, hit), 1.5);
  assert.equal(hit.front, true);
  const point = trianglePoint(hit.instance, hit.triangle, hit.u, hit.v);
  assert.deepEqual(point, [0, 0, 1.5]);
  const normal = areaVector(hit.instance, hit.triangle);
  assert.equal(normal[2], 1);
  assert.equal(cast([0, 0, 3], [0, 0, -1], 0, 1.5), 1.5);
  assert.ok(cast([0, 0, 3], [0, 0, -1], 0, 1.501) < 1.501);
  assert.equal(cast([0, 0, 3], [0, 0, -1], 1.501, Infinity, hit), 4.5);
  assert.equal(hit.front, false);
  assert.equal(cast([0, 0, 0], [1, 0, 0], 0, Infinity, hit), 0.5);
  assert.equal(hit.front, false);
  assert.equal(cast([0.5, 1, 2], [0, 0, -1], 0, Infinity, hit), 0.5);
  assert.equal(cast([0.51, 1, 2], [0, 0, -1], 0, Infinity, hit), Infinity);
  assert.equal(cast([0, 0, 3], [0, 0, 1], 0, Infinity, hit), Infinity);
  assert.equal(rayScene([], graphics.faces).cast([0, 0, 0], [0, 1, 0], 0, 2, hit), 2);
  assert.equal(instances[0].mesh.order.length, 12);
});

test('a shared triangle tree and per-frame instances agree with Three.js Raycaster over 2000 rays', () => {
  let seed = 511;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 2 ** 32;
  const geometry = new BoxGeometry(...box[0].size);
  const material = new MeshBasicMaterial({ side: DoubleSide });
  const copies = [];
  const models = Array.from({ length: 80 }, (_, i) => {
    const position = [20 * random() - 10, 6 * random() - 3, -16 * random()];
    const yaw = random() * 360;
    const scale = 0.2 + 1.5 * random();
    const spin = new Quaternion().setFromEuler(new Euler(random() * 6, random() * 6, random() * 6));
    const model = new Mesh(geometry, material);
    model.position.fromArray(position);
    model.scale.setScalar(scale);
    model.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), yaw * Math.PI / 180).multiply(spin);
    model.name = String(i);
    model.updateMatrixWorld();
    copies.push(model);
    return { id: model.name, position, yaw, scale, instance: { mesh: box, spin: spin.toArray() },
      get mesh() { throw new Error('A rigid instance should use the rest mesh'); } };
  });
  const cache = new WeakMap();
  const index = rayScene(models, graphics.faces, cache);
  assert.equal(index.accelerated, true);
  const fallback = rayScene(models, graphics.faces, cache, false);
  assert.equal(fallback.accelerated, false);
  assert.equal(new Set(index.instances.map(m => m.mesh)).size, 1);
  const next = rayScene(models.map(item => ({ ...pose, position: item.position })), graphics.faces, cache);
  assert.equal(next.instances[0].mesh, index.instances[0].mesh);
  const hit = {};
  let hits = 0;
  for (let i = 0; i < 2000; i++) {
    const origin = new Vector3(28 * random() - 14, 8 * random() - 4, 6 * random() - 2);
    const ray = new Vector3(20 * random() - 10, 9 * random() - 4.5, -18 * random() - 2).sub(origin).normalize();
    const limit = i % 4 ? Infinity : 4 + random() * 10;
    const [actual] = new Raycaster(origin, ray, 1e-5, limit).intersectObjects(copies, false);
    const start = origin.toArray(), direction = ray.toArray();
    const distance = index.cast(start, direction, 1e-5, limit, hit);
    const reference = {};
    assert.equal(distance, fallback.cast(start, direction, 1e-5, limit, reference));
    const shadow = index.cast(start, direction, 1e-5, limit);
    assert.equal(shadow, fallback.cast(start, direction, 1e-5, limit));
    assert.equal(shadow < limit, Boolean(actual));
    if (!actual) {
      assert.equal(distance, limit);
      continue;
    }
    hits++;
    assert.equal(hit.instance.id, reference.instance.id);
    for (const name of ['triangle', 'front', 'u', 'v']) assert.equal(hit[name], reference[name]);
    assert.equal(actual.object.name, hit.instance.id);
    assert.ok(Math.abs(actual.distance - distance) < 1e-8);
    const point = trianglePoint(hit.instance, hit.triangle, hit.u, hit.v);
    assert.ok(actual.point.distanceTo(new Vector3(...point)) < 1e-8);
    assert.equal(new Vector3(...areaVector(hit.instance, hit.triangle)).dot(ray) < 0, hit.front);
  }
  assert.ok(hits > 800 && hits < 1900);
});
