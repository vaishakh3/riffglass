import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { createGamePictureKey } from '../src/authored-player.mjs';
import { createFields } from '../src/fields.mjs';
import { graphics } from '../src/artifacts.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { createMorphTargets } from '../src/morph-stream.mjs';
import { voice } from './fixtures/expressions.mjs';
import { createStageRenderer } from '../src/stage-gl.mjs';
import { createGPUStage } from '../src/stage-gpu.mjs';
import { stageWGSL } from '../src/stage-wgsl.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { lensGeometry } from '../src/lens-depth.mjs';
import { skinPoint } from '../src/skeleton.mjs';

const arm = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8').replace(/^export .*$/gm, '');
const source = arm + `
const polished = sleeve.smooth(44deg).material(0.36, 0.24).clearcoat(0.5)
    .skinned(armBones, 0.6m).withClip("wave", wave)
const eye = perspective(point3(1.5m, 1.9m, 5m), point3(0m, 0.9m, 0m), 35deg)
const floor = object3d("floor", box(6m, 0.15m, 5m).paint("#c0a87d"), point3(0m, -0.09m, 0m))
const set = scene3d([
    object3d("a", polished, point3(-1m, 0m, 0m), roll = 12deg).playing("wave"),
    object3d("b", polished, point3(0m, 0m, 0m), yaw = 45deg).playing("wave", 320ms),
    object3d("c", polished, point3(1m, 0m, 0m), pitch = 18deg).playing("wave"),
    floor
], eye, "#231d29").lit(point3(2m, 3m, 1m), sunStrength = 2.8).withShadows()
    .withSpot(point3(-2m, 3m, 1m), point3(0m, 1m, 0m), "#ffc9aa", 10, 7m, shadows = 0.75)
    .graded(0.85, "aces")
const shell = merge([
    sphere(0.57m, 26).smooth().paint("#33b3bc").material(0.09, 0.43),
    box(1.45m, 1.05m, 0.04m).at(0m, 0.13m, 0.63m).paint("#e58932").opacity(0.41),
    box(0.5m, 1.15m, 0.05m).at(0.48m, -0.1m, 0.78m).paint("#743889").opacity(0.64).doubleSided()
])
const compact = scene3d([object3d("shell", shell, point3(0m, 0.7m, 0m)), floor], eye, "#274872")
    .lit(point3(2m, 3m, 1m), sunStrength = 2.8).withShadows()
    .withSpot(point3(-2m, 3m, 1m), point3(0m, 1m, 0m), "#ffc9aa", 10, 7m, shadows = 0.75)
const face = ${voice.replace('.withShapeClip', '.morphNormals().withShapeClip')}
const fin = box(0.7m, 0.6m, 0.12m).paint("#6dced4").material(0.25, 0.45)
const flexible = fin.withShape("fold", fin.rotate(20deg, 76deg, 14deg)).morphNormals()
const cast = scene3d([
    object3d("one", face, point3(-1m, 0m, 0m), roll = -8deg).playing("call"),
    object3d("two", face, point3(0m, 0m, 0m)).playing("call", 380ms),
    object3d("fin", flexible, point3(-0.6m, 0.8m, 0.3m)).shaping("fold", [shapeKey(0s, -0.3), shapeKey(1s, 1.15)]),
    object3d("arm", polished, point3(1m, 0m, 0m), pitch = 18deg).playing("wave"),
    floor
], eye, "#231d29").lit(point3(2m, 3m, 1m), sunStrength = 2.8).withShadows()
    .withSpot(point3(-2m, 3m, 1m), point3(0m, 1m, 0m), "#ffc9aa", 10, 7m, shadows = 0.75)
    .graded(0.85, "aces")
const reflecting = scene3d([
    object3d("mirror", Arm.mirroring(), point3(0m, 0m, 0m), pitch = 13deg).playing("wave")
], eye)
const depth = scene3d([
    object3d("rib", polished.doubleSided(), point3(-0.6m, 0.01m, 0m), yaw = 17deg, roll = -19deg).playing("wave"),
    object3d("panel", box(0.32m, 1.2m, 0.05m), point3(0.1m, 1m, 0.2m), pitch = 41deg, roll = 17deg),
    floor
], eye, "#231d29").lit(point3(2m, 3m, 1m))
const edge = scene3d([object3d("arm", Arm, point3(1.45m, 0m, 0m)).playing("wave")],
    orthographic(point3(0m, 1m, 5m), point3(0m, 1m, 0m), 2m)).lit(point3(3m, 4m, 5m))
`;
function study() {
  const { declarations } = compile('test.rg', () => source);
  const evaluator = core.createEvaluator([...declarations]);
  return (time, id = 'set') => core.sampleScene(evaluator.evaluate('test.rg#' + id), core.decimal(time));
}

