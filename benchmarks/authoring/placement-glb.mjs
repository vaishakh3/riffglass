// Independent readback of the static, untextured editable GLBs in the placement suite.
import assert from 'node:assert/strict';
import { validateBytes } from 'gltf-validator';
import { Matrix3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const toleranceM = 1e-6;

async function read(input) {
  assert.ok(input instanceof Uint8Array, 'Expected GLB bytes');
  const bytes = Uint8Array.from(input);
  const { issues } = await validateBytes(bytes);
  assert.equal(issues.numErrors, 0, 'GLB validation failed: ' + JSON.stringify(issues.messages.slice(0, 3)));
  const header = Buffer.from(bytes.buffer);
  assert.equal(header.toString('ascii', 0, 4), 'glTF');
  const doc = JSON.parse(header.subarray(20, 20 + header.readUInt32LE(12)));
  assert.ok(doc.scenes?.length === 1 && doc.buffers?.length === 1 && !('uri' in doc.buffers[0]) &&
    !doc.images && !doc.textures && !doc.animations && !doc.skins, 'Expected a self-contained static GLB');

  const { scene, parser } = await new GLTFLoader().parseAsync(bytes.buffer, '');
  scene.updateMatrixWorld(true);
  const parts = new Map();
  let draws = 0;
  scene.traverse(node => {
    if (!node.isMesh) return;
    // A multi-material node loads as a group. Display names can lose slashes.
    const owner = node.userData.riffglassPart === undefined ? node.parent : node;
    const key = owner.userData.riffglassPart;
    assert.ok(typeof key === 'string' && key.length && !node.isInstancedMesh, 'Expected a named editable mesh');
    const { meshes, primitives } = parser.associations.get(node);
    const primitive = doc.meshes[meshes].primitives[primitives];
    const geometry = node.geometry;
    const material = doc.materials?.[parser.associations.get(node.material)?.materials];
    assert.ok(material && geometry.userData.riffglassPart === key && material.extras?.riffglassPart === key &&
      node.material.userData.riffglassPart === key, key + ' inconsistent part keys');
    const count = geometry.index?.count;
    assert.ok((primitive.mode ?? 4) === 4 && !primitive.targets && count > 0 && count % 3 === 0 &&
      geometry.attributes.position && geometry.attributes.normal, key + ' expected indexed triangles with normals');
    if (!parts.has(key)) parts.set(key, []);
    const group = parts.get(key);
    assert.ok(!group.length || group[0].owner === owner, key + ' duplicate part node');
    group.push({ owner, geometry, material, world: node.matrixWorld,
      normals: new Matrix3().getNormalMatrix(node.matrixWorld) });
    draws++;
  });
  assert.ok(parts.size > 0 && parts.size === doc.meshes.length &&
    draws === doc.meshes.reduce((n, m) => n + m.primitives.length, 0), 'Missing editable part or primitive');
  return { parts, draws, errors: issues.numErrors, warnings: issues.numWarnings };
}

// Walk each index stream separately. Moving a piece can change floating-point
// vertex sharing, but must preserve every triangle corner and its shading.
function compare(a, b, key, shift, report) {
  assert.deepEqual(a.material, b.material, key + ' material changed');
  const left = a.geometry, right = b.geometry;
  assert.equal(left.index.count, right.index.count, key + ' corner count changed');
  const x = left.attributes, y = right.attributes;
  assert.deepEqual(Object.keys(x).sort(), Object.keys(y).sort(), key + ' attributes changed');
  const extra = Object.keys(x).filter(name => name !== 'position' && name !== 'normal');
  for (const name of extra) assert.equal(x[name].itemSize, y[name].itemSize);
  const p = new Vector3(), q = new Vector3();
  for (let k = 0; k < left.index.count; k++) {
    const i = left.index.getX(k), j = right.index.getX(k);
    p.fromBufferAttribute(x.position, i).applyMatrix4(a.world).add(shift);
    q.fromBufferAttribute(y.position, j).applyMatrix4(b.world);
    const error = p.distanceTo(q);
    if (!(error <= toleranceM)) assert.fail(key + ' position error of ' + error + ' m at corner ' + k);
    report.maxPositionErrorM = Math.max(report.maxPositionErrorM, error);
    p.fromBufferAttribute(x.normal, i).applyNormalMatrix(a.normals);
    q.fromBufferAttribute(y.normal, j).applyNormalMatrix(b.normals);
    const normal = p.distanceTo(q);
    if (!(normal <= 1e-6)) assert.fail(key + ' normal changed at corner ' + k);
    report.maxNormalError = Math.max(report.maxNormalError, normal);
    for (const name of extra) {
      for (let c = 0; c < x[name].itemSize; c++) {
        assert.equal(x[name].getComponent(i, c), y[name].getComponent(j, c), key + ' ' + name + ' changed');
      }
    }
  }
  report.corners += left.index.count;
}

export async function verifyPlacementGlbs(before, after, moved, deltaM) {
  assert.ok(Array.isArray(moved) && moved.length && new Set(moved).size === moved.length, 'Expected distinct moving keys');
  assert.ok(Array.isArray(deltaM) && deltaM.length === 3 && Array.from(deltaM).every(Number.isFinite) &&
    Math.hypot(...deltaM) > toleranceM, 'Expected a measurable translation in metres');
  const saved = await read(before), draft = await read(after);
  const moving = new Set(moved);
  for (const key of moving) assert.ok(saved.parts.has(key), 'Unknown moving part ' + key);
  assert.deepEqual([...saved.parts.keys()].sort(), [...draft.parts.keys()].sort(), 'Editable part keys changed');
  const report = { parts: saved.parts.size, moving: moving.size, primitives: saved.draws, corners: 0,
    toleranceM, maxPositionErrorM: 0, maxNormalError: 0, errors: saved.errors + draft.errors,
    warnings: saved.warnings + draft.warnings };
  const delta = new Vector3(...deltaM), zero = new Vector3();
  for (const [key, group] of saved.parts) {
    const next = draft.parts.get(key);
    assert.equal(group.length, next.length, key + ' primitive count changed');
    group.forEach((draw, i) => compare(draw, next[i], key, moving.has(key) ? delta : zero, report));
  }
  return { ...report, triangles: report.corners / 3 };
}
