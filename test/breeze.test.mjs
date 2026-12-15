import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnimationMixer, LoopOnce, Matrix4, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createBreeze } from '../docs/examples/breeze/create.mjs';
import { openProject } from '../src/api.mjs';
import { graphics } from '../src/artifacts.mjs';
import { reachable } from '../src/compiler.mjs';
import { applyControlPatch, controlPatch } from '../src/control-value.mjs';
import { inspectCamera } from '../src/framing.mjs';
import { positionRays } from '../src/ray-poses.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'breeze-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return createBreeze(join(directory, 'showroom'));
}

const fan = ['casing', 'speed', 'tilt', 'rise'];
const still = [...fan, 'glaze', 'surface', 'logo', 'cast', 'fill'];

test('Breeze carries only the assets and controls used by the four outputs', t => {
  const root = fixture(t);
  assert.throws(() => createBreeze(root), { code: 'EEXIST' });
  assert.deepEqual(readdirSync(join(root, 'lib')).sort(), ['fan.rg', 'finishes.rg', 'plant.rg']);
  const sdk = openProject(root);
  assert.deepEqual(sdk.targets().map(({ name }) => name), ['Breeze', 'Fan', 'Planter', 'Still']);
  const { program } = loadProject(root);
  for (const [name, expected] of Object.entries({ Breeze: [...still, 'time'], Fan: fan, Planter: ['glaze'], Still: still })) {
    const { id, settings } = program.exports.get(name);
    const actual = [...reachable(program, id, settings).values()].filter(d => d.control).map(d => d.name);
    assert.deepEqual(actual.sort(), [...expected].sort(), name);
  }
  for (const [model, part] of [['Fan', 'motor'], ['Planter', 'pot']]) {
    const glb = sdk.modelGlb(model, { editable: true });
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
    assert.ok(json.nodes.some(n => n.name === part), model);
  }
});

function scene(project, name) {
  const plan = project.plan(project.target(name));
  const timeline = core.timeline(plan.value);
  const sample = frame => timeline.sample(core.frameTime(frame, plan.fps));
  return { sample, duration: core.asNumber(timeline.duration) };
}

const rad = Math.PI / 180;

// The film sampler bakes tilt and roll into the mesh, leaving yaw and translation outside.
function corner(object, key) {
  const part = object.mesh.find(p => p.key === key);
  return new Vector3().fromArray(graphics.faces(part)[0].points[0]);
}

