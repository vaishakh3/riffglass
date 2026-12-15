// Offline integrity checks for the archived reports. The 60 generated clips
// can be reproduced from the harness. This test reads only archived files.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = file => readFileSync(new URL('../docs/release/agent-proof/' + file, import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const original = file => JSON.parse(read('portable/' + file + '.json'));
const report = file => JSON.parse(read('portable-subframes/' + file + '.json'));
const study = original('results'), archive = original('blender'), baked = original('blender-24hz');
const probe = report('probe/three'), dense = report('dense/three');
const cases = ['buoy', 'stool', 'signal'].flatMap(id => [id + '-initial', id + '-revised']);
const tracks = ['sparse0', 'blender1', ...[1, 2, 4, 8].flatMap(n => ['riffglass' + n, 'three' + n])];
const sorted = values => [...values].sort();
const sameSet = (actual, expected) => assert.deepEqual(sorted(actual), sorted(expected));
const byFile = (rows, file) => rows.find(row => row.file === file);

test('all six sources, parent GLBs and published 24 Hz controls link to the frozen study', () => {
  sameSet(probe.cases.map(c => c.id), cases);
  assert.equal(probe.archiveCompiler, study.sources.shippedRiffglassPlanCompiler['../../../src/model-plan.mjs'].sha256);
  assert.notEqual(probe.digests['../../src/model-plan.mjs'], probe.archiveCompiler);
  for (const item of probe.cases) {
    const [subject, variant] = item.id.split('-');
    for (const [engine, label] of [['three', 'sparse0'], ['blender', 'blender1'], ['riffglass', 'riffglass1']]) {
      const name = ['1', subject, engine, variant].join('-');
      const saved = item.parents[engine], trial = study.trials.find(row => row.path === name);
      assert.equal(saved.path, name);
      assert.equal(saved.model, trial.rest.sha256);
      assert.equal(saved.motion, trial.turn.sha256);
      assert.equal(hash(read('portable/' + name + '/model.glb')), saved.model);
      assert.equal(hash(read('portable/' + name + '/turn.glb')), saved.motion);
      assert.deepEqual(saved.blender, archive.trials.find(row => row.name === name).turn);
      if (engine === 'riffglass') assert.equal(item.source, trial.generated.sha256);
      const row = byFile(item.rows, item.id + '-' + label + '.glb');
      assert.equal(row.sha256, saved.motion);
      assert.equal(row.angularTrack, trial.turn.motion.sha256);
    }
    const control = baked.trials.find(row => row.name === item.parents.three.path);
    assert.deepEqual(item.parents.three.baked, { sha256: control.baked.sha256, blender: control.turn });
    assert.equal(byFile(item.rows, item.id + '-three1.glb').sha256, control.baked.sha256);
  }
});

function pair(row, imported) {
  assert.equal(imported.file, row.file);
  assert.equal(imported.sha256, row.sha256);
  const replay = imported.original;
  assert.ok(Number.isFinite(replay.maxVertexErrorMetres) && replay.maxVertexErrorMetres >= 0);
  assert.equal(replay.passed, replay.maxVertexErrorMetres <= 0.0001);
  assert.equal(replay.passed, row.family !== 'sparse');
  assert.ok(row.threeOriginalMm >= 0 && row.threeOriginalMm <= 0.1);
  for (const sample of [row.three, imported.blender]) {
    const { displayed, interior, tail } = sample;
    assert.ok([displayed, interior, tail].every(([mm]) => Number.isFinite(mm) && mm >= 0));
    assert.ok(Number.isInteger(displayed[1]) && displayed[1] >= 0 && displayed[1] <= 47);
    assert.ok(!Number.isInteger(interior[1]) && interior[1] > 0 && interior[1] < 47);
    assert.ok(tail[1] > 47 && tail[1] <= 48);
  }
}

test('all 60 motion clips agree across readers, retaining all six sparse failures', () => {
  const keys = [], stats = new Map();
  for (const item of probe.cases) {
    const imported = report('probe/blender-' + item.id);
    assert.equal(imported.id, item.id);
    const files = tracks.map(key => item.id + '-' + key + '.glb');
    sameSet(item.rows.map(r => r.file), files);
    sameSet(imported.rows.map(r => r.file), files);
    for (const row of item.rows) {
      const key = row.family + row.n;
      assert.equal(row.file, item.id + '-' + key + '.glb');
      keys.push(row.file + ' ' + row.sha256);
      const second = byFile(imported.rows, row.file);
      pair(row, second);
      const parent = item.parents[row.family === 'sparse' ? 'three' : row.family];
      if (row.n <= 1) {
        const old = (row.family === 'three' ? parent.baked : parent).blender;
        assert.equal(second.matchesArchive, true);
        for (const field of ['worstFrame', 'maxVertexErrorMetres', 'passed']) assert.equal(second.original[field], old[field]);
      }
      assert.equal(row.hold, row.family === 'riffglass');
      assert.equal(row.keys, row.n === 0 ? 5 : row.hold ? 47 * row.n + 2 : 48 * row.n + 1);
      assert.equal(row.payload, 20 * row.keys);
      assert.equal(row.warnings, 0);
      const base = row.family === 'riffglass' ? 'riffglass1' : 'sparse0';
      if (row.n > 1) assert.equal(row.data, byFile(item.rows, item.id + '-' + base + '.glb').data);
      const entry = stats.get(key) ?? { bytes: 0, blender: 0, three: 0 };
      entry.bytes += row.bytes;
      entry.blender = Math.max(entry.blender, second.blender.interior[0]);
      entry.three = Math.max(entry.three, row.three.interior[0]);
      stats.set(key, entry);
    }
  }
  // Independent of JSON formatting, paths on the measuring host and row order.
  assert.equal(hash(sorted(keys).join('\n')), '10dbcfc0cf2765d873f6bb6d6648ff0ee759978941441229ea95c6e2f555ce87');
  assert.deepEqual(tracks.map(id => stats.get(id).bytes), [86760, 81092, 66904, 92064, 72660, 97832, 83944, 109364, 106508, 132412]);
  assert.deepEqual(tracks.map(id => Math.round(stats.get(id).blender * 1e6)),
    [17305735, 10159, 9819, 9820, 1372, 1367, 521, 512, 520, 533]);
  assert.deepEqual(tracks.map(id => Math.round(stats.get(id).three * 1e6)),
    [52, 552, 190, 190, 215, 215, 293, 292, 187, 180]);
});

test('the finer sign grid reuses the same clip hashes and retains the original grid maxima', () => {
  sameSet(dense.cases.map(c => c.id), ['signal-initial', 'signal-revised']);
  const fine = report('dense/blender-signal-initial'), coarse = report('probe/blender-signal-initial');
  sameSet(fine.rows.map(r => r.file), coarse.rows.map(r => r.file));
  for (const item of dense.cases) {
    const original = probe.cases.find(c => c.id === item.id);
    sameSet(item.rows.map(r => r.file), original.rows.map(r => r.file));
    for (const row of item.rows) {
      const saved = byFile(original.rows, row.file);
      assert.equal(row.sha256, saved.sha256);
      assert.ok(row.three.interior[0] >= saved.three.interior[0]);
      if (item.id !== 'signal-initial') continue;
      const second = byFile(fine.rows, row.file);
      pair(row, second);
      assert.ok(second.blender.interior[0] >= byFile(coarse.rows, row.file).blender.interior[0]);
    }
  }
  const sign = byFile(fine.rows, 'signal-initial-riffglass4.glb');
  assert.equal(Math.round(sign.blender.interior[0] * 1e6), 566);
});
