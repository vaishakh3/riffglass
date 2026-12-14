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

test('a repeated image on the rover reaches a Rally take and its chase-view film', t => {
  const shots = ['', '.repeatTextures(3)'].map(repeat => {
    const root = mkdtempSync(join(tmpdir(), 'riffglass-rally-repeat-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    initializeProject(root, 'rover-rally');
    const source = join(root, 'main.rg');
    writeFileSync(source, readFileSync(source, 'utf8').replace('const Scout = scout(radius = wheelRadius)',
      `input paint: Texture = checker(16, 2, "#ff0000", "#00ff00")\nconst Scout = scout(radius = wheelRadius).withTexture(paint)${repeat}`));
    const rally = loadProject(root);
    const take = JSON.parse(readFileSync(join(root, capture(rally, 'TimeTrial3D', 'takes/final.take').output)));
    assert.deepEqual(take.scene.mesh[0].repeat, repeat ? [3, 3] : undefined);
    const surface = graphics.raster(320, 180);
    graphics.draw(surface, core.timeline(rally.plan(rally.target('CheckpointShot')).value).sample(core.one));
    return surface.pixels;
  });
  // Red and green cells change places more often along a row when the image repeats.
  const turns = pixels => {
    let count = 0;
    for (let at = 4; at < pixels.length; at += 4) {
      const [before, here] = [pixels[at - 4] - pixels[at - 3], pixels[at] - pixels[at + 1]];
      if (Math.abs(before) > 100 && Math.abs(here) > 100 && before * here < 0) count++;
    }
    return count;
  };
  assert.ok(turns(shots[0]) > 20 && turns(shots[1]) > turns(shots[0]) * 2, `Cells change ${turns(shots[0])} times once and ${turns(shots[1])} times repeated.`);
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
  assert.deepEqual(document.textures, [{ source: 0, sampler: 0 }]);
  assert.deepEqual(document.samplers, [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }]);
  assert.equal(validation.issues.numInfos, 0);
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
  assert.ok(levels[1].pixels.every((value, at) => at % 4 !== 1 || value === 128), 'As data, the checker averages to the middle code in the first copy.');
  // As color the copies average light: black and white in equal parts are half the light of white, which is code 188.
  const toLight = code => code <= 0.04045 * 255 ? code / 255 / 12.92 : ((code / 255 + 0.055) / 1.055) ** 2.4;
  const toCode = light => (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055) * 255;
  const lit = graphics.mipLevels({ width: 256, height: 256, rgba: Buffer.from(weave).toString('base64') }, true);
  assert.ok(lit[1].pixels.every((value, at) => at % 4 !== 1 || value === 188));
  assert.ok(Math.abs(toCode(0.5) - 188) < 0.5);
  const waveLight = x => toCode((toLight(wave(x) + 40) + toLight(wave(x) - 40)) / 2);

  const edit = core.timeline(project.plan(project.target('Far')).value);
  const film = time => {
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(time)));
    return (x, y) => [...surface.pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
  };
  // The panel spans 80 pixels, so a pixel covers 3.2 texels: between the second and third copies, where the checker
  // is gone from green and red follows the wave, both as averaged light. Read without the copies, green would be a blend of 0 and 255.
  const spots = [[50, 30], [61, 47], [80, 60], [97, 74], [110, 90]];
  for (const time of [0.5, 1.5]) {
    const shown = film(time);
    for (const [x, y] of spots) {
      const [red, green, blue] = shown(x, y);
      // The unlit shot shades the face, so there the checks are relative to blue, which is 128 across the image.
      const shade = time < 1 ? 1 : blue / 128;
      assert.ok(Math.abs(green - 188 * shade) <= 2 && Math.abs(blue - 128 * shade) <= 1, `Film at ${time}s, ${x},${y}: green ${green}, blue ${blue}`);
      assert.ok(Math.abs(red - waveLight((x + 0.5 - 40) / 80 * 256 - 0.5) * shade) <= 3, `Film at ${time}s, ${x},${y}: red ${red}`);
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

test('a smoothed image on a slanted surface stays sharp along the surface, in the film renderer and WebGL', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = reliefFixture(t);
  // Bars 12 texels tall, light and dark in green; blue is 128 everywhere and gives the shading.
  const bars = new Uint8Array(256 * 256 * 4);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) bars.set([128, Math.floor(y / 12) & 1 ? 255 : 0, 128, 255], (y * 256 + x) * 4);
  }
  const head = { format: 'riffglass.media/1', kind: 'image', source: hash(bars), width: 256, height: 256, frames: 1, samples: 0 };
  const bytes = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), bars]);
  const file = `media/objects/${hash(bytes)}.rgmedia`;
  loadProject(root).write(file, bytes);
  writeFileSync(join(root, 'main.rg'), readFileSync(join(root, 'main.rg'), 'utf8') + `
input bars: Texture = textureFile("${file}")
const Barred = plain.withTexture(bars).smoothTextures()
video Slant { sequence [sceneShot(scene3d([object3d("panel", Barred, point3(0m, 0m, 0m), yaw = 75deg)], camera, background = "#000000")
    .lit(point3(0m, 0m, 1m), sun = "#ffffff", sunStrength = 1, sky = "#ffffff", skyStrength = 0), 1s)] }
export Slant to "slant.mp4" at 30fps
`);
  const project = loadProject(root);
  const sample = core.timeline(project.plan(project.target('Slant')).value).sample(core.decimal(0.5));
  const surface = graphics.raster(160, 120);
  graphics.draw(surface, sample);
  const film = (x, y) => [...surface.pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
  // The panel is 80 pixels tall and, turned 75 degrees, about 21 wide: a pixel spans 3.2 texels down and 12.4 across.
  // Bar centers are 5 pixels apart. Read from the copy that fits the 12.4, neighboring bars would run together.
  const centers = Array.from({ length: 12 }, (_, bar) => Math.round(20 + (6 + 12 * (bar + 4)) / 3.2 - 0.5));
  for (const x of [76, 80, 84]) {
    const greens = centers.map(y => film(x, y)[1] * 128 / film(x, y)[2]);
    for (let at = 1; at < greens.length; at++) {
      assert.ok(Math.abs(greens[at] - greens[at - 1]) > 225, `Film at ${x}: bars read ${greens.map(Math.round)}`);
    }
  }

  const offline = await openOfflineWebGL(160, 120, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const [picture] = await offline.render([sample]);
  const { raw, stride, size } = decoded(Buffer.from(picture));
  for (const x of [76, 80, 84]) {
    for (const y of centers) {
      const [hard, wanted] = [[0, 1, 2].map(channel => raw[y * stride + x * size + channel]), film(x, y)];
      assert.ok(hard.every((value, channel) => Math.abs(value - wanted[channel]) <= 4), `At ${x},${y}: WebGL ${hard}, film ${wanted}`);
    }
  }
});

