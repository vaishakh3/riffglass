import assert from 'node:assert/strict';
import { voice } from './fixtures/expressions.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';
import { AnimationMixer, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openProject } from 'riffglass';
import { graphics, meshBuffers } from '../src/artifacts.mjs';
import { importGlb, importGlbLights, importGlbViews } from '../src/gltf-import.mjs';
import { capture, estimateRender, prepareRender, render } from '../src/jobs.mjs';
import { core, hash, loadProject, validateTake } from '../src/project.mjs';
import { stageForGlb } from '../src/scene-glb.mjs';
import { initializeProject } from '../src/templates.mjs';
import { projectText, rigFile } from './fixtures/light-rig.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const fixture = (t, source) => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-scene-glb-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  return root;
};
const read = bytes => JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
const valid = async bytes => {
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  assert.ok(!issues.messages.some(issue => issue.code === 'UNUSED_MESH_WEIGHTS'), JSON.stringify(issues.messages));
  return read(bytes);
};
const load = bytes => new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
const close = (a, b, epsilon = 1e-6) => {
  assert.equal(a.length, b.length);
  assert.ok(a.every((v, i) => Math.abs(v - b[i]) < epsilon), `${a} vs ${b}`);
};
const rig = `const unit = box(0.8m, 0.4m, 0.2m).paint("#fec751").material(0.3, 0.4).clearcoat()
const origin = point3(0m, 0m, 0m)
const view = orthographic(point3(0m, 5m, 0m), origin, 4m).rolled(-72deg)
const set = scene3d([
    group3d("root", point3(-0.2m, 0.25m, 0.4m), yaw = 78deg, pitch = -13deg, roll = 43deg, scale = 0.9),
    object3d("Camera", unit, point3(0m, 0.5m, 0m), parent = "root", yaw = 29deg, roll = 51deg).tumbling(90deg, 10deg),
    object3d("Sun", unit, origin).motion([
        poseKey(0s, origin, 170deg),
        poseKey(1s, point3(1m, 1m, 1m), -170deg, 0.5, pitch = 25deg)
    ])
], view, "#566166").lit(point3(0m, 0m, -1m), "#f1efdd", 0.75)
    .withLamp(point3(-2m, -0.3m, 0m), "#ff8000", 2, 9m)
    .withSpot(point3(1m, 4m, 0m), point3(1m, 0m, 0m), "#7788ff", 3, 6m, 27deg, 0)
video Test { sequence [sceneShot(set, 1s).shot("pan")] }
export Test to "test.mp4" at 24fps
`;
const film = (root, name = 'Test') => {
  const project = loadProject(root);
  return core.timeline(project.plan(project.target(name)).value);
};

test('world-space GLB nodes preserve shared meshes, posed vertices, banked top camera and all three lights', async t => {
  const root = fixture(t, rig);
  const frame = film(root).sample(core.fraction(1n, 2n));
  const api = openProject(root).film('Test');
  const bytes = api.frameGlb(12, 360, 640);
  assert.deepEqual(api.frameGlb(12, 360, 640), bytes);
  const doc = await valid(bytes);
  assert.equal(doc.nodes.length, 6);
  assert.equal(doc.meshes.length, 1);
  assert.equal(doc.materials.length, 1);
  assert.equal(doc.scenes[0].extras.riffglass.storedTriangles, 12);
  assert.equal(doc.scenes[0].extras.riffglass.triangles, 24);
  assert.equal(new Set(doc.nodes.map(n => n.name)).size, 6);
  const { scene, cameras: [camera] } = await load(bytes);
  assert.equal(camera.name, 'Camera-2');
  close([camera.top, camera.right], [2, 2 * 360 / 640]);
  const basis = graphics.cameraBasis(frame.view);
  for (const [direction, axis] of [[[0, 0, -1], 'forward'], [[1, 0, 0], 'right'], [[0, 1, 0], 'up']]) {
    close(new Vector3(...direction).applyQuaternion(camera.quaternion).toArray(), basis[axis]);
  }
  for (const object of frame.objects) {
    const visible = scene.getObjectByName(object.id);
    const data = visible.geometry.attributes.position;
    const positions = meshBuffers(object.mesh).positions;
    const yaw = object.yaw * Math.PI / 180;
    for (let i = 0; i < data.count; i++) {
      const p = new Vector3().fromArray(positions, i * 3).applyAxisAngle(new Vector3(0, 1, 0), yaw)
        .multiplyScalar(object.scale).add(new Vector3(...object.position));
      close(visible.localToWorld(new Vector3().fromBufferAttribute(data, i)).toArray(), p.toArray());
    }
  }
  const imported = importGlbLights(bytes);
  close(imported.toSun, frame.light.toSun);
  close([imported.sunStrength], [frame.light.sunStrength]);
  assert.equal(imported.sun, frame.light.sun);
  close(imported.lamps[1].toward, frame.light.lamps[1].toward);
  close([imported.lamps[1].angle, imported.lamps[1].soft], [27, 0], 2e-6);
  close([importGlbViews(bytes)[0].roll], [-72]);
  assert.equal(importGlb(bytes).length, 2);
});

