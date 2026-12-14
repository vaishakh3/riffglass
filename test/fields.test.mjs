import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import validator from 'gltf-validator';
import { chromium } from 'playwright-core';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { openProject } from '../src/api.mjs';
import { framePng, graphics } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { compile } from '../src/compiler.mjs';
import { freezeSurfaces } from '../src/freeze-surface.mjs';
import { textureFromPixels } from '../src/texture-assets.mjs';
import { importGlb } from '../src/gltf-import.mjs';
import { stageForGlb, motionForGlb } from '../src/scene-glb.mjs';
import { createFields } from '../src/fields.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, hash, loadProject, validateTake } from '../src/project.mjs';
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

test('polar fields define the axes, signed zero, the center and finite ratios', () => {
  const graph = program('surface(rgbField(u.hypot(v), v.atan2(u), u.divide(v)))', head);
  const sample = tools.sampler(graph);
  const read = (x, y) => sample(x, y, 0, undefined, undefined, 1, true);
  for (const x of [-2, -0, 0, 3]) for (const y of [-4, -0, 0, 1]) {
    const [radius, theta, ratio] = read(x, y);
    close(radius, Math.hypot(x, y));
    close(theta, x === 0 && y === 0 ? 0 : Math.atan2(y || 0, x));
    close(ratio, y === 0 ? 0 : x / y);
  }
  assert.equal(read(1, 1e-25)[2], 0);
  assert.equal(read(1, -1e-10)[2], -65504);
  assert.equal(read(65504, 65504)[0], 65504);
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

test('large UV patterns stay bake-only even after compilation and oversized programs are rejected', () => {
  let u = tools.input('u');
  for (let i = 0; i < 510; i++) u = tools.operate('Field', u, 'abs', []);
  const surface = { color: [u, u, tools.input('v')] };
  const graph = tools.compile(surface, undefined, true);
  assert.equal(graph.code.length, 512);
  assert.equal(tools.valid(graph), false);
  assert.throws(() => tools.compile(surface), { code: 'RG302', message: /96/ });
  assert.throws(() => tools.shader([graph], 'wgsl'), { code: 'RG302' });
  assert.equal(tools.bake(graph, 16, 'color').length, 1024);
  const next = { color: [...surface.color], roughness: tools.constant(0.3) };
  assert.throws(() => tools.compile(next, undefined, true), { code: 'RG302', message: /512/ });
  assert.throws(() => tools.bake({ ...graph, code: graph.code.concat([['abs', 0]]) }, 16, 'color'), { code: 'RG302' });
});

test('scanline bakes match the scalar VM in every channel, including clamping, powers and negative inputs', () => {
  const graph = program(`surface(rgbField(
      u.scale(-11, -0.21).fract().add(v).wave(),
      v.subtract(u).abs().power(0.5).max(mist).min(fieldValue(0.79)),
      u.multiply(v).scale(65000).scale(3).saturate()
    )).withMetallic(v.atan2(u).divide(u.hypot(v)).saturate()).withRoughness(factor.scale(3, -0.2))
      .withEmission(colorField("#e2f012").multiply(mist.scale(3, -0.2)))`, head);
  const sample = tools.sampler(graph);
  const expected = { color: [], glow: [], surface: [] };
  const encode = v => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.min(v, 1) ** (1 / 2.4) - 0.055));
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const point = sample((x + 0.5) / 32, (y + 0.5) / 32, -0.172);
    expected.color.push(...point.color.map(encode), 255);
    expected.glow.push(...point.emission.map(encode), 255);
    expected.surface.push(255, Math.round(point.roughness * 255), Math.round(point.metallic * 255), 255);
  }
  for (const [map, pixels] of Object.entries(expected)) {
    assert.deepEqual(tools.bake(graph, 32, map, -0.172), Uint8Array.from(pixels));
  }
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

async function offline(t, source) {
  const root = fixture(t, source);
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
  return page;
}

test('a packaged offline game can look up every material bake with only the embedded runtime', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 60000,
}, t => offline(t, baked));

