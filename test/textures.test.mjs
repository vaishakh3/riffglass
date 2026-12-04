import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import test from 'node:test';
import validator from 'gltf-validator';
import { framePng, graphics, meshBuffers, png } from '../src/artifacts.mjs';
import { ingest } from '../src/ingest.mjs';
import { build, capture, renderWebGL, replay } from '../src/jobs.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { core, hash, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const tiles = Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255);
const expected = [[182, 0, 0], [0, 182, 0], [0, 0, 182], [182, 182, 0]];
const points = [[60, 40], [100, 40], [60, 80], [100, 80]];

function fixture(t, viaIngest = false, transparent = false) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-texture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const pixels = Uint8Array.from(tiles);
  if (transparent) pixels[3] = 64;
  let path;
  if (viaIngest) {
    writeFileSync(join(root, 'swatch.png'), png({ width: 2, height: 2, pixels }));
    path = ingest(root, 'swatch.png').output;
  } else {
    // A materialized-input fixture checks the reader without requiring FFmpeg.
    const head = { format: 'riffglass.media/1', kind: 'image', source: hash(pixels), width: 2, height: 2, frames: 1, samples: 0 };
    const bytes = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), pixels]);
    path = `media/objects/${hash(bytes)}.rgmedia`;
    loadProject(root).write(path, bytes);
  }
  writeFileSync(join(root, 'main.rg'), `
input swatch: Texture = textureFile("${path}")
const plain = box(2m, 2m, 0.2m)
const Panel = plain.namedPart("face").texturePart("face", swatch)
const Mixed = merge([Panel, wheel(0.5m, 0.18m, 8).withTexture(swatch).at(2m, 0m, 0m), box(0.3m, 0.3m, 0.3m)])
const camera = orthographic(point3(0m, 0m, 4m), point3(0m, 0m, 0m), 3m)
fn scene(mesh: Mesh) -> Scene3D {
    return scene3d([object3d("panel", mesh, point3(0m, 0m, 0m))], camera)
}
video Painted { sequence [sceneShot(scene(Panel), 1s)] }
record Pad(active: Bool)
system step(state: Pad, input: WorldInput) -> Pad {
    return Pad(state.active || input.action)
}
fn display(state: Pad) -> Scene3D {
    if state.active { return scene(Panel) }
    return scene(plain)
}
game Gallery {
    initial = Pad(false)
    step = step
    draw = display
    tickRate = 12
}
input recorded = takeFile("takes/final.take")
video Recorded { sequence [recorded.window(0s, 250ms)] }
export Panel to "panel.glb"
export Mixed to "mixed.glb"
export Painted to "painted.mp4" at 30fps
export Gallery to "gallery.html"
export Recorded to "recorded.mp4" at 30fps
`);
  writeFileSync(join(root, 'solve.json'), '{"commands":[{"ticks":4,"keys":["action"]}]}');
  return { root, path, project: loadProject(root) };
}

