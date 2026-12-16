// Private, offline scoring. The only conversion before the original
// geometry/repaint/export judge is the arm's own public SDK call.
import assert from 'node:assert/strict';
import { layoutModel, linkLayout, preflightLayout } from 'riffglass';
import { evaluate } from '../repair-trials/cases.mjs';
import { complete, sha } from '../repair-trials/feedback.mjs';
import { differences, spend } from '../repair-trials/grade.mjs';
import { parseReply } from './format.mjs';

export function resolve(arm, inventory, { body, layout }) {
  if (arm === 'json') {
    const report = preflightLayout(layout);
    return report.status === 'invalid' ? { report } : { report, plan: layoutModel(layout) };
  }
  // Pass the original body to the SDK, never a re-encoded answer.
  assert.equal(arm, 'links');
  const result = linkLayout(inventory, body);
  if (result.status === 'invalid') return { report: result };
  const { layout: linked, plan, ...report } = result;
  assert.deepEqual(linked, layout, 'Study reader and linkLayout disagree');
  return { report, plan };
}

export async function grade(item, proof, { arm, answer }) {
  const { input, output, wallMs, promptTokens, responseTokens, inferenceMs, inferenceCpuMs, contextMs } = answer;
  const result = { completed: complete(answer), answerSha256: sha(answer.text), submission: 'unavailable',
    meter: { calls: answer.calls, input, output, wallMs, promptTokens, responseTokens, inferenceMs, inferenceCpuMs, contextMs,
      rawInput: answer.runtime?.usedInputTokens, rawOutput: answer.runtime?.usedOutputTokens } };
  if (!result.completed) {
    const skipped = await evaluate(item, proof.reference, answer);
    assert.equal(skipped.completed, false);
    return { ...result, status: skipped.status };
  }
  let parsed;
  try { parsed = parseReply(arm, item.inventory, answer.text); }
  catch { return { ...result, status: 'format', submission: 'malformed' }; }
  if (!parsed) return { ...result, status: item.expected ? 'declined' : 'pass', submission: 'decline' };

  const { report, plan } = resolve(arm, item.inventory, parsed);
  const errors = differences(proof.layout, parsed.layout);
  let status = item.expected ? 'api' : 'attempted';
  if (plan && item.expected) {
    // Score the actual numeric plan returned by the tested API. The judge
    // compares it against an independent numeric reference, including keys,
    // fitted bounds, directed touches, gaps, repaint and both GLB formats.
    result.verification = await evaluate(item, proof.reference, { ...answer, text: JSON.stringify(plan) }, 'compose');
    status = result.verification.status;
    if (status === 'pass' && errors.length) status = 'intent';
  }
  return { ...result, status, submission: 'model', errors, report,
    acceptedWrong: Boolean(plan) && status !== 'pass', clearWrong: report.status === 'clear' && status !== 'pass' };
}

const passed = row => row.status === 'pass';
const paired = fn => ({ json: fn('json'), links: fn('links') });
const slots = (cases, condition) => cases.filter(condition).map(c => c.slot);

function compare(cases) {
  const count = arm => {
    const selected = condition => slots(cases, c => condition(c[arm]));
    const stages = {};
    for (const c of cases) {
      const { status } = c[arm];
      stages[status] = (stages[status] ?? 0) + 1;
    }
    return { passed: selected(passed).length, completed: selected(r => r.completed).length, stages,
      declines: selected(r => r.submission === 'decline'),
      acceptedWrong: selected(r => r.acceptedWrong), clearWrong: selected(r => r.clearWrong) };
  };
  return { scheduled: cases.length, ...paired(count), pairs: {
    both: slots(cases, c => passed(c.json) && passed(c.links)),
    jsonOnly: slots(cases, c => passed(c.json) && !passed(c.links)),
    linksOnly: slots(cases, c => !passed(c.json) && passed(c.links)),
    neither: slots(cases, c => !passed(c.json) && !passed(c.links)),
  } };
}

// Count every slot in the numerator. Interrupted calls cannot pass, so
// the denominator stays fixed for an observed per-success lower bound.
// A ratio between arms needs both costs to be fully observed.
function costs(cases, rows) {
  const ids = new Set(cases.map(c => c.slot));
  const pair = paired(arm => {
    const chosen = rows.filter(row => row.arm === arm && ids.has(row.id));
    assert.equal(chosen.length, cases.length);
    const total = spend(chosen);
    const passes = cases.filter(c => passed(c[arm]));
    const assemblies = passes.filter(c => c.kind === 'supported').length;
    const observedTokens = total.observedInput + total.observedOutput;
    const per = n => !n ? null : { lowerBound: total.lowerBound, output: total.observedOutput / n,
      tokens: observedTokens / n, wallMs: total.observedWallMs / n };
    return { ...total, observedTokens, passes: passes.length, assemblies,
      perPass: per(passes.length), perAssembly: per(assemblies) };
  });
  function ratio(field) {
    const a = pair.links[field], b = pair.json[field];
    if (!a || !b || a.lowerBound || b.lowerBound || !b.output || !b.tokens || !b.wallMs) return null;
    return { output: a.output / b.output, tokens: a.tokens / b.tokens, wallMs: a.wallMs / b.wallMs };
  }
  return { ...pair, linksOverJson: { perPass: ratio('perPass'), perAssembly: ratio('perAssembly') } };
}

