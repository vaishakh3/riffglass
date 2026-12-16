// Compare two scored runs on one public key. Refusals, unselected
// positives and regressions stay visible even when the net score rises.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as equal } from 'node:util';
import { hash } from '../../../src/project.mjs';

const [old, revised] = process.argv.slice(2);
assert(old && revised && process.argv.length === 4, 'Use FIRST_REPORT REVISED_REPORT');
const key = readFileSync(new URL('transfer.json', import.meta.url));
const tasks = JSON.parse(key);
assert.equal(hash(key), '6b52e0732f38790b2e52d0e87595c252ff73d290e9d98d09524f644aed42d749');
const [a, b] = [old, revised].map(path => JSON.parse(readFileSync(path)));
assert.deepEqual(a.options, b.options);
for (const report of [a, b]) {
  assert.equal(report.sha256, hash(key));
  assert.deepEqual(report.rows.map(r => r.id), tasks.map(t => t.id));
}
const gained = [], lost = [], missed = [], wrong = [], failures = [];
let exact = 0, refused = 0;
for (const [i, { id, expect }] of tasks.entries()) {
  const before = a.rows[i], after = b.rows[i];
  if (before.errors.length || after.errors.length || !before.unchanged || !after.unchanged ||
      before.source !== after.source || before.reference !== after.reference ||
      before.referenceReason !== after.referenceReason) failures.push(id);
  if (after.selected && !equal(after.selected, expect)) wrong.push(id);
  if (!expect) {
    if (after.selected === null && after.declined && !after.move && !after.errors.length) refused++;
    continue;
  }
  const match = row => !row.errors.length && equal(row.selected, expect) && row.matches &&
    (row.reference === 'proposed' && !!row.move || row.reference === 'declined' && !!row.declined);
  const was = match(before), now = match(after);
  if (was && !now) lost.push(id);
  if (!was && now) gained.push(id);
  if (!now) missed.push(id);
  else exact++;
}
const pass = exact >= 18 && refused === 15 && !lost.length && !wrong.length && !failures.length;
console.log(JSON.stringify({ exact, refused, gained, lost, missed, wrong, failures, pass }, null, 2));
if (!pass) process.exitCode = 1;