test('a game pose matches the same frame in a captured take and a film, including credits and camera aspect', async t => {
  const root = fixture(t, projectText);
  const config = join(root, 'riffglass.json');
  const manifestInfo = JSON.parse(readFileSync(config));
  writeFileSync(config, JSON.stringify({ ...manifestInfo, author: 'Studio', license: 'CC-BY-4.0' }));
  writeFileSync(join(root, 'set.glb'), rigFile());
  writeFileSync(join(root, 'input.json'), '{"commands":[{"ticks":4,"keys":[]}]}');
  const project = loadProject(root);
  capture(project, 'Gallery', 'takes/visit.take', undefined, 'input.json');
  const api = openProject(root);
  const play = api.game('Gallery').start();
  play.step();
  play.step();
  const bytes = play.frameGlb();
  const doc = await valid(bytes);
  assert.equal(doc.cameras[0].perspective.aspectRatio, 16 / 9);
  assert.equal(doc.asset.copyright, 'Studio, CC-BY-4.0');
  assert.deepEqual(api.film('Inspect').frameGlb(0), bytes);
  assert.deepEqual(api.film('Review').frameGlb(4), bytes);
  const execute = args => JSON.parse(execFileSync(process.execPath, [cli, 'render', 'Review', '--frame', '4', '--glb', '--json', ...args], { cwd: root }));
  const plan = execute(['--check']);
  assert.equal(plan.kind, 'glb');
  assert.equal(plan.scene.lights, 3);
  assert.equal(existsSync(join(root, 'build/review.scene')), false);
  const out = execute([]);
  assert.equal(out.time, '1/6');
  assert.equal(out.sha256, hash(bytes));
  assert.deepEqual(readFileSync(join(root, out.output)), bytes);
  const manifest = JSON.parse(readFileSync(join(root, out.manifest)));
  assert.equal(manifest.outputs[out.output.slice(6)].sha256, hash(bytes));
  assert.equal(manifest.asset.camera, 'Camera');
  assert.equal(manifest.asset.frame, 4);
  const portrait = execute(['--portrait']);
  assert.notEqual(portrait.output, out.output);
  assert.equal(read(readFileSync(join(root, portrait.output))).cameras[0].perspective.aspectRatio, 9 / 16);
});

test('images and samplers are shared across models, with texture placement and glass intact', async t => {
  const root = fixture(t, `input tiles: Texture = checker()
input grain: Texture = relief(tiles, 0.5)
const wood = box(1m, 1m, 1m).withTexture(tiles).unwrapShade().withShadeMap(tiles)
    .withNormalMap(grain).placeTexture("normal", offsetU = 0.2, repeat = true)
const art = sphere(1m).withTexture(tiles).material().glass()
const view = perspective(point3(0m, 0m, 5m), point3(0m, 0m, 0m), 60deg)
const set = scene3d([object3d("stand", wood, point3(0m, -1m, 0m)), object3d("orb", art, point3(0m, 0.5m, 0m))], view)
video Test { sequence [sceneShot(set, 1s)] }
export Test to "test.mp4" at 24fps`);
  const doc = await valid(openProject(root).film('Test').frameGlb(0));
  assert.equal(doc.images.length, 2);
  assert.equal(doc.samplers.length, 2);
  assert.deepEqual(new Set(doc.textures.map(t => t.sampler)), new Set([0, 1]));
  const [a, b] = doc.materials;
  assert.equal(doc.samplers[doc.textures[a.normalTexture.index].sampler].wrapS, 10497);
  assert.equal(doc.samplers[doc.textures[a.pbrMetallicRoughness.baseColorTexture.index].sampler].wrapS, 33071);
  assert.equal(a.pbrMetallicRoughness.baseColorTexture.index, b.pbrMetallicRoughness.baseColorTexture.index);
  assert.equal(a.occlusionTexture.texCoord, 1);
  assert.deepEqual(a.normalTexture.extensions.KHR_texture_transform.offset, [0.2, 0]);
  assert.equal(b.extensions.KHR_materials_transmission.transmissionFactor, 1);
});

test('freeze a skin and a morph at the sampled frame, without also exporting the rest animation', async t => {
  const root = puppetScene(t);
  const api = openProject(root).film('Test');
  const expected = film(root).sample(core.fraction(1n, 2n));
  const bytes = api.frameGlb(12);
  await assertFrozen(bytes, expected);
  assert.notEqual(hash(api.frameGlb(0)), hash(bytes));
});

