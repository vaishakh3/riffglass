import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { AnimationMixer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openProject } from 'riffglass';
import { scenePointers } from '../docs/examples/three-scene.mjs';
import { linearColor } from '../src/artifacts.mjs';
import { capture } from '../src/jobs.mjs';
import { hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = `const origin = point3(0m, 0m, 0m)
const shape = box(1m, 1m, 1m)
const units = [
    object3d("Camera", shape, origin), object3d("Sun", shape, origin),
    object3d("Spot", shape, origin), object3d("Point", shape, origin)
]
const eye = point3(1m, 2m, 3m)
const view = perspective(eye, origin, 26deg)
const set = scene3d(units, view)
video Zoom {
    sequence [sceneShot(set, 1s).withViews([
        viewKey(0s, view), viewKey(1s, perspective(eye, origin, 44deg))
    ])]
}
video Still { sequence [sceneShot(set, 1s)] }
export Zoom to "zoom.mp4" at 12fps
export Still to "still.mp4" at 12fps

record State(t: Int)
system step(s: State, input: WorldInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> Scene3D {
    let i = s.t
    var tint = "#ff8040"
    if i > 2 { tint = "#4080ff" }
    let lens = orthographic(point3(1m + 0.1m * i, 2m, 3m), origin, 4m - 0.2m * i)
    return scene3d(units, lens)
        .lit(eye, tint, 1.0 + 0.2 * i)
        .withLamp(eye, tint, 2.0 + 0.3 * i, 4m + 0.1m * i)
        .withSpot(eye, origin, tint, 3.0 + 0.2 * i, 6m - 0.1m * i, 24deg + 3deg * i, 0.1 + 0.05 * i)
        .withSpot(eye, origin, "#ffffff", 1, 6m, 44deg, 0.01 + 0.01 * i)
}
game Lights { initial = State(0) step = step draw = draw tickRate = 12 }
export Lights to "lights.html"
input run = takeFile("takes/light.take")
video Study { sequence [run.window(0s, 1s)] }
export Study to "study.mp4" at 12fps
`;

function setup(t, take = false) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-pointers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  if (take) {
    writeFileSync(join(root, 'drive.json'), JSON.stringify({ commands: [{ keys: [], ticks: 12 }] }));
    capture(loadProject(root), 'Lights', 'takes/light.take', undefined, 'drive.json');
  }
  return async (name, start = 0, end = 12) => {
    const bytes = openProject(root).film(name).animationGlb(start, end, 192, 108);
    const { issues } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
    return new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  };
}
const close = (a, b) => assert.ok(Math.abs(a - b) < 2e-6, a + ' vs ' + b);

test('a zoom with no moving nodes keeps a clock, interpolates, clamps and seeks backward', async t => {
  const load = setup(t);
  const gltf = await load('Zoom');
  const { cameras: [camera], animations: [clip] } = gltf;
  assert.equal(clip.tracks.length, 0);
  assert.equal(clip.duration, 0);
  const { duration, seek } = await scenePointers(gltf);
  assert.equal(duration, 1);
  assert.equal(camera.fov, 26);
  seek(0.5);
  close(camera.fov, 35);
  close(camera.projectionMatrix.elements[5], 1 / Math.tan(35 * Math.PI / 360));
  seek(2);
  close(camera.fov, 44 - 18 * 4 / 12 ** 3);
  seek(-2);
  close(camera.fov, 26);
  seek(0.5 / 12);
  close(camera.fov, 26 + 18 * 2 / 12 ** 3);
  assert.throws(() => seek(NaN), /finite/);
  assert.throws(() => seek(Infinity), /finite/);
  const still = await load('Still');
  const fixed = await scenePointers(still);
  assert.equal(fixed.duration, 0);
  fixed.seek(10);
  assert.equal(still.cameras[0].fov, 26);
});

