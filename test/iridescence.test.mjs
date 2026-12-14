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
import { finish, response } from '../src/path-materials.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { thinFilm } from '../src/thin-film.mjs';

const layer = { thicknessNm: 440, ior: 1.9, amount: 0.75 };
const source = `
const origin = point3(0m, 0m, 0m)
const ball = sphere(0.78m, 32).smooth().paint("#183445").material(0.46, 0.35)
const finish = ball.iridescence(440, 1.9, 0.75)
const ceramic = ball.paint("#191320").material(0, 0.28).iridescence(238, 2.12).clearcoat(0.4)
const view = perspective(point3(0m, 0m, 5m), origin, 36deg)
const sample = merge([finish.at(-1.7m, 0m, 0m), ball, ceramic.at(1.7m, 0m, 0m)])
`;

function value(expression) {
  const { declarations } = compile('main.rg', () => source + 'const out = ' + expression);
  return core.createEvaluator([...declarations]).evaluate('main.rg#out');
}

function fixture(t, code) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-iridescence-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), code);
  return root;
}

test('a nanometer film survives repainting, clearcoat and grouping and can be removed', t => {
  const plain = value('ball');
  assert.deepEqual(value('finish.iridescence(0)'), plain);
  assert.deepEqual(value('finish.iridescence(amount = 0)'), plain);
  assert.deepEqual(value('finish.material().clearcoat().paint("#662244")')[0].material.iridescence, layer);
  assert.deepEqual(value('ball.iridescence()')[0].material.iridescence, { thicknessNm: 400, ior: 1.3, amount: 1 });
  for (const expression of ['ball.iridescence(-1)', 'ball.iridescence(10001)', 'ball.iridescence(ior = 4.1)',
    'ball.iridescence(ior = 0.99)', 'ball.iridescence(amount = 1.1)', 'ball.iridescence(amount = -0.01)',
    'finish.glass()', 'ball.glass().iridescence()']) {
    assert.throws(() => value(expression), { code: 'RG302' }, expression);
  }
  assert.throws(() => value('ball.iridescence(420m)'), /Float/);
  const root = fixture(t, source + 'export sample to "sample.glb"');
  const api = openProject(root);
  const { groups } = api.mesh('sample');
  assert.equal(groups.length, 3);
  assert.deepEqual(groups[0].iridescence, layer);
  assert.equal(groups[1].iridescence, undefined);
  assert.equal(groups[2].clearcoat, 0.4);
  groups[0].iridescence.ior = 1;
  assert.deepEqual(api.mesh('sample').groups[0].iridescence, layer);
  const geometry = graphics.stageGeometry(value('merge([finish, ball, finish.iridescence(300)])'));
  assert.deepEqual(geometry.ranges.map(r => r.iridescence?.thicknessNm), [440, undefined, 300]);
});

test('Fourier response shifts from blue to red at grazing angles and stays finite at limits', () => {
  const sample = angle => thinFilm.evaluate([0.04, 0.04, 0.04], angle, layer);
  const rounded = v => v.map(n => Math.round(n * 1e4));
  assert.deepEqual(rounded(sample(1)), [984, 762, 1240]);
  assert.deepEqual(rounded(sample(0.5)), [2588, 1229, 1477]);
  assert.deepEqual(sample(0), [1, 1, 1]);
  for (const thicknessNm of [0, 0.01, 0.03, 100, 10000]) for (const ior of [1, 1.42, 4]) {
    for (const mu of [0, 1e-8, 0.23, 1]) {
      const rgb = thinFilm.evaluate([0, 0.04, 1], mu, { thicknessNm, ior });
      assert.ok(rgb.every(x => Number.isFinite(x) && x >= 0));
      assert.ok(thinFilm.incident(rgb, mu, [0, 0.04, 1], 1).every(x => x >= 0 && x <= 1));
    }
  }
});

test('the traced BRDF is reciprocal and partial coverage interpolates the two responses', () => {
  const n = [0, 0, 1], a = [0.96, 0, 0.28], b = [0, -0.6, 0.8];
  for (const metal of [0, 0.41, 1]) {
    const brdf = (eye, light, amount) => {
      const material = finish({ eye, albedo: [0.99, 0.25, 0.07], normal: n, geometric: n, coatNormal: n,
        alpha: 0.32, metal, coat: 0.55, coatAlpha: 0.12, iridescence: amount ? { ...layer, amount } : undefined });
      return response(material, light).slice(0, 3).map(x => x / light[2]);
    };
    const plain = brdf(a, b, 0), coated = brdf(a, b, 1);
    for (const amount of [1e-9, 0.52, 1]) {
      const forward = brdf(a, b, amount), back = brdf(b, a, amount);
      for (const [i, value] of forward.entries()) {
        assert.ok(Math.abs(value - back[i]) < 1e-11);
        assert.ok(Math.abs(value - plain[i] - amount * (coated[i] - plain[i])) < 1e-11);
      }
    }
  }
});