test('a standalone player can paint and animate its skin from local fields', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 60000,
}, async t => {
  const text = `const origin = point3(0m, 0m, 0m)
const arms = skeleton([joint("hold", origin), joint("bend", origin, "hold")])
const turn = jointMotion(2s, [jointKey(0s, "bend"), jointKey(2s, "bend", roll = 90deg)])
const x = fieldInput("x").smoothstep(-0.5, 0.5)
const panel = box(1m, 1m, 0.1m).uvRegion(0, 0, 0.5, 1).skinned(arms)
    .withWeights([influence("hold", x.oneMinus()), influence("bend", x)])
    .withClip("turn", turn)
record State(count: Int)
system step(s: State, input: WorldInput) -> State { return State(s.count + 1) }
fn draw(s: State) -> Scene3D {
    return scene3d([object3d("panel", panel, origin).playing("turn")],
        perspective(point3(0m, 0m, 3m), origin, 44deg)).lit(point3(1m, 2m, 3m))
}
game Demo { initial = State(0) step = step draw = draw tickRate = 12 }
export Demo to "demo.html"`;
  await checkMotion(await offline(t, text));
});

test('a standalone player can change just one part of a prepared skin', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 60000,
}, async t => {
  const text = `const origin = point3(0m, 0m, 0m)
const arms = skeleton([joint("hold", origin), joint("bend", origin, "hold")])
const turn = jointMotion(2s, [jointKey(0s, "bend"), jointKey(2s, "bend", roll = 90deg)])
const x = fieldInput("x").smoothstep(-0.5, 0.5)
input folded: Mesh = merge([
    box(1m, 1m, 0.1m).uvRegion(0, 0, 0.5, 1).namedPart("leaf"),
    box(0.1m, 1.1m, 0.12m).at(-0.5m, 0m, 0m).namedPart("post")
]).skinned(arms).withClip("turn", turn)
const panel = folded.withWeights([influence("hold", x.oneMinus()), influence("bend", x)], part = "leaf")
record State(count: Int)
system step(s: State, input: WorldInput) -> State { return State(s.count + 1) }
fn draw(s: State) -> Scene3D {
    return scene3d([object3d("panel", panel, origin).playing("turn")],
        perspective(point3(0m, 0m, 3m), origin, 44deg)).lit(point3(1m, 2m, 3m))
}
game Demo { initial = State(0) step = step draw = draw tickRate = 12 }
export Demo to "demo.html"`;
  await checkMotion(await offline(t, text));
});

test('field code uses only checked instructions and keeps material values out of the shader key', () => {
  const copper = program('look', head), silver = program('look', head.replace('#c28046', '#73a6d4'));
  const solid = program('surface(colorField("#223344"))');
  for (const dialect of ['glsl', 'wgsl']) {
    const shader = tools.shader([copper, silver, solid], dialect);
    const again = tools.shader([solid, silver], dialect);
    assert.equal(shader.key, again.key);
    assert.equal(shader.source(), again.source());
    assert.equal(shader.bindings.get(copper).slot, shader.bindings.get(silver).slot);
    assert.notDeepEqual(shader.bindings.get(copper).data, shader.bindings.get(silver).data);
    assert.throws(() => tools.shader([{ code: [['sin;']], out: copper.out }], dialect), { code: 'RG302' });
  }
});