// Shade map cells: red says how much sky light reaches the cell.
const shades = Uint8Array.of(255, 0, 0, 255, 128, 0, 0, 255, 64, 0, 0, 255, 0, 0, 0, 255);

function shadeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-shade-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const head = { format: 'riffglass.media/1', kind: 'image', source: hash(shades), width: 2, height: 2, frames: 1, samples: 0 };
  const bytes = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), shades]);
  const path = `media/objects/${hash(bytes)}.rgmedia`;
  loadProject(root).write(path, bytes);
  writeFileSync(join(root, 'main.rg'), `
input cover: Texture = textureFile("${path}")
const plain = box(2m, 2m, 0.2m).paint("#c08040").namedPart("face")
const Covered = plain.withShadeMap(cover)
const Finished = plain.material(0.3, 0.6).shadePart("face", cover)
const set = merge([box(4m, 0.2m, 4m).at(0m, -0.1m, 0m), box(1m, 1m, 1m).at(0m, 0.5m, 0m), box(0.3m, 1.6m, 2m).at(-1m, 0.8m, 0.3m)]).paint("#d0d0d0").unwrap()
input traced: Texture = occlusion(set, 128)
const Set = set.withShadeMap(traced).smoothTextures()
const camera = orthographic(point3(0m, 0m, 4m), point3(0m, 0m, 0m), 3m)
fn scene(mesh: Mesh, sun: Float) -> Scene3D {
    return scene3d([object3d("panel", mesh, point3(0m, 0m, 0m), yaw = 25deg)], camera, background = "#000000")
        .lit(point3(1m, 0.4m, 1m), sun = "#ffffff", sunStrength = sun, sky = "#8090ff", skyStrength = 0.9)
}
fn yard(mesh: Mesh) -> Scene3D {
    return scene3d([object3d("set", mesh, point3(0m, 0m, 0m))], perspective(point3(4m, 4m, 5m), point3(0m, 0.4m, 0m), 35deg), background = "#000000")
        .lit(point3(1m, 2m, 0.5m), sun = "#ffffff", sunStrength = 0.3, sky = "#ffffff", skyStrength = 0.8)
}
fn skyOnly(mesh: Mesh, view: View3D) -> Scene3D {
    return scene3d([object3d("panel", mesh, point3(0m, 0m, 0m))], view, background = "#000000")
        .lit(point3(1m, 0.4m, 1m), sun = "#ffffff", sunStrength = 0, sky = "#ffffff", skyStrength = 0.8)
}
video Shades { sequence [sceneShot(scene(Covered, 0), 1s), sceneShot(scene(plain, 0), 1s), sceneShot(scene(Covered, 0.7), 1s), sceneShot(scene(plain, 0.7), 1s),
  sceneShot(scene(Finished, 0.7), 1s), sceneShot(yard(Set), 1s), sceneShot(yard(set), 1s), sceneShot(skyOnly(Covered, camera), 1s),
  sceneShot(skyOnly(Set, orthographic(point3(3m, 3m, 4m), point3(0m, 0.4m, 0m), 5m)), 1s)] }
record Pad(active: Bool)
system step(state: Pad, input: WorldInput) -> Pad {
    return Pad(state.active || input.action)
}
fn display(state: Pad) -> Scene3D {
    if state.active { return yard(Set) }
    return yard(set)
}
game Gallery {
    initial = Pad(false)
    step = step
    draw = display
    tickRate = 12
}
input recorded = takeFile("takes/final.take")
video Recorded { sequence [recorded.window(0s, 250ms)] }
export Shades to "shades.mp4" at 30fps
export Gallery to "gallery.html"
export Recorded to "recorded.mp4" at 30fps
export Covered to "covered.glb"
export Set to "set.glb"
`);
  return root;
}

