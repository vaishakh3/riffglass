import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { AnimationMixer, LoopOnce, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { createAudioMeter, describeAudioMeter, encodeGlb, graphics, linearColor, meshBuffers, mixWav } from '../src/artifacts.mjs';
import { framing } from '../src/framing.mjs';
import { prepareRender } from '../src/jobs.mjs';
import { composeModel } from '../src/model-plan.mjs';
import { core, loadProject } from '../src/project.mjs';
import { templateDirectory } from '../src/templates.mjs';

const root = fileURLToPath(new URL('../docs/examples/workshop/', import.meta.url));
const project = loadProject(root);
const plan = (p, name) => p.plan(p.target(name)).value;
const variant = source => loadProject(root, new Map(), { overlay: new Map([['main.rg', source]]) });
function model(module, call) {
  const p = variant(`use "lib/${module}.rg"
input Piece: Mesh = ${call}
export Piece to "piece.glb"`);
  return plan(p, 'Piece');
}
const part = (mesh, key) => mesh.filter(piece => piece.key === key);
const bounds = (mesh, key) => graphics.bounds(key ? part(mesh, key) : mesh);
const near = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) < tolerance, a + ' differs from ' + b);

// Count geometric edges in each component, independent of UV and normal seams.
// This allows several solids to meet without requiring them to form one manifold.
function closed(piece) {
  const edges = new Map();
  let volume6 = 0;
  for (const face of graphics.faces(piece)) {
    // Sum signed tetrahedra. A closed, inward-facing shell has negative volume.
    const [x, y, z] = face.points[0];
    for (let i = 2; i < face.points.length; i++) {
      const [a, b, c] = face.points[i - 1], [d, e, f] = face.points[i];
      volume6 += x * (b * f - c * e) + y * (c * d - a * f) + z * (a * e - b * d);
    }
    const corners = face.points.map(point => point.map(v => Math.round(v * 1e8)).join(','));
    for (const [i, a] of corners.entries()) {
      const b = corners[(i + 1) % corners.length];
      assert.notEqual(a, b, piece.key);
      const edge = a < b ? a + ':' + b : b + ':' + a;
      const count = edges.get(edge) ?? [0, 0];
      count[a < b ? 0 : 1]++;
      edges.set(edge, count);
    }
  }
  assert.ok(volume6 > 0, piece.key);
  for (const [edge, [forward, back]] of edges) {
    if (forward !== 1 || back !== 1) assert.fail(piece.key + ' open or nonmanifold at ' + edge);
  }
}

async function imported(mesh, name, expectedDraws, editable = false) {
  const bytes = encodeGlb(meshBuffers(mesh), name, undefined, { editable });
  const { issues, info } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings + issues.numInfos, 0, JSON.stringify(issues.messages));
  assert.equal(info.totalTriangleCount, core.triangleCount(mesh));
  const { scene, animations } = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const draws = [];
  scene.traverse(o => { if (o.isMesh) draws.push(o); });
  assert.equal(draws.length, expectedDraws);
  const key = o => o.material.userData.riffglassPart;
  assert.deepEqual(new Set(draws.map(key)), new Set(mesh.map(piece => piece.key)));
  for (const o of draws) {
    const { material } = o;
    const source = part(mesh, key(o)).find(p => (p.material?.roughness ?? 0.8) === material.roughness);
    assert.ok(source, material.name);
    near(material.metalness, source.material?.metallic ?? 0);
    near(material.clearcoat ?? 0, source.material?.clearcoat ?? 0);
    const rgb = linearColor(source.color);
    material.color.toArray().forEach((v, i) => near(v, rgb[i]));
  }
  return { draws, scene, animations, bytes: bytes.length };
}

test('Workshop GLBs preserve names, dimensions, finishes, triangle budgets and the working drawer', async t => {
  for (const [name, triangles, primitives] of [
    ['Lamp', 10500, 10], ['Cabinet', 5188, 25], ['Cup', 4192, 41], ['Book', 2740, 5], ['Pencil', 108, 5],
  ]) {
    const mesh = plan(project, name);
    assert.equal(core.triangleCount(mesh), triangles);
    near(bounds(mesh)[1][0], 0);
    for (const piece of mesh) {
      assert.ok(piece.key);
      closed(piece);
    }
    const { draws, scene, animations, bytes } = await imported(mesh, name, primitives);
    t.diagnostic(name + ' · ' + triangles + ' triangles · ' + primitives + ' GLB primitives · ' + bytes + ' bytes');
    if (name === 'Lamp') near(draws.find(o => o.material.name === 'diffuser').material.emissiveIntensity, 3);
    if (name !== 'Cabinet') continue;
    checkSlide(draws, scene, animations);
  }
});

