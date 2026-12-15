// With no arguments, validate the archive without opening an SDK.
// With a report name, run the frozen scorer once per group in isolation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';

const [version, checkout = '.'] = process.argv.slice(2);
const versions = ['baseline', 'precheck', 'recheck'];
if ((version && !versions.includes(version)) || process.argv.length > 4) {
  throw new Error('Use node check.mjs [baseline|precheck|recheck [checkout]]');
}
const root = import.meta.dirname;
const shared = ['run.mjs', 'project/main.rg', 'project/riffglass.json', 'project/riffglass.lock.json'];
const hash = data => createHash('sha256').update(data).digest('hex');
const read = name => readFileSync(join(root, name));
const groups = ['.', 'pairs', 'signs'];

function verify(manifest, files) {
  const checked = [];
  for (const line of manifest.toString().trimEnd().split('\n')) {
    const [digest, name] = line.split('  ');
    assert.ok(files.has(name), 'Unexpected file ' + name);
    assert.equal(hash(files.get(name)), digest, name);
    checked.push(name);
  }
  assert.deepEqual(checked.sort(), [...files.keys()].sort());
}

function replay(files, expected) {
  assert.equal(process.version, JSON.parse(expected).node, 'Use the recorded Node.js version for byte comparison');
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-market-'));
  try {
    mkdirSync(join(dir, 'project'));
    for (const [name, bytes] of files) writeFileSync(join(dir, name), bytes);
    const actual = execFileSync(process.execPath, [join(dir, 'run.mjs'), resolve(checkout)]);
    assert.equal(hash(actual), hash(expected), version + ' report differs');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const archive = new Map();
for (const group of groups) {
  for (const name of ['freeze.sha256', ...versions.map(v => v + '.json')]) {
    const path = posix.join(group, name);
    archive.set(path, read(path));
  }
}
verify(read('archive.sha256'), archive);
for (const group of groups) {
  const frozen = archive.get(posix.join(group, 'freeze.sha256'));
  const files = new Map(shared.map(name => [name, read(name)]));
  files.set('suite.json', read(join(group, 'suite.json')));
  if (group === '.') {
    const first = read('requests.sha256');
    const inputs = new Map(files);
    inputs.delete('run.mjs');
    verify(first, inputs);
    files.set('requests.sha256', first);
  }
  files.set('METHOD.md', read(join(group, 'METHOD.md')));
  verify(frozen, files);
  const { cases } = JSON.parse(files.get('suite.json'));
  const reports = versions.map(v => {
    const report = JSON.parse(archive.get(posix.join(group, v + '.json')));
    assert.equal(report.freeze, hash(frozen));
    assert.equal(report.suite, hash(files.get('suite.json')));
    assert.deepEqual(report.rows.map(({ result, outcome, issue, ...request }) => request), cases);
    return report;
  });
  const [baseline, precheck, recheck] = reports;
  assert.deepEqual({ ...baseline, sdk: precheck.sdk }, precheck);
  assert.equal(baseline.sdk['control-direction'], precheck.sdk['control-direction']);
  assert.deepEqual({ ...precheck.sdk, 'control-direction': recheck.sdk['control-direction'] }, recheck.sdk);
  if (version) {
    files.set('freeze.sha256', frozen);
    replay(files, archive.get(posix.join(group, version + '.json')));
  }
  console.log(group === '.' ? 'original' : group, cases.length, version ? version + ' matched' : 'archive verified');
  for (const report of [baseline, recheck]) {
    const { proposed: edits, declined: refusals } = report.stats.byExpectation;
    console.log(' ', report === baseline ? 'before' : 'after', edits.correct + '/' + edits.total,
      'edits,', refusals.correct + '/' + refusals.total, 'refusals');
  }
}