test('WGSL evaluates the compiled material over negative UVs, world normals, view angles and clock values', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 60000,
}, async t => {
  const graph = program(`surface(shine.mix(other, edge))
    .withMetallic(factor.min(edge)).withRoughness(mist.max(edge).scale(0.6, 0.15))
    .withEmission(colorField("#fbbe6f").multiply(band))`, head + `
const edge = fieldInput("facing").oneMinus().power(2.5)
const n = fieldInput("nz").abs().fract()
const m = fieldInput("x").scale(2).saturate()
const radial = rgbField(u.hypot(v), v.atan2(u).scale(0.15, 0.5), u.divide(v).scale(0.5, 0.5))
const other = rgbField(n, m, n.mix(m, u)).tint(colorField("#4a59be")).mix(radial, fieldValue(0.84))`);
  const generated = tools.shader([graph], 'wgsl');
  const { data } = generated.bindings.get(graph);
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, args: [
    '--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--use-vulkan=swiftshader', '--ignore-gpu-blocklist',
  ] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://localhost/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('http://localhost/');
  const rows = await page.evaluate(async ({ code, values }) => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    try {
      const module = device.createShaderModule({ code: code + `
@group(0) @binding(0) var<uniform> constants: array<vec4f,24>;
@group(0) @binding(1) var<storage,read_write> outRows: array<vec4f>;
@compute @workgroup_size(64) fn readFields(@builtin(global_invocation_id) index: vec3u) {
  let at = index.x;
  let u = (f32(at % 32u) - 16.0) / 16.0;
  let v = (f32(at / 32u) - 17.0) / 16.0;
  let result = fieldAt(1u, vec2f(u, v), vec3f(v, 0, 0), vec3f(0, 0, u), u, f32(at) / 512.0, vec2f(0.0), vec3f(0.0), constants);
  outRows[2u * at] = vec4f(result.color, result.factors.x);
  outRows[2u * at + 1u] = vec4f(result.emission, result.factors.y);
}` });
      const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
      if (errors.length) throw new Error(errors.map(m => m.lineNum + ' ' + m.message).join('\n'));
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'readFields' } });
      const size = 1024 * 8 * 4;
      const input = device.createBuffer({ size: values.length * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const output = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      const copy = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      device.queue.writeBuffer(input, 0, new Float32Array(values));
      const batch = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: input } }, { binding: 1, resource: { buffer: output } }] });
      const commands = device.createCommandEncoder();
      const pass = commands.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, batch);
      pass.dispatchWorkgroups(16);
      pass.end();
      commands.copyBufferToBuffer(output, 0, copy, 0, size);
      device.queue.submit([commands.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      return [...new Float32Array(copy.getMappedRange())];
    } finally { device.destroy(); }
  }, { code: generated.source(), values: [...data] });
  if (!rows && !process.env.RIFFGLASS_WEBGPU_TEST) return t.skip('No WebGPU adapter on this host.');
  assert.ok(rows, 'WebGPU adapter required');
  const sample = tools.sampler(graph);
  let worst = 0;
  const errors = Array(8).fill(0);
  for (let at = 0; at < 1024; at++) {
    const u = (at % 32 - 16) / 16, v = (Math.floor(at / 32) - 17) / 16;
    const value = sample(u, v, at / 512, [v, 0, 0], [0, 0, u], u);
    const expected = [...value.color, value.metallic, ...value.emission, value.roughness];
    for (let i = 0; i < 8; i++) errors[i] = Math.max(errors[i], Math.abs(rows[8 * at + i] - expected[i]));
  }
  worst = Math.max(...errors);
  t.diagnostic('maximum absolute field errors ' + errors);
  assert.ok(worst < 0.00001, String(worst));
});