function checkSlide(draws, scene, animations) {
  const [clip] = animations;
  assert.equal(clip.name, 'open');
  near(clip.duration, 0.6);
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1).play();
  action.clampWhenFinished = true;
  const vertex = o => o.getVertexPosition(o.geometry.index.getX(0), new Vector3());
  const rest = draws.map(vertex);
  for (const fraction of [0.25, 0.5, 0.75, 1]) {
    mixer.setTime(clip.duration * fraction);
    const moved = fraction ** 2 * (3 - 2 * fraction) * 0.236 * 2 / 3;
    for (const [index, o] of draws.entries()) {
      const delta = vertex(o).sub(rest[index]);
      near(delta.x, 0);
      near(delta.y, 0);
      near(delta.z, o.material.name.startsWith('drawer3/') ? moved : 0);
    }
  }
}

test('editable exports keep drawer groups and their animated parts together in Three.js', async () => {
  const mesh = plan(project, 'Cabinet');
  const { draws, scene, animations } = await imported(mesh, 'Cabinet', 25, true);
  const groups = new Map();
  for (const obj of draws) {
    const key = obj.userData.riffglassPart;
    assert.equal(key, obj.material.userData.riffglassPart);
    if (!key.includes('/')) continue;
    const prefix = key.split('/')[0];
    assert.equal(obj.parent.userData.riffglassNamespace, prefix);
    groups.set(prefix, (groups.get(prefix) ?? 0) + 1);
  }
  assert.deepEqual(Object.fromEntries(groups), { drawer1: 7, drawer2: 7, drawer3: 7 });
  checkSlide(draws, scene, animations);
});

test('default recipes compile as independent imports and share keys with lower detail', () => {
  for (const [module, recipe, lowBudget] of [
    ['book', 'Sketchbook', 1100], ['file', 'FlatFile', 2500], ['lamp', 'ArcLamp', 3400], ['pencils', 'PencilCup', 2600],
  ]) {
    const fine = model(module, recipe + '()');
    const low = model(module, recipe + '(fine = false)');
    assert.deepEqual(low.map(p => p.key), fine.map(p => p.key));
    assert.ok(core.triangleCount(low) <= lowBudget, recipe + ' ' + core.triangleCount(low));
    assert.ok(core.triangleCount(low) < core.triangleCount(fine));
    near(bounds(low)[1][0], 0);
    for (const piece of low) closed(piece);
  }
  const book = model('book', 'Sketchbook(0.11m, 0.16m, 0.025m, "#341226").paintPart("stamp", "#6677ff")');
  near(bounds(book)[0][1] - bounds(book)[0][0], 0.11);
  near(bounds(book, 'cloth')[1][1], 0.025);
  near(bounds(book, 'ribbon')[2][1], 0.10);
  assert.equal(part(book, 'cloth')[0].color, '#341226');
  assert.equal(part(book, 'stamp')[0].color, '#6677ff');
  const pencil = model('pencils', 'CedarPencil(0.06m, core = "#225566")');
  near(bounds(pencil)[1][1], 0.06);
  assert.equal(part(pencil, 'lead')[0].color, '#225566');
  for (const [a, b] of [['tail', 'band'], ['band', 'body'], ['body', 'cedar'], ['cedar', 'lead']]) {
    near(bounds(pencil, a)[1][1], bounds(pencil, b)[1][0]);
  }
  const lamp = model('lamp', 'ArcLamp(0.425m, 0.34m, 5deg, "#006633", 0)');
  near(bounds(lamp, 'arm')[1][1], 0.425 + 0.026 + 0.17 + 0.0065);
  near((bounds(lamp, 'axle')[0][0] + bounds(lamp, 'axle')[0][1]) / 2, -0.34);
  assert.equal(part(lamp, 'shade')[0].color, '#006633');
  assert.equal(part(lamp, 'diffuser')[0].material.emissiveStrength, 0);
  assert.throws(() => model('lamp', 'ArcLamp(height = 0.3)'), /Length/);
});

