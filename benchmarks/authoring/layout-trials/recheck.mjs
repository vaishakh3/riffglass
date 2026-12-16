// Development replay on two published sets. The host supplies complete
// responses to the original judge. There is no inference, timer or bill.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { draftLayout, draftModel } from 'riffglass';
import { Diagnostic } from '../../../src/diagnostic.mjs';
import { hash } from '../../../src/project.mjs';
import { prepare, score } from './judge.mjs';

const proof = new URL('../../../docs/release/agent-proof/layout/', import.meta.url);
const previous = JSON.parse(readFileSync(new URL('readers.json', proof)));
const [, , output] = process.argv;
assert(process.argv.length === 3 && output.endsWith('.json'), 'Supply a new JSON filename for the second gallery.');
const plans = [];

function draft(arm, brief) {
  try {
    const value = arm === 'compose' ? draftModel(brief).plan : draftLayout(brief);
    return { value };
  } catch (error) {
    if (!(error instanceof Diagnostic) || !['RG448', 'RG446'].includes(error.code)) throw error;
    return { value: { decline: true }, refusal: { code: error.code, message: error.message } };
  }
}

function size(value) {
  const numbers = item => item && typeof item === 'object'
    ? Object.values(item).reduce((sum, each) => sum + numbers(each), 0)
    : Number(typeof item === 'number');
  return { bytes: Buffer.byteLength(JSON.stringify(value)), numbers: numbers(value) };
}

async function replay(set, name) {
  const bytes = readFileSync(new URL(name, proof));
  const book = await prepare(bytes, previous[set].requests);
  assert.equal(book.references.size, 6);
  for (const ref of book.references.values()) assert.equal(ref.result.status, 'pass');

  const rows = [];
  for (const { id, brief, expected } of JSON.parse(bytes)) {
    const row = { id, kind: expected ? 'build' : 'refuse',
      previous: previous[set].rows.find(r => r.id === id).after.status };
    const passed = [];
    for (const arm of ['compose', 'layout']) {
      const index = book.schedule.findIndex(r => r.id === id && r.arm === arm);
      assert(index >= 0);
      const { value, refusal } = draft(arm, brief);
      const { completed, schemaValid, decision, status, failure, source, bounds, pairs, repaint, glb } =
        await score(book, index, { text: JSON.stringify(value), calls: 1, stop: 'eogToken',
          input: 0, output: 0, promptTokens: 0, contextMs: 0, inferenceMs: 0 });
      assert(completed && schemaValid, id + ' ' + arm);
      row[arm] = { status, refusal, failure, ...(decision === 'model' && size(value)) };
      if (expected && status === 'pass') {
        passed.push({ source, pieces: Object.keys(bounds).length, pairs, repaint, glb });
      }
      if (set === 'independent' && arm === 'compose' && decision === 'model') plans.push({ id, plan: value });
    }
    // Keep one copy of the measurements only after testing both interfaces.
    if (passed.length === 2) {
      assert.deepEqual(passed[0], passed[1], id);
      row.matched = passed[0];
    }
    rows.push(row);
  }
  return { requests: hash(bytes), rows };
}

const first = await replay('development', 'requests.json');
const second = await replay('independent', 'reader-requests.json');
writeFileSync(output, JSON.stringify(plans) + '\n', { flag: 'wx' });
console.log(JSON.stringify({
  schema: 'riffglass.assemblyReplay/1', node: process.version, first, second,
}, null, 2));
