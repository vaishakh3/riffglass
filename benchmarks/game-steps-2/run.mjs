import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { flags, games, harness, sha } from './plan.mjs';
import { summarize } from './summary.mjs';

const [archives, directory] = process.argv.slice(2);
assert.ok(archives && directory && process.argv.length === 4, 'Use run.mjs ARCHIVES NEW_DIRECTORY');
assert.ok(process.threadCpuUsage, 'Use Node 24.6 or newer');
mkdirSync(directory);
const script = join(import.meta.dirname, '../game-steps.mjs'), digest = harness();
for (const game of Object.keys(games)) {
  console.log(game, new Date().toISOString());
  assert.equal(harness(), digest, 'Harness changed');
  const child = spawnSync(process.execPath, [...flags, script, '--study', archives, '--game', game],
    { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  const { status, signal, stdout, stderr, error } = child;
  if (stderr || error || status !== 0 || signal) {
    const log = JSON.stringify({ status, signal, error: error?.message, stdout, stderr });
    writeFileSync(join(directory, game + '.error'), log, { flag: 'wx' });
    console.error(game, 'failed, see the local .error file');
    process.exitCode = 1;
    continue;
  }
  const run = JSON.parse(stdout);
  run.harness = digest;
  const data = JSON.stringify({ sha256: sha(JSON.stringify(run)), run });
  writeFileSync(join(directory, game + '.json.gz'), gzipSync(data, { level: 9 }), { flag: 'wx' });
}
if (!process.exitCode) {
  const report = summarize(directory);
  writeFileSync(join(directory, 'summary.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log('All six games verified', new Date().toISOString());
}
