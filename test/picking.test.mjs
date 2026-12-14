import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { poseIndex } from '../src/ray-index.mjs';
import { rayScene, trianglePoint } from '../src/ray-scene.mjs';
import { initializeProject } from '../src/templates.mjs';
import { voice } from './fixtures/expressions.mjs';

const source = `
const zeroPoint = point3(0m, 0m, 0m)
const eye = point3(0m, 0m, 4m)
const lens = perspective(eye, zeroPoint, 90deg)
const block = box(2m, 2m, 2m).namedPart("body")
const world = scene3d([object3d("cube", block, zeroPoint)], lens)
record Cursor(x: Float, y: Float, time: Time)
fn tap(c: Cursor) -> Option<SurfaceHit> { return world.pick(c.x, c.y, c.time) }
fn screen(p: Point3) -> ScreenPoint { return lens.project(p) }
fn back(s: ScreenPoint) -> Point3 { return lens.unproject(s.x, s.y, s.depth) }
`;

function runtime(source) {
  const { declarations } = compile('test.rg', () => source);
  const plans = JSON.parse(JSON.stringify([...declarations]));
  const evaluator = core.createEvaluator(plans);
  return {
    plans, evaluator,
    get: id => evaluator.evaluate('test.rg#' + id),
    call: (id, value) => evaluator.layout('test.rg#' + id, value),
  };
}

function close(a, b, epsilon = 1e-10) {
  assert.ok(Math.abs(a - b) < epsilon, `${a} vs ${b}`);
}

test('normalized coordinates, hit IDs, UVs, clip planes and closed segments', () => {
  const { get, call } = runtime(source + `
const tip = point3(0.2m, 0.3m, 1m)
const s = screen(tip)
const sample = world.pick(s.x, s.y)
const stop = world.raycast(eye, tip)
const short = world.raycast(eye, point3(0m, 0m, 1.000001m))
const still = world.raycast(eye, eye)
const inside = world.raycast(zeroPoint, eye)
const atEye = screen(eye)
const behind = screen(point3(0m, 0m, 6m))
const edge = screen(point3(0m, 4.1m, 0m))
const clipped = screen(point3(0m, 0m, 3.96m))
const flat = box(1m, 1m, 0.005m)
const layers = scene3d([
    object3d("close", flat, point3(0m, 0m, 3.98m)),
    object3d("deep", flat, point3(0m, 0m, -2m)),
    object3d("near", flat, point3(0m, 0m, 1m))
], lens)
const winner = layers.pick(0.5, 0.5)
const outside = layers.pick(1.01, 0.5)
fn identity(hit: Option<SurfaceHit>) -> String {
    match hit {
        Some(info) { return info.id + "/" + info.part }
        None { return "" }
    }
}
const name = identity(sample)
`);
  assert.equal(get('name'), 'cube/body');
  assert.equal(get('winner').values[0].id, 'near');
  for (const key of ['short', 'still', 'outside']) assert.equal(get(key).variant, 'None');
  for (const key of ['edge', 'clipped', 'atEye', 'behind']) assert.equal(get(key).inside, false);
  close(get('behind').depth, -2);
  close(get('s').x, 0.51875);
  close(get('s').y, 0.45);
  assert.equal(get('s').inside, true);
  assert.equal(get('inside').values[0].front, false);
  for (const hit of [get('sample'), get('stop')].map(r => r.values[0])) {
    assert.equal(hit.id, 'cube');
    assert.equal(hit.front, true);
    assert.equal(hit.triangle, 3);
    close(hit.weightA + hit.weightB + hit.weightC, 1);
    close(hit.normalX, 0);
    close(hit.normalY, 0);
    close(hit.normalZ, 1);
    close(hit.distance, Math.hypot(0.2, 0.3, 3));
    close(hit.u, 0.6);
    close(hit.v, 0.35);
    for (const axis of ['x', 'y', 'z']) close(hit.at[axis], get('tip')[axis]);
  }
  assert.equal(call('tap', { x: 0, y: 0, time: core.decimal(0) }).variant, 'None');
  for (const expression of ['lens.unproject(0, 0, 1m, 0)', 'lens.project(eye, -1)', 'world.pick(0.5, 0.5, -1s)',
    'world.pick(0.5, 0.5, aspect = 0)', 'world.raycast(eye, zeroPoint, -1s)']) {
    assert.throws(() => runtime(source + 'const bad = ' + expression).get('bad'), { code: 'RG308' });
  }
  assert.throws(() => runtime(source + 'const bad = lens.unproject(0, 0, 1s)'), /Length/);
});

