import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AnimationMixer, LoopOnce, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { openProject } from 'riffglass';

function sample(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-fan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of ['lib', 'riffglass.json', 'riffglass.lock.json', 'rotor.rg']) {
    cpSync(new URL('../docs/examples/workshop/' + path, import.meta.url),
      join(root, path === 'rotor.rg' ? 'main.rg' : path), { recursive: true });
  }
  return openProject(root);
}

async function importGlb(bytes, triangles) {
  const { issues, info } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  assert.equal(info.totalTriangleCount, triangles);
  return new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
}

function parts(scene) {
  scene.updateMatrixWorld(true);
  const map = new Map();
  scene.traverse(node => {
    if (!node.isMesh) return;
    const key = node.material.userData.riffglassPart;
    assert.ok(key && !map.has(key), node.material.name);
    map.set(key, node);
  });
  return map;
}

test('the Three.js clip turns each vane on its tilted axle while the stand and head stay fixed', async t => {
  const project = sample(t);
  const hero = await importGlb(project.modelGlb('Fan'), 16204);
  const low = await importGlb(project.modelGlb('Travel'), 5116);
  const { scene, animations } = await importGlb(project.film('Spin').animationGlb(), 16204);
  const original = parts(hero.scene), current = parts(scene);
  assert.deepEqual(new Set(parts(low.scene).keys()), new Set(original.keys()));
  assert.deepEqual(new Set(current.keys()), new Set(original.keys()));
  const stand = scene.getObjectByName('fan'), head = scene.getObjectByName('fanHead');
  const rotor = scene.getObjectByName('fanRotor');
  // Scene GLB bakes parent transforms into world-space nodes.
  for (const node of [stand, head, rotor]) assert.ok(node.parent === scene);
  assert.equal(animations.length, 1);
  assert.deepEqual(animations[0].tracks.map(t => t.name), ['fanRotor.quaternion']);
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(animations[0]).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const fixed = head.matrixWorld.clone(), base = stand.matrixWorld.clone();
  const axle = new Vector3(0, 0, 1).transformDirection(fixed);
  const hub = new Vector3(0, 0, 0.081).applyMatrix4(fixed);
  const a = new Vector3(), b = new Vector3();
  let worst = 0, checked = 0;
  for (let frame = 0; frame <= 24; frame++) {
    mixer.setTime(frame / 24);
    scene.updateMatrixWorld(true);
    assert.ok(fixed.equals(head.matrixWorld) && base.equals(stand.matrixWorld));
    assert.ok(rotor.getWorldPosition(a).distanceTo(hub) < 1e-12);
    // The GLB holds the last displayed pose between 23/24 and the end key.
    const twist = new Quaternion().setFromAxisAngle(axle, Math.PI * Math.min(frame, 23) / 12);
    for (const [name, mesh] of original) {
      const next = current.get(name);
      const turns = name === 'boss' || name.endsWith('/vane');
      assert.equal(next.parent === rotor, turns, name);
      const from = mesh.geometry, to = next.geometry;
      assert.equal(from.index.count, to.index.count);
      for (let i = 0; i < from.index.count; i++) {
        a.fromBufferAttribute(from.attributes.position, from.index.getX(i)).applyMatrix4(mesh.matrixWorld);
        if (turns) a.sub(hub).applyQuaternion(twist).add(hub);
        b.fromBufferAttribute(to.attributes.position, to.index.getX(i)).applyMatrix4(next.matrixWorld);
        worst = Math.max(worst, a.distanceTo(b));
        checked++;
      }
    }
  }
  assert.equal(checked, 1215300);
  assert.ok(worst < 1e-7, 'Maximum corner drift in metres ' + worst);
});

// In the wheel's coordinates, enclose every triangle in a ring with an
// axial interval. Disjoint rings prove clearance throughout rotation.
function ring([a, b, c]) {
  const edges = [[a, b], [b, c], [c, a]];
  const side = edges.map(([p, q]) => p[0] * q[1] - p[1] * q[0]);
  const inside = side.every(n => n > 0) || side.every(n => n < 0);
  const inner = inside ? 0 : Math.min(...edges.map(([p, q]) => {
    const x = p[0] - q[0], y = p[1] - q[1], d = x * x + y * y;
    const t = d ? Math.min(1, Math.max(0, (p[0] * x + p[1] * y) / d)) : 0;
    return Math.hypot(p[0] - x * t, p[1] - y * t);
  }));
  return [inner, Math.max(...[a, b, c].map(p => Math.hypot(p[0], p[1]))),
    Math.min(a[2], b[2], c[2]), Math.max(a[2], b[2], c[2])];
}

test('the swept blades and brass hub clear the fixed head at either detail level', t => {
  const project = sample(t);
  const c = Math.cos(11 * Math.PI / 180), s = Math.sin(11 * Math.PI / 180);
  for (const name of ['Fan', 'Travel']) {
    const { positions, groups } = project.mesh(name);
    const point = i => {
      const x = positions[i * 3], y = positions[i * 3 + 1] - 0.218, z = positions[i * 3 + 2];
      return [x, c * y - s * z, s * y + c * z - 0.081];
    };
    const rings = new Map();
    for (const { part, indices } of groups) {
      const boxes = [];
      for (let i = 0; i < indices.length; i += 3) {
        boxes.push(ring([point(indices[i]), point(indices[i + 1]), point(indices[i + 2])]));
      }
      rings.set(part, boxes);
    }
    // Vane copies are rotations of this one. Their angular pitch is at least 60 degrees.
    const angles = Array.from(groups.find(g => g.part === 'copy1/vane').indices, i => {
      const [x, y] = point(i);
      return Math.atan2(x, y) * 180 / Math.PI;
    });
    assert.ok(Math.max(...angles) - Math.min(...angles) < 54);
    for (const part of ['copy1/vane', 'boss']) {
      for (const fixed of ['guard', 'rim', 'star', 'badge', 'motor', 'pivot', 'button', 'shaft', 'vents']) {
        if (part === 'boss' && fixed === 'shaft') continue; // Intentional contact.
        let gap = Infinity;
        for (const a of rings.get(part)) for (const b of rings.get(fixed)) {
          const radial = Math.max(a[0] - b[1], b[0] - a[1], 0);
          const depth = Math.max(a[2] - b[3], b[2] - a[3], 0);
          gap = Math.min(gap, radial * radial + depth * depth);
        }
        assert.ok(gap > 0.0076 ** 2, [name, part, fixed, Math.sqrt(gap)].join(' '));
      }
    }
  }
});
