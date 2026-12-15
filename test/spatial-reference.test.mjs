import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { verify } from '../docs/release/agent-proof/spatial/verify.mjs';

const folder = new URL('../docs/release/agent-proof/spatial/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, folder)));
const report = name => read(name + '/results.json');
const media = process.env.RIFFGLASS_MEDIA_TEST === '1';

test('frozen delivery receipts, journal replay, GLB readback and separate denominators', () => {
  const proof = verify({ media });
  assert.deepEqual([proof.journals, proof.frameLists, proof.movies], [203, 21, 21]);
  const scores = {
    'transfer-v2': [['primary', 2, 4], ['alternate', 2, 4], ['revisions', 0, 2]],
    'transfer-v1': [['primary', 2, 4], ['alternate', 2, 4], ['revisions', 2, 2]],
    'holdout-v2': [['primary', 4, 4], ['alternate', 4, 4], ['revisions', 1, 2], ['open', 0, 2]],
    'pilot-v2': [['simple', 3, 3]],
    'transfer-recheck': [['primary', 4, 4], ['alternate', 4, 4], ['revisions', 2, 2]],
    'holdout-recheck': [['primary', 4, 4], ['alternate', 4, 4], ['revisions', 1, 2], ['open', 0, 2]],
    'pilot-recheck': [['simple', 3, 3]],
  };
  for (const [run, expected] of Object.entries(scores)) {
    const { groups, totals, deliveries } = proof.studies[run];
    assert.deepEqual(groups.map(g => [g.variant ?? g.track, g.passed, g.scheduled]), expected, run);
    assert.equal(deliveries, totals.passed);
    for (const g of groups) {
      assert.equal(g.attempts, g.scheduled);
      assert.equal(g.finished, g.scheduled);
      assert.equal(g.firstPass, g.passed);
      for (const key of ['calls', 'input', 'output', 'blocked', 'pending', 'interrupted', 'repairs', 'unattempted']) {
        assert.equal(g[key], 0, run + ' ' + key);
      }
    }
  }
  const decoded = read('decoded.json');
  const paths = Object.values(read('deliveries.json')).flatMap(entries => Object.values(entries).map(f => f.mp4));
  assert.deepEqual(decoded.map(d => d.path), [...new Set(paths)]);
  for (const d of decoded) {
    assert.equal(d.frames, 48);
    assert.equal(d.stereoSamples, 96000);
    assert.match(d.rgbSha256, /^[a-f0-9]{64}$/);
  }
  // RGB rounding can differ across FFmpeg builds. The encoded bytes are
  // pinned by each report and verify() checks all decoded streams directly.
  if (media) assert.deepEqual(proof.decoded.map(d => d.path), decoded.map(d => d.path));
});

test('matched transfer outcomes retain refused designs and the two edit regressions', () => {
  const older = report('transfer-v1'), newer = report('transfer-v2');
  for (const key of ['schedule', 'limits', 'renderer', 'versions']) assert.deepEqual(older[key], newer[key]);
  const jobs = r => new Map(r.cases.map(c => [c.task, c.attempts[0]]));
  const v1 = jobs(older), v2 = jobs(newer);
  for (const task of ['t1a', 't1b', 't2a', 't2b']) {
    for (const arm of [v1, v2]) {
      const { check } = arm.get(task);
      assert.ok(check.passed);
      assert.deepEqual(check.holdout.signatures.visibility.missed, []);
    }
    assert.equal(v1.get(task).check.mp4.sha256 === v2.get(task).check.mp4.sha256, task.startsWith('t2'));
  }
  for (const task of ['t3a', 't3b', 't4a', 't4b']) {
    for (const arm of [v1, v2]) assert.match(arm.get(task).check.failure.reason, /Alternatives and exclusions/);
  }
  assert.match(v2.get('t1e').check.failure.reason, /existing group name/);
  assert.match(v2.get('t2e').check.failure.reason, /stay unchanged/);
  for (const [arm, id, target, swatch] of [
    [v1, 't1', 'pendant', '#73dbea'], [v1, 't2', 'feet', '#f65a54'],
    [jobs(report('holdout-v2')), 'h2', 'lenses_front', '#4ebcff'],
  ]) {
    const parent = arm.get(id + 'a'), edit = arm.get(id + 'e');
    assert.deepEqual(edit.check.holdout.signatures, parent.check.holdout.signatures);
    const expected = structuredClone(parent.plan);
    expected.parts.find(part => part.id === target).color = swatch;
    assert.deepEqual(edit.plan, expected);
    assert.notEqual(parent.check.mp4.sha256, edit.check.mp4.sha256);
  }
});

test('the exposed recheck keeps its inputs, previous successes and exact parent paint changes', () => {
  for (const suite of ['transfer', 'holdout', 'pilot']) {
    const old = report(suite + '-v2'), rerun = report(suite + '-recheck');
    for (const key of ['schedule', 'limits', 'renderer', 'versions']) assert.deepEqual(old[key], rerun[key]);
    assert.deepEqual(Object.keys(old.files), Object.keys(rerun.files));
    const changed = Object.keys(old.files).filter(file => old.files[file] !== rerun.files[file]);
    assert.deepEqual(changed, ['src/brief.mjs', 'src/repaint.mjs']);
    const find = id => rerun.cases.find(c => c.task === id).attempts[0];
    for (const c of old.cases) {
      const a = c.attempts[0], b = find(c.task);
      if (a.check.passed) {
        assert.deepEqual(b.plan, a.plan);
        for (const key of ['source', 'glb', 'mp4']) assert.equal(b.check[key].sha256, a.check[key].sha256);
      } else if (suite === 'holdout') {
        assert.equal(b.check.failure.reason, a.check.failure.reason);
      }
      if (suite !== 'transfer') continue;
      assert.equal(b.check.passed, true);
      assert.deepEqual(b.check.holdout.signatures.visibility.missed, []);
      if (!c.parent) continue;
      const base = find(c.parent);
      assert.deepEqual(b.check.holdout.parent, { task: c.parent, source: base.check.source.sha256 });
      assert.equal(b.check.holdout.preserved, true);
      assert.deepEqual(b.check.holdout.signatures, base.check.holdout.signatures);
      const expected = structuredClone(base.plan);
      const [id, swatch] = c.task === 't1e' ? ['pendant', '#73dbea'] : ['feet', '#f65a54'];
      expected.parts.find(p => p.id === id).color = swatch;
      assert.deepEqual(b.plan, expected);
      assert.notEqual(b.check.mp4.sha256, base.check.mp4.sha256);
    }
  }
});

test('public reference package matches the published file list', () => {
  const inventory = readFileSync(new URL('SHA256SUMS', folder), 'utf8').trimEnd();
  for (const line of inventory.split('\n')) {
    const [sha, name] = line.split('  ');
    assert.match(name, /^(?:docs\/release\/agent-proof\/(?:spatial|fixed)\/|test\/spatial-reference\.test\.mjs$)/);
    assert.ok(!name.includes('..'));
    const bytes = readFileSync(new URL('../' + name, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, name);
  }
});