function pngPixels(bytes) {
  const chunks = [];
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  for (let at = 8; at < bytes.length;) {
    const size = bytes.readUInt32BE(at);
    if (bytes.toString('ascii', at + 4, at + 8) === 'IDAT') chunks.push(bytes.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const rows = inflateSync(Buffer.concat(chunks));
  assert.equal(rows.length, (width * 4 + 1) * height);
  for (let y = 0; y < height; y++) assert.equal(rows[y * (width * 4 + 1)], 0);
  return { width, height, rows };
}

test('writes UVs and a deduplicated PNG into GLB, then bakes the same texture into an independent take', async t => {
  const { root, path, project } = fixture(t);
  const mixed = project.target('Mixed');
  const plan = project.plan(mixed);
  const buffers = meshBuffers(plan.value);
  assert.equal(buffers.uvs.length / 2, buffers.positions.length / 3);
  assert.ok(buffers.uvs.every(value => value >= 0 && value <= 1));
  const wheel = plan.value.find(part => part.kind === 'wheel');
  assert.deepEqual(graphics.faces(wheel)[2].uvs[0], [0, 1]);
  assert.deepEqual(graphics.faces(wheel).at(-1).uvs[1], [1, 1]);

  const result = build(project, mixed);
  const artifact = readFileSync(join(root, result.output));
  const validation = await validator.validateBytes(artifact);
  assert.equal(validation.issues.numErrors + validation.issues.numWarnings, 0, JSON.stringify(validation.issues.messages));
  const manifest = JSON.parse(readFileSync(join(root, result.manifest)));
  assert.equal(manifest.inputs[path], path.split('/').at(-1).slice(0, -8));
  assert.equal(manifest.asset.textures.length, 1);
  assert.equal(manifest.asset.parts[0].textures[0], manifest.asset.textures[0].id);
  const jsonSize = artifact.readUInt32LE(12);
  const gltf = JSON.parse(artifact.toString('utf8', 20, 20 + jsonSize));
  assert.equal(gltf.images.length, 1);
  assert.equal(gltf.meshes[0].primitives.filter(primitive => primitive.attributes.TEXCOORD_0 !== undefined).length, 2);
  assert.deepEqual(gltf.samplers, [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }]);
  const { byteOffset, byteLength } = gltf.bufferViews[gltf.images[0].bufferView];
  const start = jsonSize + 28 + byteOffset;
  const embedded = pngPixels(artifact.subarray(start, start + byteLength));
  assert.deepEqual([embedded.width, embedded.height], [2, 2]);
  assert.deepEqual(Buffer.concat([embedded.rows.subarray(1, 9), embedded.rows.subarray(10)]), Buffer.from(tiles));

  const sample = (project, name, time) => core.timeline(project.plan(project.target(name)).value).sample(time);
  const shot = sample(project, 'Painted', core.zero);
  const png = framePng(shot, 160, 120);
  const { rows } = pngPixels(png);
  assert.deepEqual(points.map(([x, y]) => [...rows.subarray(y * 641 + x * 4 + 1, y * 641 + x * 4 + 4)]), expected);
  const atlas = pngPixels(readFileSync(join(root, 'build/mixed.atlas.png')));
  const atlasColors = new Set();
  for (let y = 0; y < atlas.height; y++) for (let x = 0; x < atlas.width; x++) {
    const at = y * (atlas.width * 4 + 1) + 1 + x * 4;
    if (atlas.rows[at + 3]) atlasColors.add(atlas.rows.subarray(at, at + 3).map(value => Number(value > 50)).join(''));
  }
  for (const color of ['100', '010', '001', '110']) assert.ok(atlasColors.has(color));
  const game = build(project, project.target('Gallery'));
  assert.ok(readFileSync(join(root, game.output), 'utf8').includes(Buffer.from(tiles).toString('base64')));
  const recorded = capture(project, 'Gallery', 'takes/final.take', undefined, 'solve.json');
  const take = JSON.parse(readFileSync(join(root, recorded.output)));
  assert.equal(take.textures.length, 1);
  assert.equal(take.scene.assets.at(-1)[0].texture, take.textures[0].id);
  assert.equal(replay(project, 'Gallery', recorded.replay).ticks, 4);
  rmSync(join(root, path));
  assert.deepEqual(framePng(sample(loadProject(root), 'Recorded', core.fraction(1n, 12n)), 160, 120), png);
  take.textures[0].rgba = Buffer.alloc(tiles.length, 255).toString('base64');
  assert.throws(() => validateTake(take, recorded.output), { code: 'RG305', message: /texture bytes/ });
});

test('samples a texture through an unwrapped layout in the GLB and the software frame', async t => {
  const { root } = fixture(t);
  const source = readFileSync(join(root, 'main.rg'), 'utf8')
    .replace('const Panel = plain.namedPart("face").texturePart("face", swatch)', 'const Panel = plain.unwrap().withTexture(swatch)');
  assert.notEqual(source, readFileSync(join(root, 'main.rg'), 'utf8'));
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  const panel = project.target('Panel');
  const [part] = project.plan(panel).value;
  const front = graphics.faces(part).find(face => face.normal[2] > 0.5);
  assert.deepEqual(front.uvs, part.uvs[graphics.faces(part).indexOf(front)]);
  const middle = [0, 1].map(axis => front.uvs.reduce((sum, uv) => sum + uv[axis], 0) / front.uvs.length);
  // The face owns part of the image, not all of it as the default box projection would.
  assert.ok(Math.max(...front.uvs.map(uv => uv[0])) - Math.min(...front.uvs.map(uv => uv[0])) < 0.9);
  const texel = Math.floor(middle[1] * 2) * 2 + Math.floor(middle[0] * 2);
  const artifact = readFileSync(join(root, build(project, panel).output));
  const validation = await validator.validateBytes(artifact);
  assert.equal(validation.issues.numErrors + validation.issues.numWarnings, 0, JSON.stringify(validation.issues.messages));
  const shot = core.timeline(project.plan(project.target('Painted')).value).sample(core.zero);
  const { rows } = pngPixels(framePng(shot, 160, 120));
  assert.deepEqual([...rows.subarray(60 * 641 + 80 * 4 + 1, 60 * 641 + 80 * 4 + 4)], expected[texel]);
});

test('rejects transparent texture inputs at the source call', t => {
  const { project } = fixture(t, false, true);
  assert.throws(() => project.plan(project.target('Panel')), error =>
    error.code === 'RG435' && /opaque pixels/.test(error.message) && error.location.file === 'main.rg');
});

test('renders the imported GLB in Three.js and the same texture in WebGL preview and a packaged game', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 40_000,
}, async t => {
  const { root, path, project } = fixture(t, true);
  const built = build(project, project.target('Panel'));
  const game = build(project, project.target('Gallery'));
  const glb = readFileSync(join(root, built.output));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const three = new URL('../node_modules/three/', import.meta.url);
  await page.route('http://riffglass.fixture/**', route => {
    const name = new URL(route.request().url()).pathname;
    if (name === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>' });
    if (name === '/panel.glb') return route.fulfill({ contentType: 'model/gltf-binary', body: glb });
    if (/^\/(?:build|examples\/jsm\/(?:loaders|utils))\/[A-Za-z0-9.]+\.js$/.test(name)) {
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL(name.slice(1), three)) });
    }
    return route.abort();
  });
  await page.goto('http://riffglass.fixture/');
  const imported = await page.evaluate(async points => {
    const THREE = await import('/build/three.module.js');
    const { GLTFLoader } = await import('/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().loadAsync('/panel.glb');
    const mesh = gltf.scene.getObjectByProperty('isMesh', true);
    const { map, color } = mesh.material;
    const dimensions = [map.image.width, map.image.height];
    const uvCount = mesh.geometry.attributes.uv.count;
    mesh.material = new THREE.MeshBasicMaterial({ map, color });
    const camera = new THREE.OrthographicCamera(-2, 2, 1.5, -1.5, 0.05, 20);
    camera.position.z = 4;
    const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    renderer.setSize(160, 120);
    renderer.render(gltf.scene, camera);
    const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 120 });
    const context = canvas.getContext('2d');
    context.drawImage(renderer.domElement, 0, 0);
    const colors = points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]);
    renderer.dispose();
    return { dimensions, uvCount, colors };
  }, points);
  assert.deepEqual(imported.dimensions, [2, 2]);
  assert.equal(imported.uvCount, 24);
  assert.deepEqual(imported.colors, expected.map(color => color.map(value => value > 0 ? 255 : 0)));

  const edit = core.timeline(project.plan(project.target('Painted')).value);
  const offline = await openOfflineWebGL(160, 120, process.env.RIFFGLASS_CHROME);
  try {
    const [frame] = await offline.render([edit.sample(core.zero)]);
    const colors = await page.evaluate(async ({ base64, points }) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + base64;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 120 });
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]);
    }, { base64: frame.toString('base64'), points });
    assert.ok(colors.every((color, i) => color.every((value, j) => Math.abs(value - expected[i][j]) <= 1)));
  } finally { await offline.close(); }

  rmSync(join(root, path));
  rmSync(join(root, 'swatch.png'));
  await page.goto(pathToFileURL(join(root, game.output)).href);
  const canvas = page.locator('canvas[data-renderer="webgl2"]');
  await canvas.waitFor();
  const before = hash(await canvas.screenshot());
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => Number(document.getElementById('ticks').value.split(' ')[1]) >= 2);
  await page.keyboard.press('Escape');
  assert.notEqual(hash(await canvas.screenshot()), before);
  assert.deepEqual(errors, []);
});

