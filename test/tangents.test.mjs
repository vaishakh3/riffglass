import assert from 'node:assert/strict';
import test from 'node:test';
import validator from 'gltf-validator';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { core, validateTake } from '../src/project.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';

// Store an intentionally independent basis. Geometry and UVs say red
// should point right. The authored tangent makes it point up instead.
function quad(tangent = [0, 1, 0, 1], color = [230, 128, 204]) {
  return {
    kind: 'solid', size: [2, 2, 0.001], center: [0, 0, 0], color: '#ffffff',
    polygons: [[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]],
    uvs: [[[0, 1], [1, 1], [1, 0], [0, 0]]],
    tangents: [Array(4).fill(tangent)], normalScale: 1,
    normalMap: textureFromPixels(2, 2, Buffer.from(Array(4).fill([...color, 255]).flat())),
  };
}
const encoded = mesh => encodeGlb(meshBuffers(mesh), 'Panel');
function imported(bytes, recipe = 'model') {
  const { declarations } = compile('main.rg', () => `input model: Mesh = meshFile("panel.glb")\nconst Output = ${recipe}`);
  const readMesh = () => importGlb(bytes, undefined, data => decodeStill(data, 512), textureFromPixels);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations])), { readMesh }).evaluate('main.rg#Output');
}
function scene(mesh, toSun = [0, 0.8, 0.6]) {
  return { kind: 'scene3d', background: '#000000',
    view: { mode: 'orthographic', eye: [0, 0, 3], target: [0, 0, 0], size: 2.4 },
    objects: [{ id: 'panel', position: [0, 0, 0], yaw: 0, scale: 1, mesh }],
    light: { toSun, sun: '#ffffff', sunStrength: 1, sky: '#ffffff', skyStrength: 0 },
  };
}
function center(s, tracing) {
  const image = graphics.raster(65, 65);
  graphics.draw(image, { ...s, tracing });
  return image.pixels[(32 * 65 + 32) * 4];
}
function nearVector(actual, expected) {
  assert.equal(actual.length, expected.length);
  for (const [i, n] of expected.entries()) assert.ok(Math.abs(n - actual[i]) < 1e-5, `${actual} vs ${expected}`);
}

test('authored tangents survive mirrored nodes, stretch, rotation, seams, and a second GLB', async () => {
  const t = Math.SQRT1_2;
  const asset = encoded([quad([t, t, 0, 1])]);
  const bytes = changeModel(asset, doc => { doc.nodes[0].scale = [-2, 1, 1]; });
  const basis = m => m[0].tangents[0][0];
  nearVector(basis(imported(bytes)), [-2 / Math.sqrt(5), 1 / Math.sqrt(5), 0, -1]);
  const changed = imported(bytes, 'model.scale(0.5, 1, 1).rotate(0deg, 0deg, 90deg)');
  nearVector(basis(changed), [-t, -t, 0, -1]);
  const again = encoded(changed);
  const result = await validator.validateBytes(again);
  assert.deepEqual([result.issues.numErrors, result.issues.numWarnings], [0, 0], JSON.stringify(result.issues.messages));
  nearVector(basis(imported(again)), [-t, -t, 0, -1]);
  const split = meshBuffers([quad(), quad([0, 1, 0, -1])]);
  assert.equal(split.positions.length, 8 * 3);
  assert.deepEqual([split.tangents[3], split.tangents[19]], [1, -1]);
  assert.equal(imported(bytes, 'model.unwrap()')[0].tangents, undefined);
  assert.equal(imported(bytes, 'model.smooth()')[0].tangents, undefined);
});

test('invalid handedness, directions and accessor lengths give a portable GLB diagnostic', () => {
  for (const t of [[0, 0, 0, 1], [1, 0, 0, 0], [0, 0, 1, 1], [NaN, 1, 0, -1]]) {
    assert.throws(() => imported(encoded([quad(t)])), { code: 'RG443', message: /tangent/ });
  }
  const buffer = meshBuffers([quad()]);
  assert.throws(() => imported(encodeGlb({ ...buffer, tangents: buffer.tangents.slice(4) }, 'Test')),
    { code: 'RG443', message: /tangent/ });
});