test('both fan details keep the same selectable parts while simplifying wires and dial marks', () => {
  for (const count of [3, 4, 6]) {
    const fans = [true, false].map(fine => model('fan', `DeskFan(blades = ${count}, fine = ${fine})`));
    const keys = mesh => [...new Set(mesh.map(piece => piece.key))];
    assert.deepEqual(keys(fans[1]), keys(fans[0]));
    assert.equal(keys(fans[0]).filter(key => key.endsWith('/vane')).length, count);
    for (const [i, mesh] of fans.entries()) {
      near(bounds(mesh)[1][0], 0);
      assert.ok(core.triangleCount(mesh) <= [18000, 6000][i]);
      for (const piece of mesh) closed(piece);
    }
  }
});

test('the flat file fits every rail and clears both sides over its full travel', () => {
  for (const count of [1, 5]) {
    const file = model('file', `FlatFile(0.27m, 0.16m, ${count}, open = 1, fine = false)`);
    const [x, y, z] = bounds(file, 'case');
    near(y[1], 0.022 + 0.046 * count);
    for (let i = 1; i <= count; i++) {
      const id = 'drawer' + i + '/';
      const [side, bottom, depth] = bounds(file, id + 'tray');
      near(side[0] - x[0] - 0.004, 0.0015);
      near(x[1] - side[1] - 0.004, 0.0015);
      near(bottom[0], i === 1 ? 0.018 : bounds(file, 'rail' + (i - 1))[1][1]);
      near(bounds(file, id + 'sheets')[1][0] - bottom[0], 0.003);
      near(bounds(file, id + 'front')[2][0], depth[1]);
      assert.ok(depth[0] > z[0] + 0.004);
      assert.ok(depth[0] < z[1] - 0.048);
      near(depth[1], 0.076 + (i === count ? 0.148 * 2 / 3 : 0));
      assert.equal(part(file, id + 'marks').length, i);
      assert.ok(bounds(file, id + 'rim')[0][1] < bounds(file, id + 'pull')[0][0]);
    }
  }
});

function sliceAt(piece, height) {
  const points = [];
  for (const { points: ring } of graphics.faces(piece)) {
    for (const [i, a] of ring.entries()) {
      const b = ring[(i + 1) % ring.length];
      if (a[1] > height || b[1] <= height) continue;
      const t = (height - a[1]) / (b[1] - a[1]);
      points.push([a[0] + t * (b[0] - a[0]), a[2] + t * (b[2] - a[2])]);
    }
  }
  return points;
}

test('the fluted cup seats each pencil on its floor and rim, including extreme sizes', () => {
  for (const [radius, height, fine] of [[0.044, 0.096, true], [0.037, 0.12, false], [0.056, 0.078, true]]) {
    const mesh = model('pencils', `PencilCup(${radius}m, ${height}m, 10, seed = 46, fine = ${fine})`);
    const [cup] = part(mesh, 'cup');
    const inner = radius - 0.006;
    const lip = graphics.faces(cup).flatMap(face => face.points)
      .filter(([x, y, z]) => Math.abs(y - height + 0.004) < 1e-7 && Math.abs(Math.hypot(x, z) - inner) < 1e-7);
    const seats = [];
    for (let n = 1; n <= 10; n++) {
      const [end] = part(mesh, 'pencil' + n + '/tail');
      near(bounds([end])[1][0], 0.007);
      const base = sliceAt(end, 0.012);
      assert.equal(base.length, 6);
      const mean = axis => base.reduce((sum, p) => sum + p[axis], 0) / 6;
      const x = mean(0), z = mean(1);
      assert.ok(seats.every(([a, b]) => Math.hypot(x - a, z - b) > 0.009));
      seats.push([x, z]);
      const [body] = part(mesh, 'pencil' + n + '/body');
      const section = sliceAt(body, height - 0.004);
      assert.equal(section.length, 6);
      near(Math.max(...section.map(([u, v]) => Math.hypot(u, v))), inner);
      assert.ok(section.some(([u, v]) => lip.some(([a, , b]) => Math.hypot(u - a, v - b) < 1e-7)));
    }
  }
  const empty = model('pencils', 'PencilCup(count = 0, grouped = true)');
  assert.equal(empty.length, 1);
  const other = model('pencils', 'PencilCup(seed = 88)');
  const repeat = model('pencils', 'PencilCup(seed = 88)');
  assert.deepEqual(other.map(p => p.center), repeat.map(p => p.center));
  const original = plan(project, 'Cup');
  assert.notDeepEqual(other.map(p => p.center), original.map(p => p.center));
  assert.deepEqual(other[0].polygons, original[0].polygons);
});