test('Control edits change the still, full turn, materials, rotor rate and shadows at both limits', t => {
  const root = fixture(t);
  const source = readFileSync(join(root, 'brief.rg'), 'utf8');
  const { declarations } = loadProject(root).program;
  const rays = positionRays(graphics.faces);
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' ≠ ' + b);
  for (const values of [
    { casing: '#027f95', speed: 0, tilt: -10, rise: 0.21, glaze: '#263154', surface: '#a6a255',
      logo: 'JULY', time: 2, cast: false, fill: 0 },
    { casing: '#d94422', speed: 90, tilt: 20, rise: 0.32, glaze: '#187759', surface: '#c38754',
      logo: 'GARDEN TERRACE', time: 10, cast: true, fill: 1 },
  ]) {
    const edits = Object.entries(values).map(([name, value]) =>
      controlPatch(source, declarations.get('brief.rg#' + name), value));
    const text = edits.sort((a, b) => b.offset - a.offset).reduce(applyControlPatch, source);
    const project = loadProject(root, new Map(), { overlay: new Map([['brief.rg', text]]) });
    const film = scene(project, 'Breeze'), photo = scene(project, 'Still');
    close(film.duration, values.time);
    close(photo.duration, 1 / 24);
    const node = (frame, id) => frame.objects.find(o => o.id === id);
    for (const frame of [film.sample(0), photo.sample(0)]) {
      const head = node(frame, 'head'), rotor = node(frame, 'rotor');
      close(head.position[1] - node(frame, 'fan').position[1], values.rise);
      close(rotor.position[1] - head.position[1], 0.081 * Math.sin(values.tilt * Math.PI / 180));
      close(2 * Math.atan2(rotor.turns.tilt[2], rotor.turns.tilt[3]) * 180 / Math.PI, 12 + values.speed * 6 * 0.037);
      assert.equal(head.mesh.find(p => p.key === 'motor').color, values.casing);
      assert.equal(node(frame, 'planter').mesh.find(p => p.key === 'pot').color, values.glaze);
      assert.equal(node(frame, 'desk').mesh[0].color, values.surface);
      const [[left, right]] = graphics.bounds(node(frame, 'title').mesh);
      assert.ok(values.logo === 'JULY' ? right - left < 0.12 : right - left > 0.20);
      assert.equal(Boolean(frame.light.shadows), values.cast);
      close(frame.light.panels[1].strength, values.fill * 8.5);
    }
    assert.deepEqual(node(film.sample(0), 'rotor').turns.tumble, [0, values.speed * 6]);
    // Track one blade around the tilted local axle. The cage follows the turntable only.
    const axis = new Vector3(0, 0, 1).applyAxisAngle(new Vector3(1, 0, 0), -values.tilt * rad);
    const blade = corner(node(film.sample(0), 'rotor'), 'copy1/vane');
    const guard = corner(node(film.sample(0), 'head'), 'guard');
    // A single visibility ray suffices here. Extent projects every posed triangle.
    for (let frame = 0; frame < values.time * 24; frame += values.time) {
      const pose = film.sample(frame);
      const expected = blade.clone().applyAxisAngle(axis, values.speed * 6 * rad * frame / 24);
      close(expected.distanceTo(corner(node(pose, 'rotor'), 'copy1/vane')), 0);
      close(guard.distanceTo(corner(node(pose, 'head'), 'guard')), 0);
      for (const id of ['title', 'planter', 'fan', 'platter', 'head', 'rotor']) {
        const report = inspectCamera(pose, id, 0.12, [1, 1], 320, 180, rays, 0.04);
        assert.deepEqual(report.subject.extent.outside, [], id + ' at frame ' + frame);
      }
    }
    const yaw = frame => node(film.sample(frame), 'fan').yaw;
    close((yaw(values.time * 6) - yaw(0) + 360) % 360, 90);
  }
});

