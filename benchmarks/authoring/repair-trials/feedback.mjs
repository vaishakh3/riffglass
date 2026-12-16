// This module receives only public prose and the observable first answer.
// No request keys, labels, pass flags or references enter either prompt.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { preflightLayout } from 'riffglass';
import { parse, schema } from '../layout-trials/cases.mjs';
import { limits } from '../literal/records.mjs';
import { card, input } from '../typed-layout.mjs';

export const sha = text => createHash('sha256').update(text).digest('hex');
export const directions = [
  card.split('\nExample only')[0],
  'Field order is height then parts. Each group has id, shape, color, proportion, then on and side for attachments, then count and axis for rows.',
  'Every attachment must touch its stated support. All other pairs must have a gap. No pieces may overlap.',
  'Keep all requested details. Decline only if the exact assembly is impossible.',
].join('\n');

export const checklist = {
  duplicate: 'Check for duplicate group IDs.',
  support: 'Check the named support. It must exist and be single. A row needs a box support.',
  cycle: 'Break a support cycle only if the request permits it.',
  count: 'Check copy counts and total pieces.',
  invalid: 'Check remaining layout rules, fields and height.',
  center: 'The centers coincide. Check which group attaches to which face.',
  overlap: 'The pieces overlap. Check support, side, proportion and row axis.',
  gap: 'An attachment misses its support. Check the support shape and side.',
  review: 'A contact could not be verified on the stated face.',
  extra: 'Two pieces touch without a direct support link.',
  clear: 'No layout issue detected. This does not check agreement with the request.',
};

export function first(brief) {
  return { ...input('fields', ''), prompt: directions + '\n\nRequest\n' + brief };
}

export function complete(a) {
  return !a.incomplete && !a.error && a.calls === 1 && ['eogToken', 'stopGenerationTrigger'].includes(a.stop) &&
    a.input <= limits.inputTokensPerAttempt && a.promptTokens <= limits.inputTokensPerAttempt &&
    a.output <= limits.outputTokensPerAttempt && a.contextMs + a.inferenceMs <= 1000 * limits.secondsPerAttempt;
}

// A missing, unfinished or rejected JSON envelope gives neither arm any hint.
// SDK errors outside the documented result stop preparation instead of
// quietly treating a broken checker as a good submission.
export function inspect(answer) {
  if (!complete(answer) || typeof answer.text !== 'string' || Buffer.byteLength(answer.text) > 16384) {
    return { state: 'unavailable' };
  }
  let value;
  try {
    value = parse(answer.text);
    if (schema('layout', value) === 'decline') return { state: 'decline' };
  } catch {
    return { state: 'malformed' };
  }
  return { state: 'submitted', value, report: preflightLayout(value) };
}

export function finding(inspection) {
  if (!inspection.report) return { flag: null, groups: [] };
  const { report, value } = inspection;
  if (report.status === 'invalid') {
    const detail = report.diagnostic.context ?? {};
    const field = detail.parameter ?? '';
    const flag = detail.cycle ? 'cycle' : field.endsWith('.on') ? 'support' :
      field.endsWith('.count') ? 'count' : field.endsWith('.id') ? 'duplicate' : 'invalid';
    const index = /^parts\[(\d+)\]/.exec(field)?.[1];
    const groups = [value.parts[index]?.id, detail.part, detail.support, ...detail.cycle ?? []];
    return { flag, groups: [...new Set(groups.filter(Boolean))] };
  }
  const issue = report.issues[0];
  if (issue) {
    const flag = ({ 'shared-center': 'center', overlap: 'overlap', 'support-gap': 'gap',
      unverified: 'review', 'support-axis': 'review' })[issue.kind];
    assert.ok(flag, 'Unexpected contact finding');
    return { flag, groups: [...new Set(issue.parts.map(p => p.id))] };
  }
  assert.equal(report.status, 'clear');
  return { flag: report.otherTouches ? 'extra' : 'clear', groups: [] };
}

// Only isolated digits vary. Both prompts preserve identical byte length,
// group order, advice and output allowance. Actual token equality is audited.
export function pair(brief, draft) {
  const inspection = inspect(draft), { flag, groups } = finding(inspection);
  const prior = !['submitted', 'decline'].includes(inspection.state) ? '(No completed draft available.)' : draft.text;
  const ids = inspection.value?.parts.map(p => p.id) ?? [];
  const base = first(brief);
  function build(feedback) {
    const bit = hit => feedback && hit ? '1' : '0';
    const prompt = [
      base.prompt, 'Previous answer\n' + prior,
      'Recheck the request and resubmit a complete answer. Keep correct details. Change only errors.',
      'Optional check of the previous answer only. A 1 marks a finding or a group involved. A 0 gives no information.',
      ...Object.entries(checklist).map(([name, line]) => bit(flag === name) + ' ' + line),
      ...ids.map(id => bit(groups.includes(id)) + ' Group ' + id),
      'Follow the original request. Return the complete JSON or decline if impossible.',
    ].join('\n');
    return { ...base, prompt };
  }
  const generic = build(false), feedback = build(true);
  assert.equal(Buffer.byteLength(generic.prompt), Buffer.byteLength(feedback.prompt));
  return { generic, feedback, finding: { flag, groups }, report: inspection.report ?? null };
}

export function deck(briefs) {
  assert.ok(Array.isArray(briefs) && briefs.length === 12);
  for (const brief of briefs) {
    assert.ok(typeof brief === 'string' && brief.trim() && brief.isWellFormed() && Buffer.byteLength(brief) <= 1536);
    assert.ok(!/[\0{}]|<\|/u.test(brief), 'Plain English without serialization or special tokens required');
  }
  assert.equal(new Set(briefs.map(text => text.trim())).size, 12);
  return briefs;
}

// Feed only this four-field input to the existing single-call journal.
// The first response is sealed before pairs are assembled. A failed draft
// still gets two matched turns with no answer or finding supplied.
export function sequence(briefs, digest, parent) {
  deck(briefs);
  if (parent) {
    assert.ok(parent.complete && parent.rows.length === 12);
    assert.equal(parent.identity.requestsSha256, digest);
  }
  const schedule = [], inputs = [], references = new Map();
  function add(id, arm, message) {
    const { system, prompt, grammar, seed } = message;
    schedule.push({ id, kind: 'turn', arm, seed, system: sha(system), grammar: sha(grammar), prompt: sha(prompt) });
    inputs.push({ system, prompt, grammar, seed });
  }
  for (const [i, brief] of briefs.entries()) {
    const id = 'item-' + String(i + 1).padStart(2, '0');
    if (!parent) add(id, 'draft', first(brief));
    else {
      const row = parent.rows[i];
      assert.ok(row.id === id && row.arm === 'draft');
      const { generic, feedback, finding, report } = pair(brief, row.answer);
      references.set(id, { parent: parent.reportSha256, answer: sha(row.answer.text), finding, report: sha(JSON.stringify(report)) });
      if (i % 2) {
        add(id, 'feedback', feedback);
        add(id, 'generic', generic);
      } else {
        add(id, 'generic', generic);
        add(id, 'feedback', feedback);
      }
    }
  }
  return { schedule, inputs, references, requestsSha256: digest,
    score: () => ({ status: 'recorded' }),
    summarize: (slots, rows) => ({ scheduled: slots.length, recorded: rows.length }) };
}