function puppetScene(t, finish = '') {
  const root = fixture(t, `input puppet: Mesh = meshFile("puppet.glb")${finish}
const ball = sphere(1m)
const rubber = ball.withShape("tall", ball.scale(1, 2, 1))${finish}
const view = perspective(point3(3m, 1m, 8m), point3(0m, 0m, 0m), 40deg)
const set = scene3d([
    object3d("puppet", puppet, point3(1m, 0m, 0m)).playing("clip-1"),
    object3d("late", puppet, point3(-2m, 0.3m, 1m), yaw = 53deg, scale = 0.68).playing("clip-1", 0.18s),
    object3d("ball", rubber, point3(-1m, 0m, 0m)).shaping("tall", [shapeKey(0s, 0), shapeKey(1s, 1)])
], view)
video Test { sequence [sceneShot(set, 1s)] }
export Test to "test.mp4" at 24fps`);
  writeFileSync(join(root, 'puppet.glb'), readFileSync(new URL('fixtures/rigged-simple.glb', import.meta.url)));
  return root;
}

async function assertFrozen(bytes, expected) {
  const doc = await valid(bytes);
  assert.equal(doc.skins, undefined);
  assert.equal(doc.animations, undefined);
  const { scene } = await load(bytes);
  for (const object of expected.objects) {
    const mesh = scene.getObjectByName(object.id);
    assert.equal(mesh.morphTargetInfluences, undefined);
    assert.deepEqual(mesh.geometry.attributes.position.array, meshBuffers(object.mesh).positions);
  }
  assert.ok(scene.getObjectByName('ball').geometry.boundingBox.max.y > 1.49);
}

test('a GLB snapshot requires one 3D frame and rejects incompatible picture and sound flags', t => {
  const root = fixture(t, rig);
  const project = loadProject(root), target = project.target('Test');
  for (const options of [{ spatial: 2 }, { temporal: 1 }, { exr: true }, { audioOnly: true },
    { stems: true }, { pngOnly: true }, { renderer: 'webgl' }, { frame: 24 }, { range: '0:2' }]) {
    assert.throws(() => render(project, target, { frame: 1, glb: true, ...options }), { code: 'RG405' });
  }
  for (const kind of ['grid', 'layered', 'media']) assert.throws(() => stageForGlb({ kind }, 180, 180), { code: 'RG405' });
  assert.throws(() => openProject(root).film('Test').frameGlb(-1), { code: 'RG405' });
  const planned = estimateRender(prepareRender(project, target, { frame: 1, glb: true }));
  assert.equal(planned.kind, 'glb');
  assert.deepEqual(planned.range, [1, 2]);
  assert.equal(planned.scene.camera, 'Camera-2');
});

// Ask the Three.js mixer for each frame. Compare triangle corners after
// morphing, skinning and world transforms, even if vertex welding differs.
async function playback(root, bytes, first, last, tolerance = 0.00001) {
  const track = film(root);
  const { scene, animations } = await load(bytes);
  const mixer = new AnimationMixer(scene);
  const [clip] = animations;
  close([clip.duration], [(last - first) / 24]);
  mixer.clipAction(clip).play();
  let largest = 0;
  for (let tick = first; tick < last; tick++) {
    mixer.setTime((tick - first) / 24);
    scene.updateMatrixWorld(true);
    const expected = track.sample(core.fraction(BigInt(tick), 24n));
    for (const object of expected.objects) {
      const rootNode = scene.getObjectByName(object.id + '-skin') ??
        scene.getObjectByName(object.id + '-geometry') ?? scene.getObjectByName(object.id);
      const nodes = rootNode.isMesh ? [rootNode] : rootNode.children.filter(child => child.isMesh);
      const { positions, groups } = meshBuffers(object.mesh);
      assert.equal(nodes.length, groups.length, object.id);
      const yaw = object.yaw * Math.PI / 180;
      const offset = new Vector3(...object.position), up = new Vector3(0, 1, 0);
      const point = new Vector3(), actual = new Vector3();
      for (const [group, { indices }] of groups.entries()) {
        const node = nodes[group];
        assert.equal(node.geometry.index.count, indices.length, object.id);
        for (let i = 0; i < indices.length; i++) {
          point.fromArray(positions, indices[i] * 3).applyAxisAngle(up, yaw).multiplyScalar(object.scale).add(offset);
          node.getVertexPosition(node.geometry.index.getX(i), actual).applyMatrix4(node.matrixWorld);
          const distance = point.distanceTo(actual);
          largest = Math.max(largest, distance);
          if (!(distance < tolerance)) assert.fail(`${object.id} group ${group} tick ${tick} corner ${i} differs by ${distance}m`);
        }
      }
    }
  }
  return largest;
}