const live = head + `
const home = point3(0m, 0m, 0m)
const eyes = perspective(point3(1.3m, 1.2m, 3m), home, 36deg).rolled(-8deg)
const rim = fieldInput("facing").oneMinus().power(1.4)
const rock = fieldInput("y").scale(2).add(fieldInput("nz")).add(clock).wave()
const mineral = surface(colorField("#e13324").mix(colorField("#04db7c"), rock).mix(colorField("#1337fa"), rim))
const Cube = box(0.7m, 0.8m, 0.8m).withSurface(look).clearcoat()
const Slate = box(1m, 0.08m, 0.8m).paint("#f04adb")
const Gem = roundedBox(0.62m, 0.69m, 0.6m, 0.19m).material(0.3, 0.56).withSurface(mineral)
const layout = scene3d([
    object3d("copper", Cube, point3(-0.5m, 0m, 0m)),
    object3d("slate", Slate, point3(0.44m, -0.39m, 0m)),
    object3d("gem", Gem, point3(0.42m, 0m, 0m), yaw = 20deg)
], eyes, "#251800").lit(point3(2m, 5m, 3m))
record State(count: Int)
system step(state: State, keys: WorldInput) -> State { return State(state.count + 1) }
fn draw(state: State) -> Scene3D { return layout }
game Demo { initial = State(0) step = step draw = draw tickRate = 12 }
export Demo to "demo.html"
input run = takeFile("takes/run.take")
video Held { sequence [run.window(0s, 1s)] }
video Flow { sequence [run.window(0s, 1s).interpolated()] }
video Study { sequence [sceneShot(layout, 1s)] }
export Study to "study.mp4" at 24fps
export Held to "held.mp4" at 24fps
export Flow to "flow.mp4" at 24fps
`;
const timeline = (project, name) => core.timeline(project.plan(project.target(name)).value);
const at = (clip, frame) => clip.sample(core.fraction(BigInt(frame), 24n));

test('live fields in a game, a take and a shot share the sampled clock, even at sub-tick times', t => {
  const root = fixture(t, live);
  writeFileSync(join(root, 'moves.json'), '{"commands":[{"keys":[],"ticks":12}]}');
  const project = loadProject(root);
  const saved = capture(project, 'Demo', 'takes/run.take', undefined, 'moves.json');
  assert.equal(replay(project, 'Demo', saved.replay).ticks, 12);
  const data = JSON.parse(readFileSync(join(root, saved.output)));
  assert.equal(data.scene.assets.length, 3);
  data.scene.assets[0][0].fields.code[0] = ['invalid()'];
  assert.throws(() => validateTake(data, 'tampered.take'), { code: 'RG305' });
  const loaded = loadProject(root);
  const [held, flow, study] = ['Held', 'Flow', 'Study'].map(name => timeline(loaded, name));
  const { value, evaluator } = project.game('Demo');
  const game = core.makeAuthoredGame(value, evaluator);
  const image = scene => hash(framePng(scene, 96, 64));
  const frames = new Set();
  for (let i = 0; i < 6; i++) {
    const current = game.snapshot().scene;
    assert.equal(current.fieldTime, i / 12);
    const painted = image(current);
    assert.equal(painted, image(at(study, i * 2)));
    assert.equal(painted, image(at(held, i * 2 + 1)));
    const between = image(at(flow, i * 2 + 1));
    assert.equal(between, image(at(study, i * 2 + 1)));
    frames.add(painted);
    frames.add(between);
    game.step({});
  }
  assert.equal(frames.size, 12);
  const unlit = loadProject(fixture(t, live.replace('.lit(point3(2m, 5m, 3m))', '')));
  assert.throws(() => at(timeline(unlit, 'Study'), 1), { code: 'RG308', message: /lit scene/ });
});

