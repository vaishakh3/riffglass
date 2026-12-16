import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { probe, root, sha256, study } from './plan.mjs';
import { openRiffglass, readMesh } from './riffglass.mjs';
import { channels, clock, coverage } from './sampling-keys.mjs';
import { compare, openPose } from './sampling-score.mjs';
import { freezeSampling, makeProbe, summarize } from './sampling.mjs';

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rig-sampling-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the common grid contains every registered sample, peak and off-grid key', () => {
  let samples = 0, corners = 0;
  for (const target of study) for (const clip of target.clips) {
    const grid = clock(clip, []);
    samples += grid.length;
    corners += grid.length * clip.triangles * 3;
    assert.ok(clip.times.every(ms => grid.includes(ms)));
    assert.deepEqual(grid.slice(-3), [clip.period - 5, clip.period - 1, clip.period]);
    const fuller = clock(clip, [{ a: { ms: [55.5555, 60.0001] } }, { b: { ms: [55.5556, 89.5] } }]);
    assert.deepEqual(fuller.filter(ms => !grid.includes(ms)), [55.5555, 89.5]);
  }
  assert.equal(samples, 2608);
  assert.equal(corners, 54380496);
});

test('channel timing does not credit sibling keys, lost channels or a duplicate nearby key', () => {
  const [clip] = probe.clips;
  const track = (ms, interpolation = 'LINEAR') => ({ ms, interpolation });
  const before = { bend: track([0, 55.5555, 500, 1000]), morph: track([0, 500, 1000], 'CUBICSPLINE'),
    missing: track([0, 500, 1000]) };
  const after = { bend: track([0, 55.556, 480, 520, 1000]), morph: track([0, 499.999, 500.001, 1000]),
    more: track([0, 500, 1000]) };
  const { rows, summary } = coverage(clip, before, after, 25);
  assert.equal(summary.authored, 9);
  assert.equal(summary.authoredKept, 5);
  assert.equal(summary.stored, 10);
  assert.equal(summary.storedKept, 6);
  assert.equal(summary.added, 6);
  assert.equal(summary.storedOffFrame, 4);
  assert.equal(summary.offFrameKept, 2);
  assert.equal(summary.interpolationChanges, 1);
  assert.deepEqual(rows.find(r => r.id === 'bend').stored.missingMs, [500]);
  assert.equal(rows.find(r => r.id === 'missing').after, null);
  assert.equal(rows.find(r => r.id === 'more').before, null);
  assert.equal(coverage(clip, before, after, 100).summary.storedOffFrame, 1);
});

test('streamed morph then skin agrees with the scene evaluator throughout the flag motion', t => {
  const folder = scratch(t), [clip] = probe.clips;
  const bytes = makeProbe(join(folder, 'source'));
  const mesh = readMesh(join(folder, 'read'), bytes);
  const tracks = channels(bytes, clip);
  const reader = openPose(mesh, probe, clip);
  const score = compare(clip, clock(clip, [tracks]), openRiffglass(mesh, clip), reader);
  assert.deepEqual(score.errors, []);
  assert.equal(score.all.corners, 14544);
  assert.ok(score.all.maxMm < 0.001 && score.movementMm.native > 10);
  assert.ok(Math.abs(score.openAt500.returned - 0.8) < 0.000001);
  assert.deepEqual(Object.keys(tracks).sort(), ['bend/rotation', 'mesh/weights']);
  const { summary } = coverage(clip, tracks, tracks, 25);
  assert.equal(summary.stored, 14);
  assert.equal(summary.storedOffFrame, 6);
  assert.equal(summary.offFrameKept, 6);
});

const clip = { name: 'probe', period: 40, triangles: 1, times: [0, 20, 39, 40] };
const times = clock(clip, []);
function triangle(order, adjust = () => 0) {
  const shape = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  function pose(t) {
    const delta = t && t < 40 ? 0.02 : 0;
    return Float64Array.from(order.flatMap(k => [shape[k][0] + delta + adjust(t, k), shape[k][1], 0]));
  }
  return { bind: pose(0), pose };
}

test('an error at 15 ms fails even with a perfect original grid and reordered vertices', () => {
  const native = triangle([0, 1, 2]);
  const reader = triangle([2, 0, 1], (t, k) => t === 15 && k === 2 ? 0.0011 : 0);
  const row = compare(clip, times, native, reader);
  assert.equal(row.original.maxMm, 0);
  assert.equal(row.extra.over1mm, 1);
  assert.equal(row.all.worst.timeMs, 15);
  assert.equal(row.all.worst.corner, 2);
  assert.equal(row.all.worst.readerCorner, 0);
  assert.match(row.errors.join(' '), /1 mm/);
  assert.throws(() => compare(clip, times, native, triangle([0, 2, 1])), /reversed/);
  assert.throws(() => compare(clip, times.filter(t => t !== 15), native, reader), /Missing 5 ms/);
  assert.throws(() => compare(clip, times.filter(t => t !== 39), native, reader), /Missing/);
  assert.throws(() => compare(clip, times, native, triangle([0, 1, 2], t => t === 5 ? NaN : 0)), /nonfinite/);
  assert.throws(() => compare(clip, times, native, triangle([0, 1, 2], () => 0.00002)), /unmatched/);
});

test('frozen playback, endpoint jumps and bad shape weights remain visible', () => {
  const native = triangle([0, 1, 2]);
  const still = { bind: native.bind, pose: () => native.bind };
  assert.match(compare(clip, times, native, still).errors.join(' '), /motion/);
  const jump = triangle([0, 1, 2], t => t === 40 ? 0.0011 : 0);
  jump.openAt500 = 0.768;
  const errors = compare(clip, times, native, jump).errors.join(' ');
  assert.match(errors, /end-to-start/);
  assert.match(errors, /open/);
});

test('missing results and duplicate clip rows cannot turn into a route pass', () => {
  const row = { route: 'actions', clip: 'probe', status: 'pass', keys: {}, score: { all: { times: 202, corners: 14544 } } };
  const check = readings => summarize([{ name: 'Probe', readings }], [probe]);
  assert.equal(check([row]).actions.status, 'pass');
  assert.equal(check([row]).bake50.status, 'incomplete');
  assert.equal(check([{ ...row, status: 'fail' }]).actions.status, 'fail');
  assert.equal(check([row, row]).actions.status, 'incomplete');
  assert.equal(check([{ ...row, score: { all: { times: 201, corners: 14472 } } }]).actions.status, 'incomplete');
  assert.equal(check([{ ...row, score: { all: { times: 202, corners: 14543 } } }]).actions.status, 'incomplete');
  assert.equal(check([{ ...row, keys: null }]).actions.status, 'incomplete');
});

test('require the frozen runner and archived report before creating a measurement directory', t => {
  const previous = scratch(t), folder = scratch(t), output = join(folder, 'new');
  writeFileSync(join(previous, 'report.json'), '{}');
  const hash = 'a'.repeat(40), digest = sha256(freezeSampling(hash));
  function check(expected, sha) {
    const child = spawnSync(process.execPath, [join(root, 'benchmarks/rig-motion/sampling.mjs'),
      '--revision', hash, '--sha256', sha, '--previous', previous, output], { encoding: 'utf8' });
    assert.equal(child.status, 2);
    assert.match(child.stderr, expected);
    assert.equal(existsSync(output), false);
  }
  check(/freeze digest mismatch/, '0'.repeat(64));
  check(/report digest mismatch/, digest);
});
