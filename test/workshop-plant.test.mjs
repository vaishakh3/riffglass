import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { AnimationMixer, LoopOnce, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { encodeGlb, graphics, linearColor, meshBuffers } from '../src/artifacts.mjs';
import { partContacts } from '../src/part-contact.mjs';
import { core, loadProject } from '../src/project.mjs';
import { motionForGlb } from '../src/scene-glb.mjs';

const root = new URL('../docs/examples/workshop/', import.meta.url);
function study() {
  const source = readFileSync(new URL('botanical.rg', root), 'utf8') + '\nexport Ochre to "ochre.glb"';
  return loadProject(fileURLToPath(root), new Map(), { overlay: new Map([['main.rg', source]]) });
}

const names = ['pot', 'rings', 'soil', 'rosette', 'crown', 'bud'];
const target = (p, name) => p.plan(p.target(name)).value;
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, x + ' differs from ' + y);

test('both plant details rest on the foot with twelve separate leaves rooted in the soil', () => {
  const project = study();
  for (const [name, triangles] of [['Plant', 5728], ['Sprout', 2336]]) {
    const mesh = target(project, name);
    assert.equal(mesh.length, 16);
    assert.equal(core.triangleCount(mesh), triangles);
    assert.deepEqual(names.map(key => mesh.filter(m => m.key === key).length), [1, 2, 1, 5, 4, 3]);
    const pot = mesh.find(m => m.key === 'pot');
    const earth = mesh.find(m => m.key === 'soil');
    const leaves = mesh.filter(m => ['rosette', 'crown', 'bud'].includes(m.key));
    const [floor, top] = graphics.bounds(mesh)[1];
    near(floor, 0);
    assert.equal(Math.round(top * 1000), 269);
    near(graphics.bounds([pot])[1][1], 0.1);
    let contacts = 0;
    for (const piece of mesh) for (const face of graphics.faces(piece)) {
      if (face.points.every(p => p[1] === floor)) contacts++;
      for (const [x, y, z] of face.points) {
        const radius = Math.hypot(x, z);
        assert.ok(radius < 0.13);
        if (y === floor) {
          assert.equal(piece, pot);
          assert.ok(radius >= 0.031999 && radius <= 0.039001);
        }
      }
    }
    assert.ok(contacts >= 16);
    // Give each blade its own temporary key for the surface measurements.
    const blades = leaves.map((m, i) => ({ ...m, key: 'leaf' + i }));
    const pairs = partContacts(blades, true);
    assert.equal(pairs.total, 66);
    assert.equal(pairs.unchecked, 0);
    assert.equal(pairs.counts.gap + pairs.separatedByBounds, 66);
    for (const blade of blades) {
      const pair = partContacts([earth, blade], [earth.key, blade.key]);
      assert.equal(pair.counts.crossing, 1);
    }
  }
});

test('both glazes stand on their own plinths in the botanical still', () => {
  const scene = core.timeline(target(study(), 'Botanical')).sample(core.zero);
  const level = (id, top) => {
    const node = scene.objects.find(o => o.id === id);
    return node.position[1] + node.scale * graphics.bounds(node.mesh)[1][top ? 1 : 0];
  };
  for (const [pot, base] of [['plant', 'stand'], ['ochre', 'pillar']]) {
    near(level(pot, false), level(base, true));
    near(level(base, false), level('table', true));
  }
});

async function read(bytes) {
  const { issues } = await validator.validateBytes(bytes);
  assert.deepEqual(issues.messages, []);
  return new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
}

test('Three.js reads the six surfaces, vertex colors and neutral custom glaze', async () => {
  const project = study();
  let original;
  for (const name of ['Plant', 'Sprout', 'Ochre']) {
    const data = meshBuffers(target(project, name));
    const { scene } = await read(encodeGlb(data, name));
    const seen = [];
    scene.traverse(node => {
      if (!node.isMesh) return;
      const { material, geometry } = node;
      const part = material.userData.riffglassPart;
      const group = data.groups.find(g => g.key === part);
      seen.push(part);
      assert.deepEqual(geometry.index.array, group.indices);
      const { position, color } = geometry.attributes;
      assert.deepEqual(position.array, data.positions);
      assert.deepEqual(color.array, data.colors);
      assert.ok(color.normalized && material.vertexColors && !material.map);
      near(material.roughness, group.material.roughness);
      near(material.clearcoat ?? 0, group.material.clearcoat ?? 0);
      if (part === 'rings') assert.equal(group.color, '#ffefc9');
      if (part === 'pot') near(material.clearcoat, 0.46);
      if (['rosette', 'crown', 'bud'].includes(part)) {
        near(material.clearcoat, 0.27);
        assert.ok(group.indices.some(i => color.getY(i) > color.getX(i)));
        assert.ok(group.indices.some(i => color.getX(i) > 0.75 && color.getY(i) < 0.1));
      }
      material.color.toArray().forEach((channel, i) => near(channel, linearColor(group.color)[i]));
      if (name !== 'Ochre') return;
      assert.deepEqual(position.array, original.positions);
      if (part === 'pot') assert.equal(group.color, '#e88820');
      for (const i of geometry.index.array) {
        if (part === 'pot') {
          near(color.getX(i), color.getY(i));
          near(color.getX(i), color.getZ(i));
          assert.ok(color.getX(i) >= 0.83);
        } else {
          for (let k = 0; k < 4; k++) assert.equal(color.array[4 * i + k], original.colors[4 * i + k]);
        }
      }
    });
    assert.deepEqual(seen.sort(), [...names].sort());
    if (name === 'Sprout') original = data;
  }
});

test('the GLB turns 3.75 degrees per frame and holds its last displayed pose', async () => {
  const project = study();
  const { value, fps } = project.plan(project.target('Turntable'));
  const timeline = core.timeline(value);
  const shot = motionForGlb(timeline, fps, 0, 96, 448, 448, 'Turntable');
  const { scene, animations } = await read(shot.encode());
  assert.equal(animations.length, 1);
  const plant = scene.getObjectByName('plant');
  assert.deepEqual(animations[0].tracks.map(t => t.name), ['plant.quaternion']);
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(animations[0]).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  for (let i = 0; i <= 96; i++) {
    mixer.setTime(i / 24);
    const yaw = Math.min(i, 95) * 2 * Math.PI / 96;
    const tip = new Vector3(0, 0, 1).applyQuaternion(plant.quaternion);
    near(tip.x, Math.sin(yaw));
    near(tip.y, 0);
    near(tip.z, Math.cos(yaw));
  }
});
