// Evaluation is a separate consumer of the recorded proposals. None of this
// file's expected edits, object names or hashes are used to construct prompts.
import { isDeepStrictEqual } from 'node:util';
import { requests } from './campaign.mjs';
import { compile } from '../src/compiler.mjs';
import { applyControlPatch, controlPatch } from '../src/control-value.mjs';
import { hash } from '../src/project.mjs';

const cues = [
  ...requests.map(({ key, value, changes }, index) => ({
    edit: [key, value], parts: changes,
    objects: [['flacon', 'signature'], ['flacon'], ['accents', 'sun']][index],
  })),
  { edit: ['profile', 2], parts: ['foot', 'vessel'], objects: ['flacon'] },
  { edit: ['pearl', true], parts: ['vessel'], objects: ['flacon'] },
  { edit: [], parts: [], objects: [] },
];

export function reference(source) {
  return cues.map(cue => {
    if (cue.edit.length) {
      const [key, value] = cue.edit;
      const { declarations } = compile('brief.rg', () => source);
      source = applyControlPatch(source, controlPatch(source, declarations.get('brief.rg#' + key), value));
    }
    return { ...cue, source: hash(source) };
  });
}

// This is the exact, case-sensitive request mapping from the original
// campaign. Unknown wording has no rule. An absent rule is not abstention.
export function lookup(text) {
  const cue = requests.find(row => row.text === text);
  return cue ? [cue.key, cue.value] : null;
}

const differences = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
  .filter(key => !isDeepStrictEqual(a[key], b[key])).sort();

export function score(expected, proposal, outcome, before, after) {
  const keys = expected.edit.slice(0, 1);
  const changed = Object.fromEntries(['values', 'parts', 'objects'].map(key =>
    [key, differences(before[key], after[key])]));
  const protectedFilm = ['frames', 'camera', 'lighting', 'wav', 'shots', 'modules'];
  const other = differences(before, after).filter(key => protectedFilm.includes(key));
  const collateral = {
    values: changed.values.filter(key => !keys.includes(key)),
    parts: changed.parts.filter(key => !expected.parts.includes(key)),
    objects: changed.objects.filter(key => !expected.objects.includes(key)),
    other,
  };
  const preserved = Object.values(collateral).every(entries => !entries.length);
  const exact = isDeepStrictEqual(proposal, expected.edit);
  const changedAsRequested = isDeepStrictEqual(changed, { values: keys, parts: expected.parts, objects: expected.objects });
  const applied = keys.length ? outcome === 'applied' : outcome === 'abstained';
  const stateMatches = after.source === expected.source;
  return { expected: expected.edit, proposal, outcome, exact, preserved, changed, collateral, stateMatches,
    success: Boolean(exact && applied && changedAsRequested && preserved) };
}

// An abstention and a rejected proposal protect the branch equally. Only
// explicit abstention can satisfy a request that has no valid edit.
export function summarize(turns) {
  const attempts = turns.map(row => row.generation);
  const scores = turns.map(row => row.score);
  const editable = scores.filter(row => row.expected.length);
  const count = (list, key) => list.filter(row => row[key]).length;
  const model = attempts.some(Boolean);
  const complete = model && attempts.every(a => [a?.input, a?.output, a?.promptTokens, a?.responseTokens,
    a?.runtime?.usedInputTokens, a?.runtime?.usedOutputTokens, a?.inferenceMs, a?.inferenceCpuMs].every(n => Number.isSafeInteger(n) && n >= 0));
  const sum = fn => attempts.reduce((a, row) => a + fn(row), 0);
  const prefix = scores.findIndex(row => !row.success || !row.stateMatches);
  return {
    requests: scores.length, edits: editable.length, exact: count(scores, 'exact'), successfulEdits: count(editable, 'success'),
    knownSuccesses: count(scores.slice(0, requests.length), 'success'),
    newCueSuccesses: count(scores.slice(requests.length), 'success'),
    unmapped: scores.filter(row => row.outcome === 'unmapped').length,
    successfulRequests: count(scores, 'success'), unchangedOutsideRequest: count(scores, 'preserved'),
    stateMatches: count(scores, 'stateMatches'), correctPrefix: prefix === -1 ? scores.length : prefix,
    sequencePassed: scores.length === cues.length && prefix === -1,
    wrongMutations: scores.filter(row => row.outcome === 'applied' && !row.success).length,
    correctAbstentions: count(scores.filter(row => !row.expected.length), 'success'),
    rejected: scores.filter(row => row.outcome === 'rejected').length,
    invalid: scores.filter(row => row.outcome === 'invalid').length,
    failedGeneration: scores.filter(row => row.outcome === 'failed').length,
    modelCalls: sum(row => row?.calls ?? 0), fallbacks: 0, retries: 0, humanRepairs: 0,
    tokens: complete ? {
      input: sum(a => a.input), output: sum(a => a.output), total: sum(a => a.input + a.output),
      runtime: { input: sum(a => a.runtime.usedInputTokens), output: sum(a => a.runtime.usedOutputTokens) },
      wrappedPrompt: sum(a => a.promptTokens), visibleResponse: sum(a => a.responseTokens),
    } : null,
    inferenceMs: complete ? sum(a => a.inferenceMs) : null,
    inferenceCpuMs: complete ? sum(a => a.inferenceCpuMs) : null,
  };
}