function examples() {
  const mesh = imported(encoded([quad()]));
  const derivative = mesh.map(({ tangents, ...part }) => part);
  const green = [128, 230, 204];
  return [scene(mesh), scene(derivative),
    ...[1, -1].map(hand => scene(imported(encoded([quad([1, 0, 0, hand], green)])))),
    scene(imported(encoded([quad()]), 'model.rotate(0deg, 0deg, -90deg)'), [0.8, 0, 0.6])];
}

test('stored red and green axes drive both traced and rasterized light', () => {
  for (const tracing of [undefined, { samples: 1, bounces: 0, seed: 8 }]) {
    const codes = examples().map(s => center(s, tracing));
    assert.ok(codes[0] > 250 && codes[1] < 175 && codes[2] > 250 && codes[3] < 2 && codes[4] > 250, codes.join());
  }
});

test('WebGL reads the stored basis and can return to a mesh without it', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const renderer = await openOfflineWebGL(65, 65, process.env.RIFFGLASS_CHROME);
  t.after(() => renderer.close());
  const scenes = examples();
  const images = await renderer.render([...scenes, scenes[0]]);
  assert.deepEqual(images[0], images.at(-1));
  for (const [i, s] of scenes.entries()) {
    const channel = decodeStill(images[i], 65).pixels[(32 * 65 + 32) * 4];
    assert.ok(Math.abs(channel - center(s)) <= 1, `scene ${i} rendered ${channel} vs ${center(s)}`);
  }
});

test('a recorded mesh validates tangent counts and finite unit directions before hydration', () => {
  const { normalMap, normalScale, ...part } = quad();
  const frame = [scene([]).view, '#000000', [['panel', 0, 0, 0, 0, 0, 1]]];
  const take = {
    format: 'riffglass.stage-take/1', tickRate: 24, startTick: 0, endTick: 1,
    version: 'a'.repeat(64), game: 'Test', binding: { name: 'panel', id: 'a' },
    scene: { assets: [[part]] }, samples: [frame, frame], schemas: [], events: [],
  };
  validateTake(take, 'Panel.take');
  for (const bad of [{ polygons: null }, { polygons: [null] }, { tangents: [] },
    { tangents: [[...part.tangents[0], [0, 1, 0, 1]]] },
    ...[[0, 0, 0, 1], [0, 1, 0, 2], [NaN, 0, 1, -1], [0, 1, 0, '1']].map(t => ({ tangents: [Array(4).fill(t)] }))]) {
    const damaged = structuredClone(take);
    Object.assign(damaged.scene.assets[0][0], bad);
    assert.throws(() => validateTake(damaged, 'Bad.take'), { code: 'RG305', message: /stage mesh/ });
  }
});

test('a turning skin keeps the imported tangent and normal map in software, GLB and path tracing', async () => {
  const skin = { joints: [{ name: 'root', at: [0, 0, 0] }], blend: 0, clips: [
    { name: 'turn', loop: false, duration: 2, keys: [
      { joint: 'root', time: 0, angles: [0, 0, 0] }, { joint: 'root', time: 1, angles: [0, 0, 90] },
      { joint: 'root', time: 2, angles: [0, 0, 90] },
    ] },
  ] };
  const bytes = encoded([{ ...quad(), skin }]);
  const { issues } = await validator.validateBytes(bytes);
  assert.deepEqual([issues.numErrors, issues.numWarnings], [0, 0], JSON.stringify(issues.messages));
  const source = imported(bytes, `scene3d([object3d("panel", model, point3(0m, 0m, 0m)).playing("turn")],
    orthographic(point3(0m, 0m, 3m), point3(0m, 0m, 0m), 2.4m))`);
  const posed = at => core.sampleScene(source, core.decimal(at)).objects[0].mesh;
  const before = posed(0), after = posed(1);
  nearVector(before[0].tangents[0][0], [0, 1, 0, 1]);
  nearVector(posed(0.5)[0].tangents[0][0], [-Math.SQRT1_2, Math.SQRT1_2, 0, 1]);
  nearVector(after[0].tangents[0][0], [-1, 0, 0, 1]);
  nearVector(after[0].normals[0][0], [0, 0, 1]);
  nearVector(imported(encoded(after))[0].tangents[0][0], [-1, 0, 0, 1]);
  for (const tracing of [undefined, { samples: 2, bounces: 1, seed: 1, clamp: 0 }]) {
    const bright = center(scene(before), tracing);
    const turned = center(scene(after), tracing);
    const left = center(scene(after, [-0.8, 0, 0.6]), tracing);
    assert.ok(bright > turned + 50 && Math.abs(bright - left) <= 1, `${bright} ${turned} ${left}`);
  }
});

