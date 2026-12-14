import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import validator from 'gltf-validator';
import { chromium } from 'playwright-core';
import { Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { framePng } from '../src/artifacts.mjs';
import { compile } from '../src/compiler.mjs';
import { importGlbLights, importGlbViews } from '../src/gltf-import.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, hash, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { projectText, rigFile } from './fixtures/light-rig.mjs';

const close = (actual, expected) => {
  assert.equal(actual.length, expected.length);
  assert.ok(actual.every((n, i) => Math.abs(n - expected[i]) < 1e-8), `${actual} vs ${expected}`);
};
const fixture = (t, bytes = rigFile()) => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-rig-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'set.glb'), bytes);
  writeFileSync(join(root, 'main.rg'), projectText);
  return root;
};
const film = (project, name = 'Inspect') => core.timeline(project.plan(project.target(name)).value);

test('punctual transforms, cone, reach, color and strength agree with GLTFLoader', async () => {
  const bytes = rigFile();
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages));
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const light = importGlbLights(bytes), camera = importGlbViews(bytes)[0];
  const pick = name => scene.getObjectByName(name);
  const position = node => node.getWorldPosition(new Vector3());
  const dir = node => position(node.target).sub(position(node)).normalize();
  close(camera.eye, position(pick('Main')).toArray());
  close([camera.size], [pick('Main').fov]);
  close(light.toSun, dir(pick('Sun')).negate().toArray());
  assert.equal(light.sun, '#' + pick('Sun').color.getHexString());
  close([light.sunStrength * Math.PI], [pick('Sun').intensity]);
  for (const [index, name] of ['Fill', 'Key'].entries()) {
    const actual = light.lamps[index], expected = pick(name);
    close(actual.at, position(expected).toArray());
    assert.equal(actual.color, '#' + expected.color.getHexString());
    close([actual.reach, actual.strength * Math.PI], [expected.distance, expected.intensity]);
    if (index === 1) {
      close(actual.toward, dir(expected).toArray());
      close([actual.angle * Math.PI / 180, actual.soft], [expected.angle, expected.penumbra]);
    }
  }
  for (const name of ['Key', 'Warm']) assert.deepEqual(importGlbLights(bytes, undefined, name), { lamps: [light.lamps[1]] });
  assert.equal(importGlbLights(bytes, undefined, 'Sun').lamps, undefined);
});

test('named light selection, defaults and invalid rigs have source diagnostics', () => {
  const plain = rigFile((doc, lights) => {
    delete lights[1].range;
    delete lights[1].color;
    delete lights[1].intensity;
    lights[2].spot = {};
  });
  const { lamps } = importGlbLights(plain);
  assert.deepEqual([lamps[0].color, lamps[0].reach, lamps[0].strength], ['#ffffff', 50000, 1 / Math.PI]);
  close([lamps[1].angle, lamps[1].soft], [45, 1]);
  assert.throws(() => importGlbLights(plain, undefined, 'NoSuchLight'), { code: 'RG443', message: /NoSuchLight/ });
  for (const edit of [
    (doc, lights) => { lights[0].intensity = -1; },
    doc => { doc.scene = 5; },
    doc => { doc.scenes[0].nodes.push(0); },
    doc => { doc.nodes[0].children = {}; },
    (doc, lights) => { lights[0].color = [1.05, 0, 0]; },
    (doc, lights) => { lights[1].range = 0; },
    (doc, lights) => { lights[1].type = 'area'; },
    (doc, lights) => { lights[2].spot = { innerConeAngle: 0.5, outerConeAngle: 0.5 }; },
    (doc, lights) => { lights[2].spot = { outerConeAngle: Math.PI }; },
    (doc, lights) => { lights[1].type = 'directional'; },
    (doc, lights, rig) => { doc.nodes[rig + 3].scale = [1, 1, 0]; },
    (doc, lights, rig) => { doc.nodes[rig].children.push(rig); },
    (doc, lights, rig) => { doc.nodes[rig + 1].extensions.KHR_lights_punctual.light = 99; },
    (doc, lights, rig) => { doc.scenes[0].nodes = [rig + 4]; },
  ]) assert.throws(() => importGlbLights(rigFile(edit)), { code: 'RG443' });
  for (const read of [importGlbViews, importGlbLights]) {
    assert.throws(() => read(plain.subarray(0, plain.length - 4)), { code: 'RG443', message: /length/ });
  }
  assert.throws(() => compile('bad.rg', () => 'const rig = lightsFile("set.glb")'), { code: 'RG208' });
  assert.throws(() => compile('bad.rg', () => 'input rig: View3D = lightsFile("set.glb")'), { code: 'RG204' });
});