test('uses the software chase renderer for a textured Rally take and records that delivery profile', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 25_000,
}, async t => {
  const { root, path, project } = fixture(t);
  const rallyRoot = join(root, 'rally');
  mkdirSync(rallyRoot);
  initializeProject(rallyRoot, 'rover-rally');
  const source = join(rallyRoot, 'main.rg');
  writeFileSync(source, readFileSync(source, 'utf8').replace('const Scout = scout(radius = wheelRadius)',
    `input paint: Texture = textureFile("${path}")\nconst Scout = scout(radius = wheelRadius).withTexture(paint)`));
  const rally = loadProject(rallyRoot);
  rally.write(path, project.read(path, 4096));
  const captured = capture(rally, 'TimeTrial3D', 'takes/final.take');
  const take = JSON.parse(readFileSync(join(rallyRoot, captured.output)));
  assert.equal(take.textures.length, 1);
  assert.equal(take.scene.mesh[0].texture, take.textures[0].id);
  rmSync(join(rallyRoot, path));
  const target = rally.target('CheckpointShot');
  const timeline = core.timeline(rally.plan(target).value);
  const expected = framePng(timeline.sample(core.one), 160, 90);
  const result = await renderWebGL(rally, target, { frame: '30', size: '160x90', chrome: process.env.RIFFGLASS_CHROME });
  assert.equal(result.renderer.texturedChase, 'software');
  assert.deepEqual(readFileSync(join(rallyRoot, result.output)), expected);
});

// Four normals in a 2 by 2 map: leaning right, leaning left, leaning up the image, and straight out.
const leans = Uint8Array.of(204, 128, 230, 255, 51, 128, 230, 255, 128, 204, 230, 255, 128, 128, 255, 255);

