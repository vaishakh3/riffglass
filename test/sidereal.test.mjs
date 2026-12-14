import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { build, estimateRender, prepareRender } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { frameExposure } from '../src/render-quality.mjs';
import { initializeProject } from '../src/templates.mjs';

test('Sidereal keeps the escapement running across lens and lighting changes, and exports the watch', async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-sidereal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  copyFileSync(new URL('../docs/examples/sidereal.rg', import.meta.url), join(root, 'main.rg'));
  const project = loadProject(root);
  const film = prepareRender(project, project.target('Sidereal'), { preset: '1080p', renderer: 'webgl', temporal: 2, shutter: 124 });
  const { timeline, fps, details: { quality } } = film;
  const { duration, frames, work } = estimateRender(film);
  assert.equal(duration, '8');
  assert.equal(frames, 192);
  assert.equal(work.lensViews, 84 * 8);
  assert.equal(work.rasterPixels, 1920 * 1080 * (84 * 8 + 108 * 2));
  const times = frameExposure(timeline, fps, quality);
  for (const [frame, aperture] of [[0, 0.057], [48, 0.042], [84, undefined]]) {
    const start = core.decimal(frame / 24);
    if (frame) assert.ok(times(frame - 1).every(time => core.compare(time, start) < 0));
    assert.ok(times(frame).every(time => core.compare(time, start) >= 0));
    const shot = timeline.sample(start);
    assert.equal(shot.view.lens?.aperture, aperture);
    if (aperture) assert.equal(shot.view.lens.joint, true);
    assert.equal(shot.light.panels.length, 4);
  }
  const hand = time => {
    const shot = timeline.sample(core.decimal(time));
    const [, , z, w] = shot.objects.find(object => object.id === 'seconds').instance.spin;
    return Math.atan2(z, w) * 360 / Math.PI;
  };
  for (const beat of [0, 1, 15, 16, 27, 28, 63]) {
    const now = beat / 8, start = -102 - 0.75 * beat;
    assert.ok(Math.abs(hand(now) - start) < 1e-6);
    assert.ok(Math.abs(hand(now + 0.038) - (start - 0.75)) < 1e-6);
    assert.ok(Math.abs(hand(now + 0.124) - (start - 0.75)) < 1e-6);
  }
  assert.deepEqual([...new Set(timeline.audio.map(track => track.bus.name))].sort(), ['air', 'bass', 'crystal', 'movement']);
  assert.equal(timeline.audio.filter(track => track.bus.name === 'movement').length, 64 * 2);
  const { output } = build(project, project.target('Watch'));
  const { issues, info } = await validator.validateBytes(readFileSync(join(root, output)));
  assert.equal(issues.numErrors, 0);
  assert.equal(issues.numWarnings, 0);
  assert.ok(info.totalTriangleCount > 90000);
  assert.equal(info.materialCount, 19);
});
