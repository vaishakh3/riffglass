import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { watchViewport } from '../src/game-controls.mjs';
import { createGameInput } from '../src/game-input.mjs';
import { build, capture, render, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { openProject } from '../src/api.mjs';
import { trace, traceText, sceneAt, foldDriving } from '../src/trace.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { projectJobs } from '../src/mcp/jobs.mjs';
import { initializeProject } from '../src/templates.mjs';

const idle = { up: false, down: false, left: false, right: false, action: false };

function controller(index, x, y, ...pressed) {
  return {
    index, connected: true, mapping: 'standard', axes: [x, y],
    buttons: Array.from({ length: 16 }, (_, index) => ({ pressed: pressed.includes(index) })),
  };
}

// Hosted Windows and macOS runners draw these games several times slower than a desk machine.
const patience = process.env.CI ? 3 : 1;

test('samples remappable physical keys, independent pointers and short button edges once per tick', () => {
  const input = createGameInput(false);
  input.key('KeyW', true);
  input.key('ArrowUp', true);
  assert.deepEqual(input.sample(), { ...idle, up: true });
  input.key('ArrowUp', false);
  assert.equal(input.sample().up, true);
  input.key('KeyW', false);
  assert.deepEqual(input.sample(), idle);

  input.pointer('left', 1, true);
  input.pointer('action', 2, true);
  input.pointer('left', 1, false);
  assert.deepEqual(input.sample(), { ...idle, left: true, action: true });
  assert.deepEqual(input.sample(), { ...idle, action: true });
  input.pointer('action', 2, false);
  assert.deepEqual(input.sample(), idle);

  const profile = input.current();
  profile.keys.action = ['KeyW', null];
  assert.equal(input.configure(profile), false, 'Reject duplicate keys without changing active bindings');
  assert.equal(input.hasKey('Space'), true);
  profile.keys.action = ['KeyJ', null];
  profile.buttons.action = 9;
  assert.equal(input.configure(profile), false, 'Start is reserved');
  profile.buttons.action = 2;
  assert.equal(input.configure(profile), true);
  input.key('KeyJ', true);
  input.key('KeyJ', false);
  assert.deepEqual(input.sample(), { ...idle, action: true });
  assert.deepEqual(input.sample(), idle);

  input.usePad(controller(0, 0, 0));
  input.usePad(controller(0, 0, 0, 2));
  input.usePad(controller(0, 0, 0));
  assert.deepEqual(input.sample(), { ...idle, action: true });
  assert.deepEqual(input.sample(), idle);
  input.usePad(controller(0, 0, 0, 2));
  input.usePad(null);
  assert.deepEqual(input.sample(), idle, 'A disconnected controller leaves no buffered actions');
});

test('quantizes rally axes, gives digital input priority, and requires neutral on resume or reconnect', () => {
  const input = createGameInput(true);
  const profile = input.current();
  profile.deadzone = 0.25;
  profile.pauseOnBlur = false;
  assert.ok(input.configure(profile));
  assert.equal(input.pauseOnBlur(), false);
  input.usePad(controller(0, 0.2, -0.8, 7));
  assert.deepEqual(input.sample(), [0, 0, 0]);
  input.usePad(controller(0, 0.2, 0));
  input.usePad(controller(0, 0.2, -0.8, 7));
  assert.deepEqual(input.sample(), [800, 0, 1]);
  input.usePad(controller(0, -1.1, -0.8));
  input.key('ArrowRight', true);
  assert.deepEqual(input.sample(), [800, 1000, 0]);
  input.key('ArrowLeft', true);
  assert.deepEqual(input.sample(), [800, 0, 0]);
  input.reset();
  input.usePad(controller(0, 0, -1));
  assert.deepEqual(input.sample(), [0, 0, 0]);
  input.usePad(controller(0, 0, 0));
  input.usePad(controller(0, 0, -0.625));
  assert.deepEqual(input.sample(), [625, 0, 0]);
  input.usePad(controller(1, -1, 0));
  assert.deepEqual(input.sample(), [0, 0, 0]);
});

function fixture(t, template, edit) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-input-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, template);
  if (edit) {
    const path = join(root, 'main.rg');
    writeFileSync(path, edit(readFileSync(path, 'utf8')));
  }
  return { root, project: loadProject(root) };
}

async function openPlayer(t, root, project, name, hasTouch = false) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ hasTouch, viewport: { width: 360, height: 760 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(20_000 * patience);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const pad = window.pad = { axes: [0, 0], pulse: null, polls: 0, connected: true };
    Object.defineProperty(navigator, 'getGamepads', { value: () => {
      if (!pad.connected) return [];
      const buttons = Array.from({ length: 16 }, (_, index) => ({ pressed: index === pad.pulse }));
      pad.pulse = null;
      pad.polls++;
      if (pad.polls >= pad.then?.at) { pad.axes = pad.then.axes; pad.then = null; }
      return [{ index: 0, connected: true, mapping: 'standard', axes: pad.axes, buttons }];
    } });
  });
  const result = build(project, project.target(name));
  await page.goto(pathToFileURL(join(root, result.output)).href);
  await page.getByRole('button', { name: 'Controls', exact: true }).waitFor();
  await page.waitForFunction(() => window.pad.polls > 2);
  return { page, errors };
}

async function pulse(page, button) {
  await page.evaluate(index => { window.pad.pulse = index; }, button);
  await page.waitForFunction(() => window.pad.pulse === null);
}

async function afterTick(page) {
  const tick = await page.locator('#ticks').textContent();
  await page.waitForFunction(before => document.getElementById('ticks').textContent !== before, tick);
}

async function download(page, name, path) {
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name, exact: true }).click();
  const file = await downloading;
  await file.saveAs(path);
  return file.suggestedFilename();
}

const skipBrowser = !process.env.RIFFGLASS_CHROME;
const axesStudy = `
record State(x: Float, y: Float, left: Bool, up: Bool, pressed: Bool)
system move(state: State, input: WorldInput) -> State {
    return State(input.axisX, input.axisY, input.left, input.up, input.action)
}
const model = box(0.45m, 0.45m, 0.45m)
const view = orthographic(point3(0m, 0m, 4m), point3(0m, 0m, 0m), 3m)
fn draw(s: State) -> Scene3D {
    return scene3d([object3d("cursor", model, point3(s.x * 1m, s.y * 1m, 0m))], view)
}
game Stick { initial = State(0, 0, false, false, false) step = move draw = draw tickRate = 24 }
export Stick to "stick.html"
`;