test('Breeze replays both rotations in Three.js through the held final frame', async t => {
  const root = fixture(t);
  const source = openProject(root).film('Breeze');
  const film = scene(loadProject(root), 'Breeze');
  assert.deepEqual([source.frames, source.fps], [96, 24]);
  // Node has no image decoder for the desk textures. Keep the GLB bytes intact.
  const loader = new GLTFLoader().register(() => ({ name: 'geometry-only', loadTexture: async () => new Texture() }));
  const { scene: stage, animations: [clip] } = await loader.parseAsync(Uint8Array.from(source.animationGlb()).buffer, '');
  assert.equal(clip.duration, 4);
  const mixer = new AnimationMixer(stage);
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  for (let frame = 0; frame <= 96; frame += 0.5) {
    mixer.setTime(frame / 24);
    stage.updateMatrixWorld(true);
    const index = Math.min(frame, 95), seconds = index / 24;
    const fan = new Matrix4().makeRotationY((-26 + 90 * seconds) * rad).setPosition(0.139, 0.018, 0);
    const head = fan.clone().multiply(new Matrix4().makeTranslation(0, 0.242, 0));
    const rotor = head.clone().multiply(new Matrix4().makeTranslation(0, 0, 0.081))
      .multiply(new Matrix4().makeRotationZ((12 + 45 * 6 * (seconds + 0.037)) * rad));
    for (const [id, expected] of Object.entries({ fan, head, rotor })) {
      const actual = stage.getObjectByName(id).matrixWorld.elements;
      // Between samples, linear GLB tracks approximate the two simultaneous
      // rotations. The 81 mm axle sweeps 3.75° per frame (43.4 µm chord error).
      const midpoint = id === 'rotor' && frame % 1 !== 0 && frame < 95;
      const error = expected.elements.map((x, i) => Math.abs(x - actual[i]));
      assert.ok(Math.max(...error.slice(0, 12)) < (midpoint ? 0.002 : 1e-6), id + ' basis at ' + frame);
      assert.ok(Math.hypot(...error.slice(12, 15)) < (midpoint ? 5e-5 : 1e-6), id + ' origin at ' + frame);
    }
    // A parent transform alone cannot detect swapped blades or the guard turning with them.
    if (![0, 1, 17, 31, 32, 48, 95, 96].includes(frame)) continue;
    const pose = film.sample(index);
    const parts = { head: ['guard'], rotor: ['copy1/vane', 'copy2/vane', 'copy3/vane', 'copy4/vane'] };
    for (const [id, keys] of Object.entries(parts)) {
      const object = pose.objects.find(o => o.id === id);
      const world = new Matrix4().makeRotationY(object.yaw * rad).setPosition(...object.position);
      for (const key of keys) {
        const mesh = stage.getObjectByName(id).children.find(c => c.material.userData.riffglassPart === key);
        const point = corner(object, key).applyMatrix4(world);
        // Each part shares a POSITION table. Follow just its own triangle indices.
        const vertex = new Vector3(), { index: indices, attributes } = mesh.geometry;
        const found = indices.array.some(i =>
          vertex.fromBufferAttribute(attributes.position, i).applyMatrix4(mesh.matrixWorld).distanceTo(point) < 1e-6);
        assert.ok(found, key + ' at ' + frame + ' missed the sampled film corner');
      }
    }
  }
});

const demo = name => new URL('../docs/benchmarks/demos/breeze/' + name, import.meta.url);

test('South Wind delivery matches the measured master and the full frame comparison', () => {
  const render = JSON.parse(readFileSync(demo('render.json')));
  const proof = JSON.parse(readFileSync(demo('verify.json')));
  assert.equal(hash(readFileSync(demo('Breeze.mp4'))), proof.sha256);
  assert.deepEqual([render.target, render.frames, render.rate, render.duration, render.renderer.backend],
    ['Breeze', 96, '24', '4', 'webgl2']);
  assert.deepEqual([render.quality.temporal, render.quality.shutterDegrees, render.quality.rasterSize], [4, 90, [1280, 720]]);
  assert.equal(proof.comparison.frameDigest, render.frameDigest);
  assert.equal(proof.comparison.digestInManifest, true);
  assert.ok(proof.comparison.minSSIM > 0.99);
  assert.deepEqual(proof.video.range, [0, 96]);
  assert.equal(proof.audio.comparedSamples, 192000);
  assert.deepEqual(proof.audio.decoded.samplePeak, [0, 0]);
  assert.deepEqual(proof.warnings, []);
});

test('South Wind decodes to 96 frames with four seconds of stereo silence', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, () => {
  const path = fileURLToPath(demo('Breeze.mp4'));
  const { streams: [video, audio] } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-threads', '1', '-count_frames', '-show_streams', '-of', 'json', path,
  ]));
  assert.deepEqual([video.codec_name, video.width, video.height, video.avg_frame_rate,
    Number(video.nb_read_frames), video.color_space, video.color_range],
    ['h264', 1280, 720, '24/1', 96, 'bt709', 'tv']);
  assert.deepEqual([audio.codec_name, audio.channels, audio.sample_rate, audio.time_base, audio.duration_ts],
    ['aac', 2, '48000', '1/48000', 192000]);
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', path, '-vn', '-f', 's16le', '-']);
  assert.ok(pcm.length >= 192000 * 4);
  assert.equal(pcm.every(byte => byte === 0), true);
});
