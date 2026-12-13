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

test('Solstice gives the shot boundary, optical settings, sound buses and reusable glass model', async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-solstice-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  copyFileSync(new URL('../docs/examples/solstice.rg', import.meta.url), join(root, 'main.rg'));
  const project = loadProject(root);
  const film = prepareRender(project, project.target('Solstice'), { preset: '1080p', temporal: 8, shutter: 82 });
  const { timeline, fps, details: { quality } } = film;
  const { duration, frames, work } = estimateRender(film);
  assert.equal(duration, '5');
  assert.equal(frames, 120);
  assert.equal(work.primaryRays, 1920 * 1080 * 120 * 24);
  assert.equal(work.causticPhotons, (42 * 131072 + 78 * 98304) * 8);
  const times = frameExposure(timeline, fps, quality);
  const cut = core.decimal(1.75);
  assert.ok(times(41).every(time => core.compare(time, cut) < 0));
  assert.ok(times(42).every(time => core.compare(time, cut) > 0));
  const detail = timeline.sample(times(41)[7]);
  const wide = timeline.sample(times(42)[0]);
  assert.equal(detail.view.lens.aperture, 0.128);
  assert.equal(wide.view.lens.aperture, 0.28);
  assert.equal(detail.tracing.sunAngle, 3);
  assert.deepEqual([...new Set(timeline.audio.map(track => track.bus.name))].sort(), ['breeze', 'glass', 'strings']);
  const { output } = build(project, project.target('SolsticeBottle'));
  const { issues, info } = await validator.validateBytes(readFileSync(join(root, output)));
  assert.equal(issues.numErrors, 0);
  assert.equal(issues.numWarnings, 0);
  assert.ok(info.totalTriangleCount > 16000);
  for (const name of ['transmission', 'ior', 'volume', 'clearcoat']) {
    assert.ok(info.extensionsUsed.includes('KHR_materials_' + name));
  }
});
