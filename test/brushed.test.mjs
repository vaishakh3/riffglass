import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import validator from 'gltf-validator';
import { chromium } from 'playwright';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { openProject } from '../src/api.mjs';
import { encodeGlb, graphics, meshBuffers } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { build } from '../src/jobs.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { createAnisotropy } from '../src/anisotropy.mjs';
import { finish, response, scatter } from '../src/path-materials.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const layer = { strength: 0.85, rotation: Math.PI / 4 };
const source = `
const origin = point3(0m, 0m, 0m)
const ball = sphere(0.76m, 24).smooth().paint("#ce9954").material(1, 0.31)
const brass = ball.brushed(0.85, 45deg)
const satin = ball.brushed(0.6, -90deg)
const view = perspective(point3(0m, 0m, 5m), origin, 36deg)
const sample = merge([brass.at(-1.7m, 0m, 0m), ball, satin.at(1.7m, 0m, 0m)])
`;

function value(expression) {
  const { declarations } = compile('main.rg', () => source + 'const out = ' + expression);
  return core.createEvaluator([...declarations]).evaluate('main.rg#out');
}

function fixture(t, code) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-brushed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), code);
  return root;
}

test('brushed reflections survive painting, expose radians in the API and group by strength and angle', t => {
  assert.deepEqual(value('brass.brushed(0)'), value('ball'));
  assert.deepEqual(value('brass.material().clearcoat().paint("#cccccc")')[0].material.anisotropy, layer);
  assert.deepEqual(value('ball.brushed()')[0].material.anisotropy, { strength: 0.7, rotation: 0 });
  assert.throws(() => value('ball.brushed(1, 45m)'), /Angle/);
  for (const text of ['ball.brushed(-0.1)', 'ball.brushed(1.01)', 'brass.glass()', 'ball.glass().brushed()']) {
    assert.throws(() => value(text), { code: 'RG302' });
  }
  const api = openProject(fixture(t, source + 'export sample to "sample.glb"'));
  const { groups } = api.mesh('sample');
  assert.equal(groups.length, 3);
  assert.deepEqual(groups[0].anisotropy, layer);
  assert.equal(groups[1].anisotropy, undefined);
  assert.equal(groups[2].anisotropy.rotation, -Math.PI / 2);
  groups[0].anisotropy.strength = 0;
  assert.deepEqual(api.mesh('sample').groups[0].anisotropy, layer);
  const geometry = graphics.stageGeometry(value('merge([brass, ball, satin, satin.brushed(0.6)])'));
  assert.deepEqual(geometry.ranges.map(r => r.anisotropy?.rotation), [Math.PI / 4, undefined, -Math.PI / 2, 0]);
  assert.ok(geometry.tangentData);
});

test('generated tangents remain orthogonal across poles, seams, mirrored and collapsed UVs', () => {
  const part = value('brass')[0];
  const flat = value('box(1m, 1m, 1m).brushed()')[0];
  const box = graphics.faces(flat);
  const uvs = box.map(face => face.uvs);
  const layouts = [part, flat, { ...flat, uvs: uvs.map(face => face.map(() => [0, 0])) },
    { ...flat, uvs: uvs.map(face => face.map(([u, v]) => [u, 1 - v])) }];
  for (const surface of layouts) for (const face of graphics.faces(surface)) {
    for (const [i, t] of face.tangents.entries()) {
      const n = face.normals?.[i] ?? face.normal;
      assert.ok(Math.abs(Math.hypot(...t.slice(0, 3)) - 1) < 1e-8);
      assert.ok(Math.abs(n.reduce((d, x, k) => d + t[k] * x, 0)) < 1e-5);
      assert.equal(Math.abs(t[3]), 1);
    }
  }
  assert.equal(box[0].tangents[0][3], -graphics.faces(layouts[3])[0].tangents[0][3]);
});

function update(bytes, change) {
  const length = bytes.readUInt32LE(12);
  const body = JSON.parse(bytes.subarray(20, 20 + length));
  const key = 'KHR_materials_anisotropy';
  body.extensionsRequired = [key];
  change(body.materials[0].extensions[key], body);
  const data = Buffer.from(JSON.stringify(body));
  const json = Buffer.alloc((data.length + 3) & ~3, 32);
  data.copy(json);
  const out = Buffer.concat([bytes.subarray(0, 20), json, bytes.subarray(20 + length)]);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(json.length, 12);
  return out;
}