test('an animated shot preserves parented rotation through 180 degrees and can be trimmed between frames', async t => {
  const root = fixture(t, rig);
  const api = openProject(root).film('Test');
  const bytes = api.animationGlb();
  const doc = await valid(bytes);
  const [animation] = doc.animations;
  assert.equal(new Set(animation.samplers.map(sampler => sampler.input)).size, 1);
  assert.equal(animation.channels.length, 4);
  const worst = await playback(root, bytes, 0, 24);
  const trimmed = api.animationGlb(5, 21);
  await valid(trimmed);
  assert.ok(worst < 1e-6);
  assert.ok(await playback(root, trimmed, 5, 21) < 1e-6);
  const project = loadProject(root);
  const result = render(project, project.target('Test'), { glb: true, shot: 'pan' });
  assert.deepEqual(result.range, [0, 24]);
  assert.equal(result.sha256, hash(bytes));
  const range = render(project, project.target('Test'), { glb: true, range: '5:21' });
  assert.equal(range.sha256, hash(trimmed));
  assert.notEqual(range.output, result.output);
  assert.throws(() => api.animationGlb(3, 3), { code: 'RG405' });
});

test('a GLB animation plays two independent skins sharing one mesh, plus a morph, at every film sample', async t => {
  const root = puppetScene(t);
  const api = openProject(root).film('Test');
  const bytes = api.animationGlb();
  const doc = await valid(bytes);
  assert.equal(doc.skins.length, 2);
  assert.equal(doc.skins[0].inverseBindMatrices, doc.skins[1].inverseBindMatrices);
  assert.equal(doc.meshes.length, 2);
  assert.ok(doc.animations[0].channels.some(channel => channel.target.path === 'weights'));
  assert.ok(await playback(root, bytes, 0, 24) < 0.00001);
  assert.ok(await playback(root, api.animationGlb(7, 18), 7, 18) < 0.00001);
  const held = await valid(api.animationGlb(12, 13));
  const ball = held.nodes.find(node => node.name === 'ball');
  assert.deepEqual(ball.weights, [0.5]);
  assert.equal(held.meshes[ball.mesh].weights, undefined);
});

test('camera motion and zoom use node channels and the glTF animation pointer, with no blend across cuts', async t => {
  const shot = 'sceneShot(set, 1s).withViews([viewKey(0s, view), viewKey(1s, finish)])';
  const source = rig.replace('video Test', 'const finish = orthographic(point3(1m, 3m, 0.5m), origin, 2m).rolled(35deg)\nvideo Test')
    .replace('sceneShot(set, 1s).shot("pan")', shot + ', sceneShot(set, 1s)');
  const root = fixture(t, source);
  const api = openProject(root).film('Test');
  assert.throws(() => api.animationGlb(), { code: 'RG405', message: /single shot/ });
  assert.throws(() => api.animationGlb(23, 25), { code: 'RG405' });
  const bytes = api.animationGlb(0, 24, 160, 90);
  const doc = await valid(bytes);
  assert.ok(doc.extensionsUsed.includes('KHR_animation_pointer'));
  const cameraTracks = doc.animations[0].channels.filter(ch => ch.target.path === 'pointer');
  assert.deepEqual(cameraTracks.map(ch => ch.target.extensions.KHR_animation_pointer.pointer),
    ['/cameras/0/orthographic/xmag', '/cameras/0/orthographic/ymag']);
  const { scene, animations, cameras: [camera] } = await load(bytes);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[0]).play();
  const track = film(root);
  for (let tick = 0; tick < 24; tick++) {
    mixer.setTime(tick / 24);
    scene.updateMatrixWorld(true);
    const view = track.cameraAt(core.fraction(BigInt(tick), 24n));
    close(camera.position.toArray(), view.eye);
    close(camera.getWorldDirection(new Vector3()).toArray(), graphics.cameraBasis(view).forward);
    for (const [axis, ch] of cameraTracks.entries()) {
      const accessor = doc.accessors[doc.animations[0].samplers[ch.sampler].output];
      const start = bytes.readUInt32LE(12) + 28 + doc.bufferViews[accessor.bufferView].byteOffset;
      close([bytes.readFloatLE(start + tick * 4)], [view.size / 2 * (axis ? 1 : 160 / 90)]);
    }
  }
});