test('WebGL2 and software agree across timed metal, emission, normal and facing expressions and plain parts', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 90000,
}, async t => {
  const width = 200, height = 144;
  const polar = live.replace('u.scale(3).subtract(v)', 'v.atan2(u).add(u.hypot(v)).add(v.divide(u.add(fieldValue(1))))');
  const project = loadProject(fixture(t, polar));
  const film = timeline(project, 'Study');
  const scenes = [0, 2, 19, 21, 0].map(frame => at(film, frame));
  const tiled = at(timeline(loadProject(fixture(t, polar.replace('.withSurface(look)', '.withSurface(look).repeatTextures(2, 3)'))), 'Study'), 0);
  scenes.splice(1, 0, tiled);
  const renderer = await openOfflineWebGL(width, height, process.env.RIFFGLASS_CHROME, { antialias: false });
  t.after(() => renderer.close());
  const images = await renderer.render(scenes);
  assert.deepEqual(images[0], images.at(-1));
  assert.notEqual(hash(images[0]), hash(images[1]));
  const errors = [];
  for (const [i, image] of images.entries()) {
    const pixels = graphics.raster(width, height);
    graphics.draw(pixels, scenes[i]);
    const delta = pictureDifference(decodeStill(image, width).pixels, pixels.pixels);
    errors.push(delta.meanRGB.toFixed(4));
    assert.ok(delta.meanRGB < 0.5 && delta.shareOver8 < 0.005, 'frame ' + i + ': ' + JSON.stringify(delta));
  }
  t.diagnostic('field mean errors ' + errors.join(', '));
});

test('a packaged player draws an animated surface on a stationary mesh without user input', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 90000,
}, async t => {
  const page = await offline(t, live.replace('fieldInput("time")', 'fieldInput("time").scale(0.125)'));
  await checkMotion(page);
});

async function checkMotion(page) {
  const canvas = page.locator('canvas[data-renderer="webgl2"]');
  const first = await canvas.screenshot();
  const tick = await page.locator('#ticks').evaluate(label => Number(label.value.split(' ')[1]));
  await page.waitForFunction(tick => Number(document.getElementById('ticks').value.split(' ')[1]) >= tick + 3, tick);
  const second = await canvas.screenshot();
  assert.notEqual(hash(first), hash(second));
}

test('traced procedural emitters illuminate other objects in scene linear light at the shutter time', () => {
  // A square light at z=2 spans [-1,1] in x and y. Its emission varies
  // linearly with world x, whose weighted mean is zero by symmetry.
  const fields = program(`surface(colorField("#000000")).withEmission(rgbField(
    fieldInput("x").scale(0.5, 0.5).add(fieldInput("time")), fieldInput("v"), fieldInput("time")))`);
  const emitter = {
    kind: 'solid', size: [2, 2, 0], center: [0, 0, 0], color: '#ffffff', fields,
    polygons: [[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]],
    uvs: [[[0, 0], [1, 0], [1, 1], [0, 1]]],
    material: { metallic: 0, roughness: 1, emissive: '#000000' },
  };
  const matte = { kind: 'box', size: [8, 8, 0.05], center: [0, 0, -0.025], color: '#ffffff' };
  const view = { mode: 'orthographic', eye: [0, 0, 1], target: [0, 0, 0], size: 0.01 };
  const scene = {
    kind: 'scene3d', background: '#000000', view,
    light: { toSun: [0, 0, 1], sun: '#ffffff', sunStrength: 0, sky: '#ffffff', skyStrength: 0 },
    tracing: { samples: 1024, bounces: 0, seed: 317, denoise: false, clamp: 0 },
    objects: [matte, emitter].map((part, i) => ({ id: String(i), mesh: [part], position: [0, 0, 2 * i], scale: 1, yaw: 0 })),
  };
  const expected = 4 / Math.PI / Math.sqrt(5) * Math.atan(1 / Math.sqrt(5));
  for (const fieldTime of [0, 0.5, 1]) {
    const pixels = graphics.raster(1, 1);
    graphics.draw(pixels, { ...scene, fieldTime });
    for (const [i, amount] of [0.5 + fieldTime, 0.5, fieldTime].entries()) {
      close(graphics.linear[pixels.pixels[i]], amount * expected, 0.009);
    }
  }
});