// Decodes an 8-bit RGB or RGBA PNG with any row filters, as the browser writes them.
function decoded(picture) {
  const data = [];
  for (let at = 8; at < picture.length;) {
    const length = picture.readUInt32BE(at);
    if (picture.toString('ascii', at + 4, at + 8) === 'IDAT') data.push(picture.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const size = { 2: 3, 6: 4 }[picture[25]];
  const rows = inflateSync(Buffer.concat(data));
  const stride = 160 * size;
  const raw = new Uint8Array(stride * 120);
  for (let y = 0; y < 120; y++) {
    const filter = rows[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const value = rows[y * (stride + 1) + 1 + x];
      const left = x >= size ? raw[y * stride + x - size] : 0;
      const above = y ? raw[(y - 1) * stride + x] : 0;
      const corner = y && x >= size ? raw[(y - 1) * stride + x - size] : 0;
      const guess = left + above - corner;
      const paeth = Math.abs(guess - left) <= Math.abs(guess - above) && Math.abs(guess - left) <= Math.abs(guess - corner) ? left
        : Math.abs(guess - above) <= Math.abs(guess - corner) ? above : corner;
      raw[y * stride + x] = (value + [0, left, above, (left + above) >> 1, paeth][filter]) & 255;
    }
  }
  return { raw, stride, size };
}

function reliefFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-normal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const head = { format: 'riffglass.media/1', kind: 'image', source: hash(leans), width: 2, height: 2, frames: 1, samples: 0 };
  const bytes = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), leans]);
  const path = `media/objects/${hash(bytes)}.rgmedia`;
  loadProject(root).write(path, bytes);
  writeFileSync(join(root, 'main.rg'), `
input dents: Texture = textureFile("${path}")
const plain = box(2m, 2m, 0.2m).paint("#ffffff").namedPart("face")
const Panel = plain.withNormalMap(dents)
const Half = plain.normalPart("face", dents, 0.5)
const Shiny = plain.material(1, 0.4).withNormalMap(dents)
const camera = orthographic(point3(0m, 0m, 4m), point3(0m, 0m, 0m), 3m)
fn scene(mesh: Mesh, turn: Angle) -> Scene3D {
    return scene3d([object3d("panel", mesh, point3(0m, 0m, 0m), yaw = turn)], camera, background = "#000000")
        .lit(point3(1m, 0m, 1m), sun = "#ffffff", sunStrength = 1, sky = "#ffffff", skyStrength = 0)
}
video Dented { sequence [sceneShot(scene(Panel, 0deg), 1s), sceneShot(scene(Half, 0deg), 1s), sceneShot(scene(plain, 0deg), 1s),
  sceneShot(scene(Panel, 30deg), 1s), sceneShot(scene(Shiny, 20deg), 1s)] }
record Pad(active: Bool)
system step(state: Pad, input: WorldInput) -> Pad {
    return Pad(state.active || input.action)
}
fn display(state: Pad) -> Scene3D {
    if state.active { return scene(Panel, 0deg) }
    return scene(plain, 0deg)
}
game Gallery {
    initial = Pad(false)
    step = step
    draw = display
    tickRate = 12
}
input recorded = takeFile("takes/final.take")
video Recorded { sequence [recorded.window(0s, 250ms)] }
export Dented to "dented.mp4" at 30fps
export Panel to "panel.glb"
export Half to "half.glb"
export Gallery to "gallery.html"
export Recorded to "recorded.mp4" at 30fps
`);
  return root;
}

const encode = value => Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));
// The brightness a white matte surface takes from a sun at 45° between +x and +z, for a map value at a strength.
function sunOn(texel, strength) {
  const [x, y, z] = [0, 1, 2].map(channel => leans[texel * 4 + channel] / 255 * 2 - 1);
  const normal = [x * strength, y * strength, z];
  return encode(Math.max(0, (normal[0] + normal[2]) / Math.hypot(...normal) / Math.SQRT2));
}

test('a normal map turns the light on a surface by its red, green and blue, in the film renderer and the GLB', async t => {
  const root = reliefFixture(t);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Dented')).value);
  const frame = time => {
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(time)));
    return (x, y) => surface.pixels[(y * 160 + x) * 4];
  };
  // The panel shows the map's four cells left to right, top to bottom, as the color test above does.
  const full = frame(0.5);
  assert.deepEqual(points.map(([x, y]) => full(x, y)), [0, 1, 2, 3].map(texel => sunOn(texel, 1)));
  // Leaning toward the sun is brightest, away from it darkest, and up or straight out lie between.
  assert.deepEqual(points.map(([x, y]) => full(x, y)), [254, 106, 199, 219]);
  const half = frame(1.5);
  assert.deepEqual(points.map(([x, y]) => half(x, y)), [0, 1, 2, 3].map(texel => sunOn(texel, 0.5)));
  const flat = frame(2.5);
  assert.deepEqual(points.map(([x, y]) => flat(x, y)), [0, 1, 2, 3].map(() => encode(Math.SQRT1_2)));

  for (const [name, strength] of [['Panel', 1], ['Half', 0.5]]) {
    const result = build(project, project.target(name));
    const artifact = readFileSync(join(root, result.output));
    if (name === 'Panel') assert.equal(JSON.parse(readFileSync(join(root, result.manifest))).asset.textures.length, 1);
    const validation = await validator.validateBytes(artifact);
    assert.deepEqual([validation.issues.numErrors, validation.issues.numWarnings], [0, 0], JSON.stringify(validation.issues.messages));
    const length = artifact.readUInt32LE(12);
    const document = JSON.parse(artifact.subarray(20, 20 + length));
    const [material] = document.materials;
    assert.deepEqual(material.normalTexture, strength === 1 ? { index: 0 } : { index: 0, scale: 0.5 });
    assert.equal(material.pbrMetallicRoughness.baseColorTexture, undefined);
    assert.equal(document.images.length, 1);
    // Every corner's tangent is square to its normal, and on the face toward +z it is +x with the image's up at +y.
    const binary = artifact.subarray(20 + length + 8);
    const read = (index, size) => {
      const accessor = document.accessors[index];
      const view = document.bufferViews[accessor.bufferView];
      return Array.from({ length: accessor.count }, (_, at) =>
        Array.from({ length: size }, (_, slot) => binary.readFloatLE(view.byteOffset + (at * size + slot) * 4)));
    };
    const { NORMAL, TANGENT, TEXCOORD_0 } = document.meshes[0].primitives[0].attributes;
    assert.notEqual(TEXCOORD_0, undefined);
    const [normals, tangents] = [read(NORMAL, 3), read(TANGENT, 4)];
    assert.equal(tangents.length, 24);
    for (const [index, [x, y, z, w]] of tangents.entries()) {
      assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-6 && Math.abs(w) === 1);
      assert.ok(Math.abs(x * normals[index][0] + y * normals[index][1] + z * normals[index][2]) < 1e-6);
      if (normals[index][2] === 1) assert.deepEqual([x, y, z, w], [1, 0, 0, 1]);
    }
  }

  assert.throws(() => {
    writeFileSync(join(root, 'main.rg'), readFileSync(join(root, 'main.rg'), 'utf8').replace('plain.withNormalMap(dents)', 'plain.withNormalMap(dents, 5)'));
    const changed = loadProject(root);
    changed.plan(changed.target('Panel'));
  }, { code: 'RG302', message: /from 0 to 4/ });
});

