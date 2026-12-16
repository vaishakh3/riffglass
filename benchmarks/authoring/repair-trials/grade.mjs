// Only offline scoring may combine keys and sealed journals. The SDK check
// for a candidate is recorded independently of the geometry verdict.
import assert from 'node:assert/strict';
import { evaluate } from './cases.mjs';
import { complete, finding, inspect, sha } from './feedback.mjs';

const fields = ['shape', 'color', 'proportion', 'on', 'side', 'count', 'axis'];
const value = (p, key) => key === 'count' ? p.count ?? 1 : p[key] ?? null;

// Exact intent, including proportion words that can produce identical
// geometry after fitting. Group order and explicit single counts are free.
export function differences(expected, submitted) {
  const errors = [];
  if (expected.height !== submitted.height) errors.push('height');
  const ids = new Set(expected.parts.map(p => p.id));
  const groups = new Map();
  for (const part of submitted.parts) {
    if (groups.has(part.id)) errors.push(part.id + '.duplicate');
    if (!ids.has(part.id)) errors.push(part.id + '.extra');
    groups.set(part.id, part);
  }
  for (const p of expected.parts) {
    const q = groups.get(p.id);
    if (!q) errors.push(p.id + '.missing');
    else for (const field of fields) if (value(p, field) !== value(q, field)) errors.push(p.id + '.' + field);
  }
  return [...new Set(errors)].sort();
}

function changes(before, after) {
  if (!before || !after) return null;
  const missing = (errors, key) => errors.includes(key.split('.')[0] + '.missing');
  return {
    fixed: before.filter(key => !after.includes(key) && !missing(after, key)),
    introduced: after.filter(key => !before.includes(key) && !missing(before, key)),
    retained: before.filter(key => after.includes(key)),
  };
}

async function grade(item, proof, row) {
  const result = await evaluate(item, proof.reference, row.answer);
  const attempt = inspect(row.answer);
  assert.equal(result.completed, complete(row.answer));
  const errors = attempt.value ? differences(proof.layout, attempt.value) : null;
  const status = result.status === 'pass' && errors?.length ? 'intent' : result.status;
  const accepted = Boolean(attempt.report && attempt.report.status !== 'invalid');
  return { status, errors, acceptedWrong: accepted && status !== 'pass',
    clearWrong: attempt.report?.status === 'clear' && status !== 'pass',
    feedback: finding(attempt), preflight: attempt.report ?? null, submission: attempt.state,
    answerSha256: sha(row.answer.text), verification: result };
}

const passed = row => row.status === 'pass';
const tally = names => Object.fromEntries([...new Set(names)].sort().map(name => [name, names.filter(x => x === name).length]));
const metered = a => complete(a) && [a.input, a.output, a.promptTokens, a.runtime?.usedInputTokens, a.runtime?.usedOutputTokens]
  .every(n => Number.isSafeInteger(n) && n > 0);

export function spend(rows) {
  const sum = get => rows.reduce((total, row) => total + (get(row.answer) ?? 0), 0);
  return { scheduled: rows.length, completed: rows.filter(r => complete(r.answer)).length,
    metered: rows.filter(r => metered(r.answer)).length, observedCalls: sum(a => a.calls),
    unknownCalls: rows.filter(r => r.answer.calls == null).length, observedInput: sum(a => a.input),
    observedOutput: sum(a => a.output), rawInput: sum(a => a.runtime?.usedInputTokens),
    rawOutput: sum(a => a.runtime?.usedOutputTokens), observedWallMs: sum(a => a.wallMs),
    observedContextMs: sum(a => a.contextMs), observedInferenceMs: sum(a => a.inferenceMs),
    observedInferenceCpuMs: sum(a => a.inferenceCpuMs), unmeteredWallTurns: rows.filter(r => r.answer.wallMs == null).length,
    lowerBound: rows.some(r => !metered(r.answer) || r.answer.wallMs == null) };
}

