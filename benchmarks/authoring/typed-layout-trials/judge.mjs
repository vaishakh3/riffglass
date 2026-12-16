import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { readSuite } from '../layout-trials/cases.mjs';
import { prepare as preflight, score as judge } from '../layout-trials/judge.mjs';
import { schedule } from '../typed-layout.mjs';
import { summarize } from './summary.mjs';

const fingerprint = text => ({ bytes: Buffer.byteLength(text), sha256: hash(text) });

export async function prepare(bytes, digest) {
  const layout = await preflight(bytes, digest);
  const slots = schedule(readSuite(bytes, digest));
  const rows = slots.map(({ input, ...slot }) => {
    const layoutIndex = layout.schedule.findIndex(r => r.id === slot.id && r.arm === 'layout');
    assert.equal(layout.schedule[layoutIndex].kind, slot.kind);
    return { ...slot, layoutIndex, seed: input.seed, prompt: fingerprint(input.prompt), grammar: fingerprint(input.grammar) };
  });
  return { requestsSha256: digest, references: layout.references, inputs: slots.map(s => s.input),
    schedule: rows, layout, score, summarize };
}

// Both arms are judged by the same layout entry. The generic JSON arm must
// never be scored as a numeric composeModel submission.
export function score(book, index, answer) {
  return judge(book.layout, book.schedule[index].layoutIndex, answer);
}