// Reconstruct the exact corner stream including the sign of zero, float32
// normals and every material field, independently of raster precision.
function corners({ vertices, indices, stride }) {
  const words = new Uint32Array(vertices.buffer, vertices.byteOffset, vertices.length);
  const result = new Uint32Array(indices.length * stride);
  for (let i = 0; i < indices.length; i++) {
    const start = indices[i] * stride;
    assert.ok(start + stride <= words.length);
    result.set(words.subarray(start, start + stride), i * stride);
  }
  return Buffer.from(result.buffer);
}

function offsetScene() {
  const scene = study()(0, 'compact');
  // An odd index count exercises both mapped-buffer padding and the
  // firstIndex offsets of subsequent opaque and transparent passes.
  const mesh = scene.objects[0].mesh;
  mesh.unshift({
    kind: 'solid', size: [0.8, 0.8, 0.01], color: '#a32c41', center: [0, 0, 0],
    polygons: [[[-0.4, 0, 0], [0.4, 0, 0], [0, 0.8, 0]]], material: mesh[0].material,
  });
  return scene;
}

test('index compaction preserves every attribute bit, triangle order and draw range', () => {
  for (const { mesh } of offsetScene().objects) {
    const packed = graphics.drawBuffers(mesh, false);
    const original = graphics.stageGeometry(mesh);
    assert.ok(packed.indices instanceof Uint16Array);
    assert.equal(packed.stride, original.stride);
    assert.equal(packed.solid, original.solid);
    assert.equal(packed.shadowSolid, original.shadowSolid);
    assert.deepEqual(packed.ranges, original.ranges);
    assert.ok(corners(packed).equals(corners(original)));
  }
});

test('narrow indices reserve WebGL primitive restart and leave simulation storage uint32', () => {
  const mesh = study()(0).objects.at(-1).mesh;
  const ordinary = graphics.drawBuffers(mesh, false);
  const simulated = graphics.drawBuffers(mesh, false, true);
  assert.ok(ordinary.indices instanceof Uint16Array);
  assert.ok(simulated.indices instanceof Uint32Array);
  assert.deepEqual(ordinary.vertices, simulated.vertices);
  assert.deepEqual(Uint32Array.from(ordinary.indices), simulated.indices);
  // The same count of index elements can address incompatible vertex ranges.
  for (const [count, expected] of [[65535, Uint16Array], [65536, Uint32Array], [65537, Uint32Array]]) {
    const stride = 6, vertices = new Float32Array(count * stride);
    const indices = Uint32Array.of(2, 1, count - 1);
    const buffer = graphics.drawBuffers({ skinBuffers: { stride, vertices, indices } }, true);
    assert.ok(buffer.indices instanceof expected);
    assert.deepEqual(Uint32Array.from(buffer.indices), indices);
    assert.equal(buffer.vertices, vertices);
  }
});

test('posed bounds follow a reaching limb and shared clips use only changed joint rows', () => {
  const get = study(), pack = graphics.stageSkins();
  const before = get(0, 'edge'), after = get(1, 'edge');
  const inside = graphics.frustum(before.view, 1);
  assert.ok(!inside(pack(before.objects).objects[0]));
  assert.ok(inside(pack(after.objects).objects[0]));
  const a = get(0.44), b = get(0.48);
  const { actors, poses, joints, objects } = pack(a.objects);
  assert.deepEqual([actors, poses, joints], [3, 2, 6]);
  assert.deepEqual(objects.map(o => o.jointBase), [1, 4, 1, undefined]);
  for (const [i, o] of objects.slice(0, 3).entries()) {
    const { center, half } = o.skinBox;
    for (const face of graphics.faces(a.objects[i].instance?.mesh?.[0] ?? a.objects[i].mesh[0])) {
      for (const point of face.points) for (let k = 0; k < 3; k++) assert.ok(Math.abs(point[k] - center[k]) <= half[k] + 1e-9);
    }
  }
  assert.equal(pack(a.objects).bytes, 0);
  const changed = pack(b.objects);
  assert.equal(changed.bytes, 5 * 48);
  assert.equal(changed.objects[0].mesh, objects[0].mesh);
  assert.equal(pack(get(0.48).objects).bytes, 0);
});

test('a reflecting skin retains its posed surface for the water lens and picture key', () => {
  const scene = study()(0.5, 'reflecting'), key = createGamePictureKey();
  const [mirror] = scene.objects;
  assert.ok(mirror.actor.mirror && !mirror.instance);
  const packed = graphics.stageSkins()(scene.objects);
  assert.equal(packed.joints, 0);
  assert.equal(packed.objects[0].mesh, mirror.mesh);
  const before = key(scene);
  mirror.turns.tilt = [0, 0, 0, 1];
  assert.notEqual(key(scene), before);
});