test('WebGL bends light by a normal map as the film renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = reliefFixture(t);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Dented')).value);
  const offline = await openOfflineWebGL(160, 120, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const times = [0.5, 1.5, 3.5, 4.5];
  const frames = await offline.render(times.map(time => edit.sample(core.decimal(time))));
  for (const [index, bytes] of frames.entries()) {
    const { raw, stride, size } = decoded(Buffer.from(bytes));
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(times[index])));
    for (const [x, y] of points) {
      for (let channel = 0; channel < 3; channel++) {
        const [hard, soft] = [raw[y * stride + x * size + channel], surface.pixels[(y * 160 + x) * 4 + channel]];
        assert.ok(Math.abs(hard - soft) <= 2, `Shot at ${times[index]}s, ${x},${y} channel ${channel}: WebGL ${hard}, film ${soft}`);
      }
    }
    if (index === 0) assert.ok(raw[points[0][1] * stride + points[0][0] * size] > raw[points[1][1] * stride + points[1][0] * size] + 100);
  }
});

test('a normal map survives a take, a missing key is named, and it counts toward the texture budget', t => {
  const root = reliefFixture(t);
  writeFileSync(join(root, 'solve.json'), '{"commands":[{"ticks":4,"keys":["action"]}]}');
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Dented')).value);
  const expected = framePng(edit.sample(core.decimal(0.5)), 160, 120);
  const recorded = capture(project, 'Gallery', 'takes/final.take', undefined, 'solve.json');
  const take = JSON.parse(readFileSync(join(root, recorded.output)));
  assert.equal(take.textures.length, 1);
  const part = take.scene.assets.at(-1)[0];
  assert.deepEqual([part.normalMap, part.normalScale, part.texture], [take.textures[0].id, 1, undefined]);
  // The film cut from the take shows the dented panel exactly as the scene shot does.
  const film = loadProject(root);
  const cut = core.timeline(film.plan(film.target('Recorded')).value);
  assert.deepEqual(framePng(cut.sample(core.fraction(2n, 12n)), 160, 120), expected);

  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const fails = (text, expectation) => {
    writeFileSync(join(root, 'main.rg'), text);
    const changed = loadProject(root);
    assert.throws(() => changed.plan(changed.target('Half')), expectation);
  };
  fails(source.replace('normalPart("face", dents, 0.5)', 'normalPart("back", dents, 0.5)'),
    error => error.code === 'RG430' && /missing mesh part back/.test(error.message) && /face/.test(error.notes.join(' ')));
  // A color texture and a different normal map are two textures; a budget of one refuses the mesh.
  const head = { format: 'riffglass.media/1', kind: 'image', source: hash(tiles), width: 2, height: 2, frames: 1, samples: 0 };
  const bytes = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), tiles]);
  const swatch = `media/objects/${hash(bytes)}.rgmedia`;
  loadProject(root).write(swatch, bytes);
  const both = source.replace('const Half =', `input swatch: Texture = textureFile("${swatch}")\nconst Half =`)
    .replace('normalPart("face", dents, 0.5)', 'withTexture(swatch).normalPart("face", dents, 0.5)');
  writeFileSync(join(root, 'main.rg'), both);
  const settings = JSON.parse(readFileSync(join(root, 'riffglass.json'), 'utf8'));
  const budgeted = textures => {
    writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ ...settings, budgets: { textures } }));
    const tight = loadProject(root);
    return () => tight.plan(tight.target('Half'));
  };
  assert.doesNotThrow(budgeted(2));
  assert.throws(budgeted(1), error => error.code === 'RG442' && /2 textures/.test(error.message + error.notes.join(' ')));
});