test('lighting can replace a sun, append to existing lights and scale physical source units', t => {
  const root = fixture(t);
  const look = (tail, name = '') => {
    const source = projectText.replace('lightsFile("set.glb")', `lightsFile("set.glb", "${name}")`).replace('.withLights(rig)', tail);
    writeFileSync(join(root, 'main.rg'), source);
    return film(loadProject(root)).sample(core.zero).light;
  };
  const result = look('.lit(point3(1m, 0m, 0m)).withLamp(point3(2m, 0m, 0m)).withLights(rig, 0.5, shadows = 0.8)');
  assert.equal(result.skyStrength, 0.3);
  assert.equal(result.sunStrength, 0.105);
  assert.equal(result.shadows, 0.8);
  assert.deepEqual(result.lamps.map(lamp => lamp.strength), [1, 1.8, 1.2]);
  assert.deepEqual(result.lamps.map(lamp => lamp.shadows), [undefined, 0.8, 0.8]);
  const key = look('.lit(point3(1m, 0m, 0m)).withLights(rig)', 'Key');
  assert.deepEqual(key.toSun, [1, 0, 0]);
  assert.equal(key.lamps.length, 1);
  assert.throws(() => look('.withLights(rig, -1)'), { code: 'RG308', message: /gain/ });
  assert.throws(() => look('.withLights(rig, 100)'), { code: 'RG308', message: /gain/ });
  assert.throws(() => look('.withLights(rig, shadows = 2)'), { code: 'RG308', message: /Shadow/ });
  assert.throws(() => look('.withLights(rig)'.repeat(5)), { code: 'RG308', message: /8 lamps/ });
  assert.throws(() => look('.withLights(rig, shadows = 1)'.repeat(3)), { code: 'RG308', message: /two point/ });
  const high = rigFile((doc, lights) => { lights[0].intensity = 100000; });
  writeFileSync(join(root, 'set.glb'), high);
  close([look('.withLights(rig, gain = 0.0001)').sunStrength], [10 / Math.PI]);
});

test('a rig reached after tick zero survives replay and makes the source part of the offline build', t => {
  const root = fixture(t);
  const project = loadProject(root);
  const before = build(project, project.target('Gallery'));
  const first = hash(readFileSync(join(root, before.output)));
  writeFileSync(join(root, 'input.json'), '{"commands":[{"ticks":4,"keys":[]}]}');
  const shot = capture(project, 'Gallery', 'takes/visit.take', undefined, 'input.json');
  assert.equal(replay(project, 'Gallery', shot.replay).ticks, 4);
  const take = JSON.parse(readFileSync(join(root, shot.output)));
  validateTake(take, 'visit.take');
  const cut = film(loadProject(root), 'Review');
  const scene = film(project).sample(core.zero);
  const digest = frame => hash(framePng(frame, 160, 90));
  assert.notEqual(digest(cut.sample(core.zero)), digest(scene));
  assert.equal(digest(cut.sample(core.fraction(1n, 6n))), digest(scene));
  writeFileSync(join(root, 'set.glb'), rigFile((doc, lights) => { lights[2].intensity = 0; }));
  const changed = loadProject(root);
  const after = build(changed, changed.target('Gallery'));
  assert.notEqual(before.fingerprint, after.fingerprint);
  assert.notEqual(hash(readFileSync(join(root, after.output))), first);
  assert.notEqual(digest(film(changed).sample(core.zero)), digest(scene));
});

test('a standalone game can switch to the GLB camera and lights with the original file removed', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 60000,
}, async t => {
  const root = fixture(t);
  const project = loadProject(root);
  const game = build(project, project.target('Gallery'));
  rmSync(join(root, 'set.glb'));
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(join(root, game.output)).href);
  const canvas = page.locator('canvas[data-renderer="webgl2"]');
  const before = hash(await canvas.screenshot());
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForFunction(() => Number(document.getElementById('ticks').value.split(' ')[1]) >= 3);
  await page.keyboard.press('Escape');
  assert.notEqual(hash(await canvas.screenshot()), before);
  assert.deepEqual(errors, []);
});