test('a trimmed game take pairs orthographic zoom with sun, point, and two distinct spot light tracks', async t => {
  const gltf = await setup(t, true)('Study', 1, 10);
  const { scene, cameras: [camera], animations: [clip] } = gltf;
  const [sun, lamp, spot, rim] = scene.children.filter(n => n.isLight);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clip).play();
  assert.equal(scene.userData.riffglass.animation.pointers.length, 13);
  mixer.setTime(0.5);
  close(camera.position.x, 1.7);
  close(camera.top, 1.9); // Stock r187 holds lens, light intensity and angles.
  close(lamp.intensity, Math.PI * 2.3);
  close(spot.penumbra, 0.15);

  // Mesh names imitate camera and lamp names. Bind using glTF node indices,
  // even if an editor renamed or reordered a light after loading.
  for (const node of [sun, lamp, spot, rim]) node.name = 'renamed';
  scene.children.reverse();
  const { duration, seek } = await scenePointers(gltf);
  assert.equal(duration, 0.75);
  for (const i of [7, 3, 1, 8, 2, 4, 9, 5, 6]) {
    const time = (i - 1) / 12;
    mixer.setTime(time);
    seek(time);
    close(camera.position.x, 1 + i * 0.1);
    const h = 2 - 0.1 * i, w = h * 16 / 9;
    close(camera.left, -w);
    close(camera.right, w);
    close(camera.bottom, -h);
    close(camera.top, h);
    close(camera.projectionMatrix.elements[0], 1 / w);
    close(camera.projectionMatrix.elements[5], 1 / h);
    const color = linearColor(i <= 2 ? '#ff8040' : '#4080ff');
    for (const light of [sun, lamp, spot]) light.color.toArray().forEach((v, j) => close(v, color[j]));
    close(sun.intensity, Math.PI * (1 + i * 0.2));
    close(lamp.intensity, Math.PI * (2 + i * 0.3));
    close(lamp.distance, 4 + i * 0.1);
    close(spot.intensity, Math.PI * (3 + i * 0.2));
    close(spot.distance, 6 - i * 0.1);
    close(spot.angle, (24 + 3 * i) * Math.PI / 180);
    close(spot.penumbra, 0.1 + 0.05 * i);
    close(rim.angle, 44 * Math.PI / 180);
    close(rim.penumbra, 0.01 + 0.01 * i); // Only the inner angle varies.
  }
  seek(1.5 / 12);
  const red = linearColor('#ff8040'), blue = linearColor('#4080ff');
  sun.color.toArray().forEach((v, j) => close(v, (red[j] + blue[j]) / 2));
  close(spot.penumbra, 1 - (30 * 0.8 + 33 * 0.75) / (30 + 33));
});

test('only bounded embedded float tracks bind to known root properties', async t => {
  const gltf = await setup(t)('Zoom');
  const { parser, scene, cameras: [camera] } = gltf;
  const file = parser.json;
  const binary = await parser.getDependency('buffer', 0);
  const bad = async (edit, message) => {
    const json = structuredClone(file);
    const [clip] = json.animations;
    const [channel] = clip.channels;
    const sampler = clip.samplers[channel.sampler];
    const clock = json.accessors[sampler.input], data = json.accessors[sampler.output];
    const bytes = binary.slice(0);
    const values = a => new DataView(bytes, json.bufferViews[a.bufferView].byteOffset);
    edit({ json, clip, channel, sampler, data, clock, values });
    const testParser = { json, associations: parser.associations, getDependency: () => bytes };
    await assert.rejects(scenePointers({ ...gltf, parser: testParser }), message);
    assert.equal(camera.fov, 26);
  };
  await bad(({ channel }) => {
    channel.target.extensions.KHR_animation_pointer.pointer = '/cameras/0/__proto__/constructor';
  }, /unsupported target/);
  await bad(({ clip, channel }) => clip.channels.push(channel), /duplicate pointer/);
  await bad(({ channel }) => {
    channel.target.extensions.KHR_animation_pointer.pointer = '/cameras/0/orthographic/xmag';
  }, /unsupported target/);
  await bad(({ json }) => { json.buffers[0].uri = 'asset.bin'; }, /embedded/);
  await bad(({ sampler }) => { sampler.interpolation = 'STEP'; }, /linear/);
  await bad(({ data }) => { data.count = 1e8; }, /oversized/);
  await bad(({ data }) => { data.sparse = {}; }, /tightly packed/);
  await bad(({ json, data }) => { json.bufferViews[data.bufferView].byteOffset = -4; }, /buffer view/);
  await bad(({ data, values }) => values(data).setFloat32(4, NaN, true), /samples/);
  await bad(({ clock, values }) => values(clock).setFloat32(4, 0, true), /clock/);
  const child = scene.children.find(n => n.isMesh);
  assert.ok(child);
  child.attach(camera);
  await assert.rejects(scenePointers(gltf), /missing root/);
});

test('the projection comparison, still and film refer to the same Daybreak scene', () => {
  const folder = new URL('../docs/benchmarks/demos/crown/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('zoom.json', folder)));
  const movie = JSON.parse(readFileSync(new URL('verification.json', folder)));
  assert.equal(report.mainSha256, movie.mainSha256);
  assert.equal(report.glbSha256, movie.glb.sha256);
  assert.equal(report.blender.sha256, movie.glb.sha256);
  assert.equal(report.zoomCheck.samples, movie.glb.cameraSamples);
  assert.equal(report.blender.samples, movie.glb.cameraSamples);
  assert.ok(report.blender.peakRadiansVsStored < 1e-6);
  assert.ok(report.zoomCheck.peak.stockPixels > 85 && report.zoomCheck.peak.helperPixels < 0.001);
  assert.equal(report.capture.frame, movie.glb.cameraSamples - 1);
  assert.equal(hash(readFileSync(new URL('zoom.jpg', folder))), report.capture.sha256);
});
