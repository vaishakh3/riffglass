// Score the stored literal choices independently of rendering. The importer
// and movie reports then determine end-to-end delivery, even for legal edits
// that target the wrong part. Never treat abstention as a delivered asset.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { hash, tools, validate } from './asset.mjs';
import { arms, kinds } from './protocol.mjs';

const supported = kind => kinds[kind] !== null;
const key = (tool, value) => tool + '-' + hash(JSON.stringify(value)).slice(0, 16);

export function collect(requests, reports) {
  const jobs = new Map();
  function include(tool, edit) {
    assert.ok(tools.includes(tool));
    validate(edit);
    const name = key(tool, edit);
    if (jobs.has(name)) assert.deepEqual(jobs.get(name).edit, edit);
    jobs.set(name, { tool, edit, name });
  }
  // Every authored answer receives its own feasibility check per tool.
  // Rotate tool order across the six independently authored valid answers.
  requests.filter(q => supported(q.kind)).forEach(({ expected }, i) => {
    for (let n = 0; n < 3; n++) include(tools[(n + i) % 3], expected);
  });
  for (const { identity, turns } of reports) {
    for (const { index, decision } of turns) {
      const { arm } = identity.schedule[index];
      if (arm !== 'unread' && decision.status === 'patch') include(arm, decision.value);
    }
  }
  return [...jobs.values()];
}

function rates(turns, field, milliseconds) {
  const incomplete = turns.filter(t => t.answer.incomplete || t.answer[field] == null).length;
  const total = turns.reduce((n, t) => n + (t.answer[field] ?? 0), 0);
  // Explicitly suppress rates if meters were lost during an interruption.
  return { observed: total, incomplete,
    perSecond: incomplete || !milliseconds ? null : +(total * 1000 / milliseconds).toFixed(3) };
}

function cost(report, turns, includeStartup = false) {
  const ms = turns.reduce((n, { answer }) => n + (answer.wallMs ?? 0), 0);
  const incomplete = turns.filter(t => t.answer.wallMs == null || t.answer.incomplete).length;
  const fields = ['calls', 'input', 'output'];
  const coldMs = report.sessions.reduce((n, s) => n + (s.wallMs ?? 0), 0);
  const wallMs = includeStartup ? coldMs : ms;
  const complete = !incomplete && (!includeStartup || (report.complete && report.sessions.length === 1));
  return {
    turns: turns.length, incomplete, wallMs, includesLoad: includeStartup,
    meters: Object.fromEntries(fields.map(k => [k, rates(turns, k, complete ? wallMs : null)])),
    knownInferenceMs: turns.reduce((n, t) => n + (t.answer.inferenceMs ?? 0), 0),
    combinedTokensPerSecond: complete && wallMs ? +(
      turns.reduce((n, t) => n + t.answer.input + t.answer.output, 0) * 1000 / wallMs).toFixed(3) : null,
    peakRssKiB: Math.max(0, ...turns.map(t => t.answer.maxRssKiB ?? 0)) || null,
    cachedTokens: null, providerCharge: null, modelToolCalls: 0,
  };
}

function tally(rows) {
  const count = predicate => rows.filter(predicate).length;
  const edits = rows.filter(r => supported(r.kind)), blocked = rows.filter(r => !supported(r.kind));
  const unread = rows[0].arm === 'unread';
  return {
    scheduled: rows.length,
    attempted: count(r => r.decision.status !== 'unattempted'),
    unattempted: count(r => r.decision.status === 'unattempted'),
    interrupted: count(r => r.decision.status === 'interrupted'),
    failedToPropose: count(r => ['budget', 'invalid', 'error'].includes(r.decision.status)),
    edits: {
      scheduled: edits.length,
      legal: edits.filter(r => r.decision.status === 'patch').length,
      correct: edits.filter(r => r.correct).length,
      refused: edits.filter(r => r.decision.status === 'abstained').length,
      exported: unread ? null : edits.filter(r => r.exported).length,
      viewerPassed: unread ? null : edits.filter(r => r.verified).length,
      delivered: unread ? null : edits.filter(r => r.delivered).length,
    },
    abstentions: {
      scheduled: blocked.length,
      correct: blocked.filter(r => r.correct).length,
      malformedOrMissing: blocked.filter(r => !['patch', 'abstained'].includes(r.decision.status)).length,
      falseAccepts: blocked.filter(r => r.decision.status === 'patch').length,
    },
  };
}

export function summarize(report, requests, trials) {
  const { identity, turns } = report;
  const jobs = new Map(trials.map(t => [t.name, t]));
  const records = identity.schedule.map(({ arm, task }, index) => {
    const { kind, expected } = requests.find(q => q.id === task);
    const { decision } = turns[index] ?? { decision: { status: 'unattempted' } };
    const correct = isDeepStrictEqual(decision.value, expected);
    const record = { arm, task, kind, expected, decision, correct };
    if (arm === 'unread') return record;
    if (decision.status === 'patch') {
      const trial = jobs.get(key(arm, decision.value));
      assert.ok(trial, 'Missing native execution.');
      assert.deepEqual(trial.edit, decision.value);
      assert.equal(trial.tool, arm);
      record.trial = trial.name;
      record.exported = trial.exported;
      record.verified = trial.verified;
      record.readback = trial.readback ? trial.passed : null;
      record.strictPass = trial.passed;
    }
    record.delivered = supported(kind) && correct && !!record.strictPass;
    return record;
  });
  const scores = arms.map(arm => {
    const rows = records.filter(r => r.arm === arm);
    const armTurns = turns.filter(t => identity.schedule[t.index].arm === arm);
    const meters = cost(report, armTurns);
    const counts = tally(rows);
    const delivered = counts.edits.delivered;
    const editCost = cost(report, armTurns.filter(t => supported(records[t.index].kind)));
    const perDelivery = !delivered || editCost.incomplete || counts.unattempted ? null :
      +((editCost.meters.input.observed + editCost.meters.output.observed) / delivered).toFixed(2);
    return { arm, ...counts, meters, editCost, tokensPerDeliveredEdit: perDelivery };
  });
  const reference = tools.map(tool => {
    const cases = requests.filter(q => supported(q.kind)).map(q => {
      const job = jobs.get(key(tool, q.expected));
      assert.ok(job);
      return { task: q.id, trial: job.name, passed: job.passed };
    });
    return { tool, cases };
  });
  return { model: identity.model, scores, records, reference, cold: cost(report, turns, true) };
}