test('one and two ray workers agree on a timed surface including its illumination of nearby props', t => {
  const project = loadProject(fixture(t, live));
  const picture = at(timeline(project, 'Study'), 16);
  picture.tracing = { samples: 16, bounces: 1, seed: 441, denoise: false, clamp: 0 };
  const previous = process.env.RIFFGLASS_RENDER_WORKERS;
  t.after(() => {
    if (previous === undefined) delete process.env.RIFFGLASS_RENDER_WORKERS;
    else process.env.RIFFGLASS_RENDER_WORKERS = previous;
  });
  process.env.RIFFGLASS_RENDER_WORKERS = '1';
  const one = hash(framePng(picture, 100, 64));
  process.env.RIFFGLASS_RENDER_WORKERS = '2';
  const two = hash(framePng(picture, 100, 64));
  assert.equal(one, two);
});

async function glb(bytes) {
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
}

test('model builds freeze UV surfaces at zero and keep HDR power with ordinary glTF images', async t => {
  const source = live.replace('multiply(band)', 'multiply(band.scale(8))') + 'export Cube to "pattern.glb"\n';
  const root = fixture(t, source);
  const project = loadProject(root);
  const result = build(project, project.target('Cube'));
  const report = JSON.parse(readFileSync(join(root, result.manifest))).asset.surfaceBake;
  assert.deepEqual(report, { time: 0, patterns: 1, atlases: 0, textures: 3, bytes: 3 * 256 * 256 * 4 });
  const bytes = readFileSync(join(root, result.output));
  const doc = await glb(bytes);
  assert.equal(doc.images.length, 3);
  const api = openProject(root);
  const mesh = api.mesh('Cube');
  assert.deepEqual(mesh.surfaceBake, report);
  const { maps, soft } = mesh.groups[0];
  assert.equal(soft, true);
  assert.deepEqual(Object.keys(maps), ['texture', 'surfaceMap', 'glowMap']);
  const first = maps.texture.pixels[0];
  maps.texture.pixels[0] ^= 255;
  assert.equal(api.mesh('Cube').groups[0].maps.texture.pixels[0], first);
  const material = doc.materials[0];
  assert.equal(material.pbrMetallicRoughness.metallicFactor, 1);
  assert.equal(material.pbrMetallicRoughness.roughnessFactor, 1);
  const peak = material.extensions.KHR_materials_emissive_strength.emissiveStrength;
  close(peak, graphics.linear[251] * 8, 0.002);
  const [part] = importGlb(bytes, undefined, image => decodeStill(image, 512), textureFromPixels);
  assert.equal(part.material.emissiveStrength, peak);
  const output = at(timeline(project, 'Study'), 0);
  const original = output.objects[0].mesh[0];
  assert.ok(original.fields);
  const sample = tools.sampler(original.fields);
  for (const [column, row] of [[0, 0], [94, 183], [225, 6], [32, 200]]) {
    const expected = sample((column + 0.5) / 256, (row + 0.5) / 256);
    const index = (row * 256 + column) * 4;
    const data = graphics.texturePixels(part.surfaceMap);
    close(data[index + 1] / 255, expected.roughness, 0.002);
    close(data[index + 2] / 255, expected.metallic, 0.002);
    for (let i = 0; i < 3; i++) {
      close(graphics.linear[graphics.texturePixels(part.texture)[index + i]], expected.color[i], 0.005);
      close(peak * graphics.linear[graphics.texturePixels(part.glowMap)[index + i]], expected.emission[i], 0.036);
    }
  }
  const bad = loadProject(fixture(t, live + 'export Gem to "eye.glb"\n'));
  assert.throws(() => bad.plan(bad.target('Gem')), { code: 'RG405', message: /needs a camera/ });
});

