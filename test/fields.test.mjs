import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import validator from 'gltf-validator';
import { chromium } from 'playwright-core';
import { graphics } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { createFields } from '../src/fields.mjs';
import { build } from '../src/jobs.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const tools = createFields();
const program = (expression, source = '') => {
  const { declarations } = compile('field.rg', () => source + '\nconst Result: Surface = ' + expression);
  return tools.compile(core.createEvaluator([...declarations]).evaluate('field.rg#Result'));
};
const close = (actual, expected, error = 1e-6) => assert.ok(Math.abs(actual - expected) < error, `${actual} vs ${expected}`);
const fixture = (t, source) => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-field-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  return root;
};
const head = `const u = fieldInput("u")
const v = fieldInput("v")
const clock = fieldInput("time")
const band = u.scale(3).subtract(v).add(clock).wave()
const mist = noiseField(u.scale(12), v.scale(9), 37)
const factor = band.smoothstep(0.2, 0.7).multiply(mist)
const shine = colorField("#c28046").mix(colorField("#1675ab"), factor)
const look = surface(shine).withMetallic(factor).withRoughness(mist.scale(0.6, 0.15))
    .withEmission(colorField("#fbbe6f").multiply(band))
`;
const baked = head + `input paint: Texture = bakeSurface(look, 64, time = 125ms)
input detail: Texture = bakeSurface(look, 64, "surface", 125ms)
input light: Texture = bakeSurface(look, 64, "glow", 125ms)
const Cube = box(1m, 1m, 1m).paint("#ffffff").material(1, 1)
    .withTexture(paint).withSurfaceMap(detail).withGlowMap(light)
export Cube to "cube.glb"
record State(count: Int)
system step(state: State, keys: WorldInput) -> State { return State(state.count + 1) }
fn draw(state: State) -> Scene3D {
    return scene3d([object3d("cube", Cube, point3(0m, 0m, 0m))],
        perspective(point3(1m, 1m, 3m), point3(0m, 0m, 0m), 38deg)).lit(point3(1m, 2m, 3m))
}
game Demo { initial = State(0) step = step draw = draw tickRate = 12 }
export Demo to "demo.html"
`;

test('typed scalar and color fields use linear light, bounded output and reused expressions', () => {
  const mid = program('surface(colorField("#000000").mix(colorField("#ffffff"), fieldValue(0.5)))');
  assert.deepEqual(tools.sampler(mid)(0, 0).color, [0.5, 0.5, 0.5]);
  assert.deepEqual([...tools.bake(mid, 16, 'color').subarray(0, 4)], [188, 188, 188, 255]);
  const graph = program('look', head);
  assert.equal(graph.code.filter(([op]) => op === 'noise').length, 1);
  assert.equal(graph.code.filter(([op]) => op === 'wave').length, 1);
  assert.ok(graph.code.length < 40);
  const sample = tools.sampler(graph);
  const value = sample(0, 0, 0.25);
  close(value.emission[0], graphics.linear[251]);
  close(value.roughness, 0.15 + 0.6 * value.metallic);
  close(value.color[1], graphics.linear[128] * (1 - value.metallic) + graphics.linear[117] * value.metallic);
  assert.deepEqual(sample(0, 0, 0.75).emission, [0, 0, 0]);
  const channels = program(`surface(rgbField(
      fieldInput("x").abs().fract().power(2),
      fieldInput("ny").oneMinus().min(fieldValue(0.4)).saturate(),
      fieldInput("facing").max(fieldValue(0.2))
    ).tint(colorField("#ff00ff")).add(colorField("#001000")))`);
  const rgb = tools.sampler(channels)(0, 0, 0, [-2.5, 0, 0], [0, -1, 0], 0.35).color;
  for (const [i, expected] of [0.25, graphics.linear[16], 0.35].entries()) close(rgb[i], expected);
});

