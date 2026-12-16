import { summarize as compare } from '../field-trials/summary.mjs';

function spend(base, rows) {
  const sum = get => rows.reduce((n, { answer }) => n + (get(answer) ?? 0), 0);
  return { ...base, observedWallMs: sum(a => a.wallMs), unmeteredWallTurns: sum(a => Number(a.wallMs == null)),
    observedContextMs: sum(a => a.contextMs), observedInferenceCpuMs: sum(a => a.inferenceCpuMs),
    rawInputTokens: sum(a => a.runtime?.usedInputTokens), rawOutputTokens: sum(a => a.runtime?.usedOutputTokens) };
}

export function summarize(schedule, rows) {
  // Reuse two columns of the field study's aggregation only. Both replies
  // have already been scored as part selections. Journal labels stay intact.
  const column = r => ({ ...r, arm: r.arm === 'json' ? 'typed' : 'part' });
  const recorded = rows.map((r, i) => ({ ...r, target: schedule[i].target }));
  const results = compare(schedule.map(column), recorded.map(column));
  const split = (kind, result) => {
    const arm = name => recorded.filter(r => r.kind === kind && r.arm === name);
    const { both, gain, loss, neither, pending, net } = result.partVsTyped;
    const byTarget = Object.fromEntries(Object.entries(result.byTarget)
      .map(([target, t]) => [target, { json: t.typed, shape: t.part }]));
    return { json: spend(result.typed, arm('json')), shape: spend(result.part, arm('shape')), byTarget,
      pairs: { both, jsonOnly: loss, shapeOnly: gain, neither, pending }, netShape: net };
  };
  const all = spend(results.all, recorded);
  const edits = split('edit', results.edits), refusals = split('refusal', results.refusals);
  const wrong = r => r.score.proposal?.status === 'proposed' && r.score.status !== 'pass';
  const newAcceptedWrong = recorded.filter(r => r.arm === 'shape' && wrong(r) &&
    recorded.some(b => b.id === r.id && b.arm === 'json' && !wrong(b))).map(r => r.id);
  const improvement = all.completed === 32 && edits.netShape > 0 && !edits.pairs.jsonOnly.length &&
    refusals.shape.passed === 4 && !newAcceptedWrong.length;
  return { all, edits, refusals, newAcceptedWrong, improvement };
}
