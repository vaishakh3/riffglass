// The third-party notice file matches the lockfile, and every package Riffglass installs is under an accepted license.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { accepted, inventory, notices } from '../scripts/notices.mjs';

test('third-party notices are current and every license is accepted', () => {
  const packages = inventory();
  assert.ok(packages.length > 10);
  assert.deepEqual(packages.filter(entry => !accepted.has(entry.license)), []);
  assert.equal(readFileSync(new URL('../THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8'), notices(),
    'THIRD_PARTY_NOTICES.md is out of date. Run node scripts/notices.mjs.');
  const direct = Object.keys(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).dependencies);
  for (const name of direct) assert.ok(packages.some(entry => entry.name === name && !entry.optional), `${name} is listed`);
});
