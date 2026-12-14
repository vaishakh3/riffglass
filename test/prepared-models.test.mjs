import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { deflateSync, gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { build } from '../src/jobs.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { openGameAssets, packGameAssets } from '../src/web-package.mjs';
import { graphics } from '../src/artifacts.mjs';

const source = `use "manta.rg"
input ray: Mesh = ReefManta(6, 1)
input copy: Mesh = ray
input water: Mesh = sheet(18m, 12m, 12, 8).waving([wave(1.6m, 0.15m)])
input marker: Mesh = sphere(0.2m, 12).withSurface(surface(rgbField(fieldInput("time"), fieldValue(1), fieldValue(0))))
const eye = perspective(point3(1m, 3m, 7m), point3(0m, 0m, 0m), 46deg)
record State(n: Int)
system step(s: State, input: WorldInput) -> State { return State(s.n + 1) }
fn draw(s: State) -> Scene3D {
    var items = [object3d("lead", ray, point3(0m, 0m, 0m)).playing("cruise").crossfade("glide", 100ms, 3s)]
    if s.n >= 2 {
        items = items.append(object3d("next", copy, point3(0m, 0m, -3m)).playing("glide"))
        items = items.append(object3d("surface", water, point3(0m, -1m, 0m)))
        items = items.append(object3d("marker", marker, point3(1m, 0m, 0m)))
        items = items.append(object3d("dynamic", cylinder(0.1m, s.n * 0.003m), point3(0m, 1m, 0m)))
    }
    return scene3d(items, eye).lit(point3(2m, 5m, 3m))
}
game School { initial = State(0) step = step draw = draw tickRate = 24 }
export School to "school.html"`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-prepared-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  copyFileSync(new URL('../docs/examples/pelagic/manta.rg', import.meta.url), join(root, 'manta.rg'));
  writeFileSync(join(root, 'main.rg'), source);
  return root;
}

test('an immutable mesh keeps one atlas, one skin and live motion after its construction code is stripped', async t => {
  const root = fixture(t);
  const plan = loadProject(root).game('School');
  const { player } = plan;
  assert.match(plan.language, /ReefManta/);
  assert.doesNotMatch(player.language, /ReefManta|spanWeights|bakeSurface/);
  for (const name of ['waving', 'withSurface', 'cylinder', 'crossfade']) assert.ok(player.usedNames.has(name), name);
  assert.equal(player.meshes.size, 3);
  const original = plan.evaluator.evaluate('main.rg#ray');
  const clock = evaluator => core.makeAuthoredGame(evaluator.evaluate('main.rg#School'), evaluator);
  for (const compress of [deflateSync, undefined]) {
    const packed = packGameAssets(core, plan.textures, player.meshes, compress);
    assert.equal(packed.images.length, 1);
    assert.equal(typeof packed.data, compress ? 'string' : 'object');
    const wire = JSON.stringify(packed);
    if (compress) assert.ok(gzipSync(wire).length < 360_000);
    const { models, textures } = await openGameAssets(JSON.parse(wire), core.mapNames);
    const bank = new Map(models);
    const evaluator = core.createEvaluator(JSON.parse(player.language), { readMesh: key => bank.get(key) });
    const mesh = evaluator.evaluate('main.rg#ray');
    assert.equal(mesh, evaluator.evaluate('main.rg#copy'));
    assert.ok(mesh.length > 1 && mesh.every(part => part.skin === mesh[0].skin && part.texture === textures[0][1]));
    assert.equal(hash(JSON.stringify(mesh)), hash(JSON.stringify(original)));
    assert.deepEqual(graphics.texturePixels(mesh[0].texture), graphics.texturePixels(original[0].texture));
    const actual = clock(evaluator), expected = clock(plan.evaluator);
    const draw = graphics.stageSkins(), live = graphics.stageSkins();
    assert.ok(mesh.drawMesh && mesh !== mesh.drawMesh && !original.drawMesh);
    assert.ok(!mesh.skinBuffers);
    const stored = graphics.skinBuffers(mesh.drawMesh);
    const baked = core.prepareSkin(original);
    const built = graphics.skinBuffers(baked);
    assert.deepEqual(Buffer.from(stored.vertices.buffer), Buffer.from(built.vertices.buffer));
    assert.deepEqual(stored.indices, built.indices);
    assert.deepEqual(stored.boxes, Array.from(graphics.skinBoxes(baked), box => box ?? null));
    assert.deepEqual(stored.ranges.map(range => range.count), built.ranges.map(range => range.count));
    assert.ok(stored.ranges.every(range => range.texture === mesh[0].texture));
    for (const [key, value] of Object.entries(built.paint)) assert.deepEqual(stored.paint[key], [...value]);
    for (let i = 0; i < 5; i++) {
      const got = actual.step({}).scene, reference = expected.step({}).scene;
      assert.equal(got.fieldTime, reference.fieldTime);
      const render = draw(got.objects), baseline = live(reference.objects);
      assert.equal(render.objects[0].mesh, mesh.drawMesh);
      assert.deepEqual(render.data, baseline.data);
      assert.deepEqual(render.objects.map(o => o.skinBox), baseline.objects.map(o => o.skinBox));
      if (!i) assert.equal(hash(JSON.stringify(got.objects[0].actor.pose.mesh)), hash(JSON.stringify(reference.objects[0].actor.pose.mesh)));
      assert.deepEqual(got.objects.map(o => o.id), reference.objects.map(o => o.id));
      for (let k = 0; k < got.objects.length; k++) {
        const a = got.objects[k], b = reference.objects[k];
        if (a.actor) assert.deepEqual(a.actor.pose.transforms, b.actor.pose.transforms);
        else assert.equal(hash(JSON.stringify(a.mesh)), hash(JSON.stringify(b.mesh)));
      }
    }
  }
  const fingerprint = plan.fingerprint;
  writeFileSync(join(root, 'main.rg'), source.replace('ReefManta(6, 1)', 'ReefManta(8, 1)'));
  const changed = loadProject(root).game('School');
  assert.notEqual(changed.fingerprint, fingerprint);
  assert.equal(changed.player.language, player.language);
});

test('a prebuilt asset and an input-dependent mesh draw together after an offline page opens', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 90_000,
}, async t => {
  const root = fixture(t);
  const project = loadProject(root), target = project.target('School');
  const result = build(project, target);
  assert.ok(build(project, target).cached);
  const file = join(root, result.output);
  const html = readFileSync(file, 'utf8');
  assert.doesNotMatch(html, /ReefManta|spanWeights/);
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url())) errors.push(request.url()); });
  await page.goto(pathToFileURL(file).href);
  await page.locator('canvas[data-renderer="webgl2"]').waitFor();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForFunction(() => Number(document.getElementById('ticks').value.split(' ')[1]) >= 6);
  assert.deepEqual(errors, []);
});
