import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { FloatType } from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { openProject } from 'riffglass';
import { matteID, objectMattes } from '../src/cryptomatte.mjs';
import { graphics } from '../src/artifacts.mjs';
import { plateExr } from '../src/film-plate.mjs';
import { estimateRender, prepareRender, render } from '../src/jobs.mjs';
import { encodeExr } from '../src/openexr.mjs';
import { core, loadProject } from '../src/project.mjs';
import { pictureQuality } from '../src/render-quality.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const source = `
const view = orthographic(point3(0m, 0m, 4m), point3(0m, 0m, 0m), height = 3m)
const tile = box(1.25m, 1m, 0.25m).paint("#000000").material(0, 1, "#ff0000", 5)
const scene = scene3d([object3d("cube", tile, point3(0m, 0m, 0m))], view, "#44aaee")
    .lit(point3(2m, 3m, 0.67m), "#ffffff", 0, "#ffffff", 0)
    .graded(0.17, "aces")
video Light {
    sequence [sceneShot(scene, 1s).pathTraced(samples = 4, bounces = 1, denoise = true).shot("tile").withShutter(72deg)]
}
export Light to "light.mp4" at 6fps
video Layers {
    sequence [sceneShot(scene, 1s).pathTraced(2).overlay(sceneShot(scene, 0.5s), at = 0.5s, width = 0.4, height = 0.4)]
}
export Layers to "layers.mp4" at 6fps
video Cut {
    sequence [sceneShot(scene, 0.5s).pathTraced(2), sceneShot(scene, 0.5s)]
}
export Cut to "cut.mp4" at 6fps
`;
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-exr-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  return loadProject(root);
}

function decode(b) {
  const loader = new EXRLoader().setDataType(FloatType);
  return loader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

// Inspect a scanline independently. EXRLoader exposes only the main RGBA
// values. Z, object IDs, fractional weights and guide vectors matter too.
function scanline(bytes, decoded, y) {
  const { width, height, header } = decoded;
  const names = header.channels.map(c => c.name);
  let at = 8;
  while (bytes[at] !== 0) {
    at = bytes.indexOf(0, bytes.indexOf(0, at) + 1) + 1;
    at += bytes.readUInt32LE(at) + 4;
  }
  const chunk = Number(bytes.readBigUInt64LE(at + 1 + 8 * Math.floor(y / 16)));
  const top = bytes.readUInt32LE(chunk);
  const length = bytes.readUInt32LE(chunk + 4);
  const rowBytes = 4 * width * names.length;
  let data = bytes.subarray(chunk + 8, chunk + 8 + length);
  if (length < Math.min(height - top, 16) * rowBytes) {
    const seq = inflateSync(data);
    for (let i = 1; i < seq.length; i++) seq[i] = seq[i - 1] + seq[i] - 128;
    data = Buffer.alloc(seq.length);
    for (let i = 0; i < seq.length; i++) data[2 * (i % (seq.length / 2)) + Math.floor(2 * i / seq.length)] = seq[i];
  }
  return (name, x) => data.readFloatLE((y - top) * rowBytes + 4 * (names.indexOf(name) * width + x));
}

test('Cryptomatte matches reference UTF-8 hashes and counts late objects before ranking', () => {
  // Published mm3hash_float_values, Psyop/Cryptomatte Nuke tests.
  for (const [name, id] of Object.entries({
    hello: 6.07056271024e-17, cube: -4.08461912519e15, sphere: 2.79018604383e15,
    plane: 3.66557617593e-11, равнина: -1.31926312124e-25, mädchen: 6.23612982116e25,
  })) assert.equal(matteID(name).value, Math.fround(id), name);
  const matte = objectMattes(['e', 'c', 'd', 'a', 'b', 'f', 'late', 'extra'], 2, 16);
  for (const name of ['f', 'd', 'a', 'e', 'c', 'b', 'extra', 'late', 'late', 'late', 'extra', 'b']) matte.add(0, name);
  const planes = matte.channels();
  assert.equal(planes['CryptoObject00.R'](0), matteID('late').value);
  assert.equal(planes['CryptoObject00.G'](0), 3 / 16);
  assert.equal(planes['CryptoObject00.B'](0), matteID('b').value);
  assert.equal(planes['CryptoObject01.R'](0), matteID('extra').value);
  assert.equal(planes['CryptoObject01.B'](0), matteID('a').value);
  assert.equal(planes['CryptoObject02.B'](0), matteID('d').value);
  for (const read of Object.values(planes)) assert.equal(read(1), 0);
});

test('the OpenEXR ZIP writer handles raw blocks, incomplete strips and full-range floats', () => {
  for (const [width, height] of [[1, 1], [13, 35], [128, 16]]) {
    const bytes = encodeExr(width, height, { A: () => 0.25, B: i => -i, G: i => i, R: () => 70000 }, {}, 0);
    const image = decode(bytes);
    assert.equal(image.width, width);
    assert.equal(image.height, height);
    for (let i = 0; i < width * height; i++) {
      const j = width * (height - Math.floor(i / width) - 1) + i % width;
      assert.deepEqual([...image.data.slice(i * 4, (i + 1) * 4)], [70000, j, -j, 0.25]);
    }
  }
  assert.throws(() => encodeExr(1, 1, { G: () => 1e300 }, {}, 0), { code: 'RG408' });
});

test('the film API keeps raw radiance, first-hit depth and associated coverage independent of the grade', t => {
  const project = fixture(t), film = openProject(project.root).film('Light');
  for (const spatial of [1, 2]) {
    const bytes = film.frameExr(2, 123, 75, { passes: true, spatial, temporal: 2 });
    const { data, header } = decode(bytes);
    assert.equal(header.channels.length, 23);
    assert.equal(header.riffglassFrame, 2);
    assert.deepEqual(JSON.parse(header['cryptomatte/3ae39a5/manifest']), { cube: 'd9682f08' });
    const row = scanline(bytes, decode(bytes), 37);
    assert.equal(row('R', 61), 5);
    assert.equal(row('Z', 61), 3.875);
    assert.equal(row('normal.Z', 61), 1);
    assert.equal(row('albedo.R', 61), 0);
    assert.equal(row('CryptoObject00.R', 61), matteID('cube').value);
    assert.equal(row('Z', 0), 0);
    let partial = false;
    for (let x = 0; x < 123; x++) {
      const alpha = data[4 * (37 * 123 + x) + 3];
      assert.equal(alpha, row('CryptoObject00.G', x));
      assert.equal(row('R', x), 5 * alpha);
      if (alpha > 0 && alpha < 1) partial = true;
    }
    assert.ok(partial);
    assert.deepEqual([...data.slice(0, 4)], [0, 0, 0, 0]);
  }
  assert.equal(decode(film.frameExr(0, 12, 7)).header.channels.length, 4);
  assert.throws(() => film.frameExr(0, 3840, 3840), { code: 'RG405' });
});

test('different surfaces sharing one pixel over the shutter carry their own IDs and weights', t => {
  const project = fixture(t);
  const { timeline, fps } = prepareRender(project, project.target('Light'));
  const scene = timeline.sample(core.zero);
  const moving = { sample: i => ({ ...scene, objects: [{ ...scene.objects[0], id: i ? 'wall' : 'leaf' }] }) };
  const bytes = plateExr(moving, [0, 1, 1, 1], 32, 32, pictureQuality({ temporal: 4 }, 32, 32), 0, fps, true, graphics.rayTools);
  const row = scanline(bytes, decode(bytes), 16);
  assert.equal(row('CryptoObject00.R', 16), matteID('wall').value);
  assert.equal(row('CryptoObject00.G', 16), 0.75);
  assert.equal(row('CryptoObject00.B', 16), matteID('leaf').value);
  assert.equal(row('CryptoObject00.A', 16), 0.25);
});

test('preflight rejects layers, mixed targets and incompatible display or audio options before writing', t => {
  const project = fixture(t), target = project.target('Cut');
  const check = settings => prepareRender(project, target, settings);
  const exr = { exr: true, passes: true };
  for (const bad of [{ passes: true }, exr, ...[
    { stems: true }, { pngOnly: true }, { renderer: 'webgl' }, { audioOnly: true }, { loudness: -16 },
    { size: '3840x3840' }, { frame: 4 },
  ].map(settings => ({ ...exr, frame: 0, ...settings }))]) assert.throws(() => check(bad), { code: 'RG405' });
  const layered = project.target('Layers');
  assert.throws(() => prepareRender(project, layered, exr), { code: 'RG405' });
  assert.equal(prepareRender(project, layered, { ...exr, frame: 1 }).first, 1);
  const estimate = estimateRender(check({ ...exr, range: '0:3' }));
  assert.equal(estimate.kind, 'openexr');
  assert.equal(estimate.work.channelBytes, 3 * 640 * 360 * 23 * 4);
  assert.equal(estimate.work.primaryRays, 3 * 640 * 360 * 2);
  assert.equal(existsSync(join(project.root, 'build')), false);
  assert.throws(() => openProject(project.root).film('Cut').frameExr(4, 64, 64), { code: 'RG405' });
});

test('an EXR sequence resumes across shots, single frames and different worker counts with exact file digests', t => {
  const project = fixture(t);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, 'render', 'Light', '--project', project.root,
    '--exr', '--passes', '--temporal', '2', '--size', '80x66', '--json', ...args], {
    encoding: 'utf8', env: { ...process.env, RIFFGLASS_RENDER_WORKERS: '2' },
  }));
  const first = run('--shot', 'tile');
  assert.equal(first.reusedFrames, 0);
  assert.equal(first.kind, 'openexr');
  assert.equal(first.shot, 'tile');
  const manifest = JSON.parse(readFileSync(join(project.root, first.manifest)));
  assert.equal(Object.keys(manifest.outputs).length, 6);
  const name = join(project.root, first.sequence, 'frame-000004.exr');
  const original = readFileSync(name);
  assert.deepEqual(original, openProject(project.root).film('Light').frameExr(4, 80, 66, { passes: true, temporal: 2 }));
  appendFileSync(name, 'damaged');
  const again = run();
  assert.equal(again.reusedFrames, 5);
  assert.deepEqual(readFileSync(name), original);
  const single = run('--frame', '4');
  assert.equal(single.reusedFrames, 1);
  assert.equal(join(project.root, single.output), name);
  const result = render(project, project.target('Light'), { exr: true, frame: '4', size: '80x66', temporal: 2 });
  assert.equal(result.reusedFrames, 0);
  assert.notEqual(result.sequence, first.sequence);
  assert.equal(result.frameShutterDegrees, 72);
  assert.deepEqual(result.sampleTimes, ['27/40', '83/120']);
  assert.deepEqual(decode(readFileSync(join(project.root, result.output))).data, decode(original).data);
});

test('full-sample Cryptomatte ranks all 131072 contributions without wrapping IDs or losing late entries', () => {
  const n = 1024 * 32 * 4;
  const matte = objectMattes(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 2, n);
  for (let i = 0; i < n; i++) {
    matte.add(0, 'a');
    matte.add(1, i < 6 ? 'abcdef'[i] : 'g');
  }
  const planes = matte.channels();
  assert.equal(planes['CryptoObject00.R'](0), matteID('a').value);
  assert.equal(planes['CryptoObject00.G'](0), 1);
  assert.equal(planes['CryptoObject00.R'](1), matteID('g').value);
  assert.equal(planes['CryptoObject00.G'](1), (n - 6) / n);
  assert.equal(planes['CryptoObject00.B'](1), matteID('a').value);
  assert.equal(planes['CryptoObject00.A'](1), 1 / n);
  assert.throws(() => objectMattes(['a'], 1, 1 << 18), { code: 'RG408' });
});

test('a dense 2× plate keeps its albedo, normals and exact object coverage at maximum path count', t => {
  const project = fixture(t);
  const { timeline, fps } = prepareRender(project, project.target('Light'));
  const scene = timeline.sample(core.zero);
  const fixed = { ...scene, view: { ...scene.view, size: 0.5 },
    tracing: { ...scene.tracing, samples: 1024, bounces: 0 } };
  const quality = pictureQuality({ temporal: 32, spatial: 2 }, 1, 1);
  const bytes = plateExr({ sample: () => fixed }, Array(32).fill(core.zero),
    1, 1, quality, 0, fps, true, graphics.rayTools);
  const row = scanline(bytes, decode(bytes), 0);
  assert.equal(row('A', 0), 1);
  assert.equal(row('albedo.R', 0), 0);
  assert.equal(row('normal.Z', 0), 1);
  assert.equal(row('CryptoObject00.R', 0), matteID('cube').value);
  assert.equal(row('CryptoObject00.G', 0), 1);
});
