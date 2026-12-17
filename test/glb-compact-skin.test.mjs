import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { compile, encodeProgram } from '../src/compiler.mjs';
import { glbMeshKey, importGlb } from '../src/gltf-import.mjs';
import { core, loadProject } from '../src/project.mjs';
import { rigTransforms, skinPoint } from '../src/skeleton.mjs';
import { initializeProject } from '../src/templates.mjs';

// Original source order puts a child before its root. Both weighted joints are
// beyond slot 255. One is behind a static non-joint. A third branch holds a prop.
function fixture({ size = 300, edit, pick, share, unused = 0, inverse = 0 } = {}) {
  const bufferViews = [], accessors = [], chunks = [];
  let byteLength = 0;
  function data(type, values, count, extra, componentType = 5126) {
    const buffer = Buffer.from((componentType === 5126 ? Float32Array : Uint16Array).from(values).buffer);
    const bufferView = bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: buffer.length }) - 1;
    chunks.push(buffer);
    byteLength += buffer.length;
    return accessors.push({ bufferView, componentType, type, count, ...extra }) - 1;
  }
  const POSITION = data('VEC3', [0, 0, 0, 1, 0, 0, 0, 1, 0], 3, { min: [0, 0, 0], max: [1, 1, 0] });
  const repeat = row => [...row, ...row, ...row];
  const WEIGHTS_0 = data('VEC4', repeat([share ?? 1, 0, 0, 0]), 3);
  const primitive = n => ({ attributes: { POSITION, WEIGHTS_0, JOINTS_0: data('VEC4', repeat([n, unused, 0, 0]), 3, {}, 5123) } });
  const meshes = [{ primitives: [primitive(pick ?? size - 1), primitive(size - 2)] }, { primitives: [{ attributes: { POSITION } }] }];
  const nodes = [{ mesh: 0, skin: 0 }, ...Array.from({ length: size }, (_, i) => ({ name: 'j' + (i + 1) }))];
  const joints = [2, 1, ...Array.from({ length: size - 2 }, (_, i) => i + 3)];
  Object.assign(nodes[1], { translation: [1, 0, 0], children: Array.from({ length: size - 2 }, (_, i) => i + 2) });
  Object.assign(nodes[2], { translation: [0, 1, 0], children: [size + 1] });
  nodes[size].name = nodes[3].name = 'Tip';
  nodes[size].translation = [0, 1, 0];
  nodes[4].children = [size + 2];
  nodes.push({ translation: [0, 0, 2], children: [size] }, { mesh: 1, name: 'Prop', translation: [0, 0, 1] });
  const inverseBindMatrices = data('MAT4', joints.flatMap(n => [
     1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1, n === 2 ? -1 : n === size ? -2 : 0, n === size ? -2 : n === 3 ? inverse : 0, 1,
  ]), size);
  const input = data('SCALAR', [0, 1], 2, { min: [0], max: [1] });
  const animation = {
    name: 'Lift', channels: [1, size].map((node, sampler) => ({ sampler, target: { node, path: 'translation' } })),
    samplers: [[1, 0, 0, 3, 0, 0], [0, 1, 0, 0, 3, 0]].map(row => ({ input, output: data('VEC3', row, 2) })),
  };
  const doc = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes, meshes,
    skins: [{ joints, inverseBindMatrices }], animations: [animation], accessors, bufferViews, buffers: [{ byteLength }] };
  edit?.(doc);
  const text = Buffer.from(JSON.stringify(doc));
  const json = Buffer.concat([text, Buffer.alloc(-text.length & 3, 32)]);
  const word = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  return Buffer.concat([Buffer.from('glTF'), word(2), word(28 + json.length + byteLength),
    word(json.length), Buffer.from('JSON'), json, word(byteLength), Buffer.from('BIN\0'), ...chunks]);
}

const compact = (bytes, report) => importGlb(bytes, undefined, undefined, undefined, undefined, { compactSkin: true, report });