test('a Riffglass joint motion with coupled pitch, roll and yaw stays editable across a loop', async t => {
  const root = fixture(t, `const bones = skeleton([
    joint("root", point3(0m, 0m, 0m)),
    joint("hinge", point3(0m, 1m, 0m), parent = "root")
])
const twist = jointMotion(0.5s, [
    jointKey(0s, "root"), jointKey(0.2s, "root", yaw = 66deg), jointKey(0.5s, "root"),
    jointKey(0s, "hinge"), jointKey(0.35s, "hinge", pitch = 44deg, yaw = 30deg, roll = 70deg), jointKey(0.5s, "hinge")
])
const actor = box(0.4m, 2m, 0.3m).at(0m, 1m, 0m).skinned(bones).withClip("twist", twist)
const view = perspective(point3(2m, 1m, 5m), point3(0m, 1m, 0m), 55deg)
const stage = scene3d([object3d("arm", actor, point3(1m, 0m, 0m), roll = 15deg).playing("twist")], view)
video Test { sequence [sceneShot(stage, 1s)] }
export Test to "test.mp4" at 24fps`);
  const bytes = openProject(root).film('Test').animationGlb();
  const doc = await valid(bytes);
  assert.equal(doc.skins[0].joints.length, 2);
  assert.ok(await playback(root, bytes, 0, 24) < 0.00001);
});

test('two independently blended joints survive a take and a sampled GLB at every film tick', async t => {
  const root = fixture(t, `const origin = point3(0m, 0m, 0m)
const bones = skeleton([joint("base", origin), joint("elbow", point3(0m, 1m, 0m), "base")])
const raise = jointMotion(1s, [jointKey(0s, "base"), jointKey(1s, "base", yaw = 165deg, roll = -42deg)])
const bend = jointMotion(0.5s, [jointKey(0s, "elbow"), jointKey(0.25s, "elbow", pitch = 88deg, roll = 70deg), jointKey(0.5s, "elbow")])
const arm = box(0.4m, 2m, 0.3m).at(0m, 1m, 0m).skinned(bones).withClip("up", raise).withClip("fold", bend)
const view = perspective(point3(2m, 1m, 5m), origin, 55deg)
const set = scene3d([
    object3d("left", arm, origin).playing("up", -150ms).blendClip("fold", 0.6, 250ms),
    object3d("right", arm, point3(1m, 0m, 0m), roll = 15deg).playing("up").crossfade("fold", 170ms, 540ms)
], view)
record State(tick: Int)
system step(s: State, keys: WorldInput) -> State { return State(keys.tick) }
fn draw(s: State) -> Scene3D { return set }
game Demo { initial = State(0) step = step draw = draw tickRate = 12 }
export Demo to "demo.html"
input run = takeFile("takes/arms.take")
video Test { sequence [sceneShot(set, 1s)] }
video Review { sequence [run.window(0s, 1s).interpolated()] }
export Test to "test.mp4" at 24fps
export Review to "review.mp4" at 24fps`);
  writeFileSync(join(root, 'input.json'), '{"commands":[{"keys":[],"ticks":12}]}');
  capture(loadProject(root), 'Demo', 'takes/arms.take', undefined, 'input.json');
  for (const target of ['Test', 'Review']) {
    const bytes = openProject(root).film(target).animationGlb();
    const doc = await valid(bytes);
    assert.equal(doc.skins.length, 2);
    const worst = await playback(root, bytes, 0, 24);
    t.diagnostic(`${target} maximum distance ${worst} m`);
    assert.ok(worst < 1e-5);
  }
});

test('recorded poses are exportable inside a stable part of a run and a mesh change stops animation', async t => {
  const root = fixture(t, projectText);
  writeFileSync(join(root, 'set.glb'), rigFile());
  writeFileSync(join(root, 'input.json'), '{"commands":[{"ticks":4,"keys":[]}]}');
  capture(loadProject(root), 'Gallery', 'takes/visit.take', undefined, 'input.json');
  const api = openProject(root).film('Review');
  assert.throws(() => api.animationGlb(), { code: 'RG405', message: /Frame 4 changes/ });
  const doc = await valid(api.animationGlb(4, 6));
  assert.equal(doc.animations, undefined);
  assert.equal(doc.scenes[0].extras.riffglass.animation.channels, 0);
});

