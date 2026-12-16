import { arms } from './protocol.mjs';
import { targets } from './assets.mjs';

export function totals(rows, scheduled) {
  const statuses = {};
  for (const { score } of rows) statuses[score.status] = (statuses[score.status] ?? 0) + 1;
  const count = f => rows.filter(r => f(r.score)).length;
  const sum = key => rows.reduce((n, r) => n + (r.answer[key] ?? 0), 0);
  return { scheduled, recorded: rows.length, completed: count(s => s.completed), validTuplesOrNull: count(s => s.valid),
    matchingFields: count(s => s.fieldMatch), explicitDeclines: count(s => s.decision === 'decline'),
    acceptedWrong: count(s => s.proposal?.status === 'proposed' && s.status !== 'pass'),
    passed: statuses.pass ?? 0, statuses, observedCalls: sum('calls'), unknownCalls: rows.filter(r => r.answer.calls === null).length,
    observedInput: sum('input'), observedOutput: sum('output'), observedInferenceMs: sum('inferenceMs'),
    lowerBound: rows.length < scheduled || rows.some(r => r.answer.incomplete) };
}

export function contrast(ids, rows, left, right) {
  const groups = { both: [], gain: [], loss: [], neither: [], pending: [] };
  for (const id of ids) {
    const passed = arm => rows.find(r => r.id === id && r.arm === arm)?.score.status;
    const a = passed(left), b = passed(right);
    if (!a || !b) groups.pending.push(id);
    else groups[a === 'pass' ? (b === 'pass' ? 'both' : 'loss') : (b === 'pass' ? 'gain' : 'neither')].push(id);
  }
  return { ...groups, net: groups.pending.length ? null : groups.gain.length - groups.loss.length };
}

function track(schedule, rows, kind) {
  const ids = new Set(schedule.filter(r => r.kind === kind).map(r => r.id));
  const split = target => Object.fromEntries(arms.map(arm => {
    const has = r => r.arm === arm && r.kind === kind && (!target || target === r.target);
    return [arm, totals(rows.filter(has), schedule.filter(has).length)];
  }));
  return { ...split(), byTarget: Object.fromEntries(targets.map(t => [t, split(t)])),
    annotatedVsTyped: contrast(ids, rows, 'typed', 'annotated'),
    partVsTyped: contrast(ids, rows, 'typed', 'part'),
    partVsAnnotated: contrast(ids, rows, 'annotated', 'part') };
}

export function summarize(schedule, rows) {
  const edits = track(schedule, rows, 'edit'), refusals = track(schedule, rows, 'refusal');
  const all = totals(rows, schedule.length);
  const improvement = all.completed === all.scheduled && refusals.part.passed === refusals.part.scheduled &&
    [edits.partVsTyped, edits.partVsAnnotated].every(c => c.net > 0 && !c.loss.length);
  return { all, edits, refusals, improvement };
}