test('Three.js and Riffglass preserve the GLB anisotropy extension and tangent directions', async () => {
  const bytes = encodeGlb(meshBuffers(value('sample')), 'Brass');
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numWarnings + issues.numErrors, 0, JSON.stringify(issues).slice(0, 1100));
  const loaded = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  const meshes = [];
  loaded.scene.traverse(node => { if (node.isMesh) meshes.push(node); });
  assert.equal(meshes.length, 3);
  assert.equal(meshes[0].material.anisotropy, layer.strength);
  assert.equal(meshes[0].material.anisotropyRotation, layer.rotation);
  assert.equal(meshes[2].material.anisotropyRotation, -Math.PI / 2);
  assert.equal(meshes[0].geometry.attributes.tangent.itemSize, 4);
  const restored = importGlb(update(bytes, () => {}));
  const optional = importGlb(update(bytes, (m, body) => {
    delete body.extensionsRequired;
    m.anisotropyTexture = { index: 0 };
  }));
  assert.deepEqual(optional[0].material.anisotropy, layer);
  assert.deepEqual(restored[0].material.anisotropy, layer);
  assert.equal(restored[1].material.anisotropy, undefined);
  assert.ok(restored[2].tangents.length);
  for (const patch of [{ anisotropyTexture: { index: 0 } }, { anisotropyStrength: -1 }, { anisotropyStrength: 2 },
    { anisotropyRotation: null }, { anisotropyRotation: '90' }]) {
    assert.throws(() => importGlb(update(bytes, m => Object.assign(m, patch))), { code: 'RG443' });
  }
});

const width = 160, height = 96;
const lights = `.lit(point3(-4m, 2m, 3m), "#ffeccf", 0.83, "#fcebee", 1.72)
    .withGround("#274c70")
    .withPanel(point3(1.8m, 2.4m, 1m), origin, 3.2m, 0.83m, "#ffeef9", 3)`;
const scene = (mesh, setup = lights) => core.sampleScene(
  value(`scene3d([object3d("test", ${mesh}, origin)], view, "#020418")${setup}`), core.zero);
function picture(frame, w = width, h = height) {
  const canvas = graphics.raster(w, h);
  graphics.draw(canvas, frame);
  return canvas.pixels;
}

test('an unlit static draw uses the same vertices, seams and draw ranges as brushed(0)', () => {
  for (const expression of ['sample', 'sample.clearcoat(0.5).doubleSided()', 'sample.opacity(0.5)']) {
    const mesh = value(expression);
    const plain = graphics.unlitMesh(mesh);
    assert.notEqual(plain, mesh);
    assert.equal(plain, graphics.unlitMesh(mesh));
    assert.equal(plain, graphics.unlitMesh(plain));
    const expected = value(expression + '.brushed(0)');
    assert.deepEqual(graphics.drawBuffers(plain), graphics.drawBuffers(expected));
    assert.ok(graphics.drawBuffers(mesh).tangentData);
    assert.deepEqual(mesh[0].material.anisotropy, layer);
  }
});

test('recordings validate finite directions and strength before playing', () => {
  const { objects: [{ mesh }], view } = scene('brass');
  const frame = [view, '#000000', [['test', 0, 0, 0, 0, 0, 1]]];
  const take = {
    format: 'riffglass.stage-take/1', tickRate: 24, startTick: 0, endTick: 1,
    version: 'a'.repeat(64), game: 'Wings', binding: { name: 'test', id: 'a' },
    scene: { assets: [mesh] }, samples: [frame, frame], schemas: [], events: [],
  };
  validateTake(take, 'film.take');
  for (const invalid of [null, {}, { ...layer, rotation: Infinity }, { ...layer, strength: 0 }, { ...layer, strength: 2 }]) {
    mesh[0].material.anisotropy = invalid;
    assert.throws(() => validateTake(take, 'film.take'), { code: 'RG305', message: /stage mesh/ });
  }
});

