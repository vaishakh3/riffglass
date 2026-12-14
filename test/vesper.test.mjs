import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { createAudioMeter, describeAudioMeter, mixWav } from '../src/artifacts.mjs';
import { framing } from '../src/framing.mjs';
import { build, estimateRender, prepareRender } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { wingContacts } from './fixtures/wing-contacts.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-vesper-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../docs/examples/vesper/', import.meta.url), root, {
    recursive: true, filter: path => basename(path) !== 'build',
  });
  return { root, project: loadProject(root) };
}

test('both moths keep one batch and a four-channel cubic stroke with intact wing roots', async t => {
  const { root, project } = fixture(t);
  for (const [name, count] of [['Luna', 1576], ['Selene', 8768]]) {
    const target = project.target(name);
    const bytes = readFileSync(join(root, build(project, target).output));
    const { issues, info } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings + issues.numInfos, 0, JSON.stringify(issues.messages));
    assert.equal(info.totalTriangleCount, count);
    const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    assert.equal(doc.materials.length, 1);
    assert.equal(doc.meshes.length, 1);
    assert.equal(doc.meshes[0].primitives.length, 1);
    assert.deepEqual(doc.meshes[0].extras.targetNames, ['rise', 'dive', 'open', 'close']);
    const [animation] = doc.animations;
    assert.deepEqual([animation.name, animation.extras.riffglassLoop, animation.channels.length], ['flight', true, 1]);
    const [keys] = animation.samplers;
    assert.equal(keys.interpolation, 'CUBICSPLINE');
    assert.equal(doc.accessors[keys.input].count, 61);
    assert.equal(doc.accessors[keys.output].count, 61 * 3 * 4);
    const mesh = project.plan(target).value;
    const check = wingContacts(mesh);
    const { tracks } = mesh[0].shapeClips[0];
    for (let i = 0; i < 120; i++) {
      const weights = Object.fromEntries(tracks.map(track => [track.shape, core.shapeAmount(track, i / 480)]));
      assert.equal(check(weights), undefined, name + ' sample ' + i);
    }
    t.diagnostic(`${name} has ${info.totalTriangleCount} triangles and ${bytes.length} GLB bytes`);
  }
});

test('the live stage follows the angular curve through twelve full wingbeats', t => {
  const { project } = fixture(t);
  const timeline = core.timeline(project.plan(project.target('Wingbeat')).value);
  // Sample both driving angles at the keys, between them and on every wrap.
  const rad = Math.PI / 180;
  let length = 0, angle = 0;
  for (let i = 0; i < 7200; i++) {
    const time = core.fraction(BigInt(i), 2400n);
    const { amounts } = timeline.sample(time).objects[0].shaped;
    for (const j of [0, 2]) {
      const a = amounts[j][1], b = amounts[j + 1][1];
      const x = 1 - (1 - Math.cos(70 * rad)) * (a + b), y = Math.sin(70 * rad) * (a - b);
      const phase = 8 * Math.PI * i / 2400 - (j ? 13 * rad : 0);
      const target = 10 + 47 * Math.sin(phase) + 5 * Math.sin(2 * phase + 40 * rad);
      length = Math.max(length, Math.abs(Math.hypot(x, y) - 1));
      angle = Math.max(angle, Math.abs(Math.atan2(y, x) / rad - target));
    }
  }
  t.diagnostic(`Maximum fractional length error ${length}, maximum angular error ${angle}°`);
  assert.ok(length < 0.000003, String(length));
  assert.ok(angle < 0.0001, String(angle));
});

test('Vesper carries one phase through both cuts, keeps the silk shot in frame and tracks both halves of each beat', t => {
  const { project } = fixture(t);
  const prepared = prepareRender(project, project.target('Vesper'), {
    preset: '1080p', renderer: 'webgl', temporal: 4, shutter: 108,
  });
  const { timeline, fps } = prepared;
  const frame = time => Number(core.ceil(core.mul(time, fps)));
  assert.deepEqual(timeline.shots.map(s => [s.name, frame(s.start), frame(s.end)]),
    [['bell', 0, 60], ['silk', 60, 102], ['clearing', 102, 192]]);
  const { work } = estimateRender(prepared);
  assert.deepEqual([work.frames, work.subframes, work.lensViews], [192, 768, 2304]);
  const report = framing({ ...prepared, first: 60, last: 102 }, { subject: 'selene', margin: 0.04, clearance: 0.05 });
  assert.equal(report.flagged, 0);
  const at = n => timeline.sample(core.frameTime(n, fps));
  const weights = n => at(n).objects.find(node => node.id === 'selene').morph.amounts;
  for (const cut of [60, 102]) for (const delta of [-1, 0, 1]) {
    // One wingbeat spans six frames. Subtracting a full period from a
    // later 1/24-second sample can leave roundoff in the double precision time.
    const current = weights(cut + delta), expected = weights(6 + delta);
    assert.equal(current.length, 4);
    for (const [i, [name, value]] of current.entries()) {
      assert.equal(name, expected[i][0]);
      assert.ok(Math.abs(value - expected[i][1]) < 1e-12, name);
      assert.equal(Math.fround(value), Math.fround(expected[i][1]));
    }
  }
  const air = at(78);
  assert.equal(air.light.mist.steps, 16);
  assert.equal(air.view.lens.samples, 12);
  assert.equal(air.view.lens.joint, true);
  assert.deepEqual(timeline.audioBuses.map(bus => bus.name), ['canopy', 'reeds', 'tines', 'wings']);
  const wings = timeline.audio.filter(e => e.bus.name === 'wings').sort((a, b) => core.compare(a.start, b.start));
  assert.equal(wings.length, 64);
  for (const [i, event] of wings.entries()) {
    assert.equal(core.show(core.mul(event.start, core.fraction(1000n))), String((i >> 1) * 250 + (i % 2 ? 202 : 94)));
    assert.ok(event.envelopes.at(-1).keys.length >= 7);
  }
  const meter = createAudioMeter();
  const pcm = mixWav(timeline, 48000, core.zero, timeline.duration, { meter });
  assert.equal(pcm.length, 44 + 384000 * 4);
  const summary = describeAudioMeter(meter);
  assert.deepEqual(summary.clippedSamples, [0, 0]);
  assert.ok(summary.loudnessLufs < -18 && summary.loudnessLufs > -24);
});

test('the flower carries glass and baked petal color and the fern retains its vertex paint', async t => {
  const { root, project } = fixture(t);
  for (const [name, count] of [['Lily', 11064], ['Frond', 2000]]) {
    const bytes = readFileSync(join(root, build(project, project.target(name)).output));
    const { issues, info } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings + issues.numInfos, 0, JSON.stringify(issues.messages));
    assert.equal(info.totalTriangleCount, count);
    const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    if (name === 'Lily') {
      assert.ok(doc.extensionsUsed.includes('KHR_materials_transmission'));
      assert.ok(doc.materials.some(m => m.extensions?.KHR_materials_ior?.ior === 1.333));
      assert.equal(doc.images.length, 2);
    } else assert.ok(doc.meshes.some(m => m.primitives.some(p => 'COLOR_0' in p.attributes)));
  }
});