test('grouping keeps actual Three.js corner colors and finishes on all eight pencils', async () => {
  const named = await imported(plan(project, 'Cup'), 'Cup', 41);
  const grouped = await imported(model('pencils', 'PencilCup(grouped = true)'), 'Grouped', 5);
  assert.ok(grouped.bytes < named.bytes);
  function colors(draws) {
    const result = [];
    for (const { material, geometry } of draws) {
      const { position, color } = geometry.attributes;
      assert.ok(material.vertexColors && color.normalized);
      for (const index of geometry.index.array) {
        const rgb = [color.getX(index), color.getY(index), color.getZ(index)]
          .map((v, i) => Math.round(v * material.color.toArray()[i] * 65535));
        result.push([position.getX(index), position.getY(index), position.getZ(index),
          material.roughness, material.metalness, material.clearcoat, ...rgb].join('/'));
      }
    }
    return result.sort();
  }
  assert.deepEqual(colors(grouped.draws), colors(named.draws));
});

test('studio helpers combine independently with custom and default finishes', () => {
  const p = variant(`use "lib/set.rg"
use "lib/lamp.rg"
use "lib/finishes.rg"
const profile = cylinder(0.04m, 0.03m)
const stand = merge([
    brass(profile).namedPart("trim"),
    enamel(profile).at(0m, 0.03m, 0m).namedPart("base"),
    stoneware(profile).at(0m, 0.06m, 0m).namedPart("vase")
])
const item = object3d("piece", stand, point3(0m, 0.015m, 0m))
const lens = catalogueView(azimuth = 90deg, elevation = 0deg)
const room = workshopLight([item], lens, intensity = 0.5, sky = "#88aacc")
video Studio { sequence [sceneShot(withArcLight(room), 1s)] }
export Studio to "studio.mp4" at 24fps`);
  const { light, view, objects } = core.timeline(plan(p, 'Studio')).sample(core.zero);
  near(view.eye[0], 1.29);
  near(view.eye[2], 0);
  near(view.size, 26);
  assert.deepEqual(view.target, [0, 0.16, 0]);
  near(light.sunStrength, 1.35);
  assert.equal(light.sky, '#88aacc');
  near(light.skyStrength, 0.14);
  assert.deepEqual(light.panels.map(p => p.strength), [1.25, 1.8]);
  near(light.lamps[0].strength, 0.032);
  for (const [key, color, metal, rough, coat] of [
    ['trim', '#e2ad62', 0.94, 0.25, 0],
    ['base', '#df4923', 0.09, 0.32, 0.38],
    ['vase', '#2258a4', 0, 0.3, 0.64],
  ]) {
    const [piece] = part(objects[0].mesh, key);
    assert.equal(piece.color, color);
    near(piece.material.metallic, metal);
    near(piece.material.roughness, rough);
    near(piece.material.clearcoat ?? 0, coat);
  }
});

test('the daylight plate shows every product and keeps all five inside the frame', () => {
  const prepared = prepareRender(project, project.target('Workshop'), { size: '1104x828' });
  assert.equal(prepared.details.frames, 1);
  for (const id of ['lamp', 'cup', 'cabinet', 'book', 'pencil']) {
    const result = framing(prepared, { subject: id, margin: 0.05 });
    assert.equal(result.flagged, 0, id);
    assert.ok(result.samples[0].subject.visibility > 0.9, id);
  }
  const scene = prepared.timeline.sample(core.zero);
  assert.equal(scene.tracing.samples, 32);
  const object = id => scene.objects.find(o => o.id === id);
  const level = (id, top) => object(id).position[1] + bounds(object(id).mesh)[1][top ? 1 : 0];
  near(level('cup'), level('cabinet', true));
  for (const id of ['lamp', 'cabinet', 'book', 'pencil']) near(level(id), level('desk', true));
  const veneer = object('desk').mesh[0];
  assert.equal(veneer.texture.width, 512);
  assert.equal(veneer.texture.height, 512);
  assert.equal(veneer.color, '#dca879');
  near(veneer.material.roughness, 0.56);
});

