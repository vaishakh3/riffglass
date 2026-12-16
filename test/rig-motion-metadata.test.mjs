import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inspectGlb } from '../benchmarks/rig-motion/metadata.mjs';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';

const expected = { name: 'Probe', joints: 2, triangles: 24, shapes: ['open'],
  rig: [{ name: 'base', parent: null }, { name: 'bend', parent: 'base' }],
  clips: [{ name: 'probe', period: 1000 }] };
const source = readFileSync(new URL('../benchmarks/rig-motion/probe.rg', import.meta.url), 'utf8');

function fixture(text) {
  const { declarations } = compile('main.rg', () => text);
  const mesh = core.createEvaluator([...declarations]).evaluate('main.rg#Probe');
  return Buffer.from(encodeGlb(meshBuffers(mesh), 'Probe'));
}
const probe = fixture(source);

function edit(change, bytes = probe) {
  const end = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, end));
  const bin = Buffer.from(bytes.subarray(end));
  const write = (index, i, value) => {
    const a = doc.accessors[index];
    const offset = (doc.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0);
    bin.writeFloatLE(value, 8 + offset + 4 * i);
  };
  change(doc, write);
  const json = Buffer.from(JSON.stringify(doc));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
  json.copy(padded);
  const file = Buffer.concat([bytes.subarray(0, 20), padded, bin]);
  file.writeUInt32LE(file.length, 8);
  file.writeUInt32LE(padded.length, 12);
  return file;
}

test('reports the authored rig, indexed draws and an interpolated open weight', async () => {
  for (const mode of ['linear', 'smooth', 'step']) {
    const bytes = mode === 'linear' ? probe : fixture(source.replace('"linear"', JSON.stringify(mode)));
    const result = await inspectGlb(bytes, expected);
    assert.deepEqual(result.errors, []);
    assert.equal(result.pass, true);
    assert.equal(result.triangles, 24);
    assert.equal(result.skins, 1);
    assert.deepEqual(result.rig, expected.rig);
    assert.deepEqual(result.shapes, ['open']);
    assert.equal(result.materialSlots, 2);
    assert.deepEqual(result.materials, ['pole', 'flag']);
    assert.deepEqual(result.primitives.map(p => p.indices), [36, 36]);
    const [clip] = result.clips;
    assert.equal(clip.period, 1000);
    assert.equal(clip.openAt500, Math.fround(0.8));
    assert.equal(clip.tracks.find(t => t.path === 'weights').interpolation,
      mode === 'smooth' ? 'CUBICSPLINE' : mode.toUpperCase());
  }
});

test('evaluates cubic tangents per second and checks the actual key times', async () => {
  const smooth = fixture(source.replace('"linear"', '"smooth"'));
  const raised = edit((doc, write) => {
    const weight = doc.animations[0].samplers[1];
    write(weight.output, 5, 2); // Second key, outgoing derivative. Third key incoming is zero.
  }, smooth);
  const result = await inspectGlb(raised, expected);
  assert.ok(Math.abs(result.clips[0].openAt500 - 0.85) < 1e-6);
  assert.equal(result.pass, false);

  const stretched = edit((doc, write) => {
    const { input } = doc.animations[0].samplers[0];
    write(input, doc.accessors[input].count - 1, 1.00002); // Leave stale accessor.max at 1.
  });
  const report = await inspectGlb(stretched, expected);
  assert.ok(report.clips[0].period > 1000.01);
  assert.match(report.clips[0].errors.join(' '), /duration/);
});

test('checks joint parents and names, skin count, triangle indices and morph names independently', async () => {
  const bytes = edit(doc => {
    doc.nodes[1].children.push(3);
    delete doc.nodes[2].children;
    doc.nodes[2].name = 'changed';
    doc.skins.push(doc.skins[0]);
    delete doc.meshes[0].primitives[0].indices;
    doc.meshes[0].extras.targetNames = ['shut'];
  });
  const result = await inspectGlb(bytes, expected);
  assert.equal(result.pass, false);
  for (const text of ['one skin', 'joint called base', 'parent of bend', 'indexed triangles', 'morph targets']) {
    assert.ok(result.fileErrors.some(s => s.includes(text)), text);
  }
  assert.ok(result.clips[0].errors.some(s => s.includes('open weights')));
});

test('reports disabled weights and missing rotation separately from an unaffected second clip', async () => {
  const bytes = edit((doc, write) => {
    const clip = doc.animations[0];
    const weights = clip.samplers[1].output;
    write(weights, 1, 0);
    write(weights, 2, 0);
    clip.channels.shift();
  });
  const disabled = await inspectGlb(bytes, expected);
  assert.equal(disabled.clips[0].openAt500, 0);
  assert.match(disabled.errors.join('\n'), /open = 0.8/);
  assert.match(disabled.errors.join('\n'), /joint rotation/);

  const two = { ...expected, clips: [...expected.clips, { name: 'return', period: 1000.02 }] };
  const both = edit(doc => doc.animations.push({ ...doc.animations[0], name: 'return' }));
  const result = await inspectGlb(both, two);
  assert.deepEqual(result.fileErrors, []);
  assert.equal(result.clips[0].pass, true);
  assert.equal(result.clips[1].pass, false);
  assert.match(result.errors.join('\n'), /return: Expected duration/);
  assert.match((await inspectGlb(both, expected)).fileErrors.join('\n'), /Unexpected clip/);
  assert.match((await inspectGlb(probe, two)).errors.join('\n'), /one clip called return/);
});

test('records return changes in extras, material usage, new channels and sample times without scoring them', async () => {
  const native = await inspectGlb(probe, expected);
  const bytes = edit((doc, write) => {
    const [clip] = doc.animations;
    clip.channels.push({ sampler: 0, target: { node: 2, path: 'rotation' } });
    write(clip.samplers[1].input, 1, 0.36);
    clip.samplers[1].interpolation = 'STEP';
    delete doc.meshes[0].primitives[0].extras;
    delete doc.meshes[0].primitives[1].material;
  });
  const result = await inspectGlb(bytes, expected, native);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.changes.addedTracks, ['probe/base/rotation']);
  assert.deepEqual(result.changes.resampledTracks, ['probe/mesh/weights']);
  assert.deepEqual(result.changes.changedInterpolation, ['probe/mesh/weights']);
  assert.deepEqual(result.changes.lostExtras, [{ owner: 'primitives/pole', key: 'riffglassPart', value: 'pole' }]);
  assert.equal(result.changes.missingMaterialSlots, 1);
  assert.deepEqual(result.changes.missingMaterials, ['flag']);
});

test('retains Khronos warnings and errors and returns usable failure records for broken GLBs', async () => {
  const warned = await inspectGlb(edit(doc => { doc.nodes[0].translation = [1, 0, 0]; }), expected);
  assert.equal(warned.pass, true);
  assert.ok(warned.warnings.some(w => w.code === 'NODE_SKINNED_MESH_LOCAL_TRANSFORMS'));
  const invalid = await inspectGlb(edit(doc => { doc.nodes[0].skin = 42; }), expected);
  assert.ok(invalid.validatorErrors.some(e => e.code === 'UNRESOLVED_REFERENCE'));
  assert.equal(invalid.pass, false);
  const broken = await inspectGlb(probe.subarray(0, 16), expected);
  assert.equal(broken.pass, false);
  assert.ok(broken.fileErrors.length);
  assert.equal(broken.clips[0].name, 'probe');
  assert.equal(broken.clips[0].pass, false);
});