test('pen edges survive canvas changes and rapid taps, but cancellation drops a pending press', () => {
  const listeners = {};
  const frame = () => ({ width: 320, height: 180, getBoundingClientRect: () => ({ width: 640, height: 400, left: 20, top: 20 }) });
  let canvas = frame(), captured, playing = true;
  const view = {
    dataset: {},
    querySelector: () => canvas,
    addEventListener(type, fn) { listeners[type] = fn; },
    setPointerCapture(id) { captured = id; },
    hasPointerCapture: id => captured === id,
    releasePointerCapture() { captured = undefined; },
  };
  const input = watchViewport(view, () => playing);
  const fire = (type, x, id = 1) => listeners[type]({
    target: canvas, pointerId: id, pointerType: 'pen', clientX: x, clientY: 130, button: 0,
  });
  fire('pointerdown', 180);
  fire('pointermove', 340);
  canvas = frame();
  fire('pointermove', 500);
  fire('pointerdown', 20, 2);
  fire('pointerup', 20, 2);
  assert.deepEqual(input.sample(), { x: 0.25, y: 0.25, phase: 'press' });
  assert.deepEqual(input.sample(), { x: 0.75, y: 0.25, phase: 'hold' });
  fire('lostpointercapture', 20);
  assert.equal(input.sample(), undefined);
  for (const x of [180, 340, 500]) {
    fire('pointerdown', x);
    fire(x === 500 ? 'pointercancel' : 'pointerup', x);
  }
  assert.deepEqual(input.sample(), { x: 0.25, y: 0.25, phase: 'press' });
  assert.deepEqual(input.sample(), { x: 0.5, y: 0.25, phase: 'press' });
  assert.equal(input.sample(), undefined);
  fire('pointerdown', 180);
  input.reset();
  assert.equal(captured, undefined);
  playing = false;
  fire('pointerdown', 500);
  assert.equal(input.sample(), undefined);
});

const pointerStudy = axesStudy.replace('left: Bool, up: Bool, pressed: Bool', 'here: Bool, down: Bool, pressed: Bool')
  .replace('input.axisX, input.axisY, input.left, input.up, input.action',
    'input.pointerX, input.pointerY, input.pointing, input.pointerDown, input.pointerPressed');

const pointerGrid = `
record State(here: Bool, down: Bool, pressed: Bool, x: Float, y: Float)
system touch(state: State, input: GridInput) -> State {
    return State(input.pointing, input.pointerDown, input.pointerPressed, input.pointerX, input.pointerY)
}
fn draw(s: State) -> List<Tile> {
    if s.pressed { return [tile(1, 1, "#fc2a39")] }
    if s.down { return [tile(0, 1, "#fc792b")] }
    if s.here { return [tile(1, 0, "#22accc")] }
    return [tile(0, 0, "#003055")]
}
game Board { initial = State(false, false, false, 0, 0) width = 2 height = 2 step = touch draw = draw tickRate = 24 }
export Board to "board.html"
`;

const keysOnBoard = entries => pointerGrid.replace('tickRate = 24 }',
  `tickRate = 24 presentation = titleScreen("Signs").withTapButtons([${entries}]) }`);

test('tap buttons validate coordinates, colors, counts and labels before export', t => {
  const key = 'tapButton("A", 0.1234567, 1, "#a8C294")';
  const { root, project } = fixture(t, 'stage', () => keysOnBoard(key));
  const [{ x, y, label, accent }] = project.game('Board').value.presentation.taps;
  assert.deepEqual([x, y, label, accent], [0.12346, 1, 'A', '#a8C294']);
  for (const entry of ['', 'tapButton("  ", 0, 0)', 'tapButton("x", -0.1, 0)', 'tapButton("y", 0, 1.1)',
    'tapButton("x", 0, 0, "#aaa")', Array(9).fill(key).join(',')]) {
    writeFileSync(join(root, 'main.rg'), keysOnBoard(entry));
    assert.throws(() => loadProject(root).game('Board'), { code: 'RG302' });
  }
});

test('labeled taps, keyboard shortcuts and direct touch share one recorded pointer stream', {
  skip: skipBrowser, timeout: 90_000 * patience,
}, async t => {
  const { root, project } = fixture(t, 'stage', () => keysOnBoard(
    'tapButton("<b>Moon</b>", 0.25, 0.75), tapButton("Sun", 0.75, 0.25)'));
  const { page, errors } = await openPlayer(t, root, project, 'Board', true);
  await page.locator('#menu-play').click();
  const buttons = page.locator('#game-taps button');
  const moon = buttons.first();
  await moon.waitFor();
  assert.equal(await moon.locator('b').count(), 0);
  assert.equal(await moon.locator('span').textContent(), '<b>Moon</b>');
  assert.equal(await moon.getAttribute('aria-keyshortcuts'), '1');
  const paper = page.locator('#view canvas[role=img]');
  for (const [width, height] of [[320, 570], [844, 390], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const box = await moon.boundingBox(), surface = await paper.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44 && box.y + box.height <= height);
    assert.ok(box.y >= surface.y + surface.height - 1);
  }
  await moon.tap();
  await afterTick(page);
  await page.keyboard.down('2');
  await page.keyboard.down('2');
  await afterTick(page);
  await page.keyboard.up('2');
  await moon.focus();
  await page.keyboard.press('Enter');
  await afterTick(page);
  const view = await paper.boundingBox();
  await page.touchscreen.tap(view.x + view.width / 2, view.y + view.height / 2);
  await afterTick(page);
  await page.keyboard.press('Escape');
  await page.locator('#game-session').click();
  const path = 'session.inputs.json';
  await download(page, 'Download inputs', join(root, path));
  const { commands } = JSON.parse(readFileSync(join(root, path), 'utf8'));
  const taps = commands.flatMap(c => Array(c.ticks).fill(c.pointer)).filter(p => p?.phase === 'press');
  assert.equal(taps.length, 4);
  assert.deepEqual(taps.slice(0, 3).map(p => [p.x, p.y]), [[0.25, 0.75], [0.75, 0.25], [0.25, 0.75]]);
  assert.ok(Math.abs(taps[3].x - 0.5) < 0.01 && Math.abs(taps[3].y - 0.5) < 0.01);
  const saved = capture(project, 'Board', 'takes/board.take', undefined, path);
  assert.equal(replay(loadProject(root), 'Board', saved.replay).ticks, saved.ticks);
  assert.deepEqual(errors, []);
});