test('a shade map dims sky light only, by the red of each cell, and exports as a glTF occlusion texture', async t => {
  const root = shadeFixture(t);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Shades')).value);
  const frame = shot => {
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(shot + 0.5)));
    return ([x, y]) => [...surface.pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
  };
  const toLinear = code => code <= 10 ? code / 3294.6 : ((code / 255 + 0.055) / 1.055) ** 2.4;
  const toCode = value => Math.round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055));
  // With no sun every cell is the plain panel times its red; with a sun, the sun's share is left alone.
  const [dark, bare, lit, sunny] = [0, 1, 2, 3].map(frame);
  for (const [cell, at] of cells.entries()) {
    const open = shades[cell * 4] / 255;
    for (let channel = 0; channel < 3; channel++) {
      const sky = toLinear(bare(at)[channel]);
      assert.ok(Math.abs(dark(at)[channel] - toCode(sky * open)) <= 1, `Cell ${cell} without sun: ${dark(at)} against ${bare(at)}`);
      const expected = toCode(toLinear(sunny(at)[channel]) - sky * (1 - open));
      assert.ok(Math.abs(lit(at)[channel] - expected) <= 1, `Cell ${cell} with sun: ${lit(at)} against ${sunny(at)}`);
    }
  }
  assert.deepEqual(dark(cells[3]), [0, 0, 0]);
  assert.ok(lit(cells[3])[0] > 60, 'The sun still lights a fully covered cell.');

  for (const name of ['Covered', 'Set']) {
    const artifact = readFileSync(join(root, build(project, project.target(name)).output));
    const validation = await validator.validateBytes(artifact);
    assert.deepEqual([validation.issues.numErrors, validation.issues.numWarnings], [0, 0], JSON.stringify(validation.issues.messages));
    const document = JSON.parse(artifact.subarray(20, 20 + artifact.readUInt32LE(12)));
    assert.deepEqual(document.materials[0].occlusionTexture, { index: 0 });
    assert.notEqual(document.meshes[0].primitives[0].attributes.TEXCOORD_0, undefined);
  }
  const mistake = body => () => {
    writeFileSync(join(root, 'main.rg'), `${body}\nexport Out to "out.glb"\n`);
    const next = loadProject(root);
    next.plan(next.target('Out'));
  };
  assert.throws(mistake('input shade: Texture = occlusion(box(1m, 1m, 1m), 64)\nconst Out = box(1m, 1m, 1m).withShadeMap(shade)'), error => error.code === 'RG308' && /unwrap/.test(error.message));
  assert.throws(mistake('input shade: Texture = occlusion(box(1m, 1m, 1m).unwrap(), 100)\nconst Out = box(1m, 1m, 1m).withShadeMap(shade)'), error => error.code === 'RG302');
  assert.throws(mistake('const Out = box(1m, 1m, 1m).withShadeMap(occlusion(box(1m, 1m, 1m).unwrap(), 64))'), error => error.code === 'RG208');
});

test('a traced occlusion image survives a take, and a film cut from it equals the scene shot', t => {
  const root = shadeFixture(t);
  writeFileSync(join(root, 'solve.json'), '{"commands":[{"ticks":4,"keys":["action"]}]}');
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Shades')).value);
  const expected = framePng(edit.sample(core.decimal(5.5)), 160, 120);
  const recorded = capture(project, 'Gallery', 'takes/final.take', undefined, 'solve.json');
  const take = JSON.parse(readFileSync(join(root, recorded.output)));
  assert.deepEqual(take.textures.map(({ width, height }) => [width, height]), [[128, 128]]);
  assert.ok(take.scene.assets.at(-1).every(part => part.shadeMap === take.textures[0].id));
  const film = loadProject(root);
  const cut = core.timeline(film.plan(film.target('Recorded')).value);
  assert.deepEqual(framePng(cut.sample(core.fraction(2n, 12n)), 160, 120), expected);
  assert.notDeepEqual(expected, framePng(edit.sample(core.decimal(6.5)), 160, 120));
});

