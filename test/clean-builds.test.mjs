// Two builds of every template from fresh directories give the same bytes. The thirty-build run with films is
// scripts/clean-builds.mjs --films, published under docs/release/clean-builds.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('clean builds of every template are byte-identical', () => {
  const films = Boolean(process.env.RIFFGLASS_MEDIA_TEST);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/clean-builds.mjs', import.meta.url)), '--runs', '2', ...(films ? ['--films'] : [])], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /2 clean builds of 5 templates, \d+ files each: every file identical/);
});