test('pointer coordinates, edges and absences agree across games, API, seeks, capture and trace', t => {
  const commands = [
    { ticks: 32, keys: [], pointer: { x: 0.242353, y: 0.123456, phase: 'hover' } },
    { ticks: 1, keys: ['action'], axes: [0.5, 0.5], pointer: { x: 1, y: 0, phase: 'press' } },
    { ticks: 80, keys: [], pointer: { x: 0, y: 1, phase: 'hold' } },
    { ticks: 2, keys: [] },
  ];
  const expected = [
    { here: true, down: false, pressed: false, x: 0.24235, y: 0.12346 },
    { here: true, down: true, pressed: true, x: 1, y: 0 },
    { here: true, down: true, pressed: false, x: 0, y: 1 },
    { here: false, down: false, pressed: false, x: 0, y: 0 },
  ];
  for (const [name, source] of [['Stick', pointerStudy], ['Board', pointerGrid]]) {
    const { root, project } = fixture(t, 'stage', () => source);
    const file = 'mouse.json';
    writeFileSync(join(root, file), JSON.stringify({ commands }));
    const game = openProject(root).game(name).start();
    const recorded = capture(project, name, 'takes/point.take', undefined, file);
    assert.equal(replay(project, name, recorded.replay).ticks, 115);
    const traced = trace(project, name, file);
    assert.match(traceText(traced), /tick 33  keys action  axes 0.5 0.5  pointer press 1 0/);
    const kept = {};
    for (const [i, command] of commands.entries()) {
      assert.deepEqual(game.step(command.keys, command.axes, command.pointer).state, expected[i]);
      const tick = [1, 33, 34, 114][i];
      const point = traced.ticks[tick - 1].pointer;
      assert.deepEqual(point, command.pointer && { ...command.pointer, x: expected[i].x, y: expected[i].y });
    }
    for (const tick of [115, 111, 33, 65, 24]) {
      const { scene } = sceneAt(project, name, file, tick, kept);
      const e = expected[Number(tick > 32) + Number(tick > 33) + Number(tick > 113)];
      if (name === 'Stick') assert.deepEqual(scene.objects[0].position, [e.x, e.y, 0]);
      else assert.deepEqual(scene.tiles[0].slice(0, 2), [Number(e.here && (!e.down || e.pressed)), Number(e.down)]);
    }
    const altered = JSON.parse(readFileSync(join(root, recorded.replay)));
    altered.commands[2].pointer.phase = 'hover';
    writeFileSync(join(root, 'altered.replay.json'), JSON.stringify(altered));
    assert.throws(() => replay(project, name, 'altered.replay.json'), { code: 'RG406' });
    const point = commands[1].pointer;
    for (const pointer of [null, {}, [], [0, 0], { ...point, x: '0' }, { ...point, x: NaN },
      { ...point, x: 1.01 }, { ...point, y: -0.01 }, { ...point, phase: 'up' }]) {
      assert.throws(() => game.step([], undefined, pointer), { code: 'RG405' });
      writeFileSync(join(root, file), JSON.stringify({ commands: [{ ticks: 1, keys: [], pointer }] }));
      assert.throws(() => trace(project, name, file), { code: 'RG405' });
    }
  }
});

test('a full pointer, key and stick recording fits Studio discovery, the background worker and replay', async t => {
  const { root, project } = fixture(t, 'stage', () => pointerGrid);
  const input = 'drag.json';
  const commands = Array.from({ length: 2048 }, (_, i) => ({
    ticks: 1, keys: ['action'], axes: [-0.395, 0.784],
    pointer: { x: (i + 1) / 10000, y: 0.58868, phase: i ? 'hold' : 'press' },
  }));
  const data = JSON.stringify({ commands });
  assert.ok(data.length > 128 * 1024);
  writeFileSync(join(root, input), data);
  const studio = projectService(root);
  assert.ok(studio.inputScripts('Board').some(item => item.path === input && item.ticks === commands.length));
  const last = trace(project, 'Board', input, { first: 2048 }).ticks[0];
  assert.deepEqual(last.pointer, commands.at(-1).pointer);
  assert.equal(studio.tracePicture('Board', input, 2048, 160, 160).total, 2048);
  const jobs = projectJobs(root);
  try {
    const job = jobs.start({ kind: 'capture', target: 'Board', input });
    const done = await jobs.wait(job.id, 30_000, new AbortController().signal);
    assert.equal(done.status, 'succeeded', JSON.stringify(done.diagnostic));
    assert.equal(replay(project, 'Board', done.result.replay).ticks, 2048);
  } finally {
    await jobs.close();
  }
});

test('analog authored actions respect digital overrides independently and leave full travel recordings key-only', () => {
  const input = createGameInput(false);
  input.usePad(controller(0, 0, 0));
  input.usePad(controller(0, -0.3347, -0.7861));
  const analog = input.sample();
  assert.deepEqual(analog.axes, [-0.335, 0.786]);
  assert.deepEqual(core.gameControls(analog), { ...idle, left: true, up: true, axisX: -0.335, axisY: 0.786 });
  input.key('KeyD', true);
  assert.deepEqual(core.gameControls(input.sample()), { ...idle, right: true, up: true, axisX: 1, axisY: 0.786 });
  input.key('KeyA', true);
  assert.deepEqual(core.gameControls(input.sample()), { ...idle, right: true, left: true, up: true, axisX: 0, axisY: 0.786 });
  input.key('KeyA', false);
  input.key('KeyD', false);
  input.usePad(controller(0, 1, 1));
  assert.deepEqual(input.sample(), { ...idle, right: true, down: true });
  input.usePad(controller(0, -0.1, -0.1));
  assert.deepEqual(input.sample(), idle);
  input.usePad(controller(0, 0, -0.9));
  input.reset();
  input.usePad(controller(0, 0, -0.9));
  assert.deepEqual(input.sample(), idle);
});

