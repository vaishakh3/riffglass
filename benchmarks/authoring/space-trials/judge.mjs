import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { partGrammar } from '../field-choice.mjs';
import { cards, rules, scoreField, seed, system } from '../field-trials/protocol.mjs';
import { json } from '../literal/records.mjs';
import { collect, read } from './cases.mjs';
import { summarize } from './summary.mjs';

export const directions = [rules, cards.part,
  'Use the current model to identify the part. Only sheet rows are editable.',
  'The locks list names exports that must not change.'].join(' ');
export const arms = ['source', 'spatial'];
const stamp = value => ({ bytes: Buffer.byteLength(value), sha256: hash(value) });

// Only the evidence changes. The model sees no control map, expected
// answer, witness, ID, case kind, score or privately inferred constraint.
function input(project, arm, request, locks, grammar) {
  const { sheetRevision, ...sheet } = project.sheets.part;
  const model = arm === 'source' ? 'main.rg\n' + project.source : 'Parts\n' + JSON.stringify(project.spatial);
  const fields = JSON.stringify({ ...sheet, exports: project.files, locks });
  const prompt = [directions, model, 'Sheet\n' + fields, 'Request\n' + request].join('\n\n');
  return { system, prompt, grammar, seed };
}

const response = e => ({
  calls: 1, stop: 'eogToken', input: 0, promptTokens: 0, output: 0, contextMs: 0, inferenceMs: 0,
  text: JSON.stringify(e && [e.part, e.field, e.field === 'color' ? e.value : e.value + 'm']),
});

async function judge(project, item, answer) {
  const result = await scoreField(project, 'part', item.expected, answer, item.preserveTargets);
  if (item.preserveTargets.length && result.proposal?.status === 'declined' && result.decision === 'attempt') {
    result.blockedByLock = result.proposal.reason ===
      'An export marked for preservation is unknown or depends on this control.';
  }
  return result;
}

async function reference(project, item) {
  const { expected, preserveTargets } = item;
  const proof = await judge(project, item, response(expected));
  assert.equal(proof.status, 'pass', 'Reference failed at ' + item.id);
  const witnesses = [];
  for (const edit of item.witness ?? []) {
    // Each sub-change must pass the ordinary geometry and export tests in
    // isolation. Then try its competing, real single-selection constraints.
    const answer = response(edit);
    const one = await scoreField(project, 'part', edit, answer);
    assert.equal(one.status, 'pass', 'Witness failed at ' + item.id);
    const attempt = await judge(project, item, answer);
    assert.equal(attempt.status, 'attempted');
    assert.equal(attempt.proposal.status, preserveTargets.length ? 'declined' : 'proposed');
    if (preserveTargets.length) assert.equal(attempt.blockedByLock, true);
    witnesses.push({ one, attempt });
  }
  return hash(json({ proof, witnesses }));
}

export async function prepare(bytes, digest) {
  const { projects, cases } = await collect(read(bytes, digest, 65536));
  const references = new Map(), inputs = [], schedule = [], counts = new Map();
  for (const [target, p] of projects) {
    references.set(target, { source: p.sha256, sheet: hash(json(p.sheets.part)), glbs: p.glbs,
      spatial: hash(json(p.spatial)), exports: p.files, front: p.front, shapeGrammar: partGrammar(p.sheets.part) });
  }
  for (const item of cases) {
    const { id, target, request, preserveTargets } = item;
    const project = projects.get(target), { shapeGrammar } = references.get(target);
    const control = await reference(project, item), kind = item.expected ? 'edit' : 'refusal';
    const group = target + '/' + kind, n = counts.get(group) ?? 0;
    counts.set(group, n + 1);
    for (const arm of n % 2 ? arms.toReversed() : arms) {
      const message = input(project, arm, request, preserveTargets, shapeGrammar);
      inputs.push(message);
      schedule.push({ id, kind, target, arm, control, seed, locks: preserveTargets,
        prompt: stamp(message.prompt), grammar: stamp(shapeGrammar) });
    }
  }
  assert.equal(schedule.length, 24);
  return { requestsSha256: digest, inputs, schedule, cases, projects, references, score, summarize };
}

export function score(book, index, answer) {
  const item = book.cases[Math.floor(index / 2)];
  const slot = book.schedule[index];
  assert.equal(slot.id, item.id);
  assert.deepEqual(slot.locks, item.preserveTargets);
  return judge(book.projects.get(item.target), item, answer);
}
