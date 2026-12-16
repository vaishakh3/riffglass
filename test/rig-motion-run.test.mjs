import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { build } from '../src/jobs.mjs';
import { loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { openBlender } from '../benchmarks/rig-motion/blender.mjs';
import { probe, readers, root, sha256, study, totals } from '../benchmarks/rig-motion/plan.mjs';
import { buildSource, openRiffglass, readMesh } from '../benchmarks/rig-motion/riffglass.mjs';
import { summarize } from '../benchmarks/rig-motion/run.mjs';
import { createScorer } from '../benchmarks/rig-motion/scores.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-rig-motion-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('the registered clocks include each endpoint, frame midpoint and final millisecond', () => {
  assert.deepEqual(totals(study), { readings: 16, timesPerReader: 658, cornersPerReader: 13705536 });
  assert.deepEqual(study.flatMap(target => target.clips.map(c => c.times.length)), [122, 242, 242, 52]);
  for (const { clips } of study) for (const { period, times } of clips) {
    assert.deepEqual(times.slice(-3), [period - 20, period - 1, period]);
    assert.ok(times.slice(0, -2).every((t, i) => t === 20 * i));
  }
});

test('the source and two independent meshFile projects replay both probe channels on the same clock', t => {
  const folder = fixture(t);
  const { mesh, bytes, artifact } = buildSource(join(folder, 'source'), probe);
  assert.equal(artifact.cached, false);
  const [clip] = probe.clips;
  const source = openRiffglass(mesh, clip);
  for (const path of ['first', 'second']) {
    const reader = openRiffglass(readMesh(join(folder, path), bytes), clip);
    const scorer = createScorer({ bind: reader.bind, referenceBind: source.bind, times: clip.times, clip });
    for (const time of clip.times) scorer.sample(time, source.pose(time), reader.pose(time));
    assert.deepEqual(reader.metadata.joints, probe.rig);
    assert.deepEqual(reader.metadata.shapes, probe.shapes);
    assert.ok(Math.abs(reader.metadata.morphWeights.open - 0.8) < 1e-6);
    const score = scorer.finish();
    assert.ok(score.pass, score.errors.join(' '));
    assert.equal(score.corners, 3744);
    assert.ok(score.all.maxMm < 0.001);
  }
  assert.equal(mesh[0].skin.clips[0].loop, true);
  assert.equal(source.metadata.morphWeights.open, 0.8);
});

test('a deliberately open loop samples the last joint key and final weight before wrapping', t => {
  const folder = fixture(t);
  const directory = join(folder, 'asymmetric');
  initializeProject(directory, 'asset');
  const source = readFileSync(join(root, 'benchmarks/rig-motion/probe.rg'), 'utf8')
    .replace('jointKey(1s, "bend")', 'jointKey(1s, "bend", roll = 18deg)')
    .replace('shapeKey(1s, 0)', 'shapeKey(1s, 0.8)')
    .replace('.withClip("probe", wave)', '.withClip("probe", wave).loopClip("probe")');
  writeFileSync(join(directory, 'main.rg'), source);
  const project = loadProject(directory), target = project.target('Probe');
  const bytes = readFileSync(join(directory, build(project, target).output));
  for (const mesh of [project.plan(target).value, readMesh(join(folder, 'readback'), bytes)]) {
    const { pose } = openRiffglass(mesh, probe.clips[0]);
    assert.ok(mesh[0].skin.clips[0].loop);
    assert.ok(mesh[0].shapeClips[0].loop);
    assert.notDeepEqual(pose(1000), pose(0));
    assert.deepEqual(pose(1000), pose(500));
  }
});

test('the Blender stream enforces order and length, and hashes the bind and all samples', t => {
  const path = join(fixture(t), 'synthetic.bin');
  const clip = { triangles: 1, times: [0, 20, 39, 40] };
  const words = Float64Array.from({ length: 45 }, (_, index) => index - 0.75);
  const bytes = Buffer.from(words.buffer);
  writeFileSync(path, bytes);
  const stream = openBlender(path, clip, {});
  try {
    assert.deepEqual(stream.bind, words.slice(0, 9));
    assert.throws(() => stream.pose(20), /order/);
    for (const [i, time] of clip.times.entries()) {
      assert.deepEqual(stream.pose(time), words.slice(9 * (i + 1), 9 * (i + 2)));
    }
    assert.deepEqual(stream.metadata.stream, { bytes: bytes.length, sha256: sha256(bytes) });
  } finally {
    stream.close();
  }
  writeFileSync(path, bytes.subarray(0, -1));
  assert.throws(() => openBlender(path, clip, {}), { incomplete: true });
  writeFileSync(path, Buffer.concat([bytes, bytes]));
  assert.throws(() => openBlender(path, clip, {}), /Extra data/);
});

test('an aggregate pass requires unique readings and complete counts from every reader', () => {
  const expected = totals([probe]);
  const readings = readers.map(reader => ({ reader, target: 'Probe', clip: 'probe', status: 'pass',
    pass: true, times: expected.timesPerReader, corners: expected.cornersPerReader }));
  const summary = () => summarize([{ readings }], expected);
  assert.ok(summary().pass);
  readings[0].corners--;
  assert.equal(summary().status, 'incomplete');
  readings[0].corners++;
  readings[0].reader = readings[1].reader;
  assert.equal(summary().status, 'incomplete');
  readings[0].reader = readers[0];
  Object.assign(readings[0], { pass: false, status: 'fail' });
  assert.equal(summary().status, 'fail');
  assert.equal(summary().failed, 1);
});

test('an unavailable Blender preserves independent readings, sealed evidence and a nonzero exit', t => {
  const directory = fixture(t), output = join(directory, 'run');
  const run = () => spawnSync(process.execPath, [join(root, 'benchmarks/rig-motion/run.mjs'), '--smoke', output], {
    encoding: 'utf8', env: { ...process.env, RIFFGLASS_BLENDER: join(directory, 'missing') },
  });
  const result = run();
  assert.equal(result.status, 2, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.status, 'incomplete');
  assert.equal(summary.passing, 2);
  assert.equal(summary.incomplete, 2);
  for (const name of ['three', 'meshFile']) assert.equal(summary.byReader[name].times, 52);
  const report = join(output, 'report.json');
  const { assets: [{ readings }] } = JSON.parse(readFileSync(report, 'utf8'));
  const [three, , native] = readings;
  assert.match(three.referenceSha256, /^[0-9a-f]{64}$/);
  assert.equal(three.referenceSha256, native.referenceSha256);
  assert.equal(sha256(readFileSync(report)), summary.reportSha256);
  assert.match(readFileSync(join(output, 'SHA256SUMS'), 'utf8'), new RegExp(summary.reportSha256 + '  report\\.json'));
  assert.match(run().stderr, /EEXIST/);
  assert.equal(sha256(readFileSync(report)), summary.reportSha256);
});