test('occlusion() traces how much of its surroundings each point of a mesh sees', async () => {
  const { bakeOcclusion } = await import('../src/bake.mjs');
  // A 2 m floor mapped onto the whole image, with a wide wall 4 m tall along its far edge. Beside an endless wall
  // of height h, a floor point at distance d sees all but (1 - d / sqrt(d² + h²)) / 2 of its surroundings.
  const floor = { polygons: [[[-1, 0, -1], [-1, 0, 1], [1, 0, 1], [1, 0, -1]]], uvs: [[[0, 0], [0, 1], [1, 1], [1, 0]]] };
  const wall = { polygons: [[[-40, 0, -1], [40, 0, -1], [40, 4, -1], [-40, 4, -1]]], uvs: [[[0, 0], [0, 0], [0, 0], [0, 0]]] };
  const size = 64;
  const pixels = bakeOcclusion([floor, wall], size, 200);
  for (const row of [2, 16, 32, 60]) {
    const distance = (row + 0.5) / size * 2;
    const expected = 1 - (1 - distance / Math.hypot(distance, 4)) / 2;
    let sum = 0;
    for (let column = 24; column < 40; column++) sum += pixels[(row * size + column) * 4] / 255;
    assert.ok(Math.abs(sum / 16 - expected) < 0.02, `Row ${row}: ${sum / 16} against ${expected}`);
    assert.deepEqual([...pixels.subarray(row * size * 4, row * size * 4 + 4)].slice(1), [pixels[row * size * 4], pixels[row * size * 4], 255]);
  }
  // Nothing on a convex solid is in its own way.
  const side = (points, at) => ({ polygons: [points], uvs: [[[at, 0], [at + 0.2, 0], [at + 0.2, 0.2], [at, 0.2]]] });
  const cube = [
    side([[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], 0), side([[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], 0.25),
    side([[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], 0.5), side([[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], 0.75),
  ];
  assert.ok(bakeOcclusion(cube, 64, 10).every(value => value === 255));
  // The same input gives the same bytes.
  assert.deepEqual(bakeOcclusion([floor, wall], size, 200), pixels);
});

test('WebGL draws a shade map and a traced occlusion image as the film renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = shadeFixture(t);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Shades')).value);
  const offline = await openOfflineWebGL(160, 120, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const shots = [0, 2, 4, 5, 6];
  const frames = await offline.render(shots.map(shot => edit.sample(core.decimal(shot + 0.5))));
  const films = shots.map(shot => {
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(shot + 0.5)));
    return surface.pixels;
  });
  // In the yard: floor in the open, floor in front of the block, floor at the foot of the wall, the block's top.
  const yard = [[75, 105], [86, 84], [52, 70], [80, 46]];
  for (const [index, bytes] of frames.entries()) {
    const { raw, stride, size } = decoded(Buffer.from(bytes));
    for (const [x, y] of shots[index] < 5 ? cells : yard) {
      for (let channel = 0; channel < 3; channel++) {
        const [hard, soft] = [raw[y * stride + x * size + channel], films[index][(y * 160 + x) * 4 + channel]];
        assert.ok(Math.abs(hard - soft) <= 3, `Shot ${shots[index]} at ${x},${y} channel ${channel}: WebGL ${hard}, film ${soft}`);
      }
    }
  }
  // The traced image darkens the floor at the foot of the wall and leaves open floor nearly alone.
  const at = (pixels, [x, y]) => pixels[(y * 160 + x) * 4];
  const [traced, bare] = [films[3], films[4]];
  assert.ok(at(bare, yard[2]) - at(traced, yard[2]) > 12, `${at(bare, yard[2])} against ${at(traced, yard[2])}`);
  assert.ok(at(bare, yard[0]) - at(traced, yard[0]) < 6, `${at(bare, yard[0])} against ${at(traced, yard[0])}`);
});