test('an oversized GLB keeps both primitives, attachment, transforms and animation through normal re-export', async () => {
  const bytes = fixture();
  assert.throws(() => importGlb(bytes), { code: 'RG443', message: /1–256/ });
  const reports = [], parts = compact(bytes, entry => reports.push(entry));
  assert.deepEqual(reports[0].skin, { sourceCount: 300, kept: 5, dropped: 295, fixed: 1 });
  assert.deepEqual(parts[0].skin.joints.map(j => j.name), ['j1', 'j2', 'j4', 'j299', 'tip-300', 'fixed-prop']);
  assert.equal(parts[0].skin.joints[5].parent, 'j4');
  const { declarations } = compile('p.rg', () => 'input model: Mesh = meshFile("model.glb", compactSkin = true)');
  const model = core.createEvaluator(declarations, { readMesh: (path, location, shapes, compactSkin) => {
    assert.equal(shapes, undefined);
    assert.equal(compactSkin, true);
    return parts;
  } }).evaluate('p.rg#model');
  const output = encodeGlb(meshBuffers(model), 'Rig');
  for (const glb of [bytes, output]) {
    const { issues } = await validator.validateBytes(new Uint8Array(glb));
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  }
  for (const mesh of [parts, importGlb(output)]) {
    const { skin } = mesh[0];
    assert.equal(skin.joints.length, 6);
    assert.equal(skin.clips[0].name, 'lift');
    for (const time of [0, 0.5, 1, 0.125, 0]) {
      const transforms = rigTransforms(skin, skin.clips[0], time);
      const moved = mesh.map(p => skinPoint([0, 0, 0], p.bind[0][0], transforms));
      assert.deepEqual(moved, [[2 * time, 2 * time, 0], [2 * time, 0, 0], [2 * time, 0, 0]]);
    }
  }
});

