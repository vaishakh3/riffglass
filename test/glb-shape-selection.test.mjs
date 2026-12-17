import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';
import { projectText, rigFile } from './fixtures/light-rig.mjs';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { openGameAssets, packGameAssets } from '../src/web-package.mjs';

// A single triangle with a different sparse displacement in every slot.
// The two selected targets move different corners, beyond the default eight.
const labels = [...Array.from({ length: 8 }, (_, i) => 'small' + i), 'eyeBlink', 'Smile', 'jawOpen'];
const desired = ['jawOpen', 'eyeBlink'];
const normalized = ['jawopen', 'eyeblink'];
function fixture({ edit, names = labels, mode = 'LINEAR' } = {}) {
  const views = [], chunks = [], accessors = [];
  let length = 0;
  function view(buffer) {
    const index = views.push({ buffer: 0, byteOffset: length, byteLength: buffer.length }) - 1;
    const padding = Buffer.alloc(-buffer.length & 3);
    chunks.push(buffer, padding);
    length += buffer.length + padding.length;
    return index;
  }
  const floats = a => view(Buffer.from(Float32Array.from(a).buffer));
  const position = { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0] };
  accessors.push({ ...position, bufferView: floats([0, 0, 0, 1, 0, 0, 0, 1, 0]), max: [1, 1, 0] });
  const targets = names.map((_, i) => {
    const amount = (i + 1) / 16;
    const sparse = { count: 1, indices: { bufferView: view(Buffer.from([i % 3])), componentType: 5121 },
      values: { bufferView: floats([0, 0, amount]) } };
    return { POSITION: accessors.push({ ...position, max: [0, 0, amount], sparse }) - 1 };
  });
  const times = accessors.push({ componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [2],
    bufferView: floats([0, 2]) }) - 1;
  const start = names.map((_, i) => (i + 1) / 32), end = start.map(value => 1 - value);
  const values = mode === 'CUBICSPLINE'
    ? [start.map(() => 0), start, start, start.map(x => -x), end, end.map(() => 0)].flat()
    : [...start, ...end];
  const output = accessors.push({ componentType: 5126, count: values.length, type: 'SCALAR',
    bufferView: floats(values) }) - 1;
  const doc = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, targets }], extras: { targetNames: names } }],
    animations: [{ name: 'act', channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }],
      samplers: [{ input: times, output, interpolation: mode }] }],
    accessors, bufferViews: views, buffers: [{ byteLength: length }],
  };
  edit?.(doc);
  const text = Buffer.from(JSON.stringify(doc));
  const json = Buffer.concat([text, Buffer.alloc(-text.length & 3, 32)]);
  const word = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  return Buffer.concat([Buffer.from('glTF'), word(2), word(28 + json.length + length),
    word(json.length), Buffer.from('JSON'), json, word(length), Buffer.from('BIN\0'), ...chunks]);
}

const read = (bytes, shapes, report) => importGlb(bytes, undefined, undefined, undefined, undefined, { shapes, report });
const namesOf = part => part.shapes.map(shape => shape.name);
const evaluate = (parts, id = 'Scene') => {
  const { declarations } = compile('scene.rg', () => `input model: Mesh = meshFile("model.glb")
const Scene = scene3d([object3d("face", model, point3(0m, 0m, 0m)).playing("act")],
    orthographic(point3(0m, 0m, 2m), point3(0m, 0m, 0m), 1m))`);
  return core.createEvaluator(declarations, { readMesh: () => parts }).evaluate('scene.rg#' + id);
};

test('explicit order retains sparse geometry and samples the original slots, including cubic derivatives', async () => {
  for (const mode of ['LINEAR', 'STEP', 'CUBICSPLINE']) {
    const bytes = fixture({ mode });
    const [legacy] = importGlb(bytes);
    assert.deepEqual(namesOf(legacy), labels.slice(0, 8));
    assert.deepEqual(legacy.shapeClips[0].tracks.map(t => t.keys[0].amount), labels.slice(0, 8).map((_, i) => (i + 1) / 32));
    const selected = read(bytes, desired);
    assert.deepEqual(namesOf(selected[0]), normalized);
    assert.deepEqual(selected[0].shapes.map(s => s.moves[0].map(p => p[2])), [[0, 11 / 16, 0], [0, 0, 9 / 16]]);
    const output = encodeGlb(meshBuffers(evaluate(selected, 'model')), 'Selected');
    for (const glb of [bytes, output]) {
      const { issues } = await validator.validateBytes(new Uint8Array(glb));
      assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    }
    for (const mesh of [selected, importGlb(output)]) {
      const scene = evaluate(mesh);
      const sample = time => core.sampleScene(scene, core.decimal(time)).objects[0];
      for (const time of [0, 1, 0.5, 2, 0]) {
        const pose = sample(time), t = time / 2;
        const expected = [11, 9].map(i => {
          const a = i / 32, b = 1 - a;
          if (mode === 'STEP') return time < 2 ? a : b;
          if (mode === 'LINEAR') return a * (1 - t) + b * t;
          return a + (b - a) * (3 * t ** 2 - 2 * t ** 3) + 2 * a * t * (1 - t);
        });
        assert.deepEqual(pose.shaped.amounts, normalized.map((name, i) => [name, expected[i]]));
        assert.deepEqual(pose.mesh[0].polygons[0].map(p => p[2] + pose.mesh[0].center[2]), [0, expected[0] * 11 / 16, expected[1] * 9 / 16]);
      }
    }
  }
});