test('Three.js dims its ambient light by the exported occlusion texture the way Riffglass dims sky light', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 40_000,
}, async t => {
  const root = shadeFixture(t);
  const project = loadProject(root);
  const files = Object.fromEntries(['Covered', 'Set'].map(name => [`/${name}.glb`, readFileSync(join(root, build(project, project.target(name)).output))]));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const three = new URL('../node_modules/three/', import.meta.url);
  await page.route('http://riffglass.fixture/**', route => {
    const name = new URL(route.request().url()).pathname;
    if (name === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>' });
    if (files[name]) return route.fulfill({ contentType: 'model/gltf-binary', body: files[name] });
    if (/^\/(?:build|examples\/jsm\/(?:loaders|utils))\/[A-Za-z0-9.]+\.js$/.test(name)) {
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL(name.slice(1), three)) });
    }
    return route.abort();
  });
  await page.goto('http://riffglass.fixture/');
  // Over the set: open floor, floor at the foot of the wall, floor in front of the block, the block's top.
  const views = [['/Covered.glb', [0, 0, 4], [0, 0, 0], 3, points], ['/Set.glb', [3, 3, 4], [0, 0.4, 0], 5, [[100, 96], [62, 62], [92, 74], [80, 44]]]];
  const seen = await page.evaluate(async views => {
    const THREE = await import('/build/three.module.js');
    const { GLTFLoader } = await import('/examples/jsm/loaders/GLTFLoader.js');
    const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    renderer.setSize(160, 120);
    const result = [];
    for (const [file, from, toward, height, places] of views) {
      const gltf = await new GLTFLoader().loadAsync(file);
      const mesh = gltf.scene.getObjectByProperty('isMesh', true);
      const { aoMap, color } = mesh.material;
      // A matte material under ambient light alone is the term both engines define the same way.
      mesh.material = new THREE.MeshLambertMaterial({ color, aoMap });
      gltf.scene.add(new THREE.AmbientLight(0xffffff, Math.PI * 0.8));
      const camera = new THREE.OrthographicCamera(-height * 2 / 3, height * 2 / 3, height / 2, -height / 2, 0.05, 40);
      camera.position.set(...from);
      camera.lookAt(...toward);
      renderer.render(gltf.scene, camera);
      const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 120 });
      const context = canvas.getContext('2d');
      context.drawImage(renderer.domElement, 0, 0);
      result.push({ mapped: Boolean(aoMap), colors: places.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]) });
    }
    return result;
  }, views);
  const edit = core.timeline(project.plan(project.target('Shades')).value);
  for (const [index, { mapped, colors }] of seen.entries()) {
    assert.equal(mapped, true);
    const film = graphics.raster(160, 120);
    graphics.draw(film, edit.sample(core.decimal(7 + index + 0.5)));
    const ours = views[index][4].map(([x, y]) => [...film.pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)]);
    for (const [place, color] of colors.entries()) for (let channel = 0; channel < 3; channel++) {
      assert.ok(Math.abs(color[channel] - ours[place][channel]) <= 3, `${views[index][0]} place ${place}: Three.js ${JSON.stringify(colors)}, Riffglass ${JSON.stringify(ours)}`);
    }
    assert.ok(new Set(ours.map(String)).size >= 3, JSON.stringify(ours));
  }
});

