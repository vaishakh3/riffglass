import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import validator from 'gltf-validator';
import { chromium } from 'playwright-core';
import { openProject } from '../src/api.mjs';
import { framePng, graphics } from '../src/artifacts.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { unwrap } from '../src/unwrap.mjs';

const source = `input tiles: Texture = bricks(64, 4, "#c57334", "#eed7bf")
input seams: Texture = relief(tiles, 0.5)
const shapes = merge([
    box(4m, 0.25m, 2m).at(0m, -0.125m, 0m).namedPart("tile"),
    wheel(0.4m, 1.4m, 12).at(0m, 0.4m, 0m).namedPart("roll")
])
const bare = shapes.withTexture(tiles).repeatTextures(2, 1).withNormalMap(seams)
    .placeTexture("normal", scaleU = 2, scaleV = 3, offsetV = -0.25, rotation = 30deg, repeat = true)
const packed = bare.unwrapShade()
input sky: Texture = occlusion(packed, 128)
const Product = packed.withShadeMap(sky)
export Product to "product.glb"
const Original = bare
export Original to "original.glb"
const Layout = packed
export Layout to "layout.glb"
const view = perspective(point3(2m, 1.7m, 3m), point3(0m, 0.18m, 0m), 42deg)
record Visit(tick: Int)
system stepVisit(state: Visit, keys: WorldInput) -> Visit { return Visit(state.tick + 1) }
fn display(state: Visit) -> Scene3D {
    return scene3d([object3d("product", Product, point3(0m, 0m, 0m))], view, "#21232f")
        .lit(point3(1m, 3m, 1m), "#ffefe8", 0.35, "#ffeebb", 0.8)
}
game Gallery { initial = Visit(0) step = stepVisit draw = display tickRate = 12 }
export Gallery to "gallery.html"
input sample = takeFile("takes/final.take")
video Cut { sequence [sample.window(0s, 250ms)] }
export Cut to "visit.mp4" at 24fps
video Film { sequence [sceneShot(display(Visit(0)), 250ms)] }
export Film to "film.mp4" at 24fps
`;
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-maps-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  return root;
}
const model = (project, name) => project.plan(project.target(name)).value;