test('name selection rejects ambiguous names, missing slots, malformed sampler widths and invalid sparse data', () => {
  const reject = (shapes, edit, message) => assert.throws(() => read(fixture({ edit }), shapes), { code: 'RG443', message });
  for (const bad of [[], labels.slice(0, 9), [''], [' '], [42], ['\n'], ['a'.repeat(129)]]) reject(bad, null, /1–8/);
  for (const bad of [['Smile', 'Smile'], ['Smile', 'smile'], ['123'], ['jaw?', 'jaw!']]) reject(bad, null, /distinct/);
  reject(['blink'], null, /No GLB morph target.*blink/);
  reject(['jawopen'], null, /No GLB morph target.*jawopen/);
  reject(desired, doc => { delete doc.meshes[0].extras; }, /No GLB morph target/);
  reject(desired, doc => { doc.meshes[0].extras.targetNames = [...labels.slice(0, 9), ...desired]; }, /repeats/);
  reject(['small0'], doc => { doc.accessors.at(-1).count -= 2; }, /keys/);
  reject(desired, doc => { doc.accessors[11].sparse.count = 0; }, /sparse/);
  // Unrequested shapes are not materialized, even when within the legacy eight.
  const skipped = fixture({ edit: doc => { doc.accessors[1].sparse.count = 0; } });
  assert.throws(() => importGlb(skipped), { code: 'RG443' });
  assert.deepEqual(namesOf(read(skipped, desired)[0]), normalized);
  assert.throws(() => compile('m.rg', () => 'input x: Mesh = meshFile()'), { code: 'RG206' });
  assert.throws(() => compile('m.rg', () => 'input x: Mesh = meshFile("m.glb", shapes = [1])'), { code: 'RG204' });
});

function projectFixture(t, program, bytes = fixture()) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-shape-selection-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), program);
  writeFileSync(join(root, 'model.glb'), bytes);
  return root;
}

const inputs = `input a: Mesh = meshFile("model.glb", shapes = ["jawOpen", "eyeBlink"])
input b: Mesh = meshFile("model.glb", ["eyeBlink", "jawOpen"])
input c: Mesh = meshFile("model.glb", shapes = ["jawOpen", "eyeBlink"])
input d: Mesh = meshFile("model.glb")`;
const program = `${inputs}
const Joined = merge([a.namespaceParts("a"), b.namespaceParts("b"), c.namespaceParts("c")])
export Joined to "joined.glb"
export a to "a.glb"
export b to "b.glb"
export d to "default.glb"`;

test('one file can be cached with different selection orders and emits bounded import metadata', t => {
  const root = projectFixture(t, program);
  const project = loadProject(root);
  const plan = name => project.plan(project.target(name));
  const joined = plan('Joined');
  assert.equal(joined.meshes.size, 2);
  assert.deepEqual(joined.meshImports.map(m => m.requested), [desired, [...desired].reverse()]);
  assert.deepEqual(joined.value.map(namesOf), [normalized, [...normalized].reverse(), normalized]);
  assert.deepEqual(joined.inputs, { 'model.glb': hash(fixture()) });
  const first = plan('a');
  writeFileSync(join(root, 'main.rg'), program.replace('["jawOpen", "eyeBlink"]', '["eyeBlink", "jawOpen"]'));
  const reordered = loadProject(root);
  const reversed = reordered.plan(reordered.target('a'));
  assert.notEqual(first.fingerprint, reversed.fingerprint);
  assert.deepEqual(namesOf(reversed.value[0]), [...normalized].reverse());
  writeFileSync(join(root, 'main.rg'), program);
  assert.deepEqual(namesOf(plan('d').value[0]), labels.slice(0, 8));
  const checked = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url)),
    'check', 'Joined', '--project', root, '--json'], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr || checked.stdout);
  const { meshImports } = JSON.parse(checked.stdout);
  assert.deepEqual(meshImports, joined.meshImports);
  assert.deepEqual(meshImports[0], { path: 'model.glb', requested: desired, meshCount: 1,
    meshes: [{ mesh: 0, sourceCount: 11, dropped: 9, available: labels, kept: [
      { slot: 10, source: 'jawOpen', name: 'jawopen' }, { slot: 8, source: 'eyeBlink', name: 'eyeblink' },
    ] }] });
  const [automatic] = plan('d').meshImports;
  assert.equal(automatic.requested, null);
  assert.equal(automatic.meshes[0].dropped, 3);
  const names = Array.from({ length: 100 }, (_, i) => 'position-' + i);
  const report = [];
  read(fixture({ names }), [names[99]], s => report.push(s));
  assert.equal(report[0].meshes[0].available.length, 64);
  assert.deepEqual(report[0].meshes[0].kept, [{ slot: 99, source: names[99], name: names[99] }]);
  const ordinary = fixture({ names: ['Smile'] });
  read(ordinary, undefined, () => assert.fail('No truncation or explicit selection'));
});