test('pattern images are made from code: checker, stripes, bricks, noise and a relief of any of them', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-pattern-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const source = `
input tiles: Texture = checker(16, 2, "#ff0000", "#0000ff")
input bands: Texture = stripes(16, 4, "#ffffff", "#000000")
input wall: Texture = bricks(32, 4, "#804020", "#c0c0c0")
input cloud: Texture = noise(64, 8, 3)
input other: Texture = noise(64, 8, 4)
input coarse: Texture = noise(64, 4, 3)
input layered: Texture = noise(64, 4, 3, "#000000", "#ffffff", 4)
input bumps: Texture = relief(bands, 2)
input step: Texture = stripes(64, 2, "#ffffff", "#000000")
input toward: Texture = sunlit(step, point3(0m, 1m, 1m), "#000000", "#ffffff", 8, 0.5)
input away: Texture = sunlit(step, point3(0m, 1m, -1m), "#000000", "#ffffff", 8, 0.5)
input tinted: Texture = sunlit(step, point3(0m, 1m, 0m), "#602000", "#e08060", 8, 0)
const slab = box(1m, 1m, 1m).paint("#ffffff")
const Tiles = slab.withTexture(tiles)
const Bands = slab.withTexture(bands)
const Wall = slab.withTexture(wall)
const Cloud = slab.withTexture(cloud)
const Other = slab.withTexture(other)
const Coarse = slab.withTexture(coarse)
const Layered = slab.withTexture(layered)
const Bumps = slab.withTexture(bumps)
const Toward = slab.withTexture(toward)
const Away = slab.withTexture(away)
const Tinted = slab.withTexture(tinted)
${['Tiles', 'Bands', 'Wall', 'Cloud', 'Other', 'Coarse', 'Layered', 'Bumps', 'Toward', 'Away', 'Tinted'].map(name => `export ${name} to "${name}.glb"`).join('\n')}
`;
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  const image = name => {
    const { texture } = project.plan(project.target(name)).value[0];
    return { size: texture.width, pixels: Buffer.from(texture.rgba, 'base64'), id: texture.id };
  };
  const at = ({ size, pixels }, x, y) => [...pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 3)];

  // A checker's first color is the top-left cell.
  const tiles = image('Tiles');
  assert.deepEqual([at(tiles, 0, 0), at(tiles, 8, 0), at(tiles, 0, 8), at(tiles, 15, 15)], [[255, 0, 0], [0, 0, 255], [0, 0, 255], [255, 0, 0]]);
  // Stripes run across, four pixels each.
  const bands = image('Bands');
  assert.deepEqual([0, 3, 4, 7, 8, 12].map(y => at(bands, 9, y)[0]), [255, 255, 0, 0, 255, 0]);
  // Bricks: a joint of one pixel above each row and before each brick; every other row starts half a brick later.
  const wall = image('Wall');
  const [brick, joint] = [[128, 64, 32], [192, 192, 192]];
  assert.deepEqual([at(wall, 5, 0), at(wall, 5, 1), at(wall, 0, 4), at(wall, 8, 4), at(wall, 16, 4)], [joint, brick, joint, brick, joint]);
  assert.deepEqual([at(wall, 0, 12), at(wall, 8, 12), at(wall, 24, 12)], [brick, joint, joint]);
  // Noise is gray between its two colors, repeats at its edges, and changes with its seed.
  const [cloud, other] = [image('Cloud'), image('Other')];
  const grays = Array.from({ length: 64 * 64 }, (_, index) => cloud.pixels[index * 4]);
  assert.ok(Math.min(...grays) < 60 && Math.max(...grays) > 195, `Noise runs from ${Math.min(...grays)} to ${Math.max(...grays)}.`);
  for (let step = 0; step < 64; step++) {
    assert.ok(Math.abs(at(cloud, 63, step)[0] - at(cloud, 0, step)[0]) < 24 && Math.abs(at(cloud, step, 63)[0] - at(cloud, step, 0)[0]) < 24, `Noise does not meet itself at ${step}.`);
  }
  assert.notEqual(cloud.id, other.id);
  assert.equal(hash(cloud.pixels), hash(image('Cloud').pixels));
  // Layers add finer blotches: a pixel lies further from the mean of its two neighbours than in the one-layer image, and the image still repeats and is the same each run.
  const [coarse, layered] = [image('Coarse'), image('Layered')];
  const rough = made => {
    let sum = 0;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) sum += Math.abs(at(made, (x + 1) % 64, y)[0] - 2 * at(made, x, y)[0] + at(made, (x + 63) % 64, y)[0]);
    return sum / 4096;
  };
  assert.ok(rough(layered) > rough(coarse) * 1.5, `Layered noise bends by ${rough(layered)}, one layer by ${rough(coarse)}.`);
  for (let step = 0; step < 64; step++) {
    assert.ok(Math.abs(at(layered, 63, step)[0] - at(layered, 0, step)[0]) < 48 && Math.abs(at(layered, step, 63)[0] - at(layered, step, 0)[0]) < 48, `Layered noise does not meet itself at ${step}.`);
  }
  assert.equal(hash(layered.pixels), hash(image('Layered').pixels));
  // A relief is flat inside a band and leans away from the light band at each edge. Rows run down, v runs up.
  const bumps = image('Bumps');
  assert.deepEqual(at(bumps, 5, 1), [128, 128, 255]);
  const [falling, rising] = [at(bumps, 5, 3), at(bumps, 5, 8)];
  assert.ok(falling[0] === 128 && falling[1] < 60 && rising[1] > 195, `Edges lean ${falling} and ${rising}.`);

  // sunlit(): high level land takes the sun's height, low land is dimmed, a slope facing the sun is brighter and one
  // facing away goes black; rows run toward +z.
  const [toward, away, tinted] = [image('Toward'), image('Away'), image('Tinted')];
  assert.deepEqual([at(toward, 9, 10), at(toward, 9, 50)], [[180, 180, 180], [90, 90, 90]]);
  assert.deepEqual([at(toward, 9, 31), at(away, 9, 31), at(away, 9, 10)], [[242, 242, 242], [0, 0, 0], [180, 180, 180]]);
  assert.deepEqual([at(tinted, 9, 10), at(tinted, 9, 50)], [[224, 128, 96], [224, 128, 96]]);
  assert.equal(hash(toward.pixels), hash(image('Toward').pixels));

  const mistake = body => () => {
    writeFileSync(join(root, 'main.rg'), `${body}\nconst Out = box(1m, 1m, 1m).withTexture(made)\nexport Out to "out.glb"\n`);
    const next = loadProject(root);
    next.plan(next.target('Out'));
  };
  for (const body of ['checker(100, 4)', 'checker(64, 5)', 'checker(64, 64)', 'bricks(64, 1)', 'noise(64, 8, -1)', 'noise(64, 8, 0, "#000000", "#ffffff", 0)', 'noise(64, 8, 0, "#000000", "#ffffff", 7)', 'noise(64, 8, 0, "#000000", "#ffffff", 4)', 'checker(64, 8, "red")', 'relief(checker(64, 8), 0)', 'sunlit(checker(64, 8), point3(1m, 0m, 0m))', 'sunlit(checker(64, 8), point3(0m, 1m, 0m), "red")', 'sunlit(checker(64, 8), point3(0m, 1m, 0m), "#602000", "#e08060", 0)', 'sunlit(checker(64, 8), point3(0m, 1m, 0m), "#602000", "#e08060", 8, 2)']) {
    assert.throws(mistake(`input made: Texture = ${body}`), error => error.code === 'RG302', body);
  }
  assert.throws(mistake('const made = checker(64, 8)'), error => error.code === 'RG208');
});