test('Three.js lights the exported normal map the way Riffglass does', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 40_000,
}, async t => {
  const root = reliefFixture(t);
  const project = loadProject(root);
  const glb = readFileSync(join(root, build(project, project.target('Panel')).output));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const three = new URL('../node_modules/three/', import.meta.url);
  await page.route('http://riffglass.fixture/**', route => {
    const name = new URL(route.request().url()).pathname;
    if (name === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>' });
    if (name === '/panel.glb') return route.fulfill({ contentType: 'model/gltf-binary', body: glb });
    if (/^\/(?:build|examples\/jsm\/(?:loaders|utils))\/[A-Za-z0-9.]+\.js$/.test(name)) {
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL(name.slice(1), three)) });
    }
    return route.abort();
  });
  await page.goto('http://riffglass.fixture/');
  const seen = await page.evaluate(async points => {
    const THREE = await import('/build/three.module.js');
    const { GLTFLoader } = await import('/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().loadAsync('/panel.glb');
    const mesh = gltf.scene.getObjectByProperty('isMesh', true);
    const { normalMap, normalScale } = mesh.material;
    // A matte material keeps the comparison to the diffuse term both engines define the same way.
    mesh.material = new THREE.MeshLambertMaterial({ color: mesh.material.color, normalMap, normalScale });
    const sun = new THREE.DirectionalLight(0xffffff, Math.PI);
    sun.position.set(1, 0, 1);
    gltf.scene.add(sun);
    const camera = new THREE.OrthographicCamera(-2, 2, 1.5, -1.5, 0.05, 20);
    camera.position.z = 4;
    const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    renderer.setSize(160, 120);
    renderer.render(gltf.scene, camera);
    const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 120 });
    const context = canvas.getContext('2d');
    context.drawImage(renderer.domElement, 0, 0);
    const colors = points.map(([x, y]) => context.getImageData(x, y, 1, 1).data[0]);
    return { colors, tangents: Boolean(mesh.geometry.attributes.tangent), scale: normalScale.toArray() };
  }, points);
  assert.equal(seen.tangents, true);
  const film = graphics.raster(160, 120);
  graphics.draw(film, core.timeline(project.plan(project.target('Dented')).value).sample(core.decimal(0.5)));
  const ours = points.map(([x, y]) => film.pixels[(y * 160 + x) * 4]);
  for (const [index, value] of seen.colors.entries()) {
    assert.ok(Math.abs(value - ours[index]) <= 2, `Cell ${index}: Three.js ${seen.colors}, Riffglass ${ours}`);
  }
});

// Surface map cells (green scales roughness, blue scales metallic) and glow map cells, left to right, top to bottom.
const finishes = Uint8Array.of(0, 102, 255, 255, 0, 204, 255, 255, 0, 102, 0, 255, 0, 204, 0, 255);
const embers = Uint8Array.of(128, 0, 0, 255, 0, 0, 0, 255, 64, 64, 64, 255, 128, 128, 128, 255);
// What each cell should look like: the same panel with material() set to that cell's values over the whole face.
const uniform = [
  ['material(1, 0.4)', 'material(1, 0.8)', 'material(0, 0.4)', 'material(0, 0.8)'],
  ['material(0, 0.8, "#800000")', 'material(0, 0.8)', 'material(0, 0.8, "#404040")', 'material(0, 0.8, "#808080")'],
  ['material(0.5, 0.2)', 'material(0.5, 0.4)', 'material(0, 0.2)', 'material(0, 0.4)'],
];

function surfaceFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-surface-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const store = pixels => {
    const head = { format: 'riffglass.media/1', kind: 'image', source: hash(pixels), width: 2, height: 2, frames: 1, samples: 0 };
    const bytes = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), pixels]);
    const path = `media/objects/${hash(bytes)}.rgmedia`;
    loadProject(root).write(path, bytes);
    return path;
  };
  const meshes = ['plain.withSurfaceMap(finish)', 'plain.glowPart("face", ember)', 'plain.material(0.5, 0.5).surfacePart("face", finish)'];
  writeFileSync(join(root, 'main.rg'), `
input finish: Texture = textureFile("${store(finishes)}")
input ember: Texture = textureFile("${store(embers)}")
const plain = box(2m, 2m, 0.2m).paint("#604020").namedPart("face")
const Finished = ${meshes[0]}
const Lit = ${meshes[1]}
const Both = plain.withSurfaceMap(finish).withGlowMap(ember)
const camera = orthographic(point3(0m, 0m, 4m), point3(0m, 0m, 0m), 3m)
fn scene(mesh: Mesh) -> Scene3D {
    return scene3d([object3d("panel", mesh, point3(0m, 0m, 0m), yaw = 25deg)], camera, background = "#000000")
        .lit(point3(1m, 0.4m, 1m), sun = "#ffffff", sunStrength = 0.8, sky = "#8090ff", skyStrength = 0.4)
}
video Surfaces { sequence [${[...meshes, ...uniform.flat().map(call => `plain.${call}`)].map(mesh => `sceneShot(scene(${mesh}), 1s)`).join(', ')}] }
export Surfaces to "surfaces.mp4" at 30fps
export Finished to "finished.glb"
export Lit to "lit.glb"
export Both to "both.glb"
`);
  return root;
}

// The panel is turned, so sample the middle of each cell a little in from the color test's points.
const cells = [[64, 44], [96, 44], [64, 76], [96, 76]];

