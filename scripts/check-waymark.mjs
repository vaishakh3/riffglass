// Verify the static clock and a single control edit in both GLB layouts.
// Run from a checkout with development dependencies. Use --three-only to skip Blender.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import validator from 'gltf-validator';
import { Color, Matrix3, REVISION, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openProject } from 'riffglass';

const { values } = parseArgs({ options: { 'three-only': { type: 'boolean' } } });
const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const root = path('../docs/examples/waymark/');
const sha = data => createHash('sha256').update(data).digest('hex');
const target = 'Waymark';
const keys = ['back', 'vents', 'stamps', 'crown', 'gasket', 'face', 'pinstripe', 'rim', 'bed', 'colon', 'crest'];
for (const drum of ['h1', 'h2', 'm1', 'm2']) {
  keys.push(drum + '/pins');
  for (const side of ['top', 'bottom']) keys.push(drum + '/' + side + '/card', drum + '/' + side + '/ink');
}
for (const row of [1, 2]) for (const col of [1, 2]) keys.push(`copy${row}/copy${col}/foot`);
keys.sort();

function recolor(project, folder) {
  const { sheetRevision } = project.controlSheet(target);
  const edit = project.proposeControl(target, { sheetRevision, selection: ['main.rg#paper', '#312f30'] });
  assert.equal(edit.status, 'proposed');
  assert.deepEqual(edit.affectedTargets, ['Waymark', 'Daybreak', 'LastTrain']);
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  assert.equal(sha(source), edit.expectedSha256);
  const { offset, before, after } = edit;
  assert.equal(source.slice(offset, offset + before.length), before);
  for (const file of ['flip.rg', 'riffglass.json', 'riffglass.lock.json']) copyFileSync(join(root, file), join(folder, file));
  writeFileSync(join(folder, 'main.rg'), source.slice(0, offset) + after + source.slice(offset + before.length));
  return openProject(folder);
}

// Every card switches paint. Every digit switches baked vertex colors for contrast.
// Compare the entire original buffers, including parts invisible from the front.
function checkEdit(a, b) {
  for (const field of ['positions', 'normals']) assert.equal(sha(a[field]), sha(b[field]), field);
  for (const mesh of [a, b]) {
    assert.deepEqual([...new Set(mesh.groups.map(g => g.part))].sort(), keys);
    assert.equal(mesh.groups.length, 45);
  }
  let cards = 0, ink = 0;
  const hex = (mesh, index) => '#' + new Color().fromArray(
    Array.from(mesh.colors.subarray(index * 4, index * 4 + 3), n => n / 65535)).getHexString();
  for (const [i, { indices, ...group }] of a.groups.entries()) {
    const { indices: next, ...changed } = b.groups[i];
    assert.equal(sha(indices), sha(next), group.part);
    if (group.part.endsWith('/card')) {
      cards++;
      assert.equal(group.color, '#eee3cd');
      group.color = '#312f30';
    }
    assert.deepEqual(changed, group);
    const digit = group.part.endsWith('/ink');
    if (digit) ink++;
    for (const index of indices) {
      if (digit) {
        assert.equal(hex(a, index), '#151c23');
        assert.equal(hex(b, index), '#fff1cd');
      }
      for (let c = digit ? 3 : 0; c < 4; c++) assert.equal(a.colors[4 * index + c], b.colors[4 * index + c]);
    }
  }
  assert.deepEqual([cards, ink], [8, 8]);
  return { cards, ink, stableGeometrySlots: a.groups.length };
}

