// Descriptive statistics only. Each task occurs once per model and mode.
// Keep both observations when model arms receive the same fallback prompt.
import assert from 'node:assert/strict';
import { summarizeStudy } from '../../../../benchmarks/authoring/study-summary.mjs';

const modes = ['inventory', 'review'];
const variants = ['primary', 'alternate', 'revisions'];
const sum = xs => xs.reduce((a,b) => a + b, 0);
const count = (xs, test) => xs.filter(test).length;
const interrupted = c => c.attempts.some(a => a.check.failure?.stage === 'interrupted');
const rows = (r, mode, key) => r.cases.filter(c => c.mode === mode && (c.variant ?? c.track) === key);

function workload(turns) {
  const meters = ['calls', 'input', 'output', 'inferenceMs'];
  const known = Object.fromEntries(meters.map(k => [k, sum(turns.map(a => a[k] ?? 0))]));
  const incomplete = count(turns, a => a.incompleteMeter);
  const is = op => count(turns, a => a.metadata?.operation === op);
  return {
    attempts: turns.length, incomplete, ...(incomplete ? { total: null, lowerBound: known } : { total: known }),
    literalAcceptance: count(turns, a => a.text === '[]' && a.metadata?.operation === 'accepted'),
    explicitSamePlan: count(turns, a => a.metadata?.operation === 'layout' && a.metadata.identical),
    changedPlan: count(turns, a => a.metadata?.operation === 'layout' && !a.metadata.identical),
    fallback: is('fallback'), repaints: is('color'),
  };
}

function group(cases) {
  return {
    scheduled: cases.length, attempted: count(cases, c => c.attempts.length),
    blocked: count(cases, c => c.status === 'blocked'), interrupted: count(cases, interrupted),
    firstPass: count(cases, c => c.attempts[0]?.check.passed),
    repaired: count(cases, c => c.attempts[1]?.check.passed),
    passed: count(cases, c => c.status === 'passed'),
    first: workload(cases.flatMap(c => c.attempts.slice(0, 1))),
    retries: workload(cases.flatMap(c => c.attempts.slice(1))),
  };
}

// A blocked or interrupted edit stays in the scheduled denominator.
// Record which comparisons lack two completed attempts explicitly.
function pair(left, right) {
  assert.equal(left.length, right.length);
  const pairs = left.map((a,i) => [a, right[i]]);
  for (const [a,b] of pairs) assert.ok(a.task === b.task ||
    a.variant === 'primary' && b.variant === 'alternate' && a.task.slice(0,-1) === b.task.slice(0,-1));
  const outcomes = (index, rows) => {
    const pass = c => Boolean(c.attempts.at(index)?.check.passed);
    const counts = { both: 0, leftOnly: 0, rightOnly: 0, neither: 0 };
    for (const [a,b] of rows) counts[pass(a) ? (pass(b) ? 'both' : 'leftOnly') : (pass(b) ? 'rightOnly' : 'neither')]++;
    return counts;
  };
  const matched = pairs.filter(p => p.every(c => c.attempts.length && !interrupted(c)));
  const summary = { scheduled: pairs.length, first: outcomes(0,pairs), final: outcomes(-1,pairs) };
  if (matched.length !== pairs.length) summary.completeOnly = {
    tasks: matched.map(([a]) => a.task), first: outcomes(0,matched), final: outcomes(-1,matched),
  };
  return summary;
}

function modelResult(report) {
  const result = summarizeStudy(report);
  const groups = {};
  for (const mode of modes) for (const variant of variants) {
    groups[mode + '/' + variant] = group(rows(report, mode, variant));
  }
  const turns = report.cases.flatMap(c => c.attempts);
  const cases = report.cases.map(c => {
    const a = c.attempts.at(-1);
    return { task: c.task, mode: c.mode, track: c.variant ?? c.track,
      status: c.status, interrupted: interrupted(c), attempts: c.attempts.length,
      final: a?.metadata?.operation ?? null, sampled: a?.check.samples?.length ?? 0 };
  });
  const sharedFallback = [];
  for (const c of report.cases.filter(x => x.mode === 'review')) {
    const a = c.attempts[0], b = report.cases.find(x => x.task === c.task && x.mode === 'inventory').attempts[0];
    if (a?.metadata?.operation === 'fallback' && b?.metadata?.operation === 'fallback' &&
        a.promptSha256 && a.promptSha256 === b.promptSha256 && a.grammarSha256 === b.grammarSha256) sharedFallback.push(c.task);
  }
  return { model: report.model.name, sessions: report.sessions.length, recordedMs: report.elapsedMs,
    usage: workload(turns), firstUserPromptPairs: result.firstUserPromptPairs, sharedFallback, groups, cases };
}

export function describe(reports, reference, deliveries, frames) {
  const models = {}, pairs = {};
  for (const [name, report] of Object.entries(reports)) {
    models[name] = modelResult(report);
    for (const variant of variants) {
      const a = rows(report, 'inventory', variant), b = rows(report, 'review', variant);
      pairs[name + '/inventory-v-review/' + variant] = pair(a, b);
      for (const mode of modes) pairs[name + '/' + mode + '-v-reference/' + variant] =
        pair(rows(report, mode, variant), rows(reference, 'reference', variant));
    }
    for (const mode of modes) pairs[name + '/' + mode + '/primary-v-alternate'] =
      pair(rows(report, mode, 'primary'), rows(report, mode, 'alternate'));
  }
  for (const mode of modes) for (const variant of variants) {
    pairs['1.5b-v-7b/' + mode + '/' + variant] = pair(rows(reports['1.5b'], mode, variant), rows(reports['7b'], mode, variant));
  }
  return { schema: 'riffglass.spatial-transfer/1', seed: 17, models, pairs, deliveries, frames };
}