test('a rolled camera agrees with Three.js on screen coordinates and the closest point for both projections', () => {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
  const ray = new THREE.Raycaster();
  let hits = 0, misses = 0;
  for (const aspect of [16 / 9, 9 / 16, 1.3]) for (const perspective of [true, false]) {
    const lens = perspective ? 'perspective(eye, zeroPoint, 53deg)' : 'orthographic(eye, zeroPoint, 4m)';
    const custom = source.replace('point3(0m, 0m, 4m)', 'point3(2.5m, 1.5m, 4m)')
      .replace('perspective(eye, zeroPoint, 90deg)', lens + '.rolled(31deg)')
      .replace('world.pick(c.x, c.y, c.time)', `world.pick(c.x, c.y, c.time, ${aspect})`)
      .replace('lens.project(p)', `lens.project(p, ${aspect})`)
      .replace('s.depth)', `s.depth, ${aspect})`);
    const { call } = runtime(custom);
    const camera = perspective ? new THREE.PerspectiveCamera(53, aspect, 0.05, 50000)
      : new THREE.OrthographicCamera(-2 * aspect, 2 * aspect, 2, -2, 0.05, 50000);
    camera.position.set(2.5, 1.5, 4);
    camera.lookAt(0, 0, 0);
    camera.rotateZ(31 * Math.PI / 180);
    camera.updateMatrixWorld();
    for (let n = 0; n < 225; n++) {
      const x = (n % 15 + 0.537) / 15, y = (Math.floor(n / 15) + 0.343) / 15;
      ray.setFromCamera(new THREE.Vector2(2 * x - 1, 1 - 2 * y), camera);
      const expected = ray.intersectObject(mesh)[0];
      const actual = call('tap', { x, y, time: core.decimal(0) }).values[0];
      assert.equal(!!actual, !!expected);
      if (!expected) { misses++; continue; }
      hits++;
      close(actual.distance, expected.distance);
      const screen = call('screen', expected.point);
      close(screen.x, x);
      close(screen.y, y);
      const back = call('back', screen);
      for (const axis of ['x', 'y', 'z']) {
        close(actual.at[axis], expected.point[axis]);
        close(back[axis], expected.point[axis]);
      }
    }
  }
  assert.ok(hits > 250 && misses > 250);
});

test('rigid picks preserve fan order, winding and UVs on transformed instances', () => {
  const { call, get } = runtime(`
const part = merge([
    torus(0.58m, 0.144m, 112, 16).rotate(67deg, 19deg, 15deg).namedPart("rim"),
    wheel(0.28m, 0.26m, 31).at(0.01m, 0.025m, -0.04m).namedPart("axle"),
    box(0.22m, 0.18m, 0.15m).at(0.63m, -0.7m, 0m).uvRegion(0.15, 0.2, 0.7, 0.6).namedPart("step")
]).unwrap()
const view = orthographic(point3(0m, 0m, 5m), point3(0m, 0m, 0m), 2.4m).rolled(-8deg)
const props = scene3d([
    object3d("left", part, point3(-1m, 0m, 0m), scale = 1.04, roll = 11deg, yaw = 22deg),
    object3d("right", part, point3(1m, 0m, 0m), yaw = 47deg).tumbling(8deg, 64deg)
], view)
record Probe(x: Float, y: Float, time: Time)
fn aim(p: Probe) -> Option<SurfaceHit> { return props.pick(p.x, p.y, p.time, aspect = 2.0) }
`);
  const scene = get('props'), seen = new Set();
  const { right, up, forward } = graphics.cameraBasis(scene.view);
  const baseline = [];
  for (const t of [0, 0.711, 0]) {
    const time = core.decimal(t);
    const reference = rayScene(core.sampleScene(scene, time).objects, part => graphics.faces(part, true), new WeakMap(), false);
    for (let k = 0; k < 32 * 64; k++) {
      const x = (k % 64 + 0.718) / 64, y = (Math.floor(k / 64) + 0.129) / 32;
      const origin = scene.view.eye.map((p, i) => p + (x - 0.5) * 4.8 * right[i] + (0.5 - y) * 2.4 * up[i]);
      const ref = {};
      const distance = reference.cast(origin, forward, 0.05, 50000, ref);
      const hit = call('aim', { x, y, time }).values[0];
      if (t === 0) {
        if (baseline.length <= k) baseline.push(hit);
        else assert.deepEqual(hit, baseline[k]);
      }
      assert.equal(hit?.id, ref.instance?.id);
      if (!hit) continue;
      const mesh = ref.instance.mesh;
      seen.add(hit.id + '/' + hit.part);
      assert.equal(hit.part, mesh.parts[ref.triangle].key);
      assert.equal(hit.front, ref.front);
      assert.equal(hit.triangle, ref.triangle);
      close(hit.distance, distance);
      const face = mesh.polygons[ref.triangle], j = mesh.corners[ref.triangle];
      const uv = face.primary ?? face.uvs;
      const interpolate = i => uv[0][i] * (1 - ref.u - ref.v) + uv[j][i] * ref.u + uv[j + 1][i] * ref.v;
      close(hit.u, interpolate(0));
      close(hit.v, interpolate(1));
    }
  }
  assert.deepEqual([...seen].sort(), ['left/axle', 'left/rim', 'left/step', 'right/axle', 'right/rim', 'right/step']);
});