test('selection is bound independently for each visible mesh, while weights remain shared', () => {
  function another(doc) {
    const second = structuredClone(doc.meshes[0]);
    second.extras.targetNames = [...labels].reverse();
    second.primitives[0].targets.reverse();
    doc.meshes.push(second);
    doc.nodes.push({ mesh: 1 });
    doc.scenes[0].nodes.push(1);
  }
  const parts = read(fixture({ edit: another }), desired);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[1].shapes, parts[0].shapes);
  const conflict = fixture({ edit: doc => {
    another(doc);
    doc.animations[0].channels.push({ sampler: 0, target: { node: 1, path: 'weights' } });
  } });
  assert.throws(() => read(conflict, desired), { code: 'RG443', message: /conflicting/ });
  const hidden = fixture({ edit: doc => {
    another(doc);
    doc.scenes[0].nodes = [0];
    doc.meshes[0].extras.targetNames = labels.map(name => 'other-' + name);
  } });
  assert.throws(() => read(hidden, desired), { code: 'RG443', message: /active scene/ });
});

test('game packaging materializes separate ordered inputs and keeps each original shape clip', async t => {
  const root = projectFixture(t, `${inputs}
record State(x: Int)
system tick(s: State, input: WorldInput) -> State { return s }
fn drawModel(s: State) -> Scene3D {
    let lens = perspective(point3(1m, 2m, 3m), point3(0m, 0m, 0m), fov = 42deg)
    return scene3d([
        object3d("left", a, point3(-2m, 0m, 0m)).playing("act"),
        object3d("right", b, point3(0m, 0m, 0m)).playing("act"),
        object3d("legacy", d, point3(2m, 0m, 0m)).playing("act")
    ], lens)
}
game Test { initial = State(0) step = tick draw = drawModel tickRate = 12 }
export Test to "play/test.html"`);
  const plan = loadProject(root).game('Test');
  assert.equal(plan.meshImports.length, 3);
  const packed = packGameAssets(core, plan.textures, plan.player.meshes);
  const { models } = await openGameAssets(packed, core.mapNames);
  assert.deepEqual(models.map(([, [p]]) => namesOf(p)), [normalized, [...normalized].reverse(), labels.slice(0, 8)]);
  assert.deepEqual(models.map(([, [p]]) => p.shapeClips[0].tracks.map(t => t.keys[0].amount * 32)), [
    [11, 9], [9, 11], [1, 2, 3, 4, 5, 6, 7, 8],
  ]);
});

test('playground worker selects multiple variants from one local GLB', async t => {
  const prior = globalThis.self;
  t.after(() => {
    if (prior === undefined) delete globalThis.self;
    else globalThis.self = prior;
  });
  const replies = [];
  globalThis.self = { postMessage: result => replies.push(result) };
  // The real worker loads its bundled player templates with fetch on startup.
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.protocol, 'file:');
    return { text: () => readFileSync(url, 'utf8') };
  });
  await import('../playground/engine.mjs');
  assert.deepEqual(replies.shift(), { loaded: true });
  const bytes = fixture();
  const files = new Map([['model.glb', {
    glb: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), pictures: new Map(),
  }]]);
  const text = `input first: Mesh = meshFile("model.glb", shapes = ["jawOpen"])
input second: Mesh = meshFile("model.glb", shapes = ["eyeBlink"])
const Together = merge([first.namespaceParts("first"), second.namespaceParts("second")])
export Together to "together.glb"`;
  self.onmessage({ data: { text, files } });
  assert.equal(replies[0].error, undefined, JSON.stringify(replies[0].error));
  self.onmessage({ data: { download: true } });
  assert.equal(replies[1].error, undefined, JSON.stringify(replies[1].error));
  const [part] = importGlb(Buffer.from(replies[1].file));
  assert.deepEqual(namesOf(part), normalized);
});

