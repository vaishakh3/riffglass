import { summarize as compare } from '../layout-trials/summary.mjs';

// Preserve the original denominators, failure stages and improvement rule.
// Relabel the two comparison columns locally, never the recorded turns.
export function summarize(schedule, rows) {
  const comparison = compare(schedule, rows.map(r => ({ ...r, arm: r.arm === 'json' ? 'compose' : 'layout' })));
  const spend = (base, selected) => {
    const sum = fn => selected.reduce((n, { answer }) => n + (fn(answer) ?? 0), 0);
    return { ...base, observedWallMs: sum(a => a.wallMs), unmeteredWallTurns: sum(a => Number(a.wallMs == null)),
      observedContextMs: sum(a => a.contextMs), observedInferenceCpuMs: sum(a => a.inferenceCpuMs),
      rawInputTokens: sum(a => a.runtime?.usedInputTokens), rawOutputTokens: sum(a => a.runtime?.usedOutputTokens) };
  };
  const split = kind => {
    const { compose, layout, pairs, netLayout } = comparison[kind];
    const arm = name => rows.filter(r => r.kind === kind && r.arm === name);
    return { json: spend(compose, arm('json')), fields: spend(layout, arm('fields')),
      pairs: { both: pairs.both, jsonOnly: pairs.composeOnly, fieldsOnly: pairs.layoutOnly,
        neither: pairs.neither, pending: pairs.pending }, netFields: netLayout };
  };
  return { all: spend(comparison.all, rows), supported: split('supported'), refusal: split('refusal'),
    improvement: comparison.improvement };
}