export function summarize(cases, rows, native) {
  const builds = cases.filter(c => c.kind === 'supported'), probes = cases.filter(c => c.kind === 'refusal');
  assert.ok(builds.length === 6 && probes.length === 2 && rows.length === 16);
  const supported = compare(builds), refusal = compare(probes);
  const joint = builds.filter(c => passed(c.json) && passed(c.links));
  const cost = { bothArms: spend(rows), all: costs(cases, rows), supported: costs(builds, rows),
    refusal: costs(probes, rows), joint: costs(joint, rows), outsideJoint: costs(cases.filter(c => !joint.includes(c)), rows) };
  const inputMismatches = slots(cases, c => !c.inputMatched);
  const newAcceptedWrong = slots(cases, c => c.links.acceptedWrong && !c.json.acceptedWrong);
  const newClearWrong = slots(cases, c => c.links.clearWrong && !c.json.clearWrong);
  const changedDecision = slots(cases, c => c.links.submission !== c.json.submission);
  const verified = !inputMismatches.length && !cost.bothArms.lowerBound && cost.bothArms.metered === 16 &&
    rows.every(r => r.answer.wallMs > 0 && r.answer.inferenceMs > 0) &&
    cases.every(c => [c.json, c.links].every(r => ['model', 'decline'].includes(r.submission))) &&
    native?.checked === 16 && !native.skipped.length && !native.mismatches.length;
  const retained = joint.length >= 4 && !supported.pairs.jsonOnly.length && refusal.links.passed === 2 &&
    !newAcceptedWrong.length && !newClearWrong.length;
  const lower = ({ linksOverJson: { perAssembly: ratio } }) =>
    Boolean(ratio && ratio.output < 1 && ratio.tokens < 1 && ratio.wallMs < 1);
  const efficient = verified && retained && lower(cost.joint) && lower(cost.all);
  return { efficient, verified, retained, supported, refusal, inputMismatches, newAcceptedWrong,
    newClearWrong, changedDecision, cost };
}

export async function gradeAll(items, proofs, journal, native) {
  assert.ok(journal.complete && journal.rows.length === 16 && items.length === 8);
  const cases = [];
  for (const [i, item] of items.entries()) {
    const pair = journal.rows.slice(i * 2, i * 2 + 2);
    assert.equal(pair[0].id, pair[1].id);
    assert.deepEqual(pair.map(r => r.arm), i % 2 ? ['links', 'json'] : ['json', 'links']);
    const [a, b] = pair.map(r => r.answer);
    const inputMatched = typeof a.wrapper === 'string' && a.wrapper === b.wrapper && a.input === b.input &&
      a.promptTokens === b.promptTokens && a.runtime?.usedInputTokens === b.runtime?.usedInputTokens;
    const record = { slot: pair[0].id, kind: item.expected ? 'supported' : 'refusal', first: pair[0].arm, inputMatched };
    for (const row of pair) record[row.arm] = await grade(item, proofs[i], row);
    cases.push(record);
  }
  const sessions = journal.sessions.map(({ wallMs, from, to, startupMs }) => ({ from, to, wallMs, startupMs }));
  return { summary: summarize(cases, journal.rows, native), native, sessions, cases };
}

// The trusted reviewer can emit a small result with one-based positions
// instead of case names. Build it afresh without copying any raw response,
// per-answer digest, key, graph, source, machine label or diagnostic.
export function redacted({ cases, native, sessions }, journal) {
  const numeric = n => {
    if (n == null) return null;
    assert.ok(Number.isSafeInteger(n) && n >= 0);
    return n;
  };
  const fields = ['calls', 'input', 'output', 'wallMs', 'promptTokens', 'responseTokens',
    'inferenceMs', 'inferenceCpuMs', 'contextMs', 'rawInput', 'rawOutput'];
  const anonymous = cases.map((c, i) => ({ slot: i + 1, kind: c.kind, first: c.first, inputMatched: c.inputMatched,
    ...paired(arm => {
      const r = c[arm];
      return { completed: r.completed, status: r.status, submission: r.submission, preflight: r.report?.status ?? null,
        acceptedWrong: Boolean(r.acceptedWrong), clearWrong: Boolean(r.clearWrong),
        fields: r.errors?.map(f => f.split('.').at(-1)).sort() ?? null,
        meter: Object.fromEntries(fields.map(k => [k, numeric(r.meter[k])])) };
    }) }));
  const rows = journal.rows.map(({ arm, answer }, i) => ({ arm, answer, id: Math.floor(i / 2) + 1 }));
  const audit = native && { checked: native.checked, skipped: native.skipped.map(n => n + 1),
    mismatches: native.mismatches.map(n => n + 1) };
  return { summary: summarize(anonymous, rows, audit), native: audit, cases: anonymous,
    sessions: sessions.map(s => ({ from: numeric(s.from), to: numeric(s.to), wallMs: numeric(s.wallMs),
      startupMs: numeric(s.startupMs) })) };
}