// A uniform grid in azimuth and cos(theta) has equal solid angle.
// Integrate the directional density and reflected radiance independently
// of the visible-normal sampler used by the path tracer.
test('elliptical visible-normal samples agree with the PDF and conserve energy', () => {
  const n = [0, 0, 1];
  const grain = createAnisotropy().frame(n, [1, 0, 0, -1], layer, 0.23);
  const surface = finish({ eye: [0.8, 0, 0.6], albedo: [1, 1, 1], metal: 1, normal: n, coatNormal: n,
    geometric: n, alpha: 0.23, grain, coat: 0, coatAlpha: 0.1 });
  let flux = 0, pdf = 0, hits = 0, estimate = 0;
  const rows = 128, columns = 256, samples = rows * columns;
  for (let i = 0; i < samples; i++) {
    const z = (Math.floor(i / columns) + 0.5) / rows;
    const r = Math.sqrt(1 - z * z), a = (i % columns + 0.5) * 2 * Math.PI / columns;
    const [value, , , density] = response(surface, [r * Math.cos(a), r * Math.sin(a), z]);
    flux += value * 2 * Math.PI / samples;
    pdf += density * 2 * Math.PI / samples;
    const incoming = scatter(surface, 0.5, (i + 0.5) / samples, i * 0.61803398875 % 1);
    const bounced = response(surface, incoming);
    if (bounced) {
      hits++;
      estimate += bounced[0] / (samples * bounced[3]);
    }
  }
  assert.ok(flux > 0.4 && flux <= 1);
  assert.ok(Math.abs(hits / samples - pdf) < 0.002, JSON.stringify({ pdf, hits }));
  assert.ok(Math.abs(flux - estimate) < 0.002, JSON.stringify({ flux, estimate }));
});

test('rotating the grain rotates the reflected lobe and preserves reciprocity', () => {
  const n = [0, 0, 1], a = [0.8, 0, 0.6], b = [0, 0.8, 0.6];
  const tools = createAnisotropy();
  const sample = (eye, light, rotation) => {
    const grain = tools.frame(n, [1, 0, 0, 1], { ...layer, rotation }, 0.07);
    const s = finish({ eye, albedo: [1, 0.7, 0.3], metal: 1, normal: n, coatNormal: n, geometric: n,
      grain, alpha: 0.07, coat: 0.25, coatAlpha: 0.2 });
    return response(s, light)[0] / light[2];
  };
  assert.ok(sample(n, a, 0) > 10 * sample(n, b, 0));
  assert.ok(Math.abs(sample(n, a, 0) - sample(n, b, Math.PI / 2)) < 1e-12);
  assert.ok(Math.abs(sample(a, b, 0.57) - sample(b, a, 0.57)) < 1e-12);
  assert.ok(Math.abs(sample(a, n, -0.23) - sample(n, a, -0.23)) < 1e-12);
  assert.equal(tools.frame(n, [...n, 1], layer, 0.2), undefined);
});

test('both software paths move the highlight and repeat the exact frame', () => {
  const sunlight = '.lit(point3(1.2m, 0.8m, 3m), "#fff6df", 1.2, "#20222a", 0.2)';
  const a = scene('ball.brushed(0.85, 0deg)', sunlight);
  const b = scene('ball.brushed(0.85, 90deg)', sunlight);
  for (const tracing of [undefined, { samples: 8, bounces: 1, seed: 55, denoise: false, clamp: 0 }]) {
    a.tracing = b.tracing = tracing;
    const first = picture(a, 72, 48);
    const diff = pictureDifference(first, picture(b, 72, 48));
    assert.ok(diff.meanRGB > 2, JSON.stringify(diff));
    assert.deepEqual(picture(a, 72, 48), first);
  }
});

test('panel reflections follow the long axis, have half-turn symmetry and approach the circular limit', () => {
  const n = [0, 0, 1], tangent = [1, 0, 0, 1], white = [1, 1, 1];
  const light = graphics.panels.prepare([
    { at: [0, 0, 1], right: [0.8, 0, 0], up: [0, 0.05, 0], radiance: white },
  ]);
  const reflection = (rough, strength, rotation, view) => {
    const color = [0, 0, 0], eye = [Math.sqrt(1 - view * view), 0, view];
    const grain = graphics.brushing.frame(n, tangent, { strength, rotation }, rough * rough);
    light(color, [0, 0, 0], n, eye, undefined, white, rough, grain);
    return color[0];
  };
  assert.ok(reflection(0.25, 0.8, 0, 1) > 3 * reflection(0.25, 0.8, Math.PI / 2, 1));
  for (const rough of [0.045, 0.1, 0.31, 0.7, 1]) for (const view of [0, 0.001, 0.2, 0.65, 0.97, 1]) {
    const plain = reflection(rough, 0, 0, view);
    assert.ok(Math.abs(reflection(rough, 1e-6, 1.3, view) - plain) < 1e-6);
    for (const angle of [0, 0.3, 1, Math.PI / 2]) {
      const turned = reflection(rough, 1, angle, view);
      assert.ok(turned >= 0 && turned <= 1);
      assert.ok(Math.abs(reflection(rough, 1, angle + Math.PI, view) - turned) < 1e-8);
    }
  }
});

