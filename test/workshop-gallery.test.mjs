import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { graphics } from '../src/artifacts.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { offlineDriver } from '../src/offline-webgl.mjs';
import { core, loadProject } from '../src/project.mjs';

const root = fileURLToPath(new URL('../docs/examples/workshop/', import.meta.url));
const { value, evaluator } = loadProject(root).game('Gallery');
const [lamp, file, cup, book, pencil, spin] = value.presentation.taps;
const press = ({ x, y }) => ({ pointer: { x, y, phase: 'press' } });

test('Gallery selects and turns objects by tap, drag, keyboard and analog input', () => {
  const game = core.makeAuthoredGame(value, evaluator);
  const step = input => game.step(input).state;
  const tick = () => step({});
  const start = game.snapshot().state;
  assert.equal(start.item, 0);
  assert.equal(start.spinning, false);
  assert.equal(step({ up: true }).item, 4);
  assert.equal(step({ up: true }).item, 4);
  tick();
  assert.equal(step({ axes: [0, -0.84] }).item, 0);
  assert.equal(step({ right: true }).turn, 3.5);
  assert.equal(step({ axes: [-0.5, 0] }).turn, 1.75);
  assert.equal(step(press(book)).turn, 0);
  assert.equal(step({ action: true }).turn, 1.25);
  assert.equal(step({ action: true }).turn, 2.5);
  assert.equal(step(press(spin)).spinning, false);
  assert.equal(tick().turn, 2.5);
  assert.equal(step(press(spin)).spinning, true);
  const stop = step(press({ x: 0.6, y: 0.002 }));
  assert.equal(stop.spinning, false);
  assert.equal(stop.dragging, true);
  const drag = step({ pointer: { x: 0.35, y: 0, phase: 'hold' } });
  assert.equal(drag.item, 3);
  assert.equal(drag.turn, stop.turn - 105);
  assert.equal(tick().dragging, false);
  assert.equal(step({ pointer: { x: 0.7, y: 0.5, phase: 'hold' } }).turn, drag.turn);
  assert.equal(step(press(book)).turn, 0);
});

// Every point traces a horizontal circle as the stand turns. Its
// minimum signed distance to each frustum plane bounds the entire orbit.
// Reserve the left 36% for the caption and 4% on the other three edges.
function fitsTurntable(view, object) {
  const { forward, right, up } = graphics.cameraBasis(view);
  const h = 2 * Math.tan(view.size * Math.PI / 360);
  const w = h * 16 / 9;
  const planes = [[right, 1, 0.14 * w], [right, -1, 0.46 * w], [up, 1, 0.46 * h], [up, -1, 0.46 * h]]
    .map(([axis, sign, offset]) => axis.map((v, i) => sign * v + offset * forward[i]));
  const [dx, dy, dz] = view.eye.map((v, i) => object.position[i] - v);
  for (const piece of object.mesh) for (const face of graphics.faces(piece)) {
    for (const [x, y, z] of face.points) {
      const radius = Math.hypot(x, z) * object.scale;
      assert.ok(radius < 0.294, object.id);
      for (const [a, b, c] of planes) {
        const center = dx * a + (dy + y * object.scale) * b + dz * c;
        assert.ok(center > radius * Math.hypot(a, c), object.id);
      }
    }
  }
}

test('the five exhibits clear the caption and the frame over a full turn', () => {
  const game = core.makeAuthoredGame(value, evaluator);
  for (const [tap, name, id] of [
    [pencil, 'Cedar pencil', 'pencil'], [file, 'Flat file', 'file'], [book, 'Sketchbook', 'book'],
    [lamp, 'Arc lamp', 'lamp'], [cup, 'Pencil cup', 'cup'],
  ]) {
    const { scene, hud } = game.step(press(tap));
    assert.ok(hud.some(item => item.text === name));
    const object = scene.objects.find(o => o.id === id);
    fitsTurntable(scene.view, object);
    assert.ok(scene.objects.reduce((n, o) => n + core.triangleCount(o.mesh), 0) <= 5000);
    const base = graphics.bounds(object.mesh)[1][0] * object.scale + object.position[1];
    assert.ok(Math.abs(base - (id === 'pencil' ? 0.00249 : 0)) < 1e-7);
  }
});

function packageGallery(t) {
  const temp = mkdtempSync(join(tmpdir(), 'riffglass-workshop-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  cpSync(root, temp, { recursive: true, filter: path => path === root || /(?:[/\\]lib|\.rg|\.json)$/.test(path) });
  const project = loadProject(temp);
  const page = build(project, project.target('Gallery'));
  return { temp, project, file: join(temp, page.output) };
}

test('the standalone gallery builds offline and the five-second tour replays', t => {
  const { temp, project, file } = packageGallery(t);
  assert.ok(statSync(file).size < 2 * 1024 * 1024);
  const tour = capture(project, 'Gallery', 'takes/tour.take', undefined, 'tour.json', { compact: true });
  assert.equal(tour.ticks, 5 * value.tickRate);
  assert.equal(replay(loadProject(temp), 'Gallery', tour.replay).ticks, tour.ticks);
});

test('standalone exhibits respond to keyboard and touch without a network', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 180_000,
}, async t => {
  const { chromium } = await import('playwright');
  const { file } = packageGallery(t);
  const driver = offlineDriver('webgl');
  const browser = await chromium.launch({
    executablePath: process.env.RIFFGLASS_CHROME, headless: true,
    args: driver.args, env: { ...process.env, ...driver.env },
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  page.setDefaultTimeout(60_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url())) errors.push(request.url()); });
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(file).href);
  const canvas = page.locator('canvas').first();
  async function check(title) {
    await page.waitForFunction(t => document.querySelector('#hud')?.dataset.text.includes(t), title);
    assert.ok((await canvas.getAttribute('aria-label')).includes(title));
  }
  await page.tap('#menu-play');
  await check('Arc lamp');
  const buttons = await page.locator('#game-taps button').all();
  assert.equal(buttons.length, 6);
  for (const button of buttons) {
    const box = await button.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 391 && box.y >= 0 && box.y + box.height <= 845);
    assert.ok(await button.locator('span').evaluate(s => s.scrollWidth <= s.clientWidth + 1));
  }
  await page.keyboard.press('Digit2');
  await check('Flat file');
  await buttons[2].tap();
  await check('Pencil cup');
  await page.keyboard.press('ArrowDown');
  await check('Sketchbook');
  await buttons[4].tap();
  await check('Cedar pencil');
  await canvas.focus();
  await page.keyboard.press('Space');
  await check('Spin to pause');
  await page.keyboard.press('Digit6');
  await check('Drag to turn');
  assert.equal(await page.locator('#game-error').textContent(), '');
  assert.deepEqual(errors, []);
});