test('bake a separate atlas on primitives and keep the old paint, normal transform and replay pixels', async t => {
  const root = fixture(t);
  const project = loadProject(root);
  const [original, packed, product] = ['Original', 'Layout', 'Product'].map(name => model(project, name));
  const scene = core.timeline(model(project, 'Film')).sample(core.zero);
  const look = mesh => framePng({ ...scene, objects: [{ ...scene.objects[0], mesh }] }, 160, 100);
  assert.deepEqual(look(original), look(packed));
  assert.notDeepEqual(look(original), look(product));
  assert.deepEqual(product.map(part => part.kind), ['box', 'wheel']);
  const result = build(project, project.target('Product'));
  const bytes = readFileSync(join(root, result.output));
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
  assert.equal(doc.materials.length, 2);
  for (const material of doc.materials) {
    const wrap = map => doc.samplers[doc.textures[map.index].sampler].wrapS;
    assert.equal(material.occlusionTexture.texCoord, 1);
    assert.equal(wrap(material.occlusionTexture), 33071);
    assert.equal(wrap(material.pbrMetallicRoughness.baseColorTexture), 10497);
    assert.deepEqual(material.normalTexture.extensions.KHR_texture_transform,
      { offset: [0, -0.25], rotation: Math.PI / 6, scale: [2, 3] });
  }
  const data = openProject(root).mesh('Product');
  assert.ok(Math.max(...data.uvs) > 1 && Math.max(...data.uvs1) <= 1);
  assert.equal(data.groups[0].placements.shadeMap.set, 1);
  assert.equal(data.groups[0].maps.texture, data.groups[1].maps.texture);
  assert.equal(data.groups[0].maps.texture.pixels.length, 64 * 64 * 4);
  assert.equal(data.groups[0].maps.shadeMap.width, 128);
  assert.equal(data.groups[0].maps.normalMap.height, 64);
  assert.equal(data.groups[0].normalScale, 1);
  assert.equal(data.groups[0].repeat, true);
  assert.ok(data.tangents.length === data.positions.length / 3 * 4);
  writeFileSync(join(root, 'input.json'), '{"commands":[{"ticks":4,"keys":[]}]}');
  const shot = capture(project, 'Gallery', 'takes/final.take', undefined, 'input.json');
  assert.equal(replay(project, 'Gallery', shot.replay).ticks, 4);
  const take = JSON.parse(readFileSync(join(root, shot.output)));
  assert.equal(take.textures.length, 3);
  validateTake(take, 'final.take');
  const malformed = structuredClone(take);
  malformed.scene.assets[0][1].uvs1[0].pop();
  assert.throws(() => validateTake(malformed, 'bad.take'), { code: 'RG305' });
  const cut = core.timeline(model(loadProject(root), 'Cut')).sample(core.zero);
  assert.deepEqual(framePng(cut, 160, 100), framePng(scene, 160, 100));
  writeFileSync(join(root, 'roundtrip.glb'), bytes);
  writeFileSync(join(root, 'main.rg'), 'input Model: Mesh = meshFile("roundtrip.glb")\nexport Model to "again.glb"');
  const imported = model(loadProject(root), 'Model');
  assert.deepEqual(imported.map(part => part.placements.shadeMap.set), [1, 1]);
  assert.equal(imported[0].shadeMap.id, product[0].shadeMap.id);
  const reloaded = graphics.faces(imported[0])[0];
  assert.deepEqual(reloaded.channels.shadeMap, imported[0].uvs1[0]);
});

test('texture placement refuses missing channels, unavailable coordinates and destructive atlas reuse', t => {
  const root = fixture(t);
  const evaluate = tail => {
    writeFileSync(join(root, 'main.rg'), `input paint: Texture = checker()
const M = box(1m, 1m, 1m).withTexture(paint)${tail}
export M to "m.glb"`);
    return model(loadProject(root), 'M')[0];
  };
  const placed = evaluate('.unwrapShade().placeTexture("color", set = 1, offsetU = -0.25, scaleV = -2)');
  assert.deepEqual(placed.placements.texture, { set: 1, shift: [-0.25, 0, 0, 1, -2], wrap: false });
  for (const [command, code] of [
    ['.placeTexture("constructor")', 'RG308'], ['.placeTexture("normal")', 'RG430'],
    ['.placeTexture("color", set = 1)', 'RG308'], ['.placeTexture("color", set = 2)', 'RG302'],
    ['.placeTexture("color", scaleU = 65)', 'RG302'], ['.placeTexture("color", offsetV = -65)', 'RG302'],
    ['.unwrapShade().placeTexture("color", set = 1).unwrapShade()', 'RG308'],
  ]) assert.throws(() => evaluate(command), { code }, command);
});

test('roundoff in equal chart dimensions cannot swap tiles or rotate a square', () => {
  const atlas = delta => unwrap([1, -1, 0].map(sign => {
    const y = 1 + sign * delta;
    return [[[0, 0, 0], [1, 0, 0], [1, y, 0], [0, y, 0]]];
  })).uvs;
  assert.deepEqual(atlas(Number.EPSILON), atlas(0));
  assert.deepEqual(atlas(-Number.EPSILON), atlas(0));
});

test('an offline stage can rebuild a secondary atlas and find its precomputed occlusion', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 60000,
}, async t => {
  const root = fixture(t);
  const project = loadProject(root);
  const game = build(project, project.target('Gallery'));
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(join(root, game.output)).href);
  await page.locator('canvas[data-renderer="webgl2"]').waitFor();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForFunction(() => Number(document.getElementById('ticks').value.split(' ')[1]) >= 3);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});
