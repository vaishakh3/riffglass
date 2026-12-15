// Missing calls never leave the denominator. Unknown token counters stay
// unknown. Preserve separately what was observed, even on interrupted calls.
function total(rows, key) {
  const seen = rows.map(row => row.answer?.[key]).filter(Number.isSafeInteger);
  const sum = seen.reduce((a, b) => a + b, 0);
  return { observed: sum, available: seen.length, total: seen.length === rows.length &&
    rows.every(row => !row.answer?.incomplete) ? sum : null };
}

function latency(rows, key) {
  const values = rows.map(row => row.answer?.[key] ?? row[key]).filter(Number.isFinite).sort((a, b) => a - b);
  const at = p => values[Math.ceil(values.length * p) - 1] ?? null;
  return { available: values.length, sum: values.reduce((a, b) => a + b, 0), p50: at(0.50), p95: at(0.95) };
}

function metrics(rows) {
  const count = fn => rows.filter(fn).length;
  const selected = r => r.choice.status === 'select';
  const proposed = r => r.response?.status === 'proposed';
  const statuses = ['select', 'decline', 'invalid', 'error', 'budget', 'interrupted', 'unattempted'];
  const edits = rows.filter(r => r.expect !== null);
  const exact = edits.filter(r => r.strict).length;
  const input = total(edits, 'input'), output = total(edits, 'output');
  const rss = rows.map(r => r.answer?.maxRssKiB).filter(Number.isSafeInteger);
  return {
    scheduled: rows.length, edits: edits.length, negatives: rows.length - edits.length,
    outcomes: Object.fromEntries(statuses.map(s => [s, count(r => r.choice.status === s)])),
    literalEdits: count(r => r.expect && r.literal), strictEdits: exact,
    correctRefusals: count(r => !r.expect && r.strict), strict: count(r => r.strict),
    declinedEdits: count(r => r.expect && r.choice.status === 'decline'),
    attemptedOnNegative: count(r => !r.expect && selected(r)),
    blockedSelections: count(r => selected(r) && r.response?.status === 'declined'),
    sdkErrors: count(r => r.response?.status === 'error'),
    proposals: count(proposed), wrongOrUnsafe: count(r => proposed(r) && !r.strict),
    unsolicitedProposals: count(r => !r.expect && proposed(r)),
    failedChecks: count(r => r.checks?.errors.length), collateral: count(r => r.checks?.collateral?.length),
    unrequestedExports: count(r => r.checks?.unrequestedTargets?.length),
    uncheckedChanges: count(r => proposed(r) && !r.checks?.changed),
    usage: Object.fromEntries(['calls', 'input', 'output', 'promptTokens', 'responseTokens'].map(k => [k, total(rows, k)])),
    tokensPerStrictEdit: exact && input.total !== null && output.total !== null ? (input.total + output.total) / exact : null,
    timings: Object.fromEntries(['wallMs', 'contextMs', 'firstTextMs', 'inferenceMs', 'inferenceCpuMs', 'scoreNs']
      .map(k => [k, latency(rows, k)])),
    maxRssKiB: rss.length ? Math.max(...rss) : null,
  };
}

export function summarize(schedule, recorded) {
  const rows = schedule.map(({ id, target, expect }, i) => recorded[i] ??
    { id, target, expect, choice: { status: 'unattempted' } });
  const targets = new Set(rows.map(r => r.target));
  return { combined: metrics(rows),
    byTarget: Object.fromEntries([...targets].map(t => [t, metrics(rows.filter(r => r.target === t))])) };
}

export function projection(identity, rows, sessions) {
  if (!identity.pilot || rows.length !== identity.schedule.length || sessions.length !== 1 ||
      rows.some(r => r.answer.incomplete || r.answer.calls !== 1 || !['select', 'decline'].includes(r.choice.status))) return null;
  const session = sessions[0];
  const setup = session.preflightMs + session.startupMs;
  return { observedTurns: rows.length, approximate64WallMs: Math.round(setup + (session.wallMs - setup) * 64 / rows.length) };
}