test('variants cannot combine geometry from different revisions of a GLB', t => {
  const root = projectFixture(t, program);
  const project = loadProject(root);
  let reads = 0;
  assert.throws(() => project.plan(project.target('Joined'), path => {
    if (path === 'model.glb' && ++reads === 1) writeFileSync(join(root, path), fixture({ mode: 'STEP' }));
  }), { code: 'RG443', message: /changed between imports/ });
  assert.equal(reads, 2);
});

test('a mesh, camera and light rig must describe one revision of a GLB', t => {
  const bytes = rigFile();
  const edited = rigFile((doc, lights) => { lights[1].intensity /= 2; });
  const root = projectFixture(t, projectText.replaceAll('set.glb', 'model.glb'), bytes);
  const project = loadProject(root);
  const target = project.target('Inspect');
  assert.deepEqual(project.plan(target).inputs, { 'model.glb': hash(bytes) });
  for (const boundary of [1, 2]) {
    writeFileSync(join(root, 'model.glb'), bytes);
    let reads = 0;
    assert.throws(() => project.plan(target, path => {
      if (path === 'model.glb' && ++reads === boundary) writeFileSync(join(root, path), edited);
    }), { code: 'RG443', message: /changed between imports/ });
    assert.equal(reads, boundary + 1);
  }
  assert.deepEqual(project.plan(target).inputs, { 'model.glb': hash(edited) });
});

test('distinct selection variants share the 32-import budget and eight shapes remain available', t => {
  const names = Array.from({ length: 33 }, (_, i) => 'key' + i);
  const bytes = fixture({ names });
  const kept = names.slice(-8).reverse();
  assert.deepEqual(namesOf(read(bytes, kept)[0]), kept);
  const body = count => [
    ...names.slice(0, count).map((_, i) => {
      const selection = names.slice(0, 6).filter((_, j) => ((i + 1) >> j) & 1);
      return 'input part' + i + ': Mesh = meshFile("model.glb", ' + JSON.stringify(selection) + ')';
    }),
    'const All = merge([' + names.slice(0, count).map((_, i) =>
      'part' + i + '.namespaceParts("p' + i + '")').join(', ') + '])',
    'export All to "all.glb"',
  ].join('\n');
  const root = projectFixture(t, body(32), bytes);
  const build = () => {
    const project = loadProject(root);
    return project.plan(project.target('All'));
  };
  assert.equal(build().meshImports.length, 32);
  writeFileSync(join(root, 'main.rg'), body(33));
  assert.throws(build, { code: 'RG443', message: /32 imported meshes/ });
});

test('selected geometry follows equivalent Three.js playback through re-export and shuffled seeks', async t => {
  const { AnimationMixer, Vector3, REVISION } = await import('three');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  let gap = 0, weightGap = 0, points = 0;
  for (const mode of ['LINEAR', 'STEP', 'CUBICSPLINE']) for (const order of [desired, [...desired].reverse()]) {
    const source = fixture({ mode });
    const parts = read(source, order);
    const sample = evaluate(parts);
    const output = encodeGlb(meshBuffers(evaluate(parts, 'model')), 'Selected');
    for (const bytes of [source, output]) {
      const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
      const mixer = new AnimationMixer(scene);
      mixer.clipAction(animations[0]).play();
      const target = scene.children[0];
      const dictionary = Object.entries(target.morphTargetDictionary);
      // 31 and 48 are coprime, so this visits every displayed instant exactly once.
      for (let frame = 0; frame < 48; frame++) {
        const time = ((frame * 31) % 48) / 24;
        const native = core.sampleScene(sample, core.decimal(time)).objects[0];
        const weights = new Map(native.shaped.amounts);
        const [part] = native.mesh;
        mixer.setTime(time);
        scene.updateMatrixWorld(true);
        let hits = 0;
        for (const [label, slot] of dictionary) {
          const name = label.toLowerCase();
          // Three.js plays all 11 columns on the source. Isolate the same two.
          if (!normalized.includes(name)) target.morphTargetInfluences[slot] = 0;
          else {
            weightGap = Math.max(weightGap, Math.abs(weights.get(name) - target.morphTargetInfluences[slot]));
            hits++;
          }
        }
        assert.equal(hits, 2);
        for (let v = 0; v < 3; v++) {
          const theirs = target.getVertexPosition(v, new Vector3()).applyMatrix4(target.matrixWorld);
          const ours = new Vector3().fromArray(part.polygons[0][v]).add(new Vector3().fromArray(part.center));
          gap = Math.max(gap, theirs.distanceTo(ours));
          points++;
        }
      }
      mixer.stopAllAction();
    }
  }
  t.diagnostic(`Three.js r${REVISION}, ${points} vertices, max difference ${gap} m, max weight difference ${weightGap}`);
  assert.equal(points, 1728);
  assert.ok(gap < 1e-6 && weightGap < 1e-6);
});