test('repeatTextures() repeats an image across a part, in the film renderer, WebGL and a GLB read back', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = reliefFixture(t);
  const head = { format: 'riffglass.media/1', kind: 'image', source: hash(tiles), width: 2, height: 2, frames: 1, samples: 0 };
  const bytes = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), tiles]);
  const swatch = `media/objects/${hash(bytes)}.rgmedia`;
  loadProject(root).write(swatch, bytes);
  const source = readFileSync(join(root, 'main.rg'), 'utf8') + `
input swatch: Texture = textureFile("${swatch}")
const Tiled = plain.withTexture(swatch).repeatTextures(4, 2)
const SoftTiled = Tiled.smoothTextures()
const Bumpy = plain.material(0.6, 0.5).withNormalMap(dents).repeatTextures(3)
fn facing(mesh: Mesh) -> Scene3D {
    return scene3d([object3d("panel", mesh, point3(0m, 0m, 0m))], camera, background = "#000000")
        .lit(point3(0m, 0m, 1m), sun = "#ffffff", sunStrength = 1, sky = "#ffffff", skyStrength = 0)
}
video Repeated { sequence [sceneShot(facing(Tiled), 1s), sceneShot(facing(SoftTiled), 1s), sceneShot(scene(Bumpy, 15deg), 1s), sceneShot(scene3d([object3d("panel", Tiled, point3(0m, 0m, 0m))], camera), 1s)] }
export Repeated to "repeated.mp4" at 30fps
export Tiled to "tiled.glb"
`;
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Repeated')).value);
  const film = time => {
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(time)));
    return (x, y) => [...surface.pixels.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
  };
  // The panel covers x 40 to 120 and y 20 to 100, so the 2 by 2 image shows 4 times across and twice down:
  // a texel is 10 pixels wide and 20 tall. Under a sun square to it at strength 1 a pixel shows its texel's color.
  const texel = (x, y) => {
    const [column, row] = [Math.floor((x - 40) / 10) % 2, Math.floor((y - 20) / 20) % 2];
    return [0, 1, 2].map(channel => tiles[(row * 2 + column) * 4 + channel]);
  };
  const spots = [[45, 30], [55, 30], [65, 50], [75, 70], [85, 90], [95, 30], [105, 70], [115, 90]];
  const sharp = film(0.5);
  for (const [x, y] of spots) {
    const [seen, wanted] = [sharp(x, y), texel(x, y)];
    assert.ok(seen.every((value, channel) => Math.abs(value - wanted[channel]) <= 1), `Film at ${x},${y}: ${seen}, expected ${wanted}`);
  }
  // Blended texels wrap as well: the leftmost pixel's centre is 0.05 of a texel inside the first texel, so it is
  // 0.55 of the first and 0.45 of the last, not the first held.
  const edge = film(1.5)(40, 30);
  const mixed = [0, 1, 2].map(channel => tiles[channel] * 0.55 + tiles[4 + channel] * 0.45);
  assert.ok(edge.every((value, channel) => Math.abs(value - mixed[channel]) <= 5), `The wrapped edge is ${edge}, expected about ${mixed}`);

  const offline = await openOfflineWebGL(160, 120, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const times = [0.5, 1.5, 2.5, 3.5];
  const frames = await offline.render(times.map(time => edit.sample(core.decimal(time))));
  for (const [index, picture] of frames.entries()) {
    const { raw, stride, size } = decoded(Buffer.from(picture));
    const soft = film(times[index]);
    for (const [x, y] of spots) {
      const [hard, wanted] = [[0, 1, 2].map(channel => raw[y * stride + x * size + channel]), soft(x, y)];
      assert.ok(hard.every((value, channel) => Math.abs(value - wanted[channel]) <= 3), `Shot ${index} at ${x},${y}: WebGL ${hard}, film ${wanted}`);
    }
  }

  const artifact = readFileSync(join(root, build(project, project.target('Tiled')).output));
  const validation = await validator.validateBytes(artifact);
  assert.deepEqual([validation.issues.numErrors, validation.issues.numWarnings], [0, 0], JSON.stringify(validation.issues.messages));
  const document = JSON.parse(artifact.subarray(20, 20 + artifact.readUInt32LE(12)));
  assert.deepEqual(document.textures, [{ source: 0, sampler: 0 }]);
  assert.deepEqual(document.samplers, [{ magFilter: 9728, minFilter: 9728, wrapS: 10497, wrapT: 10497 }]);
  assert.equal(validation.issues.numInfos, 0);
  // Read back, the coordinates fit 0 to 1 again and the part repeats by the same counts.
  const { importGlb } = await import('../src/gltf-import.mjs');
  const { textureFromPixels } = await import('../src/texture-assets.mjs');
  const { decodeStill } = await import('../src/ingest.mjs');
  const parts = importGlb(artifact, undefined, image => decodeStill(image, 512), textureFromPixels);
  assert.deepEqual(parts.map(part => part.repeat), [[4, 2]]);
  assert.ok(parts[0].uvs.flat(2).every(value => value >= 0 && value <= 1));
  assert.deepEqual([Math.min(...parts[0].uvs.flat().map(uv => uv[0])), Math.max(...parts[0].uvs.flat().map(uv => uv[0]))], [0, 1]);

  writeFileSync(join(root, 'main.rg'), source.replace('repeatTextures(3)', 'repeatTextures(65)'));
  assert.throws(() => { const broken = loadProject(root); broken.plan(broken.target('Repeated')); }, error => error.code === 'RG302' && /up to 64/.test(error.message));
});