test('a surface map and a glow map give each cell the look of material() with that cell\'s values', async t => {
  const root = surfaceFixture(t);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Surfaces')).value);
  const frame = shot => {
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(shot + 0.5)));
    return ([x, y]) => [...surface.pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
  };
  for (const [mesh, calls] of uniform.entries()) {
    const mapped = frame(mesh);
    const seen = cells.map(mapped);
    for (const [cell, call] of calls.entries()) {
      assert.deepEqual(seen[cell], frame(3 + mesh * 4 + cell)(cells[cell]), `Mesh ${mesh}, cell ${cell} against ${call}`);
    }
    // The cells do differ from one another, so the comparison above is not vacuous.
    assert.equal(new Set(seen.map(String)).size, 4, JSON.stringify(seen));
  }

  for (const [name, expected] of [
    ['Finished', { metallicFactor: 1, roughnessFactor: 1, metallicRoughnessTexture: { index: 0 } }],
    ['Lit', { metallicFactor: 0, roughnessFactor: 0.8 }],
    ['Both', { metallicFactor: 1, roughnessFactor: 1, metallicRoughnessTexture: { index: 0 } }],
  ]) {
    const artifact = readFileSync(join(root, build(project, project.target(name)).output));
    const validation = await validator.validateBytes(artifact);
    assert.deepEqual([validation.issues.numErrors, validation.issues.numWarnings], [0, 0], JSON.stringify(validation.issues.messages));
    const document = JSON.parse(artifact.subarray(20, 20 + artifact.readUInt32LE(12)));
    const [material] = document.materials;
    const { baseColorFactor, ...surface } = material.pbrMetallicRoughness;
    assert.deepEqual(surface, expected);
    assert.deepEqual([material.emissiveFactor, material.emissiveTexture], name === 'Finished' ? [undefined, undefined]
      : [[1, 1, 1], { index: name === 'Both' ? 1 : 0 }]);
    assert.equal(document.images.length, name === 'Both' ? 2 : 1);
    assert.notEqual(document.meshes[0].primitives[0].attributes.TEXCOORD_0, undefined);
  }
});

test('WebGL draws surface and glow maps as the film renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = surfaceFixture(t);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Surfaces')).value);
  const offline = await openOfflineWebGL(160, 120, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const frames = await offline.render([0, 1, 2].map(shot => edit.sample(core.decimal(shot + 0.5))));
  for (const [shot, bytes] of frames.entries()) {
    const { raw, stride, size } = decoded(Buffer.from(bytes));
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(shot + 0.5)));
    for (const [x, y] of cells) {
      for (let channel = 0; channel < 3; channel++) {
        const [hard, soft] = [raw[y * stride + x * size + channel], surface.pixels[(y * 160 + x) * 4 + channel]];
        assert.ok(Math.abs(hard - soft) <= 2, `Shot ${shot} at ${x},${y} channel ${channel}: WebGL ${hard}, film ${soft}`);
      }
    }
  }
});

test('smoothTextures() blends the four nearest texels, in the film renderer, WebGL and the GLB sampler', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = reliefFixture(t);
  const head = { format: 'riffglass.media/1', kind: 'image', source: hash(tiles), width: 2, height: 2, frames: 1, samples: 0 };
  const bytes = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), tiles]);
  const swatch = `media/objects/${hash(bytes)}.rgmedia`;
  loadProject(root).write(swatch, bytes);
  writeFileSync(join(root, 'main.rg'), readFileSync(join(root, 'main.rg'), 'utf8') + `
input swatch: Texture = textureFile("${swatch}")
const Soft = plain.withTexture(swatch).smoothTextures()
const SoftDents = plain.material(0.6, 0.5).withNormalMap(dents).smoothTextures()
fn facing(mesh: Mesh) -> Scene3D {
    return scene3d([object3d("panel", mesh, point3(0m, 0m, 0m))], camera, background = "#000000")
        .lit(point3(0m, 0m, 1m), sun = "#ffffff", sunStrength = 1, sky = "#ffffff", skyStrength = 0)
}
video Blended { sequence [sceneShot(facing(Soft), 1s), sceneShot(scene(SoftDents, 15deg), 1s), sceneShot(scene3d([object3d("panel", Soft, point3(0m, 0m, 0m))], camera), 1s)] }
export Blended to "blended.mp4" at 30fps
export Soft to "soft.glb"
`);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Blended')).value);
  const film = time => {
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(time)));
    return (x, y) => [...surface.pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
  };
  // The panel covers x 40 to 120 and y 20 to 100. Under a sun square to it at strength 1 a pixel shows the image's
  // color, so each is the blend of the four texel centres around it, with the edge texel held beyond the border.
  const blend = (x, y) => {
    const [u, v] = [(x + 0.5 - 40) / 80 * 2 - 0.5, (y + 0.5 - 20) / 80 * 2 - 0.5];
    const [fx, fy] = [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))];
    return [0, 1, 2].map(channel => Math.round(
      (tiles[channel] * (1 - fx) + tiles[4 + channel] * fx) * (1 - fy) + (tiles[8 + channel] * (1 - fx) + tiles[12 + channel] * fx) * fy));
  };
  const spots = [[80, 60], [60, 60], [70, 50], [45, 25], [100, 85], [118, 22]];
  const shown = film(0.5);
  for (const [x, y] of spots) {
    const [seen, wanted] = [shown(x, y), blend(x, y)];
    assert.ok(seen.every((value, channel) => Math.abs(value - wanted[channel]) <= 1), `Film at ${x},${y}: ${seen}, expected ${wanted}`);
  }

  const offline = await openOfflineWebGL(160, 120, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const times = [0.5, 1.5, 2.5];
  const frames = await offline.render(times.map(time => edit.sample(core.decimal(time))));
  for (const [index, picture] of frames.entries()) {
    const { raw, stride, size } = decoded(Buffer.from(picture));
    const soft = film(times[index]);
    for (const [x, y] of spots) {
      const [hard, wanted] = [[0, 1, 2].map(channel => raw[y * stride + x * size + channel]), soft(x, y)];
      assert.ok(hard.every((value, channel) => Math.abs(value - wanted[channel]) <= 3), `Shot ${index} at ${x},${y}: WebGL ${hard}, film ${wanted}`);
    }
  }

  const artifact = readFileSync(join(root, build(project, project.target('Soft')).output));
  const validation = await validator.validateBytes(artifact);
  assert.deepEqual([validation.issues.numErrors, validation.issues.numWarnings], [0, 0], JSON.stringify(validation.issues.messages));
  const document = JSON.parse(artifact.subarray(20, 20 + artifact.readUInt32LE(12)));
  assert.deepEqual(document.textures, [{ source: 0, sampler: 1 }]);
  assert.deepEqual(document.samplers[1], { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 });
});