function inFocus(time) {
  const scene = study()(time, 'depth');
  return { ...scene, view: { ...scene.view, lens: { aperture: 0.25, samples: 5, focus: 4.58, blades: 5 } } };
}

test('lens probes see deformed triangles and each instance turn exactly once', () => {
  const scene = inFocus(0.64);
  const batch = { ...scene, objects: scene.objects.map((o, i) => ({
    mesh: o.actor ? i : o.instance?.mesh ?? o.mesh, actor: o.actor,
    spin: o.instance?.spin, position: o.position, yaw: o.yaw, scale: o.scale,
  })) };
  const result = lensGeometry(batch, graphics, skinPoint);
  for (const [i, object] of result.objects.entries()) {
    const corners = mesh => mesh.flatMap(part => graphics.faces(part).flatMap(face => face.points.flat()));
    const actual = corners(object.mesh);
    const expected = corners(scene.objects[i].mesh);
    assert.equal(actual.length, expected.length);
    assert.ok(actual.length > 0 && actual.every((value, j) => Math.abs(value - expected[j]) < 1e-9));
    assert.equal(object.mesh[0].doubleSided, scene.objects[i].mesh[0].doubleSided);
    assert.equal(object.spin, undefined);
  }
  const raw = { ...batch, view: { ...batch.view, lens: { ...batch.view.lens, raw: true } } };
  assert.equal(lensGeometry(raw, graphics, skinPoint), raw);
});

const chrome = process.env.RIFFGLASS_CHROME;
const flags = process.platform === 'linux' ? ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist'] : [];
const width = 194, height = 146;
function check(t, png, scene) {
  const reference = graphics.raster(width, height);
  graphics.draw(reference, scene);
  const delta = pictureDifference(decodeStill(png, width).pixels, reference.pixels);
  t.diagnostic(JSON.stringify(delta));
  assert.ok(delta.meanRGB < 1 && delta.shareOver8 < 0.02);
}

async function stagePage(t, backend) {
  const browser = await chromium.launch({ executablePath: chrome, args: flags });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html',
    body: `<!doctype html><canvas width="${width}" height="${height}"></canvas>` }));
  await page.goto('http://localhost/');
  if (backend === 'webgpu' && !await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()))) {
    assert.ok(!process.env.RIFFGLASS_WEBGPU_TEST, 'A WebGPU adapter is required.');
    return t.skip('No WebGPU on this host.');
  }
  const factory = backend === 'webgpu'
    ? `(${createGPUStage})(canvas, graphics, ${stageWGSL}, { readback: true, antialias: false })`
    : `(${createStageRenderer})(canvas, graphics, { preserveDrawingBuffer: true, antialias: false })`;
  await page.addScriptTag({ content: `{
    const canvas = document.querySelector("canvas");
    const createMorphTargets = ${createMorphTargets};
    const graphics = (${createGraphics})(undefined, undefined, undefined, (${createFields})());
    window.testGraphics = graphics;
    window.renderer = ${factory};
    window.photo = async (renderer, scene) => {
      let stats;
      if (renderer.capture) stats = await renderer.capture(scene);
      else {
        renderer.render(scene);
        stats = renderer.stats();
        const error = renderer.gl.getError();
        if (error !== renderer.gl.NO_ERROR) throw new Error('GL error ' + error);
      }
      return { stats, png: renderer.canvas.toDataURL().split(',')[1] };
    };
  }` });
  return page;
}

