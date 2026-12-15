// Keep both classes separate. A decline cannot offset losing a build.
function totals(rows, scheduled) {
  const statuses = {};
  for (const { score } of rows) statuses[score.status] = (statuses[score.status] ?? 0) + 1;
  const count = f => rows.filter(r => f(r.score)).length;
  const sum = k => rows.reduce((n, r) => n + (r.answer[k] ?? 0), 0);
  return { scheduled, recorded: rows.length, completed: count(s => s.completed),
    schemaValid: count(s => s.schemaValid), models: count(s => s.decision === 'model'),
    declines: count(s => s.decision === 'decline'), compiled: count(s => s.compiled),
    passed: statuses.pass ?? 0, statuses,
    observedCalls: sum('calls'), unknownCalls: rows.filter(r => r.answer.calls === null).length,
    observedInput: sum('input'), observedOutput: sum('output'), observedInferenceMs: sum('inferenceMs'),
    lowerBound: rows.length < scheduled || rows.some(r => r.answer.incomplete) };
}

function paired(schedule, rows, kind) {
  const cases = new Set(schedule.filter(r => r.kind === kind).map(r => r.id));
  const pairs = { both: [], composeOnly: [], layoutOnly: [], neither: [], pending: [] };
  for (const id of cases) {
    const pair = rows.filter(r => r.id === id);
    if (pair.length !== 2) pairs.pending.push(id);
    else {
      const passed = pair.filter(r => r.score.status === 'pass');
      pairs[passed.length === 2 ? 'both' : passed.length ? passed[0].arm + 'Only' : 'neither'].push(id);
    }
  }
  const arm = name => totals(rows.filter(r => r.kind === kind && r.arm === name), cases.size);
  return { compose: arm('compose'), layout: arm('layout'), pairs,
    netLayout: pairs.pending.length ? null : pairs.layoutOnly.length - pairs.composeOnly.length };
}

export function summarize(schedule, rows) {
  const all = totals(rows, schedule.length);
  const supported = paired(schedule, rows, 'supported'), refusal = paired(schedule, rows, 'refusal');
  const improvement = all.completed === all.scheduled && supported.netLayout > 0 &&
    !supported.pairs.composeOnly.length && refusal.layout.passed === refusal.layout.scheduled;
  return { all, supported, refusal, improvement };
}
