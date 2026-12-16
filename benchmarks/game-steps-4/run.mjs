import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { engines, filename, flags, harness, names, schedule, sha, verify } from './plan.mjs';
import { summarize } from './summary.mjs';

const [archives, directory, expected] = process.argv.slice(2);
const frozen = harness();
if (archives === '--freeze' && process.argv.length === 3) {
  console.log(frozen);
  process.exit(0);
}
assert.ok(archives && directory && expected && process.argv.length === 5, 'Use run.mjs ARCHIVES NEW_DIRECTORY FROZEN_SHA256');
assert.equal(expected, frozen, 'Supply the externally recorded hash');
assert.ok(!process.env.NODE_OPTIONS && process.threadCpuUsage && process.execArgv.length === 0);
assert.match(readFileSync('/proc/self/status', 'utf8'), /^Cpus_allowed_list:\s*\d+$/m, 'Use taskset on one Linux CPU');
const output = join(realpathSync(dirname(directory)), basename(directory));
for (const key of Object.keys(engines)) {
  const archive = realpathSync(join(archives, names[key]));
  assert.ok(output !== archive && !output.startsWith(archive + sep));
  verify(archive, key);
}
mkdirSync(output);
const file = join(import.meta.dirname, 'loop.mjs');
for (const job of schedule()) {
  assert.equal(harness(), frozen, 'Changed harness');
  console.log(new Date().toISOString(), job.index, job.pass, job.id, job.key);
  const child = spawnSync(process.execPath, [...flags, file, archives, String(job.index), frozen],
    { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  const { status, signal, stdout, stderr, error } = child;
  let record;
  try {
    assert.ok(!error && !stderr && status === 0 && !signal, 'Check child status');
    record = JSON.parse(stdout);
    assert.deepEqual(record.job, job);
    assert.equal(record.harness, frozen);
    assert.equal(record.pid, child.pid);
  } catch (failure) {
    const log = { job, status, signal, stderr, stdout, error: error?.message, failure: failure.message };
    writeFileSync(join(output, filename(job) + '.error'), JSON.stringify(log), { flag: 'wx' });
    console.error('Retained failed child', job.index);
    process.exitCode = 1;
    continue;
  }
  const wire = JSON.stringify({ sha256: sha(JSON.stringify(record)), record });
  writeFileSync(join(output, filename(job)), gzipSync(wire, { level: 9 }), { flag: 'wx' });
}
assert.equal(harness(), frozen);
if (!process.exitCode) {
  const result = summarize(output);
  writeFileSync(join(output, 'summary.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(new Date().toISOString(), result.decision.status);
}