test('WebGL daylight matches layered lighting on plain, mapped and skinned paint', {
  skip: !chrome, timeout: 120000,
}, async t => {
  const page = await stagePage(t, 'webgl');
  const frame = study()(0.42, 'depth');
  const pose = frame.objects[0].actor.pose;
  const shots = await page.evaluate(async ({ light, view, background, geometry, transforms, stand }) => {
    const renderer = await window.renderer;
    const texture = { id: 'stripes', width: 2, height: 2, decoded: new Uint8Array([
      194, 232, 245, 255, 254, 90, 73, 255, 55, 32, 99, 255, 215, 253, 185, 255,
    ]) };
    const paint = (mesh, mapped, roughness) => mesh.map(part => ({
      ...part, material: { metallic: 0, roughness, emissive: '#340e48', emissiveStrength: 0.35 },
      ...(mapped && { texture, soft: true, filter: { linear: true, taps: 2 } }),
    }));
    const base = { position: [-0.5, 0, 0], yaw: -17, scale: 1 };
    const arm = { ...base, actor: { pose: { transforms, geometry: paint(geometry, true, 0.28) } } };
    const mapped = { ...base, position: [0.5, 0.7, 0], mesh: paint(stand.mesh, true, 0) };
    const bare = { ...base, position: [0.9, 0.95, 0.22], mesh: paint(stand.mesh, false, 0.88) };
    const lamp = { at: [2, 2, 2], strength: 0, color: '#f3ffdb', reach: 5 };
    const photos = [];
    // A lamp of strength zero selects the layered shader with identical light.
    // Revisit the all-textured program after a mixed and an untextured draw.
    for (const [objects, sky, lens] of [
      [[arm, mapped], { ground: '#777ccd', tone: 'aces' }, view],
      [[arm, bare], { tone: 'neutral' }, view],
      [[bare], {}, { ...view, mode: 'orthographic', size: 2.5 }],
      [[arm, mapped], { ground: '#777ccd', tone: 'aces' }, view],
    ]) {
      const scene = { view: lens, background, objects, light: { ...light, ...sky } };
      const first = await window.photo(renderer, scene);
      scene.light.lamps = [lamp];
      const second = await window.photo(renderer, scene);
      photos.push([first, second]);
    }
    renderer.dispose();
    return photos;
  }, { view: frame.view, background: frame.background, light: frame.light,
    geometry: pose.geometry, transforms: pose.transforms, stand: frame.objects[1] });
  for (const [fast, layered] of shots) {
    assert.ok(fast.stats.triangles > 0);
    assert.equal(layered.stats.triangles, fast.stats.triangles);
    const image = shot => decodeStill(Buffer.from(shot.png, 'base64'), width).pixels;
    const delta = pictureDifference(image(fast), image(layered));
    assert.ok(delta.meanRGB < 0.02 && delta.shareOver8 === 0, JSON.stringify(delta));
  }
  assert.ok(shots[0][0].png === shots.at(-1)[0].png);
  assert.equal(new Set(shots.map(([first]) => first.png)).size, 3);
});

