import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { DataTexture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { pngPixels } from '../src/png-input.mjs';
import { core, loadProject } from '../src/project.mjs';
import { rayScene } from '../src/ray-scene.mjs';

const example = join(import.meta.dirname, '../docs/examples/sable-pass');

test('Blackwater pursuit keeps nominal tire contact against the rendered road', t => {
  const project = loadProject(example);
  const edit = core.timeline(project.plan(project.target('BlackwaterPursuit')).value);
  const sample = frame => edit.sample(core.tickTime(frame, 24));
  const land = sample(0).objects.filter(object => object.id.startsWith('bw-ground-'));
  const road = rayScene(land, part => graphics.faces(part, true), new WeakMap(), false);
  const nominalRadius = 0.335;
  const gaps = [];
  assert.equal(core.show(edit.duration), '29/8');

  for (let frame = 0; frame < 87; frame++) {
    const wheels = sample(frame).objects.filter(object => object.id.startsWith('bw-wheel-'));
    assert.equal(wheels.length, 4);
    for (const { id, position: [x, y, z] } of wheels) {
      const depth = road.cast([x, 5, z], [0, -1, 0], 0, 8, {});
      const gap = y - nominalRadius - (5 - depth);
      assert.ok(Math.abs(gap) < 0.015, `Frame ${frame} ${id} has a nominal contact gap of ${gap}m`);
      gaps.push(Math.abs(gap));
    }
  }

  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  assert.ok(mean < 0.002);
  t.diagnostic(`Mean absolute contact error ${(mean * 1000).toFixed(2)}mm over ${gaps.length} samples`);
});

test('Blackwater RS keeps the chassis, suspension and camera cut on one clock', t => {
  const project = loadProject(example);
  const { value, fps } = project.plan(project.target('BlackwaterRS'));
  const edit = core.timeline(value);
  const sample = frame => edit.sample(core.tickTime(frame, 60));
  assert.equal(core.show(fps), '60');
  assert.deepEqual(edit.shots.map(({ name, start, end }) => [name, core.show(start), core.show(end)]),
    [['approach', '0', '3/2'], ['pursuit', '3/2', '51/10']]);
  const atCut = sample(90);
  const before = edit.sample(core.decimal(1.49999));
  const car = scene => scene.objects.find(o => o.id === 'bw-car');
  const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  assert.ok(distance(car(before).position, car(atCut).position) < 0.001);
  assert.ok(distance(before.view.eye, atCut.view.eye) > 6);
  // Integrate the authored pitch, including its full turns. The shortest
  // orientation arc alone cannot tell a rotating wheel from a held one.
  const nodes = edit.segments[0].clip.scene.nodes;
  const track = id => nodes.find(o => o.id === id).keys;
  const driver = track('bw-driver');
  const front = track('bw-wheel-fr');
  const rear = track('bw-wheel-rr');
  assert.equal(front.length, 121);
  assert.ok(front[0].angles[0] > 10 && front.at(-1).angles[0] < 0);
  assert.ok(rear.every(k => k.angles[0] === 0));
  let metres = 0;
  for (let i = 1; i < driver.length; i++) {
    metres += distance(driver[i].pose.position, driver[i - 1].pose.position);
    for (const hub of [front, rear]) {
      const key = hub[4 * i];
      assert.equal(core.compare(key.time, driver[i].time), 0);
      assert.ok(Math.abs(metres + key.angles[1] * Math.PI / 180 * 0.335) < 1e-6);
    }
  }
  t.diagnostic(`Chassis path ${metres.toFixed(3)} m, tread travel at constant nominal speed ${(13.7 * 3.6).toFixed(3)} m`);
  const land = atCut.objects.filter(o => o.id.startsWith('bw-ground-'));
  const road = rayScene(land, part => graphics.faces(part, true), new WeakMap(), false);
  const gaps = [];
  for (let frame = 0; frame < 306; frame++) {
    const scene = sample(frame);
    const wheels = scene.objects.filter(o => o.id.startsWith('bw-wheel-'));
    assert.equal(wheels.length, 4);
    assert.equal(scene.light.spheres.length, 8);
    assert.equal(edit.shutterAt(core.tickTime(frame, 60)), 152);
    for (const { position: [x, y, z] } of wheels) {
      const depth = road.cast([x, 5, z], [0, -1, 0], 0, 8, {});
      gaps.push(Math.abs(y - 0.335 - (5 - depth)));
    }
  }
  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  const max = Math.max(...gaps);
  t.diagnostic(`Absolute error at ${gaps.length} mounts, mean ${(mean * 1000).toFixed(2)} mm, peak ${(max * 1000).toFixed(2)} mm`);
  assert.ok(mean < 0.001 && max < 0.008);
  const poses = scene => scene.objects.filter(o => o.id.startsWith('wake-') || o.id.startsWith('bw-wheel-'))
    .map(({ id, position, yaw, turns, scale }) => [id, position, yaw, turns, scale]);
  assert.ok(poses(atCut).length > 4);
  assert.deepEqual(poses(sample(90)), poses(atCut));
});

test('Blackwater RS resolves all six lighting and geometry features in both shots', () => {
  const p = loadProject(example);
  const edit = core.timeline(p.plan(p.target('BlackwaterRS')).value);
  for (const [frame, exposure] of [[55, 1.23], [155, 0.92]]) {
    const { objects, light, view } = edit.sample(core.tickTime(frame, 60));
    const firs = objects.filter(o => /^bw-(fir|copse)-/.test(o.id));
    assert.equal(firs.length, 374);
    assert.equal(new Set(firs.map(o => o.instance?.mesh ?? o.mesh)).size, 2);
    const tiles = objects.filter(o => o.id.startsWith('bw-ground-'));
    assert.equal(tiles.length, 24);
    for (const { mesh: [tile] } of tiles) {
      assert.deepEqual(tile.repeat, [30, 45]);
      const maps = [tile.texture, tile.normalMap, tile.surfaceMap];
      assert.equal(new Set(maps.map(m => m.id)).size, 3);
      assert.ok(maps.every(m => m.width === 512 && m.height === 512));
    }
    const pool = objects.find(o => o.id === 'bw-pool').mesh[0];
    assert.ok(pool.mirror.planar && pool.mirror.blur > 0);
    const body = objects.find(o => o.id === 'bw-car').mesh;
    assert.ok(body.some(p => p.key === 'glass' && p.opacity > 0 && p.opacity < 1));
    const lamps = body.filter(p => p.material?.emissive && p.material.emissive !== '#000000');
    assert.ok(lamps.length >= 8);
    assert.ok(light.bloom.strength > 0 && light.bloom.threshold > 0);
    assert.ok(light.mist.steps >= 14 && light.shadows > 0 && light.mist.anisotropy > 0);
    assert.equal(light.tone, 'aces');
    assert.equal(light.exposure, exposure);
    assert.ok(light.image.texture.rgbe && view.lens.joint);
  }
});

test('Blackwater RS body, wheel and both tree meshes pass glTF validation', async () => {
  for (const name of ['stage-car', 'stage-wheel', 'fir', 'fir-distant']) {
    const bytes = readFileSync(join(example, 'blackwater-assets', name + '.glb'));
    const { issues } = await validator.validateBytes(new Uint8Array(bytes));
    assert.equal(issues.numErrors + issues.numWarnings, 0, name + ': ' + JSON.stringify(issues.messages.slice(0, 3)));
  }
});

test('Three.js imports the assembled RS with glazing, coated paint, lamps and all four wheels', async () => {
  const project = loadProject(example);
  const car = meshBuffers(project.plan(project.target('BlackwaterCoupe')).value);
  const bytes = new Uint8Array(encodeGlb(car, 'BlackwaterCoupe'));
  const { issues } = await validator.validateBytes(bytes);
  assert.deepEqual([issues.numErrors, issues.numWarnings], [0, 0], JSON.stringify(issues.messages.slice(0, 3)));
  // Use the embedded PNG directly. Node lacks the browser's ImageBitmap loader.
  const loader = new GLTFLoader().register(parser => ({
    name: 'embedded-race-paint',
    async loadTexture(index) {
      const { textures, images } = parser.json;
      const { bufferView, mimeType } = images[textures[index].source];
      assert.equal(mimeType, 'image/png');
      const data = Buffer.from(await parser.getDependency('bufferView', bufferView));
      const pixels = pngPixels(data, 1024, 616);
      const vinyl = readFileSync(join(example, 'blackwater-assets/vinyl.png'));
      assert.ok(pixels?.equals(pngPixels(vinyl, 1024, 616)));
      return new DataTexture(pixels, 1024, 616);
    },
  }));
  const { scene } = await loader.parseAsync(bytes.buffer, '');
  const paint = new Map();
  let indices = 0;
  scene.traverse(o => {
    if (!o.isMesh) return;
    indices += (o.geometry.index ?? o.geometry.attributes.position).count;
    paint.set(o.material.name, o.material);
  });
  assert.equal(indices, car.groups.reduce((n, g) => n + g.indices.length, 0));
  for (const mount of ['front-left', 'front-right', 'rear-left', 'rear-right']) {
    assert.ok(paint.has('rs-' + mount + '/Sidewall'));
  }
  assert.ok(paint.get('glass')?.transparent && paint.get('glass').opacity < 1);
  assert.ok(paint.get('body')?.clearcoat > 0);
  assert.ok(paint.get('body').map?.isDataTexture);
  const materials = [...paint.values()];
  assert.ok(materials.some(m => m.anisotropy > 0));
  assert.ok(materials.filter(m => m.emissive.getHex() > 0).length >= 8);
});