test('a GLB frame bakes the selected camera, UV, world position and subframe time, with one atlas per pose', async t => {
  const film = timeline(loadProject(fixture(t, live)), 'Study');
  const scene = at(film, 7);
  const delivery = stageForGlb(scene, 192, 144);
  const bytes = delivery.encode();
  const doc = await glb(bytes);
  assert.equal(delivery.description.surfaceBake.atlases, 1);
  assert.equal(delivery.description.surfaceBake.patterns, 1);
  assert.equal(delivery.description.surfaceBake.time, 7 / 24);
  assert.equal(doc.images.length, 4);
  assert.throws(() => motionForGlb(film, core.fraction(24n), 0, 12, 192, 144, 'Study'), { code: 'RG405', message: /UV-only/ });
  const models = scene.objects.map(object => ({ ...object, rotation: core.rotation(object.yaw) }));
  const baked = freezeSurfaces(models, core, textureFromPixels, { time: scene.fieldTime, view: scene.view }).models;
  const render = objects => {
    const image = graphics.raster(300, 200);
    graphics.draw(image, { ...scene, objects });
    return image.pixels;
  };
  const diff = pictureDifference(render(scene.objects), render(baked));
  t.diagnostic('portable versus live RGB ' + JSON.stringify(diff));
  assert.ok(diff.meanRGB < 0.8 && diff.shareOver8 < 0.012);
  assert.ok(scene.objects[2].mesh[0].fields);
  const [gem] = scene.objects.slice(2);
  const repeated = { ...scene, objects: [gem, { ...gem, id: 'another', position: [-0.6, 0.15, 0] }] };
  const extra = stageForGlb(repeated, 192, 144);
  assert.equal(extra.description.meshes, 2);
  assert.equal(extra.description.surfaceBake.atlases, 2);
  const sceneDoc = await glb(extra.encode());
  assert.equal(sceneDoc.images.length, 2);
});

test('a field atlas combines existing paint and material maps while retaining the original normal image', async t => {
  const source = head + `
input accent: Texture = bricks(64, 4, "#b8bc93", "#db934c")
input reliefMap: Texture = relief(accent, 0.1)
const plaque = box(0.62m, 0.42m, 0.2m).withTexture(accent).withNormalMap(reliefMap)
    .placeTexture("normal", scaleU = 2, scaleV = 2, rotation = 15deg, repeat = true)
    .material(0, 1).withSurfaceMap(accent).withGlowMap(accent).unwrapShade().withShadeMap(accent)
    .withSurface(look)
export plaque to "tile.glb"
const frame = scene3d([object3d("tile", plaque, point3(0m, 0m, 0m))],
    perspective(point3(0.3m, 0.1m, 1.5m), point3(0m, 0m, 0m), 30deg)).lit(point3(0m, 1m, 2m))
video Tile { sequence [sceneShot(frame, 1s)] }
export Tile to "tile.mp4" at 24fps
`;
  const root = fixture(t, source);
  const project = loadProject(root);
  const result = build(project, project.target('plaque'));
  const bytes = readFileSync(join(root, result.output));
  const doc = await glb(bytes);
  assert.equal(doc.images.length, 5);
  assert.equal(doc.materials[0].normalTexture.texCoord, 1);
  assert.equal(doc.samplers[doc.textures[doc.materials[0].normalTexture.index].sampler].wrapS, 10497);
  const scene = at(timeline(project, 'Tile'), 0);
  const from = scene.objects[0].mesh[0];
  const { declarations } = compile('read.rg', () => 'input model: Mesh = meshFile("tile.glb")');
  const readMesh = () => importGlb(bytes, undefined, image => decodeStill(image, 512), textureFromPixels);
  const all = core.createEvaluator([...declarations], { readMesh }).evaluate('read.rg#model');
  for (const map of ['texture', 'normalMap', 'surfaceMap', 'glowMap', 'shadeMap']) {
    assert.ok(all[0][map]?.id, `missing ${map} on re-import`);
  }
  assert.equal(all[0].normalMap.id, from.normalMap.id);
  const picture = mesh => {
    const image = graphics.raster(208, 160);
    graphics.draw(image, { ...scene, objects: [{ ...scene.objects[0], mesh }] });
    return image.pixels;
  };
  const diff = pictureDifference(picture([from]), picture(all));
  t.diagnostic('five maps through glTF ' + JSON.stringify(diff));
  assert.ok(diff.meanRGB < 2 && diff.shareOver8 < 0.05);
});