function update(bytes, change) {
  const length = bytes.readUInt32LE(12);
  const body = JSON.parse(bytes.subarray(20, 20 + length));
  const key = 'KHR_materials_iridescence';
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

test('GLBs carry one scalar KHR_materials_iridescence per coated group through Three.js and reimport', async () => {
  const bytes = encodeGlb(meshBuffers(value('sample')), 'Film');
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numWarnings + issues.numErrors, 0, JSON.stringify(issues));
  const loaded = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  const materials = [];
  loaded.scene.traverse(node => { if (node.isMesh) materials.push(node.material); });
  assert.equal(materials.length, 3);
  assert.equal(materials[0].iridescence, layer.amount);
  assert.equal(materials[0].iridescenceIOR, layer.ior);
  assert.equal(materials[0].iridescenceThicknessMinimum, 440);
  assert.equal(materials[0].iridescenceThicknessMaximum, 440);
  const restored = importGlb(update(bytes, () => {}));
  assert.deepEqual(restored[0].material.iridescence, layer);
  assert.equal(restored[1].material.iridescence, undefined);
  assert.equal(restored[2].material.iridescence.thicknessNm, 238);
  for (const patch of [{ iridescenceTexture: { index: 0 } }, { iridescenceThicknessTexture: { index: 0 } },
    { iridescenceFactor: 3 }, { iridescenceIor: '1.7' }, { iridescenceThicknessMaximum: -80 }]) {
    assert.throws(() => importGlb(update(bytes, m => Object.assign(m, patch))), { code: 'RG443' });
  }
  assert.throws(() => importGlb(update(bytes, (_, body) => {
    body.materials[0].extensions.KHR_materials_transmission = { transmissionFactor: 1 };
  })), { code: 'RG443', message: /refraction/ });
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

test('captured stages validate optical material data before playback', () => {
  const { objects: [{ mesh }], view } = scene('finish');
  const frame = [view, '#000000', [['test', 0, 0, 0, 0, 0, 1]]];
  const take = {
    format: 'riffglass.stage-take/1', tickRate: 24, startTick: 0, endTick: 1,
    version: 'a'.repeat(64), game: 'Wings', binding: { name: 'test', id: 'a' },
    scene: { assets: [mesh] }, samples: [frame, frame], schemas: [], events: [],
  };
  validateTake(take, 'film.take');
  for (const invalid of [null, {}, { ...layer, ior: 0.5 }, { ...layer, thicknessNm: 0 }, { ...layer, amount: 2 }]) {
    mesh[0].material.iridescence = invalid;
    assert.throws(() => validateTake(take, 'film.take'), { code: 'RG305', message: /stage mesh/ });
  }
});

test('both software rendering paths respond to a coating on a lit surface', () => {
  const a = scene('sample'), b = scene('sample.iridescence(0)');
  for (const tracing of [undefined, { samples: 8, bounces: 1, seed: 55, denoise: false, clamp: 0 }]) {
    a.tracing = b.tracing = tracing;
    const film = picture(a, 50, 30);
    const change = pictureDifference(film, picture(b, 50, 30));
    assert.ok(change.meanRGB > 1, JSON.stringify(change));
    assert.deepEqual(picture(a, 50, 30), film);
  }
});

for (const backend of ['webgl', 'webgpu']) test(backend + ' agrees across mixed finishes, lamps, panels and transparency', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const renderer = await openOfflineBrowser(width, height, process.env.RIFFGLASS_CHROME, { antialias: false, renderer: backend })
    .catch(error => {
      if (backend === 'webgpu' && !process.env.RIFFGLASS_WEBGPU_TEST && error.notes?.some(note => note.includes('open a WebGPU adapter'))) return;
      throw error;
    });
  if (!renderer) return t.skip('No WebGPU adapter on this host.');
  t.after(() => renderer.close());
  const frames = [
    scene('sample'), scene('sample.iridescence(0)'), scene('sample', ''),
    scene('sample', lights + '.withLamp(point3(-1m, 1m, 1m), "#dfebe9", 1, 4m).graded(0.75, "aces")'),
    scene('sample.opacity(0.56).doubleSided()'), scene('sample'),
  ];
  const images = (await renderer.render(frames)).map(png => decodeStill(png, width).pixels);
  assert.deepEqual(images[0], images.at(-1));
  assert.ok(pictureDifference(images[0], images[1]).meanRGB > 1);
  for (const [i, bytes] of images.entries()) {
    const diff = pictureDifference(bytes, picture(frames[i]));
    assert.ok(diff.meanRGB < 1 && diff.shareOver8 < 0.02, `frame ${i}: ${JSON.stringify(diff)}`);
  }
});

test('offline games include the shader for a meshFile even when the source never calls iridescence', {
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
  assert.doesNotMatch(readFileSync(buildGame('ball'), 'utf8'), /function createThinFilm\(/);
  const path = buildGame('finish');
  assert.match(readFileSync(path, 'utf8'), /function createThinFilm\(/);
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