test('withNormalMap() repeats its own image across a part while the part\'s other images lie once', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = reliefFixture(t);
  const source = readFileSync(join(root, 'main.rg'), 'utf8') + `
input wall: Texture = checker(64, 2, "#ffffff", "#808080")
const Whole = plain.material(0.6, 0.5).withNormalMap(dents).repeatTextures(3)
const Fine = plain.material(0.6, 0.5).withNormalMap(dents, 1, 3)
const Both = plain.material(0.6, 0.5).withTexture(wall).withNormalMap(dents, 1, 3)
const SoftBoth = Both.smoothTextures()
video Grained { sequence [sceneShot(scene(Whole, 15deg), 1s), sceneShot(scene(Fine, 15deg), 1s), sceneShot(scene(Both, 15deg), 1s), sceneShot(scene(SoftBoth, 15deg), 1s)] }
export Grained to "grained.mp4" at 30fps
export Both to "both.glb"
`;
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Grained')).value);
  const film = time => {
    const surface = graphics.raster(160, 120);
    graphics.draw(surface, edit.sample(core.decimal(time)));
    return surface.pixels;
  };
  const times = [0.5, 1.5, 2.5, 3.5];
  const films = times.map(film);
  // The normal map alone repeated is the picture of every image repeated, when the part has no other image.
  assert.deepEqual(films[1], films[0]);
  // With a checker lying once, the same dents show: where the checker is white the pixels are those of Fine.
  let [white, same] = [0, 0];
  for (let at = 0; at < films[1].length; at += 4) {
    if (films[1][at] < 8) continue;
    const ratio = films[2][at] / films[1][at];
    if (ratio > 0.97) [white, same] = [white + 1, same + Number(Math.abs(films[2][at] - films[1][at]) <= 1)];
  }
  assert.ok(white > 1000 && same === white, `${same} of ${white} white pixels match`);
  assert.notDeepEqual(films[2], films[1]);

  const offline = await openOfflineWebGL(160, 120, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const frames = await offline.render(times.map(time => edit.sample(core.decimal(time))));
  for (const [index, picture] of frames.entries()) {
    const { raw, stride, size } = decoded(Buffer.from(picture));
    let [sum, count, most] = [0, 0, 0];
    for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) for (let channel = 0; channel < 3; channel++) {
      const gap = Math.abs(raw[y * stride + x * size + channel] - films[index][(y * 160 + x) * 4 + channel]);
      [sum, count, most] = [sum + gap, count + 1, Math.max(most, gap)];
    }
    assert.ok(sum / count < 1, `Shot ${index}: WebGL and the film differ by ${sum / count} on average, ${most} at most`);
  }

  const artifact = readFileSync(join(root, build(project, project.target('Both')).output));
  const validation = await validator.validateBytes(artifact);
  assert.equal(validation.issues.numErrors, 0, JSON.stringify(validation.issues.messages));
  const document = JSON.parse(artifact.subarray(20, 20 + artifact.readUInt32LE(12)));
  assert.deepEqual(document.extensionsUsed, ['KHR_texture_transform']);
  const material = document.materials.find(material => material.normalTexture);
  assert.deepEqual(material.normalTexture.extensions, { KHR_texture_transform: { scale: [3, 3] } });
  assert.equal(document.samplers[document.textures[material.normalTexture.index].sampler].wrapS, 10497);
  assert.equal(document.samplers[document.textures[material.pbrMetallicRoughness.baseColorTexture.index].sampler].wrapS, 33071);

  for (const count of ['0.5', '257']) {
    writeFileSync(join(root, 'main.rg'), source.replace('withNormalMap(dents, 1, 3)\nconst Both', `withNormalMap(dents, 1, ${count})\nconst Both`));
    assert.throws(() => { const broken = loadProject(root); broken.plan(broken.target('Grained')); }, error => error.code === 'RG302' && /1 to 256/.test(error.message));
  }
});
