import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import validator from 'gltf-validator';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { estimateRender, prepareRender } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { frameExposure } from '../src/render-quality.mjs';

test('Counterlight keeps motion, reflections, exposure and foley in sync across three camera setups', async t => {
  const project = loadProject(fileURLToPath(new URL('../docs/examples/counterlight/', import.meta.url)));
  const film = prepareRender(project, project.target('Counterlight'), { preset: '1080p', temporal: 4, shutter: 116, renderer: 'webgl' });
  const { timeline, fps, details: { quality } } = film;
  const { duration, frames, renderer, work } = estimateRender(film);
  assert.equal(duration, '8');
  assert.equal(frames, 192);
  assert.equal(renderer, 'webgl');
  assert.equal(work.lensViews, 102 * 8);
  assert.equal(work.rasterPixels, 1920 * 1080 * (102 * 8 + 90 * 4));
  assert.deepEqual(timeline.shots.map(shot => shot.name), ['enamel', 'nectar', 'halo']);
  const exposure = frameExposure(timeline, fps, quality);
  for (const [frame, aperture] of [[0, 0.045], [48, 0.038], [102, undefined]]) {
    const at = core.frameTime(frame, fps);
    if (frame) assert.ok(exposure(frame - 1).every(time => core.compare(time, at) < 0));
    assert.ok(exposure(frame).every(time => core.compare(time, at) >= 0));
    const { objects, view } = timeline.sample(at);
    assert.equal(view.lens?.aperture, aperture);
    assert.equal(objects.some(o => o.id === 'mirror'), frame >= 48);
    const { actor } = objects.find(o => o.id === 'glint');
    assert.equal(actor.clip.name, 'hover');
    assert.equal(actor.pose.transforms.length, 7);
    assert.ok(Math.abs(actor.seconds - (frame / 24) % 0.3) < 1e-9);
  }
  const strokes = timeline.audio.filter(cue => cue.bus?.name === 'flight').sort((a, b) => core.compare(a.start, b.start));
  assert.equal(strokes.length, 54);
  for (const [i, cue] of strokes.entries()) {
    assert.equal(core.compare(cue.start, core.tickTime(i * 150, 1000)), 0);
    assert.ok(cue.envelopes.at(-1).keys.length >= 7);
  }
  assert.ok(strokes[0].envelopes.at(-1).keys[0].gain > strokes.at(-1).envelopes.at(-1).keys[0].gain);
  assert.deepEqual(timeline.audioBuses.map(({ name }) => name), ['echo', 'flight', 'harp', 'strings']);
  for (const [name, count] of [['Jewel', 1], ['Compact', 1], ['Flower', 0]]) {
    const data = meshBuffers(project.plan(project.target(name)).value);
    const bytes = encodeGlb(data, name);
    const { issues, info } = await validator.validateBytes(new Uint8Array(bytes));
    assert.deepEqual([issues.numErrors, issues.numWarnings], [0, 0]);
    assert.equal(info.animationCount ?? 0, count);
    if (count) {
      const buffer = Buffer.from(bytes);
      const { animations } = JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)).toString());
      const { samplers } = animations[0];
      assert.equal(samplers.some(s => s.interpolation === 'CUBICSPLINE'), name === 'Compact');
      assert.ok(samplers.every(s => ['LINEAR', 'CUBICSPLINE'].includes(s.interpolation)));
    }
    t.diagnostic(JSON.stringify({ name, bytes: bytes.length, draws: info.drawCallCount, triangles: info.totalTriangleCount }));
  }
});