test('a rigid scene shares the expanded mesh and skips untouched geometry', () => {
  let built = 0;
  const index = poseIndex(part => { built++; return graphics.faces(part, true); }, undefined, true, mesh => mesh.length * 12);
  const box = () => [{ kind: 'box', size: [2, 2, 1], center: [0.5, 0, 0] }];
  const common = box();
  common.push({ ...box()[0], center: [0.5, 4, 0] });
  const actors = [box(), common, common, box()].map((mesh, i) => ({
    mesh, yaw: 0, id: 'box' + i, position: [i * 4, 0, 0], scale: 1,
  }));
  const scene = index(actors);
  const cast = (scene, x) => {
    const hit = {};
    scene.cast([x, 0, 6], [0, 0, -1], 0, 100, hit);
    return hit.instance?.id;
  };
  assert.equal(cast(scene, 2), undefined);
  assert.equal(built, 0);
  assert.equal(cast(scene, 5.5), 'box1');
  assert.equal(cast(scene, 7.5), 'box2');
  assert.equal(cast(index(actors), 8), 'box2');
  assert.equal(built, 1);
  const hit = {};
  scene.cast([4, 4, 6], [0, 0, -1], 0, 100, hit);
  assert.equal(hit.instance.id, 'box1');
  assert.ok(hit.triangle >= 12 && hit.triangle < 24);
  assert.equal(built, 2);
});

const actorSource = `
const puppet = ${voice.replace('box(0.42m, 0.18m, 0.32m)', 'box(0.42m, 0.18m, 0.32m).uvRegion(0.1, 0.2, 0.75, 0.6).namedPart("jaw")')}
const center = point3(0m, 0.9m, 0m)
const view = orthographic(point3(0m, 0.9m, 4m), center, 2.4m).rolled(9deg)
const cast = scene3d([
    group3d("rig", point3(0m, 0m, 0m), yaw = 19deg).motion([
        poseKey(0s, point3(0m, 0m, 0m), yaw = 19deg),
        poseKey(1s, point3(0m, 0.2m, 0m), yaw = 68deg, roll = 13deg)
    ]),
    object3d("one", puppet, point3(-0.7m, 0m, 0m), parent = "rig", scale = 0.8).playing("call"),
    object3d("two", puppet, point3(0.5m, 0m, 0m), pitch = 12deg).playing("call", 90ms)
        .crossfade("rest", 1s, 0.5s)
], view)
record Aim(x: Float, y: Float, time: Time)
fn aim(p: Aim) -> Option<SurfaceHit> { return cast.pick(p.x, p.y, p.time, 1.5) }
`;