for (const backend of ['webgl', 'webgpu']) {
  test(backend + ' shares identical corners and respects 16-bit offsets in opaque and transparent shadow passes',
    { skip: !chrome, timeout: 120000 }, async t => {
      const page = await stagePage(t, backend);
      if (!page) return;
      const scene = offsetScene();
      const photos = await page.evaluate(async scene => {
        const renderer = await window.renderer;
        const graphics = window.testGraphics;
        const compact = graphics.drawBuffers;
        const observed = [];
        graphics.drawBuffers = (...args) => {
          const data = compact(...args);
          observed.push([data.indices.BYTES_PER_ELEMENT, data.indices.length]);
          return data;
        };
        const a = await window.photo(renderer, scene);
        graphics.drawBuffers = mesh => graphics.stageGeometry(mesh);
        const b = await window.photo(renderer, structuredClone(scene));
        renderer.dispose();
        return { a, b, observed };
      }, scene);
      const { a, b, observed } = photos;
      assert.ok(observed.some(([size, length]) => size === 2 && length % 2));
      assert.ok(a.stats.geometryBytes < b.stats.geometryBytes);
      assert.equal(a.stats.triangles, b.stats.triangles);
      assert.ok(a.stats.triangles > 500);
      // Metal can round interpolated fragments differently after changing
      // the index format. Check decoded channels and keep the exact attribute
      // proof above. Blank pixels, shifted edges and alpha changes must fail.
      const left = decodeStill(Buffer.from(a.png, 'base64'), width).pixels;
      const right = decodeStill(Buffer.from(b.png, 'base64'), width).pixels;
      const delta = pictureDifference(left, right);
      let peak = 0, changed = 0;
      for (let i = 0; i < left.length; i += 4) {
        const d = Math.max(...[0, 1, 2].map(c => Math.abs(left[i + c] - right[i + c])));
        if (d) changed++;
        peak = Math.max(peak, d);
        assert.equal(left[i + 3], right[i + 3], 'alpha at pixel ' + i / 4);
      }
      const report = JSON.stringify({ ...delta, peak, changed });
      t.diagnostic(report);
      assert.ok(peak <= 4 && delta.meanRGB <= 0.01 && changed <= width * height * 0.005, report);
      if (backend !== 'webgpu' || process.platform !== 'darwin') assert.equal(changed, 0, report);
      t.diagnostic(`${a.stats.geometryBytes} vs ${b.stats.geometryBytes} bytes`);
    });

  test(backend + ' shares target buffers, applies weights before joints and refreshes both shadows', { skip: !chrome, timeout: 120000 }, async t => {
    const page = await stagePage(t, backend);
    if (!page) return;
    const get = study(), meshes = [];
    const frames = [0.02, 0.54, 0.54, 0.97, 0.02].map(time => get(time, 'cast'));
    // Drop all skeletons while keeping the same target, then restore
    // the ensemble. Both the forward and shadow programs must follow.
    for (const i of [0, 1, 1]) {
      const frame = frames[i];
      frames.push({ ...frame, objects: [frame.objects[2], frame.objects[4]] });
    }
    frames.push(frames[0]);
    const scenes = frames.map(({ objects, ...scene }) => ({ ...scene, objects: objects.map(object => {
      const { morph, actor, position, yaw, scale, instance } = object;
      const mesh = actor?.drawPose.geometry ?? morph?.rest ?? object.mesh;
      if (!meshes.includes(mesh)) meshes.push(mesh);
      return { index: meshes.indexOf(mesh), position, yaw, scale, spin: instance?.spin,
        amounts: morph?.amounts, transforms: actor?.drawPose.transforms };
    }) }));
    assert.equal(meshes.length, 4);

    // Reproduce the same shot with the final weight in lane four or
    // eight. The jaw moves before skinning and the fin turns its normal.
    // Both lighting and shadows must match the ungrouped target table.
    const remap = new Map();
    const trial = scenes[1];
    scenes.push({ ...trial, objects: trial.objects.map(object => {
      if (!object.amounts) return object;
      const { index, amounts } = object;
      const count = object.transforms ? 8 : 4;
      const last = meshes[index][0].shapes.at(-1).name;
      if (!remap.has(index)) {
        remap.set(index, meshes.length);
        meshes.push(meshes[index].map(part => ({ ...part, shapes: Array.from({ length: count }, (_, i) =>
          i < part.shapes.length ? part.shapes[i] : { ...part.shapes.at(-1), name: 'copy-' + i }) })));
      }
      return { ...object, index: remap.get(index),
        amounts: amounts.map(([id, weight]) => [id === last ? 'copy-' + (count - 1) : id, weight]) };
    }) });
    // Move from a heterogeneous pass to one or two four-wide weight
    // groups, then back to mixed layouts. The last lane drives the
    // same deformation. A cached program cannot carry dimensions over.
    const fin = trial.objects[2], four = scenes.at(-1).objects[2];
    const index = meshes.length;
    meshes.push(meshes[fin.index].map(part => ({ ...part, shapes: Array.from({ length: 8 }, (_, i) =>
      ({ ...part.shapes[0], name: 'copy-' + i })) })));
    const eight = { ...four, index, amounts: [['copy-7', fin.amounts[0][1]]] };
    const other = { ...four, position: [0.68, 0.83, 0.28] };
    for (const objects of [[fin], [four], [eight], [other, four], [other, eight], [other, fin], [fin]]) {
      scenes.push({ ...trial, objects });
    }
    scenes.push({ ...trial });
    const results = await page.evaluate(async ({ scenes, meshes }) => {
      const renderer = await window.renderer, results = [];
      for (const scene of scenes) {
        scene.objects = scene.objects.map(({ index, amounts, transforms, ...object }) => {
          const mesh = meshes[index], pose = transforms && { geometry: mesh, transforms };
          return { ...object, ...(amounts && { morph: { rest: mesh, amounts } }),
            ...(pose && { actor: { drawPose: pose, pose: amounts ? undefined : pose } }),
            get mesh() {
              if (amounts || transforms) throw new Error('CPU deformation requested.');
              return mesh;
            } };
        });
        results.push(await window.photo(renderer, scene));
      }
      renderer.dispose();
      return results;
    }, { scenes, meshes });
    const [a, b, c] = results.map(result => result.stats);
    t.diagnostic(JSON.stringify(a));
    assert.deepEqual([a.morphActors, a.morphPoses, a.morphMeshes, a.morphTargets], [3, 3, 2, 3]);
    assert.equal(a.morphBytes, 72 * 48);
    assert.equal(a.draws ?? a.calls - a.shadowCalls, 4);
    assert.equal(b.geometryBytes + b.morphBytes, 0);
    assert.ok(b.jointBytes > 0 && b.jointBytes <= 48 * (b.joints + 3));
    assert.equal(b.shadowPasses ?? b.shadowMaps, 2);
    assert.equal(c.geometryBytes + c.jointBytes, 0);
    assert.equal(c.reusedShadowMaps, 2);
    assert.equal(results[1].png, results[2].png);
    assert.equal(results[0].png, results[4].png);
    assert.notEqual(results[0].png, results[3].png);
    assert.equal(a.joints, 9);
    const [start, changed, same] = results.slice(5).map(result => result.stats);
    assert.equal(start.joints, 0);
    assert.equal(start.morphPoses, 1);
    assert.equal(changed.jointBytes, 48);
    assert.equal(changed.morphBytes + changed.geometryBytes + same.jointBytes, 0);
    assert.equal(same.reusedShadowMaps, 2);
    assert.notEqual(results[5].png, results[6].png);
    assert.equal(results[6].png, results[7].png);
    assert.equal(results[0].png, results[8].png);
    assert.equal(results[9].stats.morphTargets, 12);
    assert.equal(results[9].stats.morphBytes, 24 * (4 + 2) * 48);
    assert.equal(results[9].png, results[1].png);
    assert.deepEqual(results.slice(10, 17).map(({ stats }) => stats.morphTargets), [1, 4, 8, 4, 12, 5, 1]);
    for (const i of [11, 12, 16]) assert.equal(results[i].png, results[10].png);
    for (const i of [14, 15]) assert.equal(results[i].png, results[13].png);
    assert.notEqual(results[10].png, results[13].png);
    assert.equal(results[17].png, results[1].png);
    for (const i of [0, 1, 3, 5, 6]) check(t, Buffer.from(results[i].png, 'base64'), frames[i]);
  });

  test(backend + ' skins simultaneous actions in one instanced draw and keeps both shadow passes current', { skip: !chrome, timeout: 120000 }, async t => {
    const page = await stagePage(t, backend);
    if (!page) return;
    const get = study();
    const frames = [0.09, 0.67, 0.67, 1.01, 0.09].map(time => get(time));
    const meshes = [], scenes = frames.map(({ objects, ...scene }) => {
      const poses = [], transforms = [];
      const packed = objects.map(o => {
        const pose = o.actor?.pose;
        const mesh = pose?.geometry ?? o.mesh;
        if (!meshes.includes(mesh)) meshes.push(mesh);
        if (pose && !poses.includes(pose)) { poses.push(pose); transforms.push(pose.transforms); }
        return { index: meshes.indexOf(mesh), position: o.position, yaw: o.yaw, scale: o.scale,
          spin: o.instance?.spin, pose: poses.indexOf(pose) };
      });
      return { scene, packed, transforms };
    });
    assert.equal(meshes.length, 2);
    const results = await page.evaluate(async ({ meshes, scenes }) => {
      const renderer = await window.renderer, output = [];
      // Exercise the fourth joint and the 256-matrix row boundary. Split
      // each weight two or four ways without changing the expected motion.
      const wide = structuredClone(meshes[0]);
      for (const part of wide) part.bind = part.bind.map(face => face.map(links => {
        const count = 4 / links.length;
        return links.flatMap(([j, w]) => Array.from({ length: count }, (_, i) => [4 * j + i, w / count]));
      }));
      const more = structuredClone(scenes.slice(0, 2));
      for (const { scene, packed, transforms } of [...scenes, ...more]) {
        const poses = [], padded = output.length >= scenes.length;
        if (padded) {
          while (transforms[0].length < 254) transforms[0].push(transforms[0][0]);
          transforms[1] = transforms[1].flatMap(joint => Array(4).fill(joint));
        }
        scene.objects = packed.map(({ index, pose, ...object }) => {
          if (pose < 0) return { ...object, mesh: meshes[index] };
          poses[pose] ??= { geometry: padded && pose === 1 ? wide : meshes[index], transforms: transforms[pose] };
          return { ...object, actor: { pose: poses[pose] }, get mesh() { throw new Error('Skinned vertices on the CPU'); } };
        });
        output.push(await window.photo(renderer, scene));
      }
      renderer.dispose();
      return output;
    }, { scenes, meshes });
    const { stats } = results[0];
    t.diagnostic(JSON.stringify(stats));
    assert.deepEqual([stats.actors, stats.jointPoses, stats.joints, stats.jointBytes], [3, 2, 6, 288]);
    assert.equal(stats.draws ?? stats.calls - stats.shadowCalls, 2);
    assert.equal(stats.shadowDraws ?? stats.shadowCalls, 4);
    assert.equal(stats.shadowPasses ?? stats.shadowMaps, 2);
    assert.equal(results[1].stats.geometryBytes, 0);
    assert.equal(results[1].stats.jointBytes, 5 * 48);
    assert.equal(results[1].stats.shadowPasses ?? results[1].stats.shadowMaps, 2);
    assert.equal(results[2].stats.jointBytes + results[2].stats.geometryBytes, 0);
    assert.equal(results[2].stats.reusedShadowMaps, 2);
    assert.equal(results[1].png, results[2].png);
    assert.equal(results[0].png, results[4].png);
    assert.notEqual(results[0].png, results[1].png);
    assert.equal(results[5].stats.joints, 266);
    assert.equal(results[5].stats.jointBytes, 266 * 48);
    assert.equal(results[6].stats.geometryBytes, 0);
    for (const i of [0, 1, 3, 5, 6]) check(t, Buffer.from(results[i].png, 'base64'), frames[i % 5]);
  });

  test(backend + ' film batches send each rig once, with joint poses instead of bent geometry', { skip: !chrome, timeout: 120000 }, async t => {
    const renderer = await openOfflineBrowser(width, height, chrome, { renderer: backend, antialias: false }).catch(error => {
      if (backend !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST || !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
      t.skip('No WebGPU on this host.');
    });
    if (!renderer) return;
    t.after(() => renderer.close());
    const get = study(), times = [0.21, 0.64, 1.35, 0.21];
    const shots = times.map(time => get(time));
    for (const scene of shots) for (const actor of scene.objects.filter(o => o.actor)) {
      const fail = () => { throw new Error('Accessed baked actor vertices on the host'); };
      if (actor.instance) Object.defineProperty(actor.instance, 'mesh', { get: fail });
      Object.defineProperty(actor, 'mesh', { get: fail });
    }
    const pictures = await renderer.render(shots);
    assert.deepEqual(pictures[0], pictures[3]);
    for (let i = 0; i < 3; i++) check(t, pictures[i], get(times[i]));
    const posed = inFocus(0.64);
    const fail = () => { throw new Error('Host baked a pose to resolve the aperture'); };
    Object.defineProperty(posed.objects[0], 'mesh', { get: fail });
    Object.defineProperty(posed.objects[0].instance, 'mesh', { get: fail });
    const [focused] = await renderer.render([posed]);
    check(t, focused, inFocus(0.64));
  });
}

test('indexed motion tracks preserve interleaved keys, exact hits, seeks and joint order', async () => {
  const { sampleMotion } = await import('../src/skeleton.mjs');
  const keys = [];
  for (let i = 0; i < 128; i++) {
    const a = { joint: 'a', time: i / 64, angles: [i / 7, 40 * Math.cos(i), -3 * i] };
    keys.push(a);
    if (i % 3 === 0) keys.push({ joint: 'b', time: i / 60, angles: [-i / 9, 0.25, i * 2] });
  }
  const clip = { duration: 3, keys, loop: false };
  const joints = ['b', 'c', 'a'].map(name => ({ name }));
  function scan({ name }, time) {
    const track = keys.filter(key => key.joint === name);
    if (!track.length) return [0, 0, 0];
    if (time <= track[0].time) return track[0].angles;
    const high = track.findIndex(key => time <= key.time);
    if (high < 0) return track.at(-1).angles;
    const low = track[high - 1];
    const f = (time - low.time) / (track[high].time - low.time);
    return low.angles.map((v, n) => v + (track[high].angles[n] - v) * f);
  }
  for (const order of [joints, joints.toReversed()]) {
    for (let k = 0; k < 512; k++) {
      const time = ((k * 97) % 512) / 128 - 0.5;
      assert.deepEqual(sampleMotion(order, clip, time), order.map(j => scan(j, time)));
    }
  }
});

test('native joint rows retain full precision through seeks, fades and cache eviction', async () => {
  const { createMotionSampler, jointTransforms, rowTransforms, sampleMotion } = await import('../src/skeleton.mjs');
  const sample = createMotionSampler();
  const joints = [{ name: 'root', at: [0.02, -0.5, 0.3] },
    { name: 'hinge', parent: 'root', at: [0.7, 0.1, -0.5] },
    { name: 'tip', parent: 'hinge', at: [0.2, 0.03, 0.7] }];
  const clip = { name: 'open', duration: 2, loop: true, keys: [
    { joint: 'root', time: 0, angles: [0.3, -20, 0] },
    { joint: 'hinge', time: 0, angles: [0, 0, 0] },
    { joint: 'hinge', time: 0.7, angles: [-100, 0, 90] },
    { joint: 'root', time: 2, angles: [90, 180, 0] },
  ] };
  const other = { ...clip, loop: false, keys: clip.keys.map(k => ({ ...k, angles: k.angles.map(v => -v) })) };
  const first = sample(joints, clip, 0.25), copy = first.slice();
  assert.equal(first, sample(joints, clip, -1.75));
  assert.equal(first, sample(joints, clip, 2.25));
  assert.notEqual(first, sample(joints, clip, 0.25 + 1e-13));
  assert.notDeepEqual(first, sample(joints, other, 0.25));
  assert.notDeepEqual(first, sample(joints.map(j => ({ ...j, at: [0, 0, 0] })), clip, 0.25));
  assert.equal(sample(joints, other, 4), sample(joints, other, 2));
  for (const blend of [undefined, ...[0, 0.1, 0.7, 1].map(amount => ({ clip: other, seconds: 0.49, amount }))]) {
    for (const t of [-3.5, 1.7, 0.4, 0.7, 0, 2, 0.25]) {
      const rows = sample(joints, clip, t, blend);
      assert.ok(rows instanceof Float64Array);
      assert.deepEqual(rowTransforms(rows), jointTransforms(joints, sampleMotion(joints, clip, t), blend));
    }
  }
  for (let i = 0; i < 512; i++) sample(joints, other, i / 512);
  assert.notEqual(sample(joints, clip, 0.25), first);
  assert.deepEqual(first, copy);
  assert.deepEqual(sample(joints, clip, 0.25), copy);

  const large = Array.from({ length: 64 }, (_, i) => ({ name: 'j' + i, at: [i, 0, 0] }));
  const held = sample(large, clip, 0);
  const capacity = Math.floor(512 * 1024 / held.byteLength);
  for (let i = 1; i < capacity; i++) sample(large, clip, i / 128);
  assert.equal(held, sample(large, clip, 0));
  sample(large, clip, capacity / 128);
  assert.notEqual(held, sample(large, clip, 0));
});

test('one joint sample can drive different rest boxes without sharing visibility', () => {
  const rows = new Float64Array([1, 0, 0, 2, 0, 1, 0, 0, 0, 0, 1, 0]);
  const actor = radius => ({ actor: { pose: {
    rows, get transforms() { throw new Error('Unpacked a live matrix'); },
    drawMesh: { skinBuffers: { boxes: [[-radius, -radius, -radius, radius, radius, radius]] } },
  } } });
  const small = actor(1), large = actor(10);
  const stage = graphics.stageSkins();
  for (const list of [[small, large], [large, small]]) {
    const { objects } = stage(list);
    for (let i = 0; i < list.length; i++) {
      const r = list[i] === small ? 1 : 10;
      assert.deepEqual(objects[i].skinBox.half, [r, r, r]);
      assert.deepEqual(objects[i].skinBox.center, [2, 0, 0]);
    }
  }
  rows[0] = Number.MAX_VALUE;
  assert.throws(() => stage([large]), /outside the renderer range/);
});

test('single material vertices retain float weights, independent UVs and joints at both byte boundaries', () => {
  for (const extras of [0, 2, 6, 10, 14]) {
    const stride = 23 + extras;
    const vertices = Float32Array.from({ length: stride * 3 }, (_, i) => (i + 1) / (stride * 3));
    for (let i = 0; i < 3; i++) {
      const end = (i + 1) * stride;
      vertices.copyWithin(i * stride + 6, 6, 15);
      vertices.set([0, 255, 64, 128, 0.37, 0.31, 0.19, 0.13], end - 8);
    }
    const data = { vertices, stride, skinned: true };
    const compact = graphics.compactSkin(data);
    assert.deepEqual(compact.paint.tint, vertices.slice(6, 9));
    assert.deepEqual(compact.paint.surface, vertices.slice(9, 12));
    assert.deepEqual(compact.paint.glow, vertices.slice(12, 15));
    const { vertices: packed, stride: width } = compact;
    assert.equal(width, stride - 12);
    for (let i = 0; i < 3; i++) {
      const at = i * width, src = i * stride;
      assert.deepEqual(packed.slice(at, at + 6), vertices.slice(src, src + 6));
      assert.deepEqual(packed.slice(at + 6, at + 6 + extras), vertices.slice(src + 15, src + 15 + extras));
      assert.deepEqual([...new Uint8Array(packed.buffer, (at + width - 5) * 4, 4)], [0, 255, 64, 128]);
      assert.deepEqual(packed.slice(at + width - 4, at + width), vertices.slice(src + stride - 4, src + stride));
    }
    vertices[stride + 10] = 1;
    assert.equal(graphics.compactSkin(data), data);
  }
});

test('palette update trims unchanged ends, preserves zero signs and rejects overflow inside the span', () => {
  const pack = graphics.stageSkins();
  const boxes = Array.from({ length: 5 }, () => [-1, -1, -1, 1, 1, 1]);
  const frame = values => pack([{ actor: { pose: { rows: Float64Array.from(values), boxes, geometry: [] } },
    position: [0, 0, 0], yaw: 0, scale: 1 }]);
  const values = Array(60).fill(0);
  for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) values[j * 12 + i * 5] = 1;
  const first = frame(values);
  assert.equal(first.bytes, 5 * 48);
  values[14] = 0.5;
  values[26] = -0;
  values[40] = -0.25;
  const changed = frame(values);
  assert.deepEqual([changed.first, changed.last, changed.bytes], [1, 4, 3 * 48]);
  assert.equal(changed.data[26], 0);
  assert.equal(frame(values).bytes, 0);
  values[14] = 0.25;
  values[26] = 1e72;
  values[40] = -0.5;
  assert.throws(() => frame(values), /outside the renderer range/);
});