async function inspect(project, mesh, folder, name, editable) {
  const bytes = project.modelGlb(target, { editable });
  const { issues, info } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  assert.equal(animations.length, 0);
  scene.updateMatrixWorld(true);
  const ids = [], pending = [...mesh.groups];
  const actual = new Vector3(), expected = new Vector3();
  let worst = 0, normalDelta = 0, corners = 0;
  scene.traverse(node => {
    const id = node.userData.riffglassPart;
    if (id) {
      ids.push(id);
      for (let key = id, parent = node.parent; key.includes('/'); parent = parent.parent) {
        key = key.slice(0, key.lastIndexOf('/'));
        assert.equal(parent.userData.riffglassNamespace, key);
      }
    }
    if (!node.isMesh) return;
    const { geometry, material: m } = node;
    const key = m.userData.riffglassPart;
    assert.equal(geometry.userData.riffglassPart, key);
    if (editable) assert.equal(id ?? node.parent.userData.riffglassPart, key);
    const slot = pending.findIndex(g => g.part === key && g.color === '#' + m.color.getHexString());
    assert.ok(slot >= 0, key);
    const [g] = pending.splice(slot, 1);
    assert.deepEqual([m.metalness, m.roughness, m.clearcoat, m.clearcoatRoughness, m.opacity,
      '#' + m.emissive.getHexString(), m.emissiveIntensity],
      [g.metallic, g.roughness, g.clearcoat, g.clearcoatRoughness, g.opacity, g.emissive, g.emissiveStrength ?? 1]);
    const { color, normal } = geometry.attributes;
    const basis = new Matrix3().getNormalMatrix(node.matrixWorld);
    assert.ok(m.vertexColors && color.normalized && color.itemSize === 4);
    assert.equal(geometry.index.count, g.indices.length);
    for (let i = 0; i < g.indices.length; i++) {
      const src = g.indices[i], idx = geometry.index.getX(i);
      node.getVertexPosition(idx, actual).applyMatrix4(node.matrixWorld);
      worst = Math.max(worst, actual.distanceTo(expected.fromArray(mesh.positions, 3 * src)));
      // Keep the raw authored length on both sides. transformDirection() normalizes only its operand.
      actual.fromBufferAttribute(normal, idx).applyMatrix3(basis);
      normalDelta = Math.max(normalDelta, actual.distanceTo(expected.fromArray(mesh.normals, 3 * src)));
      for (let c = 0; c < 4; c++) assert.equal(Math.round(65535 * color.getComponent(idx, c)), mesh.colors[4 * src + c]);
      corners++;
    }
  });
  assert.equal(pending.length, 0);
  assert.deepEqual(ids.sort(), editable ? keys : []);
  assert.ok(worst < 1e-6 && normalDelta === 0, JSON.stringify({ worst, normalDelta }));
  assert.equal(corners, 3 * info.totalTriangleCount);
  assert.equal(info.totalTriangleCount, 46636);
  if (!values['three-only']) writeFileSync(join(folder, name + (editable ? '-editable' : '') + '.glb'), bytes);
  return { bytes: bytes.length, sha256: sha(bytes), errors: issues.numErrors, warnings: issues.numWarnings,
    triangles: corners / 3, partNodes: ids.length, draws: mesh.groups.length, maxDistanceMetres: worst, maxNormalDelta: normalDelta };
}

const folder = mkdtempSync(join(tmpdir(), 'riffglass-waymark-'));
try {
  const original = openProject(root), edited = recolor(original, folder);
  const before = original.mesh(target), after = edited.mesh(target);
  const report = { node: process.version, three: REVISION, validator: validator.version(),
    edit: checkEdit(before, after), cases: {} };
  const cases = [];
  for (const [name, project, mesh] of [['Ivory', original, before], ['Charcoal', edited, after]]) {
    const standard = await inspect(project, mesh, folder, name, false);
    const editable = await inspect(project, mesh, folder, name, true);
    report.cases[name] = { standard, editable };
    cases.push({ name, standard, keys, framesAt100Hz: [0], three: { indexedCornerSamples: 3 * standard.triangles } });
  }
  if (!values['three-only']) {
    // Reuse the Blender comparison of all face corners, part keys and counts.
    writeFileSync(join(folder, 'cases.json'), JSON.stringify(cases));
    const python = process.env.RIFFGLASS_BLENDER;
    const args = [path('../benchmarks/interchange-blender.py'), '--', folder];
    execFileSync(python ?? 'blender', python ? args :
      ['--factory-startup', '--background', '--threads', '1', '--python-exit-code', '1', '--python', ...args],
      { timeout: 240_000 });
    report.blender = JSON.parse(readFileSync(join(folder, 'blender.json')));
    for (const { name } of cases) {
      const result = report.blender.results[name];
      assert.equal(result.standardMeshObjects, 1);
      assert.equal(result.editableMeshObjects, keys.length);
    }
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(folder, { recursive: true, force: true });
}