function compare(cases) {
  const out = { scheduled: cases.length };
  const ids = fn => cases.filter(fn).map(c => c.id);
  for (const arm of ['draft', 'generic', 'feedback']) {
    const turns = cases.map(c => c[arm]);
    out[arm] = { passed: turns.filter(passed).length, statuses: tally(turns.map(r => r.status)),
      completed: turns.filter(r => r.verification.completed).length,
      schemaValid: turns.filter(r => r.verification.schemaValid).length,
      compiled: turns.filter(r => r.verification.compiled).length,
      declines: ids(c => c[arm].submission === 'decline'), acceptedWrong: ids(c => c[arm].acceptedWrong),
      clearWrong: ids(c => c[arm].clearWrong), failingFields: tally(turns.flatMap(r => r.errors ?? []).map(f => f.split('.').at(-1))) };
    if (arm !== 'draft') Object.assign(out[arm], {
      recovered: ids(c => !passed(c.draft) && passed(c[arm])),
      lost: ids(c => passed(c.draft) && !passed(c[arm])),
      alteredCorrectFields: ids(c => c[arm].changes?.introduced.length),
    });
  }
  out.pairs = {
    both: ids(c => passed(c.generic) && passed(c.feedback)),
    genericOnly: ids(c => passed(c.generic) && !passed(c.feedback)),
    feedbackOnly: ids(c => !passed(c.generic) && passed(c.feedback)),
    neither: ids(c => !passed(c.generic) && !passed(c.feedback)),
  };
  out.net = out.pairs.feedbackOnly.length - out.pairs.genericOnly.length;
  out.targeted = ids(c => c.draft.feedback.flag && c.draft.feedback.flag !== 'clear' && !passed(c.draft));
  out.targetedGains = out.targeted.filter(id => out.pairs.feedbackOnly.includes(id));
  return out;
}

export function summarize(cases, costs, native) {
  assert.equal(cases.length, 12);
  const supported = compare(cases.filter(c => c.kind === 'supported'));
  const refusal = compare(cases.filter(c => c.kind === 'refusal'));
  assert.equal(supported.scheduled, 8);
  assert.equal(refusal.scheduled, 4);
  const ids = fn => cases.filter(fn).map(c => c.id);
  const inputMismatches = ids(c => !c.inputMatched);
  const identicalPrompts = ids(c => c.samePrompt);
  const unstable = ids(c => c.samePrompt && c.feedback.answerSha256 !== c.generic.answerSha256);
  const newAcceptedWrong = ids(c => c.feedback.acceptedWrong && !c.generic.acceptedWrong);
  const newClearWrong = ids(c => c.feedback.clearWrong && !c.generic.clearWrong);
  const improvement = costs.all.metered === 36 && !costs.all.lowerBound &&
    native?.checked === 36 && native.mismatches.length === 0 &&
    !inputMismatches.length && !unstable.length && !newAcceptedWrong.length && !newClearWrong.length &&
    supported.net > 0 && supported.targetedGains.length > 0 && !supported.pairs.genericOnly.length &&
    !supported.feedback.lost.length && refusal.feedback.passed === 4;
  return { improvement, supported, refusal, inputMismatches, identicalPrompts, unstable, newAcceptedWrong, newClearWrong };
}

export async function gradeAll(items, proofs, draft, repair, native) {
  assert.equal(draft.rows.length, 12);
  assert.equal(repair.rows.length, 24);
  const cases = [];
  for (const [i, item] of items.entries()) {
    const source = draft.rows[i], pair = repair.rows.slice(2 * i, 2 * i + 2);
    assert.ok(pair.every(r => r.id === source.id));
    const proof = proofs[i];
    const initial = await grade(item, proof, source);
    const result = { id: item.id, slot: source.id, kind: item.expected ? 'supported' : 'refusal', draft: initial };
    for (const row of pair) {
      const scored = await grade(item, proof, row);
      result[row.arm] = { ...scored, changes: changes(initial.errors, scored.errors) };
    }
    const [a, b] = pair.map(row => row.answer);
    result.inputMatched = metered(a) && metered(b) && a.promptTokens === b.promptTokens && a.input === b.input &&
      a.runtime.usedInputTokens === b.runtime.usedInputTokens && a.wrapper === b.wrapper;
    result.samePrompt = pair[0].evidence.input === pair[1].evidence.input;
    cases.push(result);
  }
  const all = [...draft.rows, ...repair.rows], generic = repair.rows.filter(r => r.arm === 'generic');
  const feedback = repair.rows.filter(r => r.arm === 'feedback');
  const costs = { all: spend(all), draft: spend(draft.rows), generic: spend(generic), feedback: spend(feedback),
    withDraft: { generic: spend([...draft.rows, ...generic]), feedback: spend([...draft.rows, ...feedback]) } };
  return { summary: summarize(cases, costs, native), costs, native, cases };
}