for (const backend of ['webgl', 'webgpu']) test(backend + ' renders the same grain as software across lights, coats and mixed passes', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const renderer = await openOfflineBrowser(width, height, process.env.RIFFGLASS_CHROME, { antialias: false, renderer: backend })
    .catch(error => {
      if (backend === 'webgpu' && !process.env.RIFFGLASS_WEBGPU_TEST && error.notes?.some(note => note.includes('open a WebGPU adapter'))) return;
      throw error;
    });
  if (!renderer) return t.skip('No WebGPU adapter on this host.');
  t.after(() => renderer.close());
  const panelOnly = `.lit(point3(0m, 0m, 2m), sunStrength = 0, skyStrength = 0)
    .withPanel(point3(0m, 1.4m, 2m), origin, 2.2m, 0.4m, "#ffdab4", 6)`;
  const frames = [
    scene('sample'), scene('sample.brushed(0)'), scene('sample', ''), scene('sample.brushed(0)', ''),
    scene('sample', lights + '.withLamp(point3(-1m, 1m, 1m), "#dfebe9", 1, 4m).graded(0.75, "aces")'),
    scene('brass.clearcoat(0.6, 0.12).iridescence()'),
    scene('sample.opacity(0.56).doubleSided()'),
    scene('ball.brushed(0.8, 0deg)', panelOnly), scene('ball.brushed(0.8, 90deg)', panelOnly), scene('sample'),
  ];
  const images = (await renderer.render(frames)).map(png => decodeStill(png, width).pixels);
  assert.deepEqual(images[0], images.at(-1));
  assert.ok(pictureDifference(images.at(-3), images.at(-2)).meanRGB > 1);
  t.diagnostic(JSON.stringify({ unlitDifference: pictureDifference(images[2], images[3]) }));
  assert.equal(Buffer.compare(images[2], images[3]), 0, 'unlit appearance changed with the material');
  t.diagnostic(JSON.stringify({ unlitPlain: pictureDifference(images[3], picture(frames[3])) }));
  assert.ok(pictureDifference(images[0], images[1]).meanRGB > 1);
  for (const [i, bytes] of images.entries()) {
    const diff = pictureDifference(bytes, picture(frames[i]));
    t.diagnostic(JSON.stringify({ i, diff }));
    assert.ok(diff.meanRGB < 1 && diff.shareOver8 < 0.02, `frame ${i}: ${JSON.stringify(diff)}`);
  }
});

test('offline games include the shader for a meshFile even when the source never calls brushed', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 90000,
}, async t => {
  const root = fixture(t, `input prop: Mesh = meshFile("demo.glb")
const center = point3(0m, 0m, 0m)
const eye = perspective(point3(0m, 0m, 4m), center, 33deg)
record State(t: Int)
system step(s: State, input: WorldInput) -> State { return State(s.t + 1) }
fn draw(s: State) -> Scene3D {
    return scene3d([object3d("sample", prop, center)], eye).lit(point3(1m, 1m, 3m))
}
game Wings { initial = State(0) step = step draw = draw tickRate = 24 }
export Wings to "wings.html"`);
  const buildGame = expression => {
    writeFileSync(join(root, 'demo.glb'), encodeGlb(meshBuffers(value(expression)), 'Paint'));
    const project = loadProject(root);
    return join(root, build(project, project.target('Wings')).output);
  };
  assert.doesNotMatch(readFileSync(buildGame('ball'), 'utf8'), /function createAnisotropy\(/);
  const path = buildGame('brass');
  assert.match(readFileSync(path, 'utf8'), /function createAnisotropy\(/);
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(path).href);
  await page.locator('canvas[data-renderer="webgl2"]').waitFor();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForFunction(() => Number(document.getElementById('ticks').value.split(' ')[1]) >= 3);
  assert.equal(await page.locator('canvas').first().getAttribute('data-renderer'), 'webgl2');
  assert.deepEqual(errors, []);
});
