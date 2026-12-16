import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openProject } from 'riffglass';
import { graphics } from '../src/artifacts.mjs';
import { openForPreview } from '../src/control-preview.mjs';
import { initializeProject } from '../src/templates.mjs';

const options = { size: '80x80', views: ['front'], compare: true };
const color = 'Set deck finish to #307455';
const model = 'CreekCrossing';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'saved-sheet-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const { project, previewControl } = openForPreview(root, new Map());
  // Count completed draft and saved draws separately from saved planning.
  let draws = 0, plans = 0;
  const draw = graphics.draw, plan = project.plan;
  t.mock.method(graphics, 'draw', (...args) => { draws++; return draw(...args); });
  project.plan = (...args) => { plans++; return plan(...args); };
  function run(input = options, name = model, request = color) {
    draws = plans = 0;
    const result = previewControl(name, request, input);
    assert.equal(result.status, 'proposed');
    return { draws, plans, result };
  }
  return { run, root, project };
}

test('matching saved views skip only the saved drawing and return isolated results', t => {
  const { run, root } = setup(t);
  const changed = 'Set creek posts per side to 11';
  const config = Object.freeze({ ...options, views: Object.freeze(['back', 'front']) });
  const a = run(config);
  assert.deepEqual([a.draws, a.plans], [4, 1]);
  const corrupt = ({ comparison, inspection }) => {
    comparison.saved.png.fill(0);
    comparison.saved.report.parts.splice(0);
    comparison.saved.report.tiles[0].flags.push('missing');
    comparison.saved.report.tile.width = 0;
    comparison.changedPixels.fill(-1);
    inspection.report.tiles[0].view = 'low';
    inspection.png.fill(255);
  };
  corrupt(a.result);
  const fresh = openProject(root).previewControl(model, changed, config);
  const b = run({ ...config, views: ['back', 'front'] }, model, changed);
  assert.deepEqual([b.draws, b.plans], [2, 1]);
  assert.deepEqual(b.result, fresh);
  corrupt(b.result);
  assert.deepEqual(run(config, model, changed).result, fresh);
  // Equally sized replacements on disk still invalidate a warm sheet.
  const mod = join(root, 'main.rg');
  writeFileSync(mod, readFileSync(mod, 'utf8').replace('#4da98d', '#4da98e'));
  assert.throws(() => run(config), { code: 'RG411' });
});

test('one project entry matches the target, dimensions and ordered views, with a byte cap', t => {
  const { run } = setup(t);
  const views = ['front', 'back'];
  assert.equal(run({ ...options, views }).draws, 4);
  views.reverse();
  assert.equal(run({ ...options, views }).draws, 4);
  assert.equal(run({ ...options, views }).draws, 2);
  assert.equal(run({ ...options, views, size: '80x82' }).draws, 4);
  assert.equal(run({ ...options, views }).draws, 4);
  assert.equal(run({ ...options, views }, 'CanalCrossing').draws, 4);
  assert.equal(run({ ...options, views }).draws, 4);
  assert.equal(run({ ...options, views, compare: false }).draws, 2);
  // Six 320 by 320 unlabelled tiles alone exceed two MiB.
  const large = { compare: true, size: '320x320' };
  assert.equal(run(large).draws, 12);
  assert.equal(run(large).draws, 12);
});

test('two MiB of raw tiles leave no room for the saved PNG and report', t => {
  const { run } = setup(t);
  const views = ['front', 'quarter', 'right', 'back', 'left', 'high', 'low', 'rear'];
  const full = { compare: true, size: '256x256', views };
  assert.equal(run(full).draws, 16);
  assert.equal(run(full).draws, 16);
});

test('proxy, accessor, subclass and callback options stay on the two-sheet path', t => {
  const { run } = setup(t);
  assert.equal(run().draws, 2);
  assert.equal(run().draws, 1);
  const list = ['front'];
  let calls = 0;
  list.map = function (callback) {
    calls++;
    return Array.prototype.map.call(this, callback);
  };
  const getter = Object.defineProperty([], 0, { get() { return 'front'; } });
  class Views extends Array {}
  for (const views of [list, getter, new Views('front'), new Proxy(['front'], {})]) {
    assert.equal(run({ ...options, views }).draws, 2);
  }
  assert.equal(calls, 2);
  assert.equal(run({ ...options, get views() { return ['front']; } }).draws, 2);
  assert.equal(run(new Proxy(options, {})).draws, 2);
  assert.equal(run({ ...options, contacts: ['deck', 'west/rail'] }).draws, 2);
  const focused = run({ ...options, part: 'deck' });
  assert.equal(focused.draws, 2);
  assert.equal(focused.result.comparison.saved.report.part, 'deck');
  assert.equal(focused.result.inspection.report.part, 'deck');
  assert.throws(() => run({ ...options, views: ['front', 'front'] }), { code: 'RG405' });
});

test('a cached comparison rechecks the source after the fresh saved plan', t => {
  const { run, root, project } = setup(t);
  assert.equal(run().draws, 2);
  assert.equal(run().draws, 1);
  const file = join(root, 'main.rg'), source = readFileSync(file, 'utf8');
  const original = project.plan;
  project.plan = (...args) => {
    const value = original(...args);
    writeFileSync(file, source.replace('#4da98d', '#4da98e'));
    return value;
  };
  assert.throws(() => run(), { code: 'RG411' });
  project.plan = original;
  writeFileSync(file, source);
  assert.equal(run().draws, 1);
});