test('AfterHours moves the chart into the lamp beam on the two drawer cues', () => {
  const { timeline, fps, details } = prepareRender(project, project.target('AfterHours'), { size: '640x360' });
  assert.equal(details.frames, 96);
  const sample = frame => timeline.sample(core.frameTime(frame, fps));
  const first = sample(0);
  const file = scene => scene.objects.find(o => o.id === 'file');
  const print = scene => part(file(scene).mesh, 'drawer2/sheets')[0];
  const stop = sample(54);
  assert.equal(print(stop).texture.id, print(first).texture.id);
  assert.equal(print(stop).texture.width, 512);
  for (const [i, amount] of [[0, 0], [30, 0], [42, 0.5], [54, 1], [95, 1]]) {
    const scene = sample(i);
    near(print(scene).center[2] - print(first).center[2], amount * 0.233 * 2 / 3);
    near(bounds(file(scene).mesh, 'drawer1/tray')[2][1], 0.245 / 2 - 0.004);
  }
  const level = (id, key, top = false) => {
    const node = first.objects.find(o => o.id === id);
    return node.position[1] + bounds(node.mesh, key)[1][top ? 1 : 0];
  };
  for (const id of ['lamp', 'file', 'cup', 'book']) near(level(id), level('desk', undefined, true));
  near(level('pencil'), level('book', 'cloth', true));
  // The spot comes out of the diffuser and reaches the printed paper.
  const spot = first.light.lamps.find(o => o.toward);
  const lamp = first.objects.find(o => o.id === 'lamp');
  const yaw = lamp.yaw * Math.PI / 180;
  const points = part(lamp.mesh, 'diffuser').flatMap(p => graphics.faces(p).flatMap(f => f.points));
  const distance = points.map(([x, y, z]) => Math.hypot(
    lamp.position[0] + x * Math.cos(yaw) + z * Math.sin(yaw) - spot.at[0],
    lamp.position[1] + y - spot.at[1],
    lamp.position[2] - x * Math.sin(yaw) + z * Math.cos(yaw) - spot.at[2]));
  near(Math.min(...distance), 0.004);
  const paper = bounds(file(stop).mesh, 'drawer2/sheets');
  const depth = (paper[1][1] - spot.at[1]) / spot.toward[1];
  assert.ok(depth > 0 && depth < spot.reach);
  for (const axis of [0, 2]) {
    const hit = spot.at[axis] + depth * spot.toward[axis] - file(stop).position[axis];
    assert.ok(hit > paper[axis][0] && hit < paper[axis][1]);
  }
  const cues = timeline.audio.filter(o => o.bus.name === 'drawer').map(o => core.asNumber(core.mul(o.start, fps)));
  assert.deepEqual(cues.sort((a, b) => a - b), [30, 30, 54, 54]);
  const meter = createAudioMeter();
  const audio = mixWav(timeline, 48000, core.zero, timeline.duration, { meter });
  assert.equal(audio.length, 44 + 4 * 48000 * 4);
  const result = describeAudioMeter(meter);
  assert.deepEqual(result.clippedSamples, [0, 0]);
  assert.ok(result.loudnessLufs > -26 && result.loudnessLufs < -14);
});

test('Workshop exports static and animated scenes with a camera and a sampled slide', async () => {
  for (const [name, options] of [['Workshop', { frame: 0, size: '1104x828' }], ['AfterHours', { size: '640x360' }]]) {
    const { stage } = prepareRender(project, project.target(name), { ...options, glb: true });
    const bytes = stage.encode();
    const { issues } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings + issues.numInfos, 0, JSON.stringify(issues.messages));
    const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    assert.equal(doc.cameras.length, 1);
    assert.ok(doc.scenes[0].extras.riffglass.omitted.includes('rectangular lights'));
    if (name === 'Workshop') {
      assert.equal(doc.animations, undefined);
      continue;
    }
    assert.equal(doc.extensions.KHR_lights_punctual.lights.find(o => o.type === 'spot').color.length, 3);
    const [animation] = doc.animations;
    assert.equal(animation.name, name);
    const track = animation.channels.find(c => c.target.path === 'weights');
    assert.equal(doc.nodes[track.target.node].name, 'file');
    assert.equal(doc.accessors[animation.samplers[track.sampler].input].count, 97);
  }
});

