import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { verifyPlacementGlbs } from '../benchmarks/authoring/placement-glb.mjs';
import { initializeProject } from '../src/templates.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-placement-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  return (source, editable = true) => {
    writeFileSync(join(root, 'main.rg'), source);
    return openProject(root).modelGlb('Model', { editable });
  };
}

test('a fitted wagon carries its spherical lamp, preserving the engine and stack', async t => {
  const glb = fixture(t);
  const source = readFileSync(new URL('../docs/release/agent-proof/spatial/assets/recheck-t4a.rg', import.meta.url), 'utf8');
  const before = glb(source), after = glb(source.replace('part_engine, "back"', 'part_engine, "right"'));
  const delta = [0.8, 0, 8 / 15], moved = ['wagon', 'lamp'];
  const proof = await verifyPlacementGlbs(before, after, moved, delta);
  assert.equal(proof.parts, 4);
  assert.equal(proof.moving, 2);
  assert.equal(proof.triangles, 648);
  assert.equal(proof.corners, 1944);
  assert.equal(proof.errors + proof.warnings, 0);
  assert.ok(proof.maxPositionErrorM <= 1e-6 && proof.maxNormalError <= 1e-6);
  await assert.rejects(verifyPlacementGlbs(before, after, ['wagon'], delta), /lamp position/);
  await assert.rejects(verifyPlacementGlbs(before, after, moved, [0.8, 0, 0.53]), /wagon position/);
  await assert.rejects(verifyPlacementGlbs(before, after, ['ghost'], delta), /Unknown moving part/);
  await assert.rejects(verifyPlacementGlbs(before, after, ['wagon', 'wagon'], delta), /distinct/);
});

test('row namespaces, multiple material slots and all seven direct primitive constructors', async t => {
  const glb = fixture(t);
  const model = x => `
const row = roundedBox(1m, 1m, 1m, 0.1m).namedPart("shoe").row(2, 1m)
const axle = wheel(1m, 0.5m).namedPart("kit/wheel")
const pin = cone(0.25m, 0.5m).namedPart("pin")
const ring = torus(0.8m, 0.12m).namedPart("rim")
const ball = sphere(0.2m, 12).namedPart("ball")
const rod = cylinder(0.3m, 0.4m).namedPart("rod")
const fixed = merge([box(1m, 1m, 1m).paint("#111111"), box(1m, 1m, 1m).at(0m, 1m, 0m)]).namedPart("frame")
const Model = merge([fixed, merge([row, axle, pin, ring, ball, rod]).at(${x}m, 0m, 0m)])
export Model to "model.glb"`;
  const moved = ['copy1/shoe', 'copy2/shoe', 'kit/wheel', 'pin', 'rim', 'ball', 'rod'];
  const proof = await verifyPlacementGlbs(glb(model(1)), glb(model(2)), moved, [1, 0, 0]);
  assert.equal(proof.parts, 8);
  assert.equal(proof.primitives, 9);
  assert.equal(proof.moving, 7);
  assert.ok(proof.corners > 0);
});

test('detect changed finishes, keys, normals and triangle corners even with matching bounds', async t => {
  const glb = fixture(t);
  const model = x => `const Model = box(1m, 1m, 1m).material(0.1, 0.3).namedPart("tile").at(${x}m, 0m, 0m)
export Model to "model.glb"`;
  const before = glb(model(0)), after = glb(model(1));
  const check = bytes => verifyPlacementGlbs(before, bytes, ['tile'], [1, 0, 0]);
  await check(after);
  await assert.rejects(check(glb(model(1).replace('0.3', '0.5'))), /material changed/);
  await assert.rejects(check(glb(model(1).replace('tile', 'pane'))), /keys changed/);
  await assert.rejects(check(glb(model(1), false)), /named editable mesh/);
  const length = after.readUInt32LE(12);
  const doc = JSON.parse(after.subarray(20, 20 + length));
  // An equivalent parent transform still moves every corner, even with a zero local pivot.
  const child = doc.nodes.find(n => n.mesh === 0);
  doc.nodes[doc.scenes[0].nodes[0]].translation = child.translation;
  delete child.translation;
  const nested = Buffer.from(after);
  nested.write(JSON.stringify(doc).padEnd(length), 20);
  await check(nested);
  const [primitive] = doc.meshes[0].primitives;
  function offset(index) {
    const a = doc.accessors[index];
    return 28 + length + (doc.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0);
  }
  const flipped = Buffer.from(after), normal = offset(primitive.attributes.NORMAL);
  for (let i = normal; i < normal + 12; i += 4) flipped.writeFloatLE(-flipped.readFloatLE(i), i);
  await assert.rejects(check(flipped), /normal changed/);
  const reversed = Buffer.from(after), index = offset(primitive.indices);
  reversed.writeUInt16LE(after.readUInt16LE(index + 2), index);
  reversed.writeUInt16LE(after.readUInt16LE(index), index + 2);
  await assert.rejects(check(reversed), /position error/);
  const invalid = Buffer.from(after);
  invalid.writeUInt16LE(65535, index);
  await assert.rejects(check(invalid), /GLB validation failed/);
});