test('a smoothed image drawn smaller than its pixels is read from its half-size copies, in the film renderer and WebGL', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = reliefFixture(t);
  // A slow wave across the image with a one-texel checker on top: the checker averages out of every half-size copy.
  const wave = x => 128 + 60 * Math.sin(2 * Math.PI * (x + 0.5) / 256);
  const weave = new Uint8Array(256 * 256 * 4);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) weave.set([Math.round(wave(x) + ((x + y) & 1 ? 40 : -40)), (x + y) & 1 ? 255 : 0, 128, 255], (y * 256 + x) * 4);
  }
  const head = { format: 'riffglass.media/1', kind: 'image', source: hash(weave), width: 256, height: 256, frames: 1, samples: 0 };
  const bytes = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), weave]);
  const file = `media/objects/${hash(bytes)}.rgmedia`;
  loadProject(root).write(file, bytes);
  writeFileSync(join(root, 'main.rg'), readFileSync(join(root, 'main.rg'), 'utf8') + `
input weave: Texture = textureFile("${file}")
const Woven = plain.withTexture(weave).smoothTextures()
fn facing(mesh: Mesh, turn: Angle) -> Scene3D {
    return scene3d([object3d("panel", mesh, point3(0m, 0m, 0m), yaw = turn)], camera, background = "#000000")
        .lit(point3(0m, 0m, 1m), sun = "#ffffff", sunStrength = 1, sky = "#ffffff", skyStrength = 0)
}
video Far { sequence [sceneShot(facing(Woven, 0deg), 1s), sceneShot(scene3d([object3d("panel", Woven, point3(0m, 0m, 0m))], camera), 1s), sceneShot(facing(Woven, 50deg), 1s)] }
export Far to "far.mp4" at 30fps
`);
  const project = loadProject(root);
  const levels = graphics.mipLevels({ width: 256, height: 256, rgba: Buffer.from(weave).toString('base64') });
  assert.deepEqual(levels.map(level => level.width), [256, 128, 64, 32, 16, 8, 4, 2, 1]);
  assert.ok(levels[1].pixels.every((value, at) => at % 4 !== 1 || value === 128), 'The checker averages to mid-grey in the first copy.');

  const edit = core.timeline(project.plan(project.target('Far')).value);
  const film = time => {
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(time)));
    return (x, y) => [...surface.pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
  };
  // The panel spans 80 pixels, so a pixel covers 3.2 texels: between the second and third copies, where the checker
  // is gone from green and red follows the wave. Read without the copies, green would be a blend of 0 and 255.
  const spots = [[50, 30], [61, 47], [80, 60], [97, 74], [110, 90]];
  for (const time of [0.5, 1.5]) {
    const shown = film(time);
    for (const [x, y] of spots) {
      const [red, green, blue] = shown(x, y);
      // The unlit shot shades the face, so there the checks are relative to blue, which is 128 across the image.
      const shade = time < 1 ? 1 : blue / 128;
      assert.ok(Math.abs(green - 128 * shade) <= 1 && Math.abs(blue - 128 * shade) <= 1, `Film at ${time}s, ${x},${y}: green ${green}, blue ${blue}`);
      assert.ok(Math.abs(red - wave((x + 0.5 - 40) / 80 * 256 - 0.5) * shade) <= 3, `Film at ${time}s, ${x},${y}: red ${red}`);
    }
  }

  const offline = await openOfflineWebGL(160, 120, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const times = [0.5, 1.5, 2.5];
  const frames = await offline.render(times.map(time => edit.sample(core.decimal(time))));
  for (const [index, picture] of frames.entries()) {
    const { raw, stride, size } = decoded(Buffer.from(picture));
    const soft = film(times[index]);
    for (const [x, y] of index === 2 ? [[66, 40], [74, 52], [80, 60], [86, 68], [92, 80]] : spots) {
      const [hard, wanted] = [[0, 1, 2].map(channel => raw[y * stride + x * size + channel]), soft(x, y)];
      assert.ok(hard.every((value, channel) => Math.abs(value - wanted[channel]) <= 3), `Shot ${index} at ${x},${y}: WebGL ${hard}, film ${wanted}`);
    }
  }
});