function tiltedPanel(rig) {
  const four = vector => [Array(4).fill(vector)];
  const idle = four([0, 0, 0]);
  return {
    ...quad([1, 0, 0, 1]),
    normals: four([0, 0, 1]),
    shapes: [
      { name: 'pitch', moves: idle, normalDeltas: four([0.6, 0, -0.2]), tangentDeltas: four([-0.2, 0, -0.6]) },
      { name: 'lean', moves: idle, normalDeltas: four([0, 0.8, -0.4]) },
    ],
    ...(rig && {
      skin: { joints: [{ name: 'root', at: [0, 0, 0] }], blend: 0, clips: [
        { name: 'turn', loop: false, duration: 2, keys: [
          { joint: 'root', time: 0, angles: [0, 0, 0] }, { joint: 'root', time: 1, angles: [0, 0, 90] },
          { joint: 'root', time: 2, angles: [0, 0, 90] },
        ] },
      ] },
      shapeClips: [{ name: 'turn', tracks: [{ shape: 'pitch', easing: 'linear',
        keys: [{ time: 0, amount: 0 }, { time: 1, amount: 1 }] }] }],
    }),
  };
}

function changeModel(asset, change) {
  const length = asset.readUInt32LE(12);
  const doc = JSON.parse(asset.subarray(20, 20 + length));
  change(doc, doc.meshes[0].primitives[0]);
  const text = JSON.stringify(doc);
  const json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  const bytes = Buffer.concat([asset.subarray(0, 20), json, asset.subarray(20 + length)]);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(json.length, 12);
  return bytes;
}

const unit = vector => vector.map(x => x / Math.hypot(...vector));

test('normal and tangent morphs survive a missing POSITION, a mirrored scale, an edit and a second GLB', async () => {
  const asset = changeModel(encoded([tiltedPanel(false)]), (doc, primitive) => {
    for (const target of primitive.targets) delete target.POSITION;
    doc.nodes[0].scale = [-2, 3, 1];
  });
  const panel = imported(asset, 'model.shaped("pitch", 0.5)')[0];
  nearVector(panel.normals[0][0], unit([-0.15, 0, 0.9]));
  nearVector(panel.tangents[0][0], [...unit([-1.8, 0, -0.3]), -1]);
  const moved = 'model.scale(0.5, 1, 1).rotate(0deg, 0deg, 90deg)';
  const again = encoded(imported(asset, moved));
  for (const bytes of [asset, again]) {
    const { issues } = await validator.validateBytes(bytes);
    assert.deepEqual([issues.numErrors, issues.numWarnings], [0, 0], JSON.stringify(issues.messages));
  }
  for (const mesh of [imported(asset, moved + '.shaped("pitch", 0.5)'), imported(again, 'model.shaped("pitch", 0.5)')]) {
    nearVector(mesh[0].normals[0][0], unit([0, -0.3, 0.9]));
    nearVector(mesh[0].tangents[0][0], [...unit([0, -0.9, -0.3]), -1]);
  }
  const unwrapped = imported(asset, 'model.unwrap()');
  assert.equal(unwrapped[0].shapes[0].tangentDeltas, undefined);
  assert.ok(unwrapped[0].shapes[0].normalDeltas);
  const smoothed = imported(asset, 'model.smooth()');
  assert.equal(smoothed[0].shapes[0].normalDeltas, undefined);
  assert.equal(smoothed[0].shapes[0].tangentDeltas, undefined);
});