test('skin compaction is opt-in and keeps project variants independent', t => {
  assert.equal(glbMeshKey('m.glb'), 'm.glb');
  assert.equal(glbMeshKey('m.glb', ['smile']), '@mesh/["m.glb",["smile"]]');
  assert.notEqual(glbMeshKey('m.glb', ['smile'], undefined, true), glbMeshKey('m.glb', ['smile']));
  assert.throws(() => glbMeshKey('m.glb', undefined, undefined, 1), { code: 'RG443' });
  assert.throws(() => compile('p.rg', () => 'input model: Mesh = meshFile("m.glb", compactSkin = 1)'), { code: 'RG204' });
  const legacy = compile('p.rg', () => 'input model: Mesh = meshFile("m.glb")');
  assert.equal(JSON.parse(encodeProgram([...legacy.declarations]).language)[0][1].value.bound.length, 2);
  const root = mkdtempSync(join(tmpdir(), 'riffglass-compact-skin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'model.glb'), fixture({ size: 10 }));
  writeFileSync(join(root, 'main.rg'), `input a: Mesh = meshFile("model.glb", compactSkin = true)
input b: Mesh = meshFile("model.glb")
const Joined = merge([a.namespaceParts("a"), b.namespaceParts("b")])
export Joined to "joined.glb"
export a to "compact.glb"
export b to "original.glb"`);
  const project = loadProject(root);
  const plan = name => project.plan(project.target(name));
  assert.equal(plan('a').value[0].skin.joints.length, 6);
  assert.equal(plan('b').value[0].skin.joints.length, 11);
  assert.equal(plan('a').meshImports[0].skin.dropped, 5);
  assert.throws(() => plan('Joined'), { code: 'RG302', message: /share one skin/ });
});

test('selection works with a named morph, normalized integer weights and repeated instances', () => {
  const bytes = fixture({ share: 0, edit: d => {
    const [mesh] = d.meshes;
    mesh.extras = { targetNames: ['Jaw'] };
    for (const p of mesh.primitives) {
      p.targets = [{ POSITION: 0 }];
      // Treat each pick as a positive, normalized 16-bit first weight.
      const normalized = { ...d.accessors[p.attributes.JOINTS_0], normalized: true };
      p.attributes.WEIGHTS_0 = d.accessors.push(normalized) - 1;
    }
    d.scenes[0].nodes.push(d.nodes.push({ mesh: 0, skin: 0 }) - 1);
  } });
  const parts = importGlb(bytes, undefined, undefined, undefined, undefined, { shapes: ['Jaw'], compactSkin: true });
  assert.equal(parts.length, 5);
  assert.equal(parts[0].shapes[0].name, 'jaw');
  assert.deepEqual(parts[0].bind[0][0], [[4, 1]]);
  assert.deepEqual(parts[1].bind[0][0], [[3, 1]]);
  assert.deepEqual(parts[0].bind, parts[3].bind);
  assert.deepEqual(parts[1].bind, parts[4].bind);
});

test('rigid geometry on a joint follows its own motion without applying its rest transform twice', () => {
  const [a, b, prop] = compact(fixture({ edit: d => {
    d.nodes[4].mesh = 1;
    d.nodes[4].translation = [0, 1, 0];
    delete d.nodes[4].children;
    d.nodes.pop();
    d.animations[0].channels[1].target.node = 4;
  } }));
  assert.equal(prop.skin.joints.at(-1).parent, 'j4');
  const transforms = rigTransforms(prop.skin, prop.skin.clips[0], 0.5);
  const move = part => skinPoint([0, 0, 0], part.bind[0][0], transforms);
  assert.deepEqual(move(a), [1, 0, 0]);
  assert.deepEqual(move(b), [1, 0, 0]);
  assert.deepEqual(move(prop), [1, 1, 0]);
});

test('compaction rejects malformed lanes, extra influences, dropped motion and rigs that still exceed budget', () => {
  const reject = (options, message) => assert.throws(() => compact(fixture(options)), { code: 'RG443', message });
  reject({ pick: 300 }, /joint index/);
  reject({ unused: 300 }, /joint index/);
  for (const share of [NaN, -1, Infinity]) reject({ share }, /weight/);
  reject({ share: 0 }, /no joint weights/);
  reject({ inverse: NaN }, /inverse bind/);
  reject({ size: 4096 }, /4096 source nodes/);
  const bad = (edit, message) => reject({ edit }, message);
  bad(d => { d.meshes[0].primitives[1].attributes.WEIGHTS_1 = 1; }, /one valid set/);
  bad(d => { d.accessors[2].normalized = true; }, /one valid set/);
  bad(d => { d.meshes[0].primitives = Array(513).fill(d.meshes[0].primitives[0]); }, /512 distinct/);
  bad(d => { d.accessors[1].normalized = true; }, /one valid set/);
  bad(d => { d.skins[0].joints[8] = 1; }, /distinct joints/);
  bad(d => { d.accessors[d.skins[0].inverseBindMatrices].count++; }, /inverse bind/);
  bad(d => { d.nodes[2].children.push(2); }, /node tree/);
  bad(d => { d.nodes[1].children.splice(6, 1); }, /all joints/);
  bad(d => { d.nodes[302].skin = 1; }, /one skin in use/);
  bad(d => { d.nodes[2].children.push(4); }, /node tree/);
  bad(d => { d.nodes[0].children = [1]; }, /node tree/);
  for (const node of [8, 301, 302]) bad(d => { d.animations[0].channels[1].target.node = node; }, /animated/);
  const longRig = d => {
    d.nodes[1].children = [2, 4];
    d.nodes[2].children = [3];
    d.nodes[3].children = [5];
    for (let n = 5; n < 299; n++) d.nodes[n].children = [n + 1];
    d.nodes[299].children = [301];
  };
  bad(longRig, /ancestors exceed 256/);
  bad(d => {
    longRig(d);
    // Move 44 joints out of the chain to get exactly 256 retained plus one prop.
    d.nodes[254].children = [299, ...Array.from({ length: 44 }, (_, i) => i + 255)];
    for (let n = 255; n < 299; n++) delete d.nodes[n].children;
  }, /counting one for each unskinned/);
});