test('fractional directions agree in the JavaScript player, Studio seeks, trace, recorded take and verified replay', t => {
  const { root, project } = fixture(t, 'stage', () => axesStudy);
  const commands = [
    { ticks: 34, keys: [], axes: [-0.3347, 0.7861] },
    { ticks: 47, keys: ['up', 'action'], axes: [0.89, -0.25] },
    { ticks: 24, keys: ['left', 'right'], axes: [0.34, -0.25] },
    { ticks: 10, keys: ['down'] },
  ];
  const path = 'inputs.json', file = join(root, path);
  writeFileSync(file, JSON.stringify({ commands }));
  const run = openProject(root).game('Stick').start();
  const recorded = capture(project, 'Stick', 'takes/stick.take', undefined, path);
  assert.equal(replay(project, 'Stick', recorded.replay).ticks, 115);
  const { samples } = JSON.parse(readFileSync(join(root, recorded.output)));
  const traced = trace(project, 'Stick', path);
  assert.match(traceText(traced), /tick 1  keys none  axes -0.3347 0.7861/);
  const kept = {};
  for (const [i, command] of commands.entries()) {
    const snapshot = run.step(command.keys, command.axes);
    const [x, y, left, up, pressed] = [
      [-0.335, 0.786, true, true, false], [0.89, 1, false, true, true],
      [0, -0.25, true, false, false], [0, -1, false, false, false],
    ][i];
    const tick = [1, 35, 82, 106][i];
    assert.deepEqual(snapshot.state, { x, y, left, up, pressed });
    assert.deepEqual(traced.ticks[tick - 1].axes, command.axes);
    assert.deepEqual(samples[tick][2][0].slice(2, 4), [x, y]);
    assert.deepEqual(sceneAt(project, 'Stick', path, tick, kept).scene.objects[0].position.slice(0, 2), [x, y]);
  }
  assert.deepEqual(sceneAt(project, 'Stick', path, 65, kept).scene.objects[0].position, [0.89, 1, 0]);
  const altered = JSON.parse(readFileSync(join(root, recorded.replay)));
  altered.commands[0].axes[0] = 0.27;
  writeFileSync(join(root, 'altered.replay.json'), JSON.stringify(altered));
  assert.throws(() => replay(project, 'Stick', 'altered.replay.json'), { code: 'RG406' });
  for (const axes of [[], null, {}, [1], ['0', 1], [0, -1.2], [1.1, 0], [0, 0, 0], [0, NaN]]) {
    assert.throws(() => run.step([], axes), { code: 'RG405' });
    writeFileSync(file, JSON.stringify({ commands: [{ ticks: 1, keys: [], axes }] }));
    assert.throws(() => capture(project, 'Stick', 'takes/bad.take', undefined, path), { code: 'RG405' });
  }
});

test('a rally script passes analog throttle into capture and keeps each distinct value in the trace', t => {
  const { root, project } = fixture(t, 'rover-rally');
  const commands = [0.2, 0.4, 1].map(value => ({ keys: [], axes: [-0.2, value], ticks: 3 }));
  writeFileSync(join(root, 'analog.json'), JSON.stringify({ commands }));
  const result = capture(project, 'TimeTrial3D', 'takes/analog.take', undefined, 'analog.json');
  const data = JSON.parse(readFileSync(join(root, result.replay)));
  assert.equal(replay(project, 'TimeTrial3D', result.replay).ticks, 9);
  assert.deepEqual(data.inputs.filter((_, i) => i % 3 === 0), [[200, -200, 0], [400, -200, 0], [1000, -200, 0]]);
  const traced = trace(project, 'TimeTrial3D', 'analog.json');
  assert.deepEqual(foldDriving(traced.ticks).map(row => row.axes), commands.map(c => c.axes));
  assert.equal(sceneAt(project, 'TimeTrial3D', 'analog.json', 9).scene.state.speed, traced.end.speed);
});

test('the offline board records taps, ignores letterboxing, follows captured drags and releases on pause', {
  skip: skipBrowser, timeout: 60_000 * patience,
}, async t => {
  const { root, project } = fixture(t, 'stage', () => pointerGrid);
  const { page, errors } = await openPlayer(t, root, project, 'Board', true);
  await pulse(page, 9);
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await afterTick(page);
  const view = page.locator('#view[data-pointer] canvas[role="img"]');
  await view.evaluate(canvas => {
    Object.assign(canvas.style, { width: '280px', height: '180px', objectFit: 'contain' });
    canvas.scrollIntoView({ block: 'center' });
  });
  const { x, y } = await view.boundingBox();
  assert.equal(await view.evaluate(canvas => getComputedStyle(canvas).touchAction), 'none');
  await page.mouse.click(x + 20, y + 60);
  await afterTick(page);
  await page.mouse.move(x + 95, y + 135);
  await afterTick(page);
  await page.mouse.down();
  await afterTick(page);
  await page.mouse.move(x + 288, y - 30);
  await afterTick(page);
  await afterTick(page);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.getByRole('button', { name: 'Resume', exact: true }).waitFor();
  await pulse(page, 9);
  await afterTick(page);
  await afterTick(page);
  const box = await view.boundingBox();
  await page.touchscreen.tap(Math.round(box.x + 185), Math.round(box.y + 45));
  await afterTick(page);
  await afterTick(page);
  await pulse(page, 9);
  await page.getByRole('button', { name: 'Resume', exact: true }).waitFor();
  await page.getByText('Recording', { exact: true }).click();
  const path = 'session.inputs.json';
  await download(page, 'Download inputs', join(root, path));
  const { commands } = JSON.parse(readFileSync(join(root, path), 'utf8'));
  const points = commands.flatMap(({ ticks, pointer }) => Array(ticks).fill(pointer));
  const presses = points.filter(p => p?.phase === 'press');
  assert.equal(presses.length, 2, JSON.stringify(commands));
  const near = (p, x, y) => p && Math.abs(p.x - x) < 0.01 && Math.abs(p.y - y) < 0.01;
  assert.ok(near(presses[0], 0.25, 0.75));
  assert.ok(near(presses[1], 0.75, 0.25));
  assert.ok(points.some(p => p?.phase === 'hover' && near(p, 0.25, 0.75)));
  const edge = points.findIndex(p => p?.phase === 'hold' && p.x === 1 && p.y === 0);
  assert.ok(edge >= 0);
  assert.ok(points.slice(edge, points.indexOf(presses[1])).includes(undefined));
  assert.equal(points.at(-1), undefined);
  const recorded = capture(project, 'Board', 'takes/session.take', undefined, path);
  assert.equal(replay(project, 'Board', recorded.replay).ticks, points.length);
  assert.deepEqual(errors, []);
});

