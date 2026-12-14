import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const program = readFileSync(new URL('../docs/examples/summit.rg', import.meta.url), 'utf8');

function setup(t, source = program) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-slope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  const { language, value, evaluator } = project.game('Summit');
  const codec = createGameSaveCodec(JSON.parse(language), value, core);
  return { root, project, codec, start: saved => core.makeAuthoredGame(value, evaluator, saved) };
}

test('an authored walker saves exact contact and ray data and runs again from mid-slope', t => {
  const { start, codec } = setup(t);
  const original = start();
  for (let i = 0; i < 12; i++) original.step({ right: true });
  const before = original.snapshot();
  const restored = start(codec.decode(codec.encode(before)));
  assert.deepEqual(before.state.hiker.contacts, ['tundra']);
  assert.equal(before.state.sensor.variant, 'Some');
  assert.deepEqual(before.state.foot.at, before.state.sensor.values[0].at);
  for (let i = 0; i < 54; i++) {
    const controls = { right: true, action: i < 8 };
    const frame = original.step(controls);
    assert.deepEqual(restored.step(controls).state, frame.state);
    const { foot, hiker } = frame.state;
    if (hiker.grounded) assert.ok(Math.abs(hiker.at.y - hiker.half.y - foot.at.y) <= 0.00051);
  }
  assert.equal(original.snapshot().state.hiker.at.x, 6.8);
});

const procedural = program.slice(program.indexOf('const ground'))
  .replace('heightField(surfaceMap, 14m, 9m, 1.3m)', 'fieldInput("u").wave().heightField(14m, 9m, 1.3m, 33, 33)')
  .replace('ground.mesh()', 'ground.patch(0, 0, 32, 32, 2)')
  .replace('record Run(', `const signs = objectGrid(range(120).map(i =>
    object3d("sign" + text(i), block, point3((i - 60) * 1m, 1m, 2m))), 2m)
record Run(`)
  .replace('return scene3d(nodes,', 'return scene3d(nodes.concat(signs.near(focus, 3m)),')
  .replace('object3d("field"', `object3d("trail", ground.trail([point3(-5m, 0m, 0m), point3(6m, 0m, 0m)], 0.12m), point3(0m, 0m, 0m)),
        object3d("field"`);

for (const [name, source] of [['textured field', program], ['procedural patch', procedural]]) {
  test(`the packaged ${name} downloads a portable save and replayable route offline`, {
    skip: !process.env.RIFFGLASS_CHROME, timeout: 90000,
  }, async t => {
    const { chromium } = await import('playwright');
    const { root, project, codec, start } = setup(t, source);
    const { output } = build(project, project.target('Summit'));
    const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 420, height: 760 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') });
    await page.goto(pathToFileURL(join(root, output)).href);
    await page.waitForFunction(() => !document.querySelector('#saves').hidden);
    await page.clock.pauseAt(new Date('2025-01-01T01:00:00Z'));
    const press = id => page.locator('#' + id).evaluate(button => button.click());
    await press('menu-play');
    await page.keyboard.down('ArrowRight');
    for (let i = 0; i < 4; i++) await page.clock.fastForward(201);
    await press('toggle');
    await page.keyboard.up('ArrowRight');
    assert.deepEqual(errors, []);
    async function download(id, path) {
      const file = page.waitForEvent('download');
      await press(id);
      await (await file).saveAs(join(root, path));
    }
    await download('download-save', 'browser.rgsave');
    await download('download-inputs', 'route.json');
    const state = codec.decode(readFileSync(join(root, 'browser.rgsave'), 'utf8'));
    assert.equal(state.tick, 24);
    const original = start();
    for (let i = 0; i < 24; i++) original.step({ right: true });
    assert.deepEqual(state.state, original.snapshot().state);
    const info = capture(project, 'Summit', 'takes/route.take', undefined, 'route.json');
    assert.equal(replay(project, 'Summit', info.replay).ticks, state.tick);
  });
}