test('a long game take keeps two independent skeletons for sub-tick sampling and GLB export', async t => {
  const root = puppetScene(t);
  const program = join(root, 'main.rg');
  writeFileSync(program, readFileSync(program, 'utf8').replace('scale = 0.68', 'scale = 0.68, roll = 23deg') + `
record State(tick: Int)
system advance(state: State, input: WorldInput) -> State { return State(input.tick) }
fn draw(state: State) -> Scene3D { return set }
game Cast { initial = State(0) step = advance draw = draw tickRate = 12 }
export Cast to "play/cast.html"
input run = takeFile("takes/cast.take")
video Film { sequence [run.window(0s, 1s).interpolated()] }
video Held { sequence [run.window(0s, 1s)] }
export Film to "cut.mp4" at 24fps
export Held to "held.mp4" at 24fps
`);
  writeFileSync(join(root, 'drive.json'), JSON.stringify({ commands: [{ ticks: 512, keys: [] }] }));
  const recorded = capture(loadProject(root), 'Cast', 'takes/cast.take', undefined, 'drive.json');
  const take = JSON.parse(readFileSync(join(root, recorded.output)));
  assert.equal(take.scene.assets.length, 2);
  assert.equal(take.samples.length, 513);
  assert.deepEqual(take.samples.at(-1)[2][1][7], { clip: 'clip-1', from: '9/50' });
  assert.equal(take.samples[0][2][1][8].tilt.length, 4);
  const api = openProject(root).film('Film');
  const bytes = api.animationGlb();
  const doc = await valid(bytes);
  assert.equal(doc.skins.length, 2);
  assert.equal(doc.meshes.length, 2);
  // Compare the imported animation to the original scene, independent of capture.
  const maximum = await playback(root, bytes, 0, 24);
  t.diagnostic(`${take.samples.length} ticks, ${JSON.stringify(take).length} characters, maximum animated error ${maximum} m`);
  assert.ok(maximum < 0.00001);
  const direct = film(root), held = film(root, 'Held'), smooth = film(root, 'Film');
  for (const frame of [19, 1, 23, 0, 13, 2, 9]) {
    const before = core.fraction(BigInt(frame & ~1), 24n), now = core.fraction(BigInt(frame), 24n);
    assert.deepEqual(held.sample(now).objects[1].mesh, direct.sample(before).objects[1].mesh);
    assert.deepEqual(smooth.sample(now).objects[1].mesh, direct.sample(now).objects[1].mesh);
  }
});

const weightStudy = `const origin = point3(0m, 0m, 0m)
const center = joint("center", origin)
const pins = skeleton([
    center, joint("a", origin, "center"), joint("b", origin, "center"),
    joint("c", origin, "center"), joint("d", origin, "center")
])
const turn = jointMotion(1s, [
    jointKey(0s, "a"), jointKey(1s, "a", roll = 70deg),
    jointKey(0s, "d"), jointKey(1s, "d", pitch = -32deg)
])
const custom = [
    influence("d", fieldInput("x").smoothstep(-0.5, 0.5)),
    influence("c", fieldValue(0.25)), influence("b", fieldValue(0.25)),
    influence("a", fieldValue(0.25)), influence("center", fieldValue(0.25))
]
const panel = sheet(1m, 1m, 2, 2)
const Weighted = panel.skinned(pins).withClip("turn", turn).withWeights(custom)
const eye = orthographic(point3(0m, 3m, 1m), origin, 1.6m)
const set = scene3d([object3d("wing", Weighted, origin).playing("turn")], eye)
export Weighted to "wing.glb"
video Test { sequence [sceneShot(set, 1s)] }
export Test to "study.mp4" at 24fps
record State(tick: Int)
system step(s: State, keys: WorldInput) -> State { return State(keys.tick) }
fn draw(s: State) -> Scene3D { return set }
game Demo { initial = State(0) step = step draw = draw tickRate = 24 }
export Demo to "demo.html"
input run = takeFile("takes/wing.take")
video Review { sequence [run.window(0s, 1s).interpolated()] }
export Review to "review.mp4" at 24fps
`;

test('painted joints use the four strongest weights at rest and keep them in GLB, playback and game takes', async t => {
  const root = fixture(t, weightStudy);
  const project = loadProject(root);
  const [part] = project.plan(project.target('Weighted')).value;
  const at = new Set();
  for (const [i, face] of graphics.faces(part).entries()) for (const [j, [x]] of face.points.entries()) {
    const links = part.bind[i][j];
    const sum = links.reduce((n, p) => n + p[1], 0);
    assert.equal(links.length, 4);
    assert.ok(Math.abs(sum - 1) < 1e-12);
    assert.deepEqual(links.map(([joint]) => joint), x < 0 ? [0, 1, 2, 3] : [4, 0, 1, 2]);
    assert.equal(links[0][1], x < 0 ? 0.25 : x === 0 ? 0.4 : 4 / 7);
    at.add(x);
  }
  assert.equal(at.size, 3);
  const model = openProject(root).film('Test').animationGlb();
  const doc = await valid(model);
  assert.equal(doc.skins[0].joints.length, 5);
  assert.ok(await playback(root, model, 0, 24) < 0.000001);
  writeFileSync(join(root, 'trial.json'), '{"commands":[{"ticks":24,"keys":[]}]}');
  const result = capture(project, 'Demo', 'takes/wing.take', undefined, 'trial.json');
  const take = JSON.parse(readFileSync(join(root, result.output)));
  assert.deepEqual(take.scene.assets[0][0].bind, part.bind);
  const review = openProject(root).film('Review').animationGlb();
  assert.ok(await playback(root, review, 0, 24) < 0.000001);
  for (const bad of [undefined, [[[0, 1]]], part.bind.map(face => face.map(() => [[0, 0.3], [1, 0.4]]))]) {
    take.scene.assets[0][0].bind = bad;
    assert.throws(() => validateTake(take, 'takes/wing.take'), { code: 'RG305' });
  }
});

