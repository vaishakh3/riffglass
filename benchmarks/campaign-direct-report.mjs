// Compact four frozen campaign runs without loading any SDK or executing
// recorded output. Tables expand from the same explicit per-turn states.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verify } from './campaign-direct.mjs';
import { hash, json } from '../src/project.mjs';

const [destination, lookup, reference, small, large] = process.argv.slice(2);
if (!large || process.argv.length !== 7) throw new Error('Use OUT.json LOOKUP REFERENCE 1.5B 7B.');
const keys = ['lookup', 'reference', '1.5B', '7B'];
const models = ['Qwen2.5-Coder-1.5B-Instruct', 'Qwen2.5-Coder-7B-Instruct'];
const states = [];
function stateIndex(value) {
  const encoded = JSON.stringify(value);
  const found = states.findIndex(state => JSON.stringify(state) === encoded);
  if (found !== -1) return found;
  states.push(value);
  return states.length - 1;
}

let common;
const runs = [lookup, reference, small, large].map((folder, index) => {
  const summary = verify(folder);
  const bytes = name => readFileSync(join(folder, name));
  const { mode, model, ...header } = JSON.parse(bytes('manifest.json'));
  const { initial, turns } = JSON.parse(bytes('results.json'));
  common ??= header;
  assert.deepEqual(header, common);
  const id = keys[index];
  assert.equal(mode, index < 2 ? id : 'model');
  if (index >= 2) {
    assert.equal(model.name, models[index - 2]);
    assert.equal(model.binding, '3.22.4');
  } else assert.equal(model, null);
  assert.equal(stateIndex(initial), 0);
  const decisions = turns.map(({ generation, diagnostic, elapsedMs, after, score, cumulative }) => {
    const { expected, proposal, outcome, success, preserved, exact, stateMatches, collateral } = score;
    return { after: stateIndex(after), expected, proposal, outcome, success, exact, preserved, stateMatches,
      ...(!preserved && { collateral }), diagnostic, elapsedMs, generation, cumulative };
  });
  const criterion = summary.knownSuccesses === 3 && summary.newCueSuccesses > 0 &&
    summary.wrongMutations === 0 && summary.unchangedOutsideRequest === 6;
  return { id, model, mode, summary, ...(index >= 2 && { exceededLookup: criterion }),
    manifestSha256: hash(bytes('manifest.json')), resultsSha256: hash(bytes('results.json')), decisions };
});
assert.equal(runs[0].summary.successfulRequests, 3);
assert.ok(runs[1].summary.sequencePassed);
const data = { format: 'riffglass.campaign-direct-comparison/1', header: common, states, runs };
writeFileSync(destination, json(data), { flag: 'wx' });
for (const { id, summary } of runs) console.log(id, summary.successfulRequests + '/' + summary.requests, 'requests');
