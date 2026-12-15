import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { studySchedule, studySources } from '../benchmarks/authoring/run-study.mjs';
import { summarizeStudy } from '../benchmarks/authoring/study-summary.mjs';

// No method callbacks, proposed solutions, model or delivery subprocess.
const read = path => readFileSync(new URL('../' + path, import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const limits = JSON.parse(read('benchmarks/authoring/briefs.json')).trials;
const empty = sha('');
function unstarted(suite) {
  const options = { suite, reference: true, seeds: limits.seeds.slice(0, 1) };
  const rows = studySchedule({}, options);
  return {
    schema: 'riffglass.study/1', suite, reference: true, revision: '0'.repeat(40), complete: false,
    schedule: rows.map(({ task, track, mode, seed }) => ({ task, track, mode, seed })),
    files: Object.fromEntries(studySources(suite).map(path => [path, sha(read(path))])),
    model: null, limits, cases: [], versions: { lockSha256: empty },
    protocol: { id: 'empty', arms: [], functionSha256: empty },
  };
}

test('all three suites agree with the offline schedule validator without executing methods', () => {
  for (const suite of ['pilot', 'holdout', 'transfer']) {
    const report = unstarted(suite);
    const summary = summarizeStudy(report);
    assert.equal(summary.suite, suite);
    assert.equal(summary.totals.unattempted, report.schedule.length);
    assert.equal(summary.totals.calls, 0);
    if (suite !== 'transfer') assert.ok(!Object.keys(report.files).some(path => path.includes('/transfer/')));
  }
});

test('transfer provenance binds the local checker and shared components while retaining old runner receipts', () => {
  const report = unstarted('transfer');
  for (const name of ['transfer/briefs.json', 'transfer/judge.mjs', 'transfer/evidence.mjs', 'transfer/geometry.mjs',
    'holdout/evidence.mjs', 'holdout/geometry.mjs', 'judge.mjs']) {
    const path = 'benchmarks/authoring/' + name;
    assert.equal(report.files[path], sha(read(path)));
    const edited = structuredClone(report);
    edited.files[path] = empty;
    assert.throws(() => summarizeStudy(edited), /digest mismatch/);
  }
  report.files['benchmarks/authoring/run-study.mjs'] = empty;
  assert.equal(summarizeStudy(report).suite, 'transfer');
  assert.throws(() => studySources('../transfer'), /Unknown suite/);
});

test('transfer revisions require their own earlier primary and both modes retain counterbalancing', () => {
  const options = { suite: 'transfer', seeds: limits.seeds.slice(0, 1) };
  const protocol = { modes: [{ id: 'one' }, { id: 'two' }] };
  const rows = studySchedule(protocol, options);
  assert.deepEqual(rows.slice(0, 4).map(r => r.mode), ['one', 'two', 'two', 'one']);
  const edit = rows.find(r => r.parent);
  assert.ok(edit);
  assert.ok(rows.slice(0, rows.indexOf(edit)).some(r => r.task === edit.parent && r.mode === edit.mode));
  assert.throws(() => studySchedule(protocol, { ...options, tasks: [edit.task] }), /parent/);
});
