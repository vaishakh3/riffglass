import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { flags, games, harness, inspect, names, sha, sources } from './plan.mjs';
import { summarize } from './summary.mjs';

const [archives, directory, expected] = process.argv.slice(2);
const digest = harness();
if (process.argv.length === 3 && archives === '--freeze') {
  console.log(digest);
  process.exit(0);
}
assert.ok(archives && directory && expected && process.argv.length === 5, 'Use run.mjs ARCHIVES NEW_DIRECTORY FROZEN_SHA256');
assert.equal(expected, digest, 'Supply the previously recorded harness hash');
assert.ok(process.threadCpuUsage, 'Use Node 24.6 or newer');
assert.ok(!process.env.NODE_OPTIONS, 'Clear NODE_OPTIONS before running the study');
const output = join(realpathSync(dirname(directory)), basename(directory));
for (const [key, name] of Object.entries(names)) {
  const root = realpathSync(join(archives, name));
  assert.ok(output !== root && !output.startsWith(root + sep), 'Output must be outside source trees');
  assert.deepEqual(inspect(root), sources[key], 'Incorrect archive for ' + name);
}
mkdirSync(directory);
const script = join(import.meta.dirname, 'loop.mjs');
for (const game of Object.keys(games)) {
  console.log(game, new Date().toISOString());
  assert.equal(harness(), digest, 'Harness changed');
  const child = spawnSync(process.execPath, [...flags, script, '--study', archives, '--game', game],
    { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  const { status, signal, stdout, stderr, error } = child;
  let run, parseError;
  try { run = JSON.parse(stdout); } catch (failure) { parseError = failure.message; }
  if (stderr || error || status !== 0 || signal || parseError || !run || run.game !== game) {
    const log = JSON.stringify({ status, signal, parseError, error: error?.message, stdout, stderr });
    writeFileSync(join(directory, game + '.error'), log, { flag: 'wx' });
    console.error(game, 'failed, see the local .error file');
    process.exitCode = 1;
    continue;
  }
  run.harness = digest;
  const data = JSON.stringify({ sha256: sha(JSON.stringify(run)), run });
  writeFileSync(join(directory, game + '.json.gz'), gzipSync(data, { level: 9 }), { flag: 'wx' });
}
assert.equal(harness(), digest, 'Harness changed');
if (!process.exitCode) {
  const report = summarize(directory);
  writeFileSync(join(directory, 'summary.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log('All six games verified', new Date().toISOString());
}