test('a pick follows morphs before bones, parent motion, rolls and crossfades, including after seeking back', () => {
  const { call, get } = runtime(actorSource);
  const scene = get('cast');
  const { eye } = scene.view;
  const { right, up, forward } = graphics.cameraBasis(scene.view);
  const found = new Set();
  let hits = 0;
  for (const seconds of [0.51, 0.98, 1.38, 0, 0.51]) {
    const time = core.decimal(seconds);
    // Reference uses fully baked vertices for each distinct pose.
    const reference = rayScene(core.sampleScene(scene, time).objects, part => graphics.faces(part, true), new WeakMap(), false);
    for (let k = 0; k < 24 * 36; k++) {
      const x = (k % 36 + 0.438) / 36, y = (Math.floor(k / 36) + 0.721) / 24;
      const origin = eye.map((p, i) => p + (x - 0.5) * 3.6 * right[i] + (0.5 - y) * 2.4 * up[i]);
      const ref = {};
      const distance = reference.cast(origin, forward, 0.05, 50000, ref);
      const actual = call('aim', { x, y, time }).values[0];
      assert.equal(actual?.id, ref.instance?.id);
      if (!actual) continue;
      hits++;
      found.add(actual.id);
      assert.equal(actual.part, 'jaw');
      assert.equal(actual.triangle, ref.triangle);
      close(actual.distance, distance);
      close(actual.weightB, ref.u);
      close(actual.weightC, ref.v);
      close(Math.hypot(actual.normalX, actual.normalY, actual.normalZ), 1);
      const face = ref.instance.mesh.polygons[ref.triangle];
      const j = ref.instance.mesh.corners[ref.triangle];
      const interpolate = i => face.uvs[0][i] * (1 - ref.u - ref.v) + face.uvs[j][i] * ref.u + face.uvs[j + 1][i] * ref.v;
      close(actual.u, interpolate(0));
      close(actual.v, interpolate(1));
    }
  }
  assert.deepEqual([...found].sort(), ['one', 'two']);
  assert.ok(hits > 50);
});

test('a free spin invalidates a cached pick even without keys, skin, waves or translation', () => {
  const { call } = runtime(source
    .replace('box(2m, 2m, 2m)', 'box(2m, 0.25m, 0.25m)')
    .replace('block, zeroPoint)', 'block, zeroPoint).tumbling(0deg, 90deg)') + `
fn across(c: Cursor) -> Option<SurfaceHit> {
    return world.raycast(point3(0.8m, 0m, 3m), point3(0.8m, 0m, -3m), c.time)
}
`);
  for (const seconds of [0, 1, 3, 2, 1, 0]) {
    const horizontal = seconds % 2 === 0;
    const cursor = { x: 0.55625, y: 0.5, time: core.decimal(seconds) };
    assert.equal(call('tap', cursor).variant, horizontal ? 'Some' : 'None');
    assert.equal(call('across', cursor).variant, horizontal ? 'Some' : 'None');
    const up = call('tap', { ...cursor, x: 0.5, y: 0.4 });
    assert.equal(up.variant, horizontal ? 'None' : 'Some');
    if (!horizontal) close(up.values[0].distance, 3.875 * Math.hypot(1, 0.2));
  }
});

const gameSource = source + `
record Selection(last: Option<SurfaceHit>, location: ScreenPoint)
event Selected(x: Float, y: Float)
system choose(state: Selection, input: WorldInput) -> Selection {
    if input.pointerPressed {
        let item = world.pick(input.pointerX, input.pointerY, input.time)
        match item {
            Some(contact) {
                let s = lens.project(contact.at)
                emit Selected(s.x, s.y)
                return Selection(item, s)
            }
            None { return Selection(item, lens.project(zeroPoint)) }
        }
    }
    return state
}
fn draw(s: Selection) -> Scene3D { return world }
game Select {
    initial = Selection(world.pick(0, 0), lens.project(zeroPoint))
    step = choose draw = draw tickRate = 24 saveVersion = 1
}
export Select to "select.html"
`;

test('surface hits and screen coordinates are ordinary typed save fields', () => {
  const { get, plans, evaluator } = runtime(gameSource);
  const game = { ...get('Select'), id: 'test.rg#Select' };
  const codec = createGameSaveCodec(plans, game, core, evaluator);
  const world = core.makeAuthoredGame(game, evaluator);
  const { tick, state } = world.step({ pointer: { x: 0.51, y: 0.55, phase: 'press' } });
  assert.equal(state.last.values[0].id, 'cube');
  assert.equal(state.location.inside, true);
  const decoded = codec.decode(codec.encode({ tick, state }));
  assert.deepEqual(decoded, { tick, state });
  assert.deepEqual(core.makeAuthoredGame(game, evaluator, decoded).step({}).state, state);
});

