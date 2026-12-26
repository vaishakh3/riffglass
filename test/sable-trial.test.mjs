import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { openProject } from 'riffglass';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';

const example = join(import.meta.dirname, '../docs/examples/sable-pass');

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-sable-trial-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of readdirSync(example).filter(file => /\.(?:rg|json)$/.test(file))) {
    copyFileSync(join(example, file), join(root, file));
  }
  return root;
}

test('two Sable Trial recordings finish at different times and the same edit cuts at each exact finish', { timeout: 45_000 }, t => {
  const root = workspace(t);
  const path = 'takes/sable-trial.take';
  const run = script => {
    const project = loadProject(root);
    const saved = capture(project, 'SableTrial', path, undefined, script, { compact: true });
    const take = JSON.parse(readFileSync(join(root, saved.object), 'utf8'));
    assert.equal(take.format, 'riffglass.stage-take/3');
    assert.equal(take.events.length, 1);
    const [{ id, tick, fields: { seconds, fraction } }] = take.events;
    assert.equal(id, 'rally-game.rg#FinishLine');
    assert.ok(fraction > 0 && fraction < 1);
    const finish = core.timeAt(tick, take.tickRate, fraction);
    assert.ok(Math.abs(core.asNumber(finish) - seconds) < 1e-9);
    assert.equal(replay(project, 'SableTrial', saved.replay).ticks, take.endTick);

    for (const target of ['SableReplay', 'SableReplayPortrait']) {
      const timeline = core.timeline(project.plan(project.target(target)).value);
      assert.deepEqual(timeline.shots.map(shot => shot.name), ['pursuit', 'finish']);
      const [pursuit, exit] = timeline.shots;
      assert.equal(core.compare(pursuit.end, finish), 0);
      assert.equal(core.compare(exit.start, finish), 0);
      assert.equal(core.show(core.sub(exit.end, exit.start)), '3/4');
      const atCut = timeline.sample(finish);
      const car = atCut.objects.find(object => object.id === 'rally-car');
      assert.ok(Math.abs(car.position[2] + 44) < 0.000001, 'the recorded car crosses the finish plane at the cut');
      assert.ok(atCut.objects.some(object => object.id === 'wheel-fl'));
      assert.ok(atCut.objects.some(object => object.id.startsWith('tire-spray-')));
    }
    const portrait = openProject(root).film('SableReplayPortrait');
    const framing = portrait.framing({ preset: '1080p', portrait: true, subject: 'rally-car', margin: 0.04 });
    assert.equal(framing.samples.length, portrait.frames);
    const flags = framing.samples.filter(row => row.flags.length).map(row => [row.frame, row.flags]);
    assert.deepEqual(flags, [], script);
    return finish;
  };

  const fast = run('rally-drive.json');
  const brake = run('rally-drive-brake.json');
  assert.ok(core.compare(fast, brake) < 0);
  const project = openProject(root);
  const portrait = project.film('SableReplayPortrait');
  const film = project.film('SableReplay');
  assert.equal(portrait.frames, film.frames);
  assert.equal(portrait.seconds, film.seconds);
  const first = film.framePng(0, 160, 90);
  const last = film.framePng(film.frames - 1, 160, 90);
  assert.notDeepEqual(first, last);
  assert.deepEqual(film.framePng(0, 160, 90), first);
});

test('the standalone Sable Trial accepts keyboard input and reaches a finish result from disk', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 60_000,
}, async t => {
  const root = workspace(t);
  const project = loadProject(root);
  const output = build(project, project.target('SableTrial')).output;
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(join(root, output)).href);
  await page.getByRole('button', { name: 'Drive', exact: true }).click();
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  await page.waitForFunction(() => Number(document.querySelector('#ticks').textContent.replace(/\D/g, '')) >= 6);
  await page.keyboard.up('ArrowLeft');
  await page.waitForFunction(() => document.querySelector('#view').dataset.mode === 'result');
  await page.keyboard.up('ArrowUp');
  assert.equal(await page.locator('#game-heading').textContent(), 'Stage complete');
  assert.match(await page.locator('#menu-state').textContent(), /^\d\.\d\d s$/);
  assert.deepEqual(errors, []);
});
