// From a repository checkout with development dependencies, pass a generated Zephyr directory.
import assert from 'node:assert/strict';
import { validateBytes } from 'gltf-validator';
import { Box3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { openProject } from 'riffglass';

if (process.argv.length !== 3) throw new Error('Supply a generated Zephyr project directory.');
const project = openProject(process.argv[2]);
const expected = { Letter: 320, Bell: 1152, Stamp: 1210, Outbox: 1623, Parcel: 800, Scale: 2280 };
const signature = (id, count, color, metal, rough, coat) => JSON.stringify([id, count, color, metal, rough, coat ?? 0]);

for (const [name, triangles] of Object.entries(expected)) {
  const { bounds, groups } = project.mesh(name);
  const ids = [...new Set(groups.map(group => group.part))].sort();
  assert.equal(groups.reduce((sum, group) => sum + group.indices.length / 3, 0), triangles);
  const slots = groups.map(g => signature(g.part, g.indices.length, g.color, g.metallic, g.roughness, g.clearcoat)).sort();
  for (const editable of [false, true]) {
    const bytes = project.modelGlb(name, { editable });
    const { issues } = await validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const { scene } = await new GLTFLoader().parseAsync(buffer, '');
    const imported = [], parts = [];
    scene.traverse(node => {
      const id = node.userData.riffglassPart;
      if (id) {
        parts.push(id);
        if (id.includes('/')) assert.equal(node.parent.userData.riffglassNamespace, id.split('/')[0]);
      }
      if (!node.isMesh) return;
      const m = node.material;
      assert.equal(m.name, m.userData.riffglassPart);
      if (editable) assert.equal(id ?? node.parent.userData.riffglassPart, m.name);
      imported.push(signature(m.name, node.geometry.index.count, '#' + m.color.getHexString(), m.metalness, m.roughness, m.clearcoat));
    });
    assert.deepEqual(parts.sort(), editable ? ids : []);
    assert.deepEqual(imported.sort(), slots);
    const box = new Box3().setFromObject(scene, true);
    for (const side of ['min', 'max']) {
      assert.ok(box[side].toArray().every((v, axis) => Math.abs(v - bounds[side][axis]) < 1e-6), name);
    }
    console.log(name, editable ? 'editable' : 'compact', { triangles, parts: ids.length, slots: slots.length, infos: issues.numInfos });
  }
}