test('validated programs forbid unknown instructions, forward references and view-dependent emitters', () => {
  const graph = program('look', head);
  for (const edit of [
    g => { g.code[0] = ['constructor']; },
    g => { g.code[0] = ['u); discard;']; },
    g => { g.code[0] = ['value', Infinity]; },
    g => { g.code[0] = ['multiply', 0, 1]; },
    g => { g.code.push(['noise', 0, 0, 1.1]); },
    g => { g.code.push(['time', 0]); },
    g => { g.code = Array(97).fill(['u']); },
    g => { g.out[2] = -1; },
    g => { g.out[5] = -1; },
    g => { g.out.pop(); },
    g => { g.code.push(['nx']); g.out[5] = g.code.length - 1; },
  ]) {
    const bad = structuredClone(graph);
    edit(bad);
    assert.equal(tools.valid(bad), false);
    assert.throws(() => tools.sampler(bad), { code: 'RG302' });
  }
  const color = 'colorField("#88ffaa")';
  for (const amount of ['fieldInput("tan")', 'fieldValue(1).power(0)', 'fieldValue(1).smoothstep(0, 0)', 'fieldValue(70000)',
    'noiseField(fieldValue(1), fieldValue(2), -1)']) {
    assert.throws(() => program(`surface(${color}).withMetallic(${amount})`), { code: 'RG302' });
  }
  assert.throws(() => program(`surface(${color}).withEmission(${color}.multiply(fieldInput("facing")))`), { code: 'RG302' });
  assert.throws(() => program(`surface(${color}).withMetallic(${color})`), { code: 'RG204' });
  assert.throws(() => program('surface(fieldValue(1))'), { code: 'RG204' });
  let x = tools.constant(0.8);
  for (let i = 0; i < 90; i++) x = tools.operate('Field', x, 'add', [x]);
  assert.equal(tools.compile({ color: [x, x, x] }).code.length, 91);
  for (let i = 0; i < 10; i++) x = tools.operate('Field', x, 'abs', []);
  assert.throws(() => tools.compile({ color: [x, x, x] }), { code: 'RG302', message: /96/ });
});

test('surface bakes preserve linear color, packed material controls, time, and the glTF transfer functions', async t => {
  const root = fixture(t, baked);
  const project = loadProject(root);
  const [cube] = project.plan(project.target('Cube')).value;
  const graph = program('look', head);
  const inputs = [['color', cube.texture], ['surface', cube.surfaceMap], ['glow', cube.glowMap]];
  for (const [map, texture] of inputs) {
    assert.equal(texture.id.length, 64);
    const data = Buffer.from(texture.rgba, 'base64');
    assert.equal(hash(data), hash(tools.bake(graph, 64, map, 0.125)));
    assert.notEqual(hash(data), hash(tools.bake(graph, 64, map, 0)));
    const sample = tools.sampler(graph)(0.5 / 64, 0.5 / 64, 0.125);
    if (map === 'surface') {
      assert.deepEqual([...data.subarray(0, 4)], [255, Math.round(sample.roughness * 255), Math.round(sample.metallic * 255), 255]);
    } else {
      for (let i = 0; i < 3; i++) close(graphics.linear[data[i]], (map === 'color' ? sample.color : sample.emission)[i], 0.005);
    }
  }
  const result = build(project, project.target('Cube'));
  const bytes = readFileSync(join(root, result.output));
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
  assert.equal(doc.images.length, 3);
  for (const [search, replacement] of [
    ['fieldInput("u")', 'fieldInput("x")'], ['"surface", 125ms', '"other", 125ms'], ['look, 64', 'look, 31'],
  ]) {
    writeFileSync(join(root, 'main.rg'), baked.replace(search, replacement));
    const invalid = loadProject(root);
    assert.throws(() => invalid.plan(invalid.target('Cube')), { code: 'RG302' });
  }
});

test('a packaged offline game can look up every material bake with only the embedded runtime', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 60000,
}, async t => {
  const root = fixture(t, baked);
  const project = loadProject(root);
  const result = build(project, project.target('Demo'));
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(join(root, result.output)).href);
  await page.locator('canvas[data-renderer="webgl2"]').waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForFunction(() => Number(document.getElementById('ticks').value.split(' ')[1]) >= 3);
  assert.deepEqual(errors, []);
});