test('named weight edits separate coincident panels and preserve automatic and painted neighbors', async t => {
  const body = `merge([panel.namedPart("body"), panel.namedPart("wing/l"), panel.namedPart("wing/r")])
    .skinned(pins).withClip("turn", turn)
    .withWeights([influence("a", fieldValue(1))], part = "wing/l")
    .withWeights([influence("d", fieldValue(1))], "wing/r")`;
  const study = weightStudy.replace('panel.skinned(pins).withClip("turn", turn).withWeights(custom)', body);
  const root = fixture(t, study);
  const project = loadProject(root);
  const mesh = project.plan(project.target('Weighted')).value;
  const auto = core.prepareSkin(mesh.map(({ bind, ...part }) => part));
  assert.deepEqual(mesh[0].bind, auto[0].bind);
  for (const [index, joint] of [[1, 1], [2, 4]]) {
    assert.equal(mesh[index].skin, mesh[0].skin);
    for (const face of mesh[index].bind) for (const corner of face) assert.deepEqual(corner, [[joint, 1]]);
  }
  const movie = openProject(root).film('Test').animationGlb();
  await valid(movie);
  assert.ok(await playback(root, movie, 0, 24) < 1e-6);
  writeFileSync(join(root, 'trial.json'), '{"commands":[{"ticks":24,"keys":[]}]}');
  const result = capture(project, 'Demo', 'takes/wing.take', undefined, 'trial.json');
  validateTake(JSON.parse(readFileSync(join(root, result.output))), result.output);
  const review = openProject(root).film('Review').animationGlb();
  assert.ok(await playback(root, review, 0, 24) < 1e-6);
  writeFileSync(join(root, 'main.rg'), study.replace('part = "wing/l"', 'part = "wing"'));
  const invalid = loadProject(root);
  assert.throws(() => invalid.plan(invalid.target('Weighted')), { code: 'RG430', message: /No mesh part/ });
});

test('painted joints use primary UVs at texture seams and reject uncovered points and changing inputs', t => {
  const root = fixture(t, weightStudy);
  const evaluate = expression => {
    writeFileSync(join(root, 'main.rg'), weightStudy.replace('panel.skinned(pins).withClip("turn", turn).withWeights(custom)', expression));
    const project = loadProject(root);
    return project.plan(project.target('Weighted')).value[0];
  };
  const weighted = terms => 'panel.skinned(pins).withWeights([' + terms + '])';
  const [u, other] = ['fieldInput("u")', 'fieldInput("u").oneMinus()'];
  const seam = evaluate(weighted(`influence("b", ${u}), influence("a", ${other})`)
    .replace('panel.', 'box(1m, 1m, 1m).uvRegion(0.25, 0, 0.5, 1).'));
  const found = new Map();
  for (const [i, face] of graphics.faces(seam).entries()) for (const [j, p] of face.points.entries()) {
    const [first, second] = seam.bind[i][j];
    assert.deepEqual([first[1], second[1]], [0.75, 0.25]);
    assert.equal(first[0], seam.uvs[i][j][0] === 0.25 ? 1 : 2);
    if (!found.has(p.join())) found.set(p.join(), new Set());
    found.get(p.join()).add(first[0]);
  }
  assert.ok([...found.values()].some(names => names.size === 2));
  for (const [given, pattern] of [
    ['panel.withWeights(custom)', /skinned mesh/],
    [weighted('influence("lost", fieldValue(1))'), /Unknown joint/],
    [weighted('influence("a", fieldValue(1)), influence("a", fieldValue(1))'), /Duplicate/],
    [weighted('influence("a", fieldInput("x"))'), /No positive/],
    ...['time', 'nx', 'ny', 'nz', 'facing'].map(input => [weighted(`influence("a", fieldInput("${input}"))`), /rest position/]),
  ]) assert.throws(() => evaluate(given), { message: pattern });
});

