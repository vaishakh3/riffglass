import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { partGrammar } from '../field-choice.mjs';
import { prepare as fieldBook, score as fieldScore } from '../field-trials/protocol.mjs';
import { json } from '../literal/records.mjs';
import { summarize } from './summary.mjs';

export const exposedSha256 = '8de34c433e00847bed6d1bbc2ff78a540aed0aa407c4ff77c9c6244f0b456daf';
const fingerprint = text => ({ bytes: Buffer.byteLength(text), sha256: hash(text) });

export async function prepare(bytes, digest) {
  assert.equal(digest, exposedSha256, 'Use the exact exposed field requests');
  return pair(await fieldBook(bytes, digest));
}

// Check every reference before a model can load. Expected choices stay out
// of both decoder inputs. Only the checksum enters the public schedule.
async function reference(field, fieldIndex, expected) {
  const part = expected && [expected.part, expected.field,
    expected.field === 'color' ? expected.value : expected.value + 'm'];
  const answer = { text: JSON.stringify(part), calls: 1, stop: 'eogToken',
    input: 0, output: 0, promptTokens: 0, inferenceMs: 0, contextMs: 0 };
  const { status, proposal, checked } = await fieldScore(field, fieldIndex, answer);
  assert.equal(status, 'pass', 'Reference failed the field scorer at slot ' + fieldIndex);
  assert.equal(proposal.status, expected ? 'proposed' : 'declined');
  return hash(json({ proposal, checked }));
}

// Tests pass a synthetic field book here. The CLI only calls prepare.
export async function pair(field) {
  const inputs = [], schedule = [], references = new Map(), counts = new Map();
  for (const project of Object.values(field.projects)) {
    const sheet = project.sheets.part;
    references.set(project.target, { source: project.sha256, sheet: hash(json(sheet)),
      glbs: project.glbs, shapeGrammar: partGrammar(sheet) });
  }
  for (const [fieldIndex, slot] of field.schedule.entries()) {
    if (slot.arm !== 'part') continue;
    const { id, target, kind } = slot, base = field.inputs[fieldIndex];
    const item = field.cases[schedule.length / 2];
    assert.ok(item.id === id && item.target === target && hash(base.prompt) === slot.prompt);
    const control = await reference(field, fieldIndex, item.expected);
    const key = target + '/' + kind, n = counts.get(key) ?? 0;
    counts.set(key, n + 1);
    for (const arm of n % 2 ? ['shape', 'json'] : ['json', 'shape']) {
      const grammar = arm === 'json' ? base.grammar : references.get(target).shapeGrammar;
      inputs.push({ ...base, grammar });
      schedule.push({ id, target, kind, arm, fieldIndex, control, seed: base.seed,
        prompt: fingerprint(base.prompt), grammar: fingerprint(grammar) });
    }
  }
  assert.equal(schedule.length, 32);
  return { requestsSha256: field.sha256, field, inputs, schedule, references, score, summarize };
}

// Both slots dispatch to exactly the same partSheet entry in the fixed judge.
export function score(book, index, answer) {
  return fieldScore(book.field, book.schedule[index].fieldIndex, answer);
}