test('download and replay fractional stick motion from an offline authored 3D player', {
  skip: skipBrowser, timeout: 45_000 * patience,
}, async t => {
  const { root, project } = fixture(t, 'stage', () => axesStudy);
  const { page, errors } = await openPlayer(t, root, project, 'Stick');
  await pulse(page, 9);
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await afterTick(page);
  for (const axes of [[0.3332, -0.8], [-0.875, 0.45]]) {
    await page.evaluate(pair => { window.pad.axes = pair; }, axes);
    await afterTick(page);
    await afterTick(page);
  }
  await pulse(page, 9);
  await page.getByRole('button', { name: 'Resume', exact: true }).waitFor();
  await page.getByText('Recording', { exact: true }).click();
  const path = 'session.inputs.json';
  await download(page, 'Download inputs', join(root, path));
  const { commands } = JSON.parse(readFileSync(join(root, path), 'utf8'));
  assert.deepEqual(commands.filter(c => c.axes).map(c => c.axes), [[0.333, 0.8], [-0.875, -0.45]]);
  const recorded = capture(project, 'Stick', 'takes/session.take', undefined, path);
  assert.equal(replay(project, 'Stick', recorded.replay).ticks, commands.reduce((n, c) => n + c.ticks, 0));
  const { samples } = JSON.parse(readFileSync(join(root, recorded.output)));
  assert.deepEqual(samples.at(-1)[2][0].slice(2, 4), [-0.875, -0.45]);
  assert.deepEqual(errors, []);
});

test('remaps controls in the packaged grid game and cuts a film from the player’s recorded actions', {
  skip: skipBrowser, timeout: 35_000 * patience,
}, async t => {
  const { root, project } = fixture(t, 'game');
  const { page, errors } = await openPlayer(t, root, project, 'Switchyard');
  const settings = page.getByRole('button', { name: 'Controls', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Controls', exact: true });
  await settings.click();
  await dialog.getByText('Standard controller connected').waitFor();
  const up = dialog.getByRole('button', { name: /^Up key 1/ });
  await up.click();
  await up.press('ArrowDown');
  await dialog.getByText(/Down arrow is already assigned/).waitFor();
  await up.press('Escape');
  await dialog.getByText('Binding cancelled.', { exact: true }).waitFor();
  await up.click();
  await up.press('KeyI');
  assert.equal(await up.getAttribute('aria-label'), 'Up key 1 · I');
  await dialog.getByRole('combobox', { name: 'Action controller button' }).selectOption('2');
  await dialog.getByLabel('Pause when the window loses focus').uncheck();
  await dialog.getByRole('slider', { name: 'Left stick dead zone' }).press('End');
  assert.equal(await dialog.locator('#input-deadzone-value').textContent(), '60%');
  assert.ok(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth));
  if (process.env.RIFFGLASS_INPUT_SCREENSHOT) await page.screenshot({ path: process.env.RIFFGLASS_INPUT_SCREENSHOT });
  await dialog.getByRole('button', { name: 'Save controls' }).click();
  assert.ok(await settings.evaluate(button => document.activeElement === button));

  const saved = await page.evaluate(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith('riffglass.controls.v1:'));
    return JSON.parse(localStorage.getItem(key));
  });
  assert.deepEqual(saved?.keys.up, ['KeyI', 'KeyW']);
  await page.reload();
  await page.waitForFunction(() => window.pad.polls > 2);
  await settings.click();
  await dialog.getByText('Standard controller connected').waitFor();
  assert.equal(await up.getAttribute('aria-label'), 'Up key 1 · I');
  assert.equal(await dialog.getByRole('combobox', { name: 'Action controller button' }).inputValue(), '2');
  await dialog.getByRole('button', { name: 'Reset defaults' }).click();
  await dialog.getByRole('button', { name: /Up key 1.*Up arrow$/ }).waitFor();
  await dialog.getByRole('button', { name: 'Close control settings' }).click();
  await page.waitForFunction(count => window.pad.polls > count + 2, await page.evaluate(() => window.pad.polls));

  await pulse(page, 9);
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await afterTick(page);
  assert.ok(await page.getByRole('button', { name: 'Pause', exact: true }).isVisible());
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(count => window.pad.polls > count + 2, await page.evaluate(() => window.pad.polls));
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('KeyI');
    await afterTick(page);
  }
  async function move(button, count = 1) {
    for (let i = 0; i < count; i++) {
      await pulse(page, button);
      await afterTick(page);
    }
  }
  await move(2);
  await page.getByRole('button', { name: 'Down', exact: true }).click();
  await afterTick(page);
  await move(13, 3);
  await move(2);
  await page.getByText('Gate Opened', { exact: true }).waitFor();
  await move(12, 2);
  await move(15, 6);
  await page.getByText('Puzzle Solved', { exact: true }).waitFor();
  const hudWords = await page.locator('#hud').getAttribute('data-text');
  assert.match(hudWords, /^Moves \d+ · Yard clear$/);
  assert.ok(await page.locator('#hud').evaluate(hud => {
    const { data } = hud.getContext('2d').getImageData(0, 0, hud.width, hud.height);
    let gold = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at] === 255 && data[at + 1] === 209 && data[at + 2] === 102) gold++;
    return gold > 50 && hud.getBoundingClientRect().width === hud.previousElementSibling.getBoundingClientRect().width;
  }));
  const solvedAt = Number((await page.locator('#ticks').textContent()).split(' ')[1]);
  await page.waitForFunction(tick => Number(document.getElementById('ticks').value.split(' ')[1]) >= tick + 8, solvedAt);
  await pulse(page, 9);
  await page.getByRole('button', { name: 'Resume', exact: true }).waitFor();
  const playedTicks = Number((await page.locator('#ticks').textContent()).split(' ')[1]);
  await page.getByText('Recording', { exact: true }).click();
  const inputPath = 'session.inputs.json';
  assert.equal(await download(page, 'Download inputs', join(root, inputPath)), inputPath);
  const encoded = JSON.parse(readFileSync(join(root, inputPath), 'utf8'));
  assert.equal(encoded.format, 'riffglass.input/1');
  assert.equal(encoded.commands.reduce((ticks, command) => ticks + command.ticks, 0), playedTicks);
  assert.deepEqual([...new Set(encoded.commands.flatMap(command => command.keys))].sort(), ['action', 'down', 'right', 'up']);
  const baked = capture(project, 'Switchyard', 'takes/final.take', undefined, inputPath);
  assert.equal(baked.events, 2);
  assert.equal(replay(project, 'Switchyard', baked.replay).ticks, playedTicks);
  assert.equal(render(project, project.target('GateCut'), { frame: '15' }).frames, 60);
  encoded.version = '0'.repeat(64);
  writeFileSync(join(root, inputPath), JSON.stringify(encoded));
  assert.throws(() => capture(project, 'Switchyard', 'takes/final.take', undefined, inputPath), { code: 'RG405' });
  assert.deepEqual(errors, []);
});