test('procedural UVs stay on an untextured triangle through a changing pose', () => {
  const { call, get } = runtime(`
const puppet = ${voice}
const view = orthographic(point3(0m, 0.8m, 4m), point3(0m, 0.8m, 0m), 3m)
const actor = scene3d([object3d("jaw", puppet, point3(0m, 0m, 0m)).playing("call")], view)
record Aim(x: Float, y: Float, time: Time)
fn tap(p: Aim) -> Option<SurfaceHit> { return actor.pick(p.x, p.y, p.time, 1.0) }
`);
  const scene = get('actor');
  for (const at of [0, 0.27, 0.5, 0.99, 1.2, 0.5]) {
    const time = core.decimal(at);
    const baked = rayScene(core.sampleScene(scene, time).objects, graphics.faces, new WeakMap(), false);
    const [x, y] = trianglePoint(baked.instances[0], 2, 0.2, 0.3);
    const picked = call('tap', { x: 0.5 + x / 3, y: 0.5 - (y - 0.8) / 3, time }).values[0];
    assert.equal(picked.triangle, 2);
    close(picked.u, 0.5);
    close(picked.v, 0.7);
  }
});

function projectFor(t, code) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-pick-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), code);
  const project = loadProject(root);
  const path = join(root, build(project, project.target('Select')).output);
  return { root, path, project };
}

const segmentGame = gameSource
  .replace('world.pick(0, 0)', 'world.raycast(eye, eye)')
  .replace('world.pick(input.pointerX, input.pointerY, input.time)',
    'world.raycast(eye, lens.unproject(input.pointerX, input.pointerY, 5m), input.time)');

test('offline packaging includes the scene index only for actual mesh queries', t => {
  const code = gameSource.slice(0, gameSource.indexOf('record Cursor')) + `
record State(where: ScreenPoint, pointerX: Float)
system stepGame(state: State, input: WorldInput) -> State {
    return State(lens.project(lens.unproject(input.axisX, input.axisY, 1m)), state.pointerX)
}
fn draw(s: State) -> Scene3D { return world }
game Select { initial = State(lens.project(zeroPoint), 0) step = stepGame draw = draw }
export Select to "select.html"
`;
  const html = readFileSync(projectFor(t, code).path, 'utf8');
  assert.match(html, /function createScreenTools/);
  assert.doesNotMatch(html, /function (poseIndex|watchViewport)/);
  for (const example of [gameSource, segmentGame]) {
    const page = readFileSync(projectFor(t, example).path, 'utf8');
    assert.match(page, /function poseIndex/);
    assert.match(page, /function watchViewport/);
    assert.doesNotMatch(page, /function rayKernel/);
  }
});

test('a click in a standalone stage hits the same surface on replay', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 120000,
}, async t => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  for (const program of [gameSource, segmentGame]) {
    const { root, project, path } = projectFor(t, program);
    const page = await browser.newPage({ viewport: { width: 920, height: 850 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(path).href);
    await page.click('#menu-play');
    await page.waitForFunction(() => Number(document.getElementById('ticks').textContent.replace(/\D/g, '')) >= 2);
    const rect = await page.locator('#view canvas[role=img]').boundingBox();
    await page.mouse.click(rect.x + rect.width * 0.54, rect.y + rect.height * 0.46);
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('Selected'));
    await page.keyboard.press('Escape');
    await page.getByText('Recording', { exact: true }).click();
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download inputs', exact: true }).click();
    const input = 'point.json';
    await (await pending).saveAs(join(root, input));
    await page.close();
    assert.deepEqual(errors, []);
    const { commands } = JSON.parse(readFileSync(join(root, input)));
    const { pointer } = commands.find(command => command.pointer?.phase === 'press');
    const saved = capture(project, 'Select', 'takes/chosen.take', undefined, input);
    const { events } = JSON.parse(readFileSync(join(root, saved.output)));
    assert.equal(events.length, 1);
    close(events[0].fields.x, pointer.x);
    close(events[0].fields.y, pointer.y);
    assert.equal(replay(project, 'Select', saved.replay).ticks, commands.reduce((sum, c) => sum + c.ticks, 0));
  }
});