test('quantized instances keep their pivot through parent rotation, translation, and changing scale', async t => {
  const shape = 'roundedBox(0.815m, 0.392m, 0.241m, 0.069m, 3).at(0.32m, 0.04m, -0.17m).quantized()';
  const root = fixture(t, rig.replace('box(0.8m, 0.4m, 0.2m)', shape));
  const film = openProject(root).film('Test');
  const bytes = film.animationGlb();
  const file = await valid(bytes);
  assert.equal(file.meshes.length, 1);
  assert.equal(file.nodes.filter(node => node.mesh === 0).length, 2);
  assert.ok(file.extensionsRequired.includes('KHR_mesh_quantization'));
  assert.ok(await playback(root, bytes, 0, 24, 0.0001) < 0.0001);
  await valid(film.frameGlb(0));
});

test('quantization keeps rest coordinates and animated shape deltas in their original space', async t => {
  const root = puppetScene(t, '.quantized()');
  const bytes = openProject(root).film('Test').animationGlb();
  const file = await valid(bytes);
  assert.ok(file.extensionsRequired.includes('KHR_mesh_quantization'));
  for (const model of file.meshes) {
    const { attributes } = model.primitives[0];
    assert.equal(file.accessors[attributes.POSITION].componentType, 5126);
    assert.equal(file.accessors[attributes.NORMAL].componentType, 5120);
    if (attributes.WEIGHTS_0 !== undefined) {
      const weights = file.accessors[attributes.WEIGHTS_0];
      assert.equal(weights.componentType, 5123);
      assert.equal(weights.normalized, true);
    }
  }
  assert.ok(await playback(root, bytes, 0, 24, 0.0001) < 0.0001);
});

test('quantizing a faint influence to zero clears its joint slot', async t => {
  const source = weightStudy.replace('.withWeights(custom)',
    '.withWeights([influence("a", fieldValue(1)), influence("d", fieldValue(0.000003))]).quantized()');
  const root = fixture(t, source);
  const project = loadProject(root);
  const [part] = project.plan(project.target('Weighted')).value;
  assert.equal(part.bind[0][0][1][0], 4);
  assert.ok(part.bind[0][0][1][1] > 0);
  const bytes = openProject(root).film('Test').animationGlb();
  const doc = await valid(bytes);
  const { WEIGHTS_0 } = doc.meshes[0].primitives[0].attributes;
  assert.equal(doc.accessors[WEIGHTS_0].componentType, 5123);
  assert.ok(await playback(root, bytes, 0, 24, 0.00001) < 0.00001);
});

test('animated GLB directs morph weights to each skin mesh while its bones retain the instance transform', async t => {
  const root = fixture(t, `const head = ${voice}
const view = perspective(point3(3m, 2m, 6m), point3(0m, 1m, 0m), 38deg)
const set = scene3d([
    object3d("left", head, point3(-1m, 0.13m, 0.35m), yaw = 36deg).playing("call"),
    object3d("right", head, point3(1m, 0m, -0.63m), scale = 0.7).playing("call", 0.25s)
        .crossfade("rest", 0.75s, 0.5s)
], view)
video Test { sequence [sceneShot(set, 2s)] }
export Test to "call.mp4" at 24fps`);
  const api = openProject(root).film('Test');
  for (const [from, end] of [[0, 48], [9, 30]]) {
    const bytes = api.animationGlb(from, end);
    const doc = await valid(bytes);
    const weights = doc.animations[0].channels.filter(c => c.target.path === 'weights');
    assert.equal(weights.length, 2);
    assert.equal(doc.meshes.length, 1);
    assert.equal(doc.meshes[0].weights, undefined);
    assert.equal(doc.skins.length, 2);
    for (const { target } of weights) {
      const node = doc.nodes[target.node];
      assert.equal(node.mesh, 0);
      assert.ok(Number.isInteger(node.skin));
      assert.equal(node.weights.length, 2);
    }
    assert.ok(await playback(root, bytes, from, end) < 0.00001);
  }
});

test('two unwrapped keys survive five clockwise turns, including a trimmed GLB in Three.js', async t => {
  const source = rig.replace('-170deg, 0.5, pitch = 25deg)\n    ])',
    '-1630deg, 0.5, pitch = 25deg)\n    ], rotation = "unwrapped")');
  const root = fixture(t, source);
  const shot = film(root);
  for (let frame = 0; frame < 24; frame++) {
    const spin = shot.sample(core.fraction(BigInt(frame), 24n)).objects.find(o => o.id === 'Sun');
    assert.ok(Math.abs(spin.yaw - ((170 - 75 * frame) % 360 + 360) % 360) < 1e-9);
  }
  const bytes = openProject(root).film('Test').animationGlb(2, 23);
  await valid(bytes);
  assert.ok(await playback(root, bytes, 2, 23) < 1e-6);
});