test('times each Rally gate against the best finished run and keeps that run across a reload', {
  skip: skipBrowser, timeout: 40_000 * patience,
}, async t => {
  const { root, project } = fixture(t, 'rover-rally', text => text.replace('[3m, 6m, 9m, 15m, 21m]', '[1m, 2m, 3m]').replace('finish = 24m', 'finish = 3.5m'));
  const { page, errors } = await openPlayer(t, root, project, 'TimeTrial2D');
  // The page names the declared game and its course, not the template it was first written for.
  assert.equal(await page.title(), 'TimeTrial2D · Riffglass');
  assert.equal(await page.getByRole('heading', { level: 1 }).textContent(), 'TimeTrial2D');
  assert.equal(await page.locator('#course-facts').textContent(), '4 m · 3 gates');
  const run = async (button, throttle) => {
    // The throttle goes down a fixed number of polls after the press, counted in the page: counted from here, a
    // busy host delays the faster run's throttle and it reaches the first gate no sooner than the slower one.
    await page.getByRole('button', { name: button }).evaluate((start, axis) => {
      start.click();
      window.pad.then = { at: window.pad.polls + 3, axes: [0, axis] };
    }, throttle);
    await page.getByRole('heading', { name: 'Race complete' }).waitFor();
    await page.evaluate(() => { window.pad.axes = [0, 0]; });
    return {
      copy: await page.locator('#overlay-copy').textContent(),
      split: await page.locator('#split').textContent(),
      rows: await page.locator('#splits tbody tr').evaluateAll(rows => rows.map(row => [...row.cells].map(cell => cell.textContent + (cell.className && `/${cell.className}`)))),
    };
  };
  const number = text => Number(text.replace('−', '-').replace(/ s.*$/, ''));

  const slow = await run('Start run', -0.5);
  assert.match(slow.copy, /^Finish time \d+\.\d\d s\. First finished run\.$/);
  assert.match(slow.split, /^Gate 3 \d+\.\d\d s$/);
  assert.deepEqual(slow.rows.map(row => row[0]), ['1', '2', '3', 'Finish']);
  assert.ok(slow.rows.every(row => row[2] === '—'));
  const slowTimes = slow.rows.map(row => number(row[1]));
  assert.deepEqual(slowTimes, [...slowTimes].sort((a, b) => a - b));
  assert.equal(await page.locator('#best').textContent(), slow.rows[3][1]);

  const fast = await run('Race again', -1);
  assert.match(fast.copy, /New best, −\d+\.\d\d s\.$/);
  assert.match(fast.split, /^Gate 3 −\d+\.\d\d s$/);
  for (const [index, row] of fast.rows.entries()) {
    assert.ok(row[2].endsWith('/ahead'), row[2]);
    // The gap shown is the difference of the two times shown, to the rounding of each.
    assert.ok(Math.abs(number(row[2]) - (number(row[1]) - slowTimes[index])) < 0.011, row.join(' '));
  }
  assert.equal(await page.locator('#best').textContent(), fast.rows[3][1]);

  await page.reload();
  assert.equal(await page.locator('#best').textContent(), fast.rows[3][1]);
  assert.equal(await page.locator('#splits').isHidden(), true);
  const third = await run('Start run', -0.5);
  assert.match(third.copy, /\+\d+\.\d\d s against your best\.$/);
  assert.match(third.split, /^Gate 3 \+\d+\.\d\d s$/);
  assert.ok(third.rows.every(row => row[2].endsWith('/behind')));
  assert.equal(await page.locator('#best').textContent(), fast.rows[3][1], 'a slower run does not replace the best');

  await page.getByRole('button', { name: 'Reset' }).click();
  assert.equal(await page.locator('#split').textContent(), '—');
  assert.equal(await page.locator('#splits').isHidden(), true);
  await page.setViewportSize({ width: 320, height: 690 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(errors, []);
});

test('downloads a verifiable Rally replay with analog throttle and pauses on lost focus', {
  skip: skipBrowser, timeout: 25_000 * patience,
}, async t => {
  const { root, project } = fixture(t, 'rover-rally', text => text.replace('[3m, 6m, 9m, 15m, 21m]', '[1m, 2m, 3m]').replace('finish = 24m', 'finish = 3.5m'));
  const { page, errors } = await openPlayer(t, root, project, 'TimeTrial3D');
  await page.getByRole('button', { name: 'Start run' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.getByRole('button', { name: 'Resume', exact: true }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.waitForFunction(count => window.pad.polls > count + 2, await page.evaluate(() => window.pad.polls));
  await page.evaluate(() => { window.pad.axes = [0, -0.75]; });
  await page.getByRole('heading', { name: 'Race complete' }).waitFor();
  const replayPath = 'run.replay.json';
  assert.equal(await download(page, 'Download replay', join(root, replayPath)), replayPath);
  const run = JSON.parse(readFileSync(join(root, replayPath), 'utf8'));
  assert.ok(run.inputs.some(([throttle, steer, boost]) => throttle === 750 && steer === 0 && boost === 0));
  const verified = replay(project, 'TimeTrial3D', replayPath);
  assert.equal(verified.finishTick, verified.ticks);
  assert.equal(verified.digest, run.final[1]);

  await page.setViewportSize({ width: 320, height: 690 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Storage is blocked', 'SecurityError'); };
  });
  const settings = page.getByRole('button', { name: 'Controls', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Controls', exact: true });
  await settings.click();
  await dialog.getByRole('combobox', { name: 'Boost controller button' }).selectOption('1');
  await dialog.getByRole('button', { name: 'Save controls' }).click();
  await page.getByText('These controls last for this session.', { exact: false }).waitFor();
  await settings.click();
  assert.equal(await dialog.getByRole('combobox', { name: 'Boost controller button' }).inputValue(), '1');
  assert.deepEqual(errors, []);
});

test('Rally settings pause the run, keep the volume across a reload, and the engine note follows speed', {
  skip: skipBrowser, timeout: 40_000 * patience,
}, async t => {
  const { root, project } = fixture(t, 'rover-rally');
  const { page, errors } = await openPlayer(t, root, project, 'TimeTrial3D');
  // Record what the page asks of Web Audio: each smoothed parameter change, by the kind of node it belongs to.
  await page.evaluate(() => {
    window.targets = [];
    const original = AudioParam.prototype.setTargetAtTime;
    AudioParam.prototype.setTargetAtTime = function (value, ...rest) {
      window.targets.push([value, this]);
      return original.call(this, value, ...rest);
    };
    const create = AudioContext.prototype.createGain;
    window.gains = [];
    AudioContext.prototype.createGain = function () {
      const node = create.call(this);
      window.gains.push(node);
      return node;
    };
  });
  await page.getByRole('button', { name: 'Sound off' }).click();
  await page.getByRole('button', { name: 'Sound on' }).waitFor();
  // The first gain node made is the overall volume, the second the engine's.
  const sample = () => ({
    master: window.gains[0].gain.value,
    engine: window.targets.filter(([, param]) => param === window.gains[1].gain).map(([value]) => value),
    pitch: window.targets.filter(([, param]) => param !== window.gains[1].gain && param.maxValue > 20_000 && param.minValue < 0).map(([value]) => value),
  });
  await page.evaluate(`window.sample = ${sample}`);
  const read = () => page.evaluate(() => window.sample());
  // Read in the same page task that sees full speed, so a crate further on cannot change the level in between.
  const atFullSpeed = async () => (await page.waitForFunction(() => document.getElementById('speed').value === '3.0 m/s' && window.sample())).jsonValue();
  assert.equal((await read()).master, 1);
  assert.ok((await read()).engine.every(value => value === 0), 'the engine is silent before a run');

  await page.getByRole('button', { name: 'Start run' }).click();
  await page.waitForFunction(count => window.pad.polls > count + 2, await page.evaluate(() => window.pad.polls));
  await page.evaluate(() => { window.pad.axes = [0, -1]; });
  // Settings opens in the page task that sees full speed: on a slow host the run could end against a crate before a
  // click sent from here arrived, and the button would read "Race again".
  const driving = await (await page.waitForFunction(() => {
    if (document.getElementById('speed').value !== '3.0 m/s') return false;
    const seen = window.sample();
    document.getElementById('settings').click();
    return seen;
  }).catch(async error => {
    // Say what the page showed, so a host where this never arrives can be told from one where it passed too fast.
    const shown = await page.evaluate(() => ({ speed: document.getElementById('speed').value, polls: window.pad.polls,
      buttons: [...document.querySelectorAll('button')].filter(button => button.offsetParent).map(button => button.textContent.trim()) }));
    throw new Error(`never saw 3.0 m/s: ${JSON.stringify(shown)}`, { cause: error });
  })).jsonValue();
  assert.ok(driving.engine.at(-1) > 0.05, `engine level at full speed ${driving.engine.at(-1)}`);
  // 46 Hz at rest rising 120 Hz over the 6 m/s range: 106 Hz at 3 m/s.
  assert.ok(driving.pitch.some(value => Math.abs(value - 106) < 0.01), `pitches ${driving.pitch.slice(-4)}`);

  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.waitFor();
  assert.equal(await page.locator('#start').textContent(), 'Resume');
  assert.equal((await read()).engine.at(-1), 0, 'the engine stops when the run pauses');
  await dialog.getByLabel('Volume').fill('40');
  await dialog.getByLabel('Engine').fill('50');
  assert.ok(Math.abs((await read()).master - 0.16) < 1e-6);
  assert.equal(await dialog.getByLabel('Volume').getAttribute('aria-valuetext'), '40%');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.evaluate(() => { window.pad.axes = [0, 0]; });
  await page.waitForFunction(count => window.pad.polls > count + 2, await page.evaluate(() => window.pad.polls));
  // From the start line again: on a slow host the first drive may already have ended against a crate or the finish.
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('button', { name: 'Start run' }).click();
  await page.waitForFunction(count => window.pad.polls > count + 2, await page.evaluate(() => window.pad.polls));
  await page.evaluate(() => { window.pad.axes = [0, -1]; });
  const quieter = (await atFullSpeed()).engine.at(-1);
  assert.ok(Math.abs(quieter - driving.engine.at(-1) / 4) < 1e-6, `engine at half level ${quieter} against ${driving.engine.at(-1)}`);

  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  assert.equal(await page.getByLabel('Volume').inputValue(), '40');
  assert.equal(await page.getByLabel('Engine').inputValue(), '50');
  await page.getByRole('button', { name: 'Controls', exact: true }).last().click();
  await page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 320, height: 690 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(errors, []);
});

for (const [target, renderer] of [['TimeTrial3D', 'webgl2'], ['TimeTrial2D', 'webgl2'], ['TimeTrial3D', 'software'], ['TimeTrial2D', 'software']]) {
  test(`${target} marks the best run's place on the road in the ${renderer} view, and ignores saved inputs that do not replay`, {
    skip: skipBrowser, timeout: 60_000 * patience,
  }, async t => {
    const { root, project } = fixture(t, 'rover-rally', text => text.replace('[3m, 6m, 9m, 15m, 21m]', '[1m, 2m, 3m]').replace('finish = 24m', 'finish = 3.5m'));
    const { page, errors } = await openPlayer(t, root, project, target);
    if (renderer === 'software') {
      await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = (original => function (kind, ...rest) {
        return kind === 'webgl2' ? null : original.call(this, kind, ...rest);
      })(HTMLCanvasElement.prototype.getContext); });
      await page.reload();
      await page.waitForFunction(() => window.pad.polls > 2);
    }
    assert.equal(await page.locator('canvas').getAttribute('data-renderer'), renderer);
    // Pixels that differ between two screenshots of the view, and how many of those are lime in the first. Screenshots read both renderers the same way.
    const shot = async () => (await page.locator('canvas').screenshot()).toString('base64');
    const changed = (first, second) => page.evaluate(async shots => {
      const [a, b] = await Promise.all(shots.map(async data => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height).data;
      }));
      let differ = 0;
      let lime = 0;
      for (let at = 0; at < a.length; at += 4) {
        if (Math.abs(a[at] - b[at]) + Math.abs(a[at + 1] - b[at + 1]) + Math.abs(a[at + 2] - b[at + 2]) < 60) continue;
        differ++;
        if (a[at + 1] > a[at] && a[at] > a[at + 2] + 30) lime++;
      }
      return { differ, lime };
    }, [first, second]);
    const settle = async () => page.waitForFunction(count => window.pad.polls > count + 2, await page.evaluate(() => window.pad.polls));
    const key = () => page.evaluate(() => Object.keys(localStorage).find(name => name.startsWith('riffglass.best.v1:')));

    await page.getByRole('button', { name: 'Start run' }).click();
    await settle();
    await page.evaluate(() => { window.pad.axes = [0, -1]; });
    await page.getByRole('heading', { name: 'Race complete' }).waitFor();
    await page.evaluate(() => { window.pad.axes = [0, 0]; });
    await settle();
    const saved = JSON.parse(await page.evaluate(name => localStorage.getItem(name), await key()));
    assert.equal(saved.inputs.reduce((sum, [count]) => sum + count, 0), saved.ticks);

    // Second run: the rover stays on the start line while the outline drives the best run to the finish and waits there.
    const waitTicks = async () => {
      await page.getByRole('button', { name: /Race again|Start run/ }).click();
      await page.waitForFunction(ticks => Number.parseFloat(document.getElementById('timer').value) * 60 > ticks + 30, saved.ticks);
      return shot();
    };
    const marked = await waitTicks();

    // The same wait with saved inputs that no longer finish at the saved time: the best time stays, the outline does not appear.
    await page.evaluate(([name, value]) => localStorage.setItem(name, value), [await key(), JSON.stringify({ ...saved, inputs: [[saved.ticks, 0, 0, 0]] })]);
    await page.reload();
    await page.waitForFunction(() => window.pad.polls > 2);
    assert.notEqual(await page.locator('#best').textContent(), '—');
    const plain = await waitTicks();
    const { differ, lime } = await changed(marked, plain);
    assert.ok(differ >= 40 && lime >= differ * 0.6, `${differ} pixels differ with the outline, ${lime} of them lime`);
    assert.deepEqual(errors, []);
  });
}

for (const renderer of ['webgl2', 'software']) test(`a passed Rally arch leaves the ${renderer} chase view as it nears instead of covering the picture`, {
  skip: skipBrowser, timeout: 40_000 * patience,
}, async t => {
  const { root, project } = fixture(t, 'rover-rally', text => text);
  const { page, errors } = await openPlayer(t, root, project, 'TimeTrial3D');
  if (renderer === 'software') {
    await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = (original => function (kind, ...rest) {
      return kind === 'webgl2' ? null : original.call(this, kind, ...rest);
    })(HTMLCanvasElement.prototype.getContext); });
  }
  // A loaded host can skip up to twelve physics ticks in one animation
  // frame. Advance three ticks at a time and read the canvas in the same
  // animation frame, before Chrome discards its WebGL drawing buffer.
  const epoch = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time: epoch });
  await page.reload();
  await page.waitForFunction(() => window.pad.polls > 2);
  await page.clock.pauseAt(new Date(epoch.getTime() + 180000));
  assert.equal(await page.locator('canvas').first().getAttribute('data-renderer'), renderer);
  await page.getByRole('button', { name: 'Start run' }).evaluate(button => button.click());
  // Allow the gamepad latch to observe a neutral sample after starting.
  await page.clock.fastForward(50);
  await page.clock.fastForward(50);
  // The eye rides 2 cm above the beam. Watch the first three gates go by.
  await page.evaluate(() => {
    window.pad.axes = [0, -1];
    window.most = 0;
    const context = new OffscreenCanvas(160, 90).getContext('2d', { willReadFrequently: true });
    const look = () => {
      context.drawImage(document.querySelector('canvas'), 0, 0, 160, 90);
      const { data } = context.getImageData(0, 0, 160, 90);
      let mint = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 120 && data[i + 1] > 130 && data[i + 2] > 110 && data[i + 1] > data[i] + 50) mint++;
      window.most = Math.max(window.most, mint / 14_400);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  for (let step = 0; step < 80; step++) {
    await page.clock.fastForward(50);
    if (await page.evaluate(() => /^Gate [3-5] /.test(document.querySelector('#split').textContent))) break;
  }
  assert.match(await page.locator('#split').textContent(), /^Gate [3-5] /);
  const most = await page.evaluate(() => window.most);
  assert.ok(most > 0.005 && most < 0.15, `Passed-arch mint covered up to ${(most * 100).toFixed(1)}% of the picture.`);
  t.diagnostic(`mint at most ${(most * 100).toFixed(1)}%`);
  assert.deepEqual(errors, []);
});