test('two normal offsets add before normalization in a held shape, animated pose and model edit', () => {
  const asset = encoded([tiltedPanel(false)]);
  const wanted = unit([0.3, 0.6, 0.6]);
  const left = 'model.shaped("pitch", 0.5).shaped("lean", 0.75)';
  const right = 'model.shaped("lean", 0.75).shaped("pitch", 0.5)';
  const saved = encoded(imported(asset, 'model.shaped("pitch", 0.5)'));
  for (const mesh of [imported(asset, left), imported(asset, right), imported(saved, 'model.shaped("lean", 0.75)')]) {
    nearVector(mesh[0].normals[0][0], wanted);
  }
  const live = imported(asset, `scene3d([object3d("face", model, point3(0m, 0m, 0m))
    .shaping("pitch", [shapeKey(0s, 0), shapeKey(1s, 1)])
    .shaping("lean", [shapeKey(0s, 0), shapeKey(1s, 1.5)])],
    orthographic(point3(0m, 0m, 3m), point3(0m, 0m, 0m), 2.4m))`);
  nearVector(core.sampleScene(live, core.decimal(0.5)).objects[0].mesh[0].normals[0][0], wanted);
});

test('a rig rotates the morphed surface frame, keeps its hand and lights it consistently after GLB export', async () => {
  const first = encoded([tiltedPanel(true)]);
  const next = encoded(imported(first));
  for (const bytes of [first, next]) {
    const { issues } = await validator.validateBytes(bytes);
    assert.deepEqual([issues.numErrors, issues.numWarnings], [0, 0], JSON.stringify(issues.messages));
    const model = imported(bytes, `scene3d([object3d("panel", model, point3(0m, 0m, 0m)).playing("turn")],
      orthographic(point3(0m, 0m, 3m), point3(0m, 0m, 0m), 2.4m))`);
    for (const i of [0, 8, 4, 2, 5, 17, 3, 7]) {
      const at = i / 10;
      const t = Math.min(1, at), angle = t * Math.PI / 2;
      const posed = core.sampleScene(model, core.decimal(at)).objects[0].mesh;
      const [s, c] = unit([0.6 * t, 1 - 0.2 * t]);
      nearVector(posed[0].normals[0][0], [s * Math.cos(angle), s * Math.sin(angle), c]);
      nearVector(posed[0].tangents[0][0], [c * Math.cos(angle), c * Math.sin(angle), -s, 1]);
    }
    const at = core.sampleScene(model, core.decimal(1)).objects[0].mesh;
    const bright = scene(at, [0, 0.96, 0.28]), dark = scene(at, [0, 0, 1]);
    for (const tracing of [undefined, { samples: 2, bounces: 1, seed: 3, clamp: 0 }]) {
      assert.ok(center(bright, tracing) > center(dark, tracing) + 125);
    }
  }
});

test('a held normal edit preserves the space of remaining tangent offsets on reimport', async () => {
  const row = v => [Array(4).fill(v)];
  const still = row([0, 0, 0]);
  const model = encoded([{
    ...quad([1, 0, 0, 1]), normals: row([0, 0, 1]),
    shapes: [
      { name: 'tilt', moves: still, normalDeltas: row([0.8, 0, -0.4]) },
      { name: 'turn', moves: still, tangentDeltas: row([-1, 1, 0]) },
    ],
  }]);
  const held = 'model.shaped("tilt", 1)';
  const again = encoded(imported(model, held));
  const { issues } = await validator.validateBytes(again);
  assert.deepEqual([issues.numErrors, issues.numWarnings], [0, 0], JSON.stringify(issues.messages));
  const mirrored = changeModel(again, doc => { doc.nodes[0].scale = [-2, 3, 1]; });
  for (const w of [0, 0.5, 1]) {
    const turn = '.shaped("turn", ' + w + ')';
    const direct = imported(model, held + turn);
    const reopened = imported(again, 'model' + turn);
    nearVector(reopened[0].tangents[0][0], [...unit([1 - w, w, 0]), 1]);
    nearVector(imported(mirrored, 'model' + turn)[0].tangents[0][0], [...unit([-2 * (1 - w), 3 * w, 0]), -1]);
    assert.equal(center(scene(reopened)), center(scene(direct)));
  }
  const invalid = encoded([{ ...quad([0, 0, 1, 1]), shapes: [{ name: 'turn', moves: still }] }]);
  assert.throws(() => imported(invalid), { code: 'RG443', message: /tangent/ });
});

