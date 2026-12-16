import { contrast, totals } from '../field-trials/summary.mjs';

function collect(rows, scheduled) {
  const sum = read => rows.reduce((n, r) => n + (read(r.answer) ?? 0), 0);
  return { ...totals(rows, scheduled),
    lockDeclines: rows.filter(r => r.score.blockedByLock).length,
    observedWallMs: sum(a => a.wallMs), unmeteredWallTurns: sum(a => Number(a.wallMs == null)),
    observedContextMs: sum(a => a.contextMs), observedInferenceCpuMs: sum(a => a.inferenceCpuMs),
    rawInputTokens: sum(a => a.runtime?.usedInputTokens), rawOutputTokens: sum(a => a.runtime?.usedOutputTokens) };
}

export function summarize(schedule, rows) {
  const slice = select => {
    const planned = schedule.filter(select), done = rows.filter((_, i) => select(schedule[i]));
    const arm = name => collect(done.filter(r => r.arm === name), planned.filter(r => r.arm === name).length);
    const ids = new Set(planned.map(r => r.id));
    const pairs = contrast(ids, done, 'source', 'spatial');
    const wrong = r => r.score.proposal?.status === 'proposed' && r.score.status !== 'pass';
    const newAcceptedWrong = done.filter(r => r.arm === 'spatial' && wrong(r) &&
      done.some(b => b.arm === 'source' && b.id === r.id && !wrong(b))).map(r => r.id);
    return { source: arm('source'), spatial: arm('spatial'), pairs, newAcceptedWrong };
  };
  const split = kind => ({ ...slice(r => r.kind === kind), byTarget:
    Object.fromEntries([...new Set(schedule.map(r => r.target))].map(target =>
      [target, slice(r => r.kind === kind && r.target === target)])) });
  const edits = split('edit'), refusals = split('refusal');
  const { source, spatial, newAcceptedWrong } = slice(() => true);
  const all = collect(rows, schedule.length);
  const improvement = all.completed === 24 && rows.every(r => r.answer.input > 0) &&
    edits.pairs.net > 0 && !edits.pairs.loss.length && refusals.spatial.passed === 4 &&
    !newAcceptedWrong.length && spatial.observedInput < source.observedInput;
  return { all, source, spatial, edits, refusals, newAcceptedWrong, improvement };
}
