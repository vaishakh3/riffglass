import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { openProject } from '../src/api.mjs';
import { graphics } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { build, capture } from '../src/jobs.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = `
input chess: Texture = checker(16, 2, "#000000", "#ffffff")
const panel = box(2m, 2m, 0.1m).withTexture(chess)
const A = panel.smoothTextures(1, "linear")
const B = A.smoothTextures()
const C = A.smoothTextures(3, "linear")
const set = merge([A, B.at(2m, 0m, 0m), C.at(4m, 0m, 0m)])
const camera = orthographic(point3(0m, 0m, 4m), point3(0m, 0m, 0m), 3m)
fn study(mesh: Mesh) -> Scene3D {
    return scene3d([object3d("card", mesh, point3(0m, 0m, 0m))], camera)
       .lit(point3(0m, 0m, 1m), sun = "#ffffff", sunStrength = 1, skyStrength = 0)
}
video Compare {
    sequence [sceneShot(study(A), 1s), sceneShot(study(B), 1s), sceneShot(study(C), 1s),
        sceneShot(study(A.paint("#000000").material(0, 1, "#ffffff").withGlowMap(chess)), 1s)]
}
record Step(tick: Int)
system walk(state: Step, input: WorldInput) -> Step { return Step(state.tick + 1) }
fn show(state: Step) -> Scene3D { return study(set) }
game Game { initial = Step(0) step = walk draw = show tickRate = 30 }
export Game to "game.html"
export set to "test.glb"
export Compare to "compare.mp4" at 24fps
`;
function fixture(t, code = source) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-filter-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), code);
  const project = loadProject(root);
  const get = name => project.plan(project.target(name)).value;
  return { root, project, get };
}

const settings = [{ taps: 1, linear: true }, undefined, { taps: 3, linear: true }];
test('one paint, three interpolation modes in a GLB, stage ranges, typed API and validated take', async t => {
  const { root, get, project } = fixture(t);
  const parts = get('set');
  for (const groups of [parts, graphics.stageGeometry(parts).ranges, openProject(root).mesh('set').groups]) {
    assert.deepEqual(groups.map(g => g.soft), [true, true, true]);
    assert.deepEqual(groups.map(g => g.filter), settings);
  }
  const bytes = readFileSync(join(root, build(project, project.target('set')).output));
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  writeFileSync(join(root, 'input.json'), '{"commands":[{"ticks":3,"keys":[]}]}');
  const shot = capture(project, 'Game', 'takes/final.take', undefined, 'input.json');
  const take = JSON.parse(readFileSync(join(root, shot.output)));
  validateTake(take, shot.output);
  const filter = take.scene.assets[0][0].filter;
  assert.deepEqual(filter, settings[0]);
  filter.taps = 9;
  assert.throws(() => validateTake(take, 'bad.take'), { code: 'RG305' });

  writeFileSync(join(root, 'main.rg'), 'input back: Mesh = meshFile("model.glb")\nexport back to "again.glb"');
  const read = bytes => {
    writeFileSync(join(root, 'model.glb'), bytes);
    const p = loadProject(root);
    const loaded = p.plan(p.target('back')).value;
    assert.ok(loaded.every(g => g.soft));
    return loaded.map(g => g.filter);
  };
  assert.deepEqual(read(bytes), settings);
  // A standard GLB reader may omit extras. Honor the explicit sampler.
  const external = Buffer.from(bytes.toString('latin1').replaceAll('riffglassFilter', 'unnamed01Filter'), 'latin1');
  assert.deepEqual(read(external), Array(3).fill(settings[0]));
});

test('reject unsupported anisotropy and color interpolation', t => {
  for (const choice of ['0', '9', '1, "display"']) {
    assert.throws(() => fixture(t, source.replace('1, "linear"', choice)).get('set'), { code: 'RG302' });
  }
});

const width = 129, height = 97;
const frames = get => {
  const movie = core.timeline(get('Compare'));
  return [0, 1, 2, 3].map(time => movie.sample(core.decimal(time)));
};
function verify(pictures) {
  for (const [i, pixels] of pictures.entries()) {
    const center = (width * (height >> 1) + (width >> 1)) * 4;
    const expected = i === 1 ? 127.5 : 187.516;
    for (const actual of pixels.slice(center, center + 3)) {
      assert.ok(Math.abs(actual - expected) < 3, `Image ${i}, got ${actual}, expected ${expected}`);
    }
  }
}
test('interpolate base and glow in linear light, with raw codes for data and the default blend', t => {
  const { get } = fixture(t);
  const [part] = get('set');
  for (const name of ['texture', 'glowMap', 'surfaceMap', 'shadeMap', 'normalMap']) {
    const sample = [0, 0, 0];
    graphics.sampleMap(sample, part.texture, 0.5, 0.5, part, name);
    assert.ok(Math.abs(sample[1] - (['texture', 'glowMap'].includes(name) ? 187.516 : 127.5)) < 0.01);
  }
  verify(frames(get).map(frame => {
    const surface = graphics.raster(width, height);
    graphics.draw(surface, frame);
    return surface.pixels;
  }));
});
const chrome = process.env.RIFFGLASS_CHROME;
for (const backend of ['webgl', 'webgpu']) test(backend + ' keeps linear reads separate when the same image changes filters', {
  skip: !chrome, timeout: 120000,
}, async t => {
  const { get } = fixture(t);
  const renderer = await openOfflineBrowser(width, height, chrome, { renderer: backend, antialias: false }).catch(error => {
    if (backend !== 'webgpu' || process.env.RIFFGLASS_WEBGPU_TEST || !error.notes?.some(note => note.includes('open a WebGPU adapter'))) throw error;
    t.skip('No WebGPU on this host.');
  });
  if (!renderer) return;
  t.after(() => renderer.close());
  const pictures = await renderer.render(frames(get));
  verify(pictures.map(bytes => decodeStill(Buffer.from(bytes), width).pixels));
});

test('linear-light mipmaps preserve every transfer code, alpha and raw map value through the last level', () => {
  // The scalar sRGB reference used before the integer-bin optimization.
  const light = Float32Array.from({ length: 256 }, (_, n) =>
    n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4);
  const code = v => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
  let seed = 187;
  const noise = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) >>> 24;
  for (const [width, height] of [[512, 512], [159, 243], [1, 65], [128, 1], [2, 2]]) {
    const bytes = Uint8Array.from({ length: width * height * 4 }, noise);
    if (width === 512) for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
      const i = (y * width + x) * 4;
      bytes[i] = x & 1 ? y >> 1 : x >> 1;
      bytes[i + 1] = y >> 1;
    }
    const image = { width, height, rgba: Buffer.from(bytes).toString('base64') };
    for (const color of [true, false]) {
      const levels = graphics.mipLevels(image, color);
      assert.deepEqual(levels[0].pixels, bytes);
      assert.equal(levels.at(-1).pixels.length, 4);
      for (let i = 1; i < levels.length; i++) {
        const level = levels[i], from = levels[i - 1], p = from.pixels;
        const expected = new Uint8Array(level.width * level.height * 4);
        for (let y = 0; y < level.height; y++) for (let x = 0; x < level.width; x++) for (let k = 0; k < 4; k++) {
          const at = (dx, dy) => p[4 * (Math.min(2 * y + dy, from.height - 1) * from.width + Math.min(2 * x + dx, from.width - 1)) + k];
          const a = at(0, 0), b = at(1, 0), c = at(0, 1), d = at(1, 1);
          expected[(y * level.width + x) * 4 + k] = color && k < 3
            ? code((light[a] + light[b] + light[c] + light[d]) * 0.25) : Math.round((a + b + c + d) / 4);
        }
        assert.deepEqual(level.pixels, expected, `${width}x${height}, color=${color}, level ${i}`);
      }
    }
  }
});