const composed = source => plan(loadProject(fileURLToPath(templateDirectory('asset')), new Map(),
  { overlay: new Map([['main.rg', source]]) }), 'Model');

test('composed pencil cups rest on the cabinet and follow a change in drawer count', async () => {
  const spec = JSON.parse(readFileSync(new URL('../docs/examples/workshop/organizer.json', import.meta.url)));
  const source = composeModel(spec);
  assert.doesNotMatch(source, /^(?:pub )?use /m);
  const original = composed(source);
  assert.equal(core.triangleCount(original), 6020);
  assert.equal(new Set(original.map(p => p.key)).size, 21);
  const { animations } = await imported(original, 'Model', 27);
  assert.equal(animations[0].name, 'open');
  const edit = source.replace('cfg_drawers_drawers: Int = control(2,', 'cfg_drawers_drawers: Int = control(4,');
  const taller = composed(edit);
  // Workshop limits each single prop to 96 pieces. The larger assembly
  // belongs in the separate project from the guide.
  assert.throws(() => plan(variant(edit), 'Model'), { code: 'RG442' });
  for (const [model, height] of [[original, 0.114], [taller, 0.206]]) {
    near(bounds(model, 'drawers/case')[1][1], height);
    const left = bounds(model, 'copy1/tools/cup');
    const right = bounds(model, 'copy2/tools/cup');
    near(left[1][0], height);
    near(right[1][0], height);
    near(right[0][0] - left[0][1], 0.024);
  }
});

test('radial file copies animate outwards while a grouped cup keeps its finishes and pivot', async () => {
  const spec = { parts: [
    { id: 'base', shape: 'cylinder', size: [0.72, 0.05], color: '#304068', at: [0, -0.025, 0] },
    { id: 'file', recipe: 'FlatFile', args: { drawers: 1, fine: false, open: 0.25 },
      radial: { count: 3, radius: 0.41 }, at: [0, 0, 0] },
    { id: 'pot', recipe: 'PencilCup', args: { count: 6, fine: false, grouped: true },
      place: { part: 'base', side: 'above' } },
  ] };
  const model = composed(composeModel(spec));
  const { scene, draws, animations } = await imported(model, 'Model', 33, true);
  const key = o => o.material.userData.riffglassPart;
  assert.equal(draws.filter(o => key(o) === 'pot/pencils' && o.material.vertexColors).length, 4);
  const cup = draws.find(o => key(o) === 'pot/cup');
  assert.equal(cup.parent.userData.riffglassNamespace, 'pot');
  const pivot = bounds(model, 'pot/cup').map(([lo, hi]) => (lo + hi) / 2);
  cup.position.toArray().forEach((v, i) => near(v, pivot[i]));
  assert.equal(animations.length, 1);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[0]).setLoop(LoopOnce, 1).play().clampWhenFinished = true;
  const vertex = o => o.localToWorld(o.getVertexPosition(o.geometry.index.getX(0), new Vector3()));
  const base = draws.map(vertex);
  for (const fraction of [0.5, 1]) {
    mixer.setTime(animations[0].duration * fraction);
    const moved = 0.236 * 2 / 3 * 0.75 * fraction;
    const counts = [0, 0, 0];
    for (const [i, object] of draws.entries()) {
      const delta = vertex(object).sub(base[i]);
      const copy = /^copy([123])\/file\/drawer1\//.exec(key(object));
      if (!copy) {
        near(delta.length(), 0);
        continue;
      }
      const index = Number(copy[1]) - 1;
      counts[index]++;
      const angle = index * 2 * Math.PI / 3;
      near(delta.x, Math.sin(angle) * moved);
      near(delta.y, 0);
      near(delta.z, Math.cos(angle) * moved);
    }
    assert.deepEqual(counts, [7, 7, 7]);
  }
});
