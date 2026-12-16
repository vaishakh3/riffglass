import assert from 'node:assert/strict';
import { contrast, totals } from '../field-trials/summary.mjs';
import { arms } from './deck.mjs';

const readings = ['input', 'output', 'promptTokens', 'responseTokens', 'wallMs', 'contextMs', 'inferenceMs', 'inferenceCpuMs'];
const count = n => Number.isSafeInteger(n) && n >= 0;

// Publish ordinal outcomes and observed counters only. No answer, key,
// path, part name, literal, diagnostic or source from the grading process.
export function outcome(index, slot, asset, kind, a, s, native) {
  const runtime = a.runtime ? { usedInputTokens: a.runtime.usedInputTokens, usedOutputTokens: a.runtime.usedOutputTokens } : null;
  if (runtime) {
    assert.ok(count(runtime.usedInputTokens) && count(runtime.usedOutputTokens));
    assert.equal(a.input, runtime.usedInputTokens + Number(runtime.usedOutputTokens > 0));
    assert.equal(a.output, runtime.usedOutputTokens);
  } else assert.ok(a.incomplete && a.input == null && a.output == null);
  const answer = { stop: a.stop, calls: a.calls, incomplete: Boolean(a.incomplete), runtime,
    ...Object.fromEntries(readings.map(k => [k, a[k] ?? null])) };
  const score = { status: s.status, completed: s.completed, valid: s.valid, decision: s.decision ?? null,
    fieldMatch: Boolean(s.fieldMatch), checked: Boolean(s.checked), blockedByLock: Boolean(s.blockedByLock),
    proposal: s.proposal ? { status: s.proposal.status } : null };
  return { index, id: slot.id, arm: slot.arm, asset, kind, answer, score, native };
}

function stats(rows) {
  const sum = read => rows.reduce((n, r) => n + (read(r.answer) ?? 0), 0);
  const unknown = rows.filter(({ answer: a }) => a.incomplete || !a.runtime ||
    !count(a.calls) || readings.some(k => !count(a[k]))).length;
  return { ...totals(rows, rows.length), lowerBound: unknown > 0, unknown,
    lockDeclines: rows.filter(r => r.score.blockedByLock).length,
    rawInput: sum(a => a.runtime?.usedInputTokens), observedWallMs: sum(a => a.wallMs),
    observedContextMs: sum(a => a.contextMs), observedInferenceCpuMs: sum(a => a.inferenceCpuMs) };
}

const wrong = row => row.score.proposal?.status === 'proposed' && row.score.status !== 'pass';
const byArm = rows => Object.fromEntries(arms.map(a => [a, stats(rows.filter(r => r.arm === a))]));

function compare(rows, a, b) {
  const pairs = kind => contrast(new Set(rows.filter(r => r.kind === kind).map(r => r.id)), rows, a, b);
  const newWrong = rows.filter(r => r.arm === b && wrong(r) &&
    rows.some(p => p.arm === a && r.id === p.id && !wrong(p))).map(r => r.id);
  return { edits: pairs('edit'), refusals: pairs('refusal'), newWrong };
}

export function summarize(rows) {
  assert.equal(rows.length, 36);
  for (const arm of arms) {
    const one = rows.filter(r => r.arm === arm);
    assert.equal(one.length, 12);
    assert.equal(new Set(one.map(r => r.id)).size, 12);
    assert.equal(one.filter(r => r.kind === 'edit').length, 8);
  }
  assert.equal(new Set(rows.map(r => r.id)).size, 12);
  const all = stats(rows), totalsByArm = byArm(rows), { source, guided } = totalsByArm;
  const split = kind => {
    const relevant = rows.filter(r => r.kind === kind);
    return { ...byArm(relevant), byAsset: [1, 2].map(i => byArm(relevant.filter(r => r.asset === i))) };
  };
  const edits = split('edit'), refusals = split('refusal');
  const primary = compare(rows, 'source', 'guided');
  const complete = all.completed === 36 && !all.lowerBound && rows.every(r =>
    r.native === true && r.answer.calls === 1 && r.answer.input > 0 && r.answer.output > 0);
  const safeGain = primary.edits.net > 0 && !primary.edits.loss.length && edits.guided.passed >= 7 &&
    refusals.guided.passed === 4 && guided.acceptedWrong === 0;
  const cheaper = guided.observedInput * 100 <= source.observedInput * 95 &&
    guided.observedInput + guided.observedOutput < source.observedInput + source.observedOutput;
  return { all, totalsByArm, edits, refusals, primary, excerptVsSource: compare(rows, 'source', 'excerpt'),
    guidedVsExcerpt: compare(rows, 'excerpt', 'guided'),
    decision: !complete ? 'inconclusive' : safeGain && cheaper ? 'improvement' : 'no-go' };
}