test('invalid basis morphs fail at the import and take boundaries', () => {
  const asset = encoded([tiltedPanel(false)]);
  for (const mutate of [
    (doc, primitive) => { delete primitive.attributes.TANGENT; },
    (doc, primitive) => { delete primitive.attributes.NORMAL; },
    (doc, primitive) => { doc.accessors[primitive.targets[0].NORMAL].count--; },
    (doc, primitive) => { primitive.targets[0] = {}; },
    (doc, primitive) => { primitive.targets[0].TANGENT = primitive.attributes.TANGENT; },
  ]) assert.throws(() => imported(changeModel(asset, mutate)), { code: 'RG443', message: /morph target/ });

  const { normalMap, normalScale, ...part } = tiltedPanel(false);
  const frame = [scene([]).view, '#000000', [['panel', 0, 0, 0, 0, 0, 1, [['pitch', 1]]]]];
  const take = {
    format: 'riffglass.stage-take/1', tickRate: 24, startTick: 0, endTick: 1,
    version: 'a'.repeat(64), game: 'Test', binding: { name: 'panel', id: 'a' },
    scene: { assets: [[part]] }, samples: [frame, frame], schemas: [], events: [],
  };
  validateTake(take, 'Panel.take');
  for (const [deltas, base] of [['normalDeltas', 'normals'], ['tangentDeltas', 'tangents']]) {
    for (const bad of [null, [], [[1]], [Array(4).fill([1e50, 0, 0])], [Array(4).fill([0, 1, 0, 0])]]) {
      const damaged = structuredClone(take);
      damaged.scene.assets[0][0].shapes[0][deltas] = bad;
      assert.throws(() => validateTake(damaged, 'Bad.take'), { code: 'RG305', message: /stage mesh/ });
    }
    const damaged = structuredClone(take);
    delete damaged.scene.assets[0][0][base];
    assert.throws(() => validateTake(damaged, 'Bad.take'), { code: 'RG305', message: /stage mesh/ });
  }
});

test('withShape carries both imported directions into a new target and keeps the base hand', () => {
  const bytes = encoded([tiltedPanel(false)]);
  const edited = imported(bytes, 'model.withShape("satin", model.shaped("pitch", 1))');
  const again = imported(encoded(edited), 'model.shaped("satin", 0.5)')[0];
  nearVector(again.normals[0][0], unit([0.3, 0, 0.9]));
  nearVector(again.tangents[0][0], [...unit([0.9, 0, -0.3]), 1]);
  const colliding = changeModel(encoded(edited), doc => {
    doc.meshes[0].extras.targetNames = ['Lean', 'lean-3', 'Lean'];
  });
  assert.deepEqual(imported(colliding)[0].shapes.map(s => s.name), ['lean', 'lean-3', 'lean-4']);
});

test('generated tangents split a shared edge across mirrored normal UVs', async () => {
  const mesh = quad();
  delete mesh.tangents;
  const [a, b, c, d] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0]];
  const [u, v, w] = [[0, 1], [1, 1], [0, 0]];
  mesh.polygons = [[a, b, c], [a, c, d]];
  mesh.uvs = [[u, v, w], [u, w, v]];
  const bytes = encoded([mesh]);
  const result = await validator.validateBytes(bytes);
  assert.deepEqual([result.issues.numErrors, result.issues.numWarnings], [0, 0]);
  for (const [i, face] of imported(bytes)[0].tangents.entries()) {
    const side = i === 0 ? 1 : -1;
    for (const t of face) nearVector(t, [side, 0, 0, side]);
  }
});
