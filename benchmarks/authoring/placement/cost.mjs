// node benchmarks/authoring/placement/cost.mjs RUN_DIRECTORY TOKENIZER_DIRECTORY
// Compare exact strings retained by run.mjs. Keep host revisions, replies
// and media separate. A compact input is not a model-success measurement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { hash } from '../../../src/project.mjs';

const [, , folder, home] = process.argv;
assert(folder && home && process.argv.length === 4, 'Supply the run folder and the js-tiktoken installation folder.');
const require = createRequire(resolve(home, 'package.json'));
assert.equal(JSON.parse(readFileSync(join(home, 'node_modules/js-tiktoken/package.json'))).version, '1.0.21');
const tokenizer = require('js-tiktoken').getEncoding('o200k_base');
const read = path => JSON.parse(readFileSync(join(folder, path)));
const report = read('report.json');
assert.equal(report.key.sha256, hash(readFileSync(new URL('cases.json', import.meta.url))));
const raw = read('private/strings.json');
assert.deepEqual(raw.map(row => row.id), report.cases.map(row => row.id));
const measure = (text, reference) => {
  const bytes = Buffer.byteLength(text);
  assert.deepEqual({ bytes, sha256: hash(text) }, reference);
  return { bytes, tokens: tokenizer.encode(text, [], []).length };
};
const rows = raw.map(({ id, ...strings }, i) => {
  const { inputs, reply, expect } = report.cases[i];
  assert.deepEqual(Object.keys(strings), Object.keys(inputs));
  const sizes = Object.fromEntries(Object.entries(strings).map(([k, v]) => [k, measure(v, inputs[k])]));
  const review = readFileSync(join(folder, 'private', id, 'review.json'), 'utf8');
  return { id, expected: expect.status, ...sizes, reply: measure(review, reply) };
});
function totals(expected) {
  const subset = rows.filter(row => row.expected === expected);
  const sizes = {};
  for (const { id, expected, ...entries } of subset) {
    for (const [key, { bytes, tokens }] of Object.entries(entries)) {
      sizes[key] ??= { n: 0, bytes: 0, tokens: 0 };
      sizes[key].n++;
      sizes[key].bytes += bytes;
      sizes[key].tokens += tokens;
    }
  }
  return sizes;
}
console.log(JSON.stringify({ key: report.key, tokenizer: 'js-tiktoken@1.0.21/o200k_base',
  accepted: totals('accepted'), refused: totals('refused'), rows }, null, 2));
