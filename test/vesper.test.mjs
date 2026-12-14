import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { build } from '../src/jobs.mjs';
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
