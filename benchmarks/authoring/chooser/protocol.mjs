// No resolver, answer key, request ID or per-task hints in the model input.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { openProject } from '../../../src/api.mjs';
import { hash } from '../../../src/project.mjs';
import { fixtures, inspectProject, readTransfer, scoreTransfer } from '../transfer.mjs';
import { limits } from '../literal/records.mjs';

export const system = [
  'Decide whether the request can be fulfilled by changing exactly one listed control.',
  'Return only JSON: an array of the exact control ID and the new absolute value, or null to decline.',
  'Rows give ID, type, current value and optional metadata. Numbers use the listed unit and inclusive range.',
  'Use a JSON boolean for Bool. For String use literal text. hex6 requires #RRGGBB.',
  'Choices pair a label with a value. Use the value. The also list names other affected exports.',
  'Decline ambiguous, unsupported or already satisfied requests, read-only edits and conflicting constraints.',
  'Do not approximate, make partial edits or explain.',
].join(' ');

// Identical for every target. No enumeration of IDs, ranges, types or answers.
export const grammar = String.raw`root ::= "null" | "[" str "," value "]"
value ::= str | number | "true" | "false"
str ::= "\"" ([^"\\\x00-\x1f] | "\\" (["\\/bfnrt] | "u" hex hex hex hex))* "\""
hex ::= [0-9a-fA-F]
number ::= "-"? ("0" | [1-9] [0-9]*) ("." [0-9]+)? ([eE] [+-]? [0-9]+)?`;
export const seed = 17;
export const size = text => ({ bytes: Buffer.byteLength(text), sha256: hash(text) });

function project(target, scene) {
  const independent = inspectProject(target, scene);
  const path = mkdtempSync(join(tmpdir(), 'riffglass-chooser-'));
  try {
    for (const [name, text] of scene.files) {
      const file = resolve(path, name);
      assert.ok(!name.startsWith('@') && file.startsWith(path + sep));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text, { flag: 'wx' });
    }
    const sdk = openProject(path);
    const { sheetRevision, ...sheet } = sdk.controlSheet(target);
    assert.equal(sheet.target, target);
    const ids = Object.entries(independent.targets).filter(([, names]) => names.includes(target)).map(([id]) => id);
    assert.deepEqual(sheet.rows.map(([id]) => id).sort(), ids.sort());
    for (const [id, , value, settings] of sheet.rows) {
      assert.equal(value, independent.values[id]);
      assert.deepEqual([target, ...(settings?.also ?? [])].sort(), independent.targets[id]);
    }
    return { independent, sheet, sheetRevision,
      propose: selection => sdk.proposeControl(target, { sheetRevision, selection }) };
  } finally {
    // No project exists on disk during inference or scoring.
    rmSync(path, { recursive: true, force: true });
  }
}

export function prepare(bytes, { starters = false, pilot, offset = 0 } = {}) {
  const cases = readTransfer(bytes, { starters });
  assert.ok(Number.isSafeInteger(offset) && offset >= 0);
  if (pilot === undefined) assert.equal(offset, 0, 'An offset requires a D2 pilot.');
  else assert.ok(!starters && Number.isSafeInteger(pilot) && pilot > 0 && offset + pilot <= cases.length,
    'Pilot slices are confined to the published transfer.');
  const scenes = fixtures({ starters });
  const projects = Object.fromEntries(Object.entries(scenes).map(([name, scene]) => [name, project(name, scene)]));
  const schedule = cases.slice(offset, offset + (pilot ?? cases.length));
  const inputs = schedule.map(({ target, request }) =>
    ({ system, grammar, seed, prompt: JSON.stringify({ sheet: projects[target].sheet, request }) }));
  const dataset = { study: starters ? 'starters' : 'transfer', pilot: pilot !== undefined, offset,
    requestsSha256: hash(bytes), seed, system: size(system), grammar: size(grammar),
    projects: Object.fromEntries(Object.entries(projects).map(([name, { independent, sheet, sheetRevision }]) =>
      [name, { sheetRevision, sheet: size(JSON.stringify(sheet)), rows: sheet.rows.length,
        files: Object.fromEntries([...independent.files].map(([file, text]) => [file, hash(text)])) }])),
    schedule: schedule.map(({ id, target, request }, i) => ({
      id, target, request: size(request), prompt: size(inputs[i].prompt),
    })) };
  return { dataset, projects, schedule, inputs };
}

export function decision(answer) {
  const { stop, text } = answer;
  if (stop === 'interrupted') return { status: 'interrupted' };
  if (['input_limit', 'abort', 'maxTokens'].includes(stop) || answer.input > limits.inputTokensPerAttempt ||
      answer.output > limits.outputTokensPerAttempt) return { status: 'budget' };
  if (answer.incomplete || answer.error || !['eogToken', 'stopGenerationTrigger'].includes(stop)) return { status: 'error' };
  if (answer.calls !== 1 || typeof text !== 'string') return { status: 'invalid' };
  let selection;
  try { selection = JSON.parse(text); } catch { return { status: 'invalid' }; }
  if (selection === null) return { status: 'decline', selection };
  if (!Array.isArray(selection) || selection.length !== 2 || typeof selection[0] !== 'string' ||
      !(typeof selection[1] === 'string' || typeof selection[1] === 'boolean' || Number.isFinite(selection[1]))) {
    return { status: 'invalid' };
  }
  return { status: 'select', selection };
}

export function score(project, expect, answer) {
  const choice = decision(answer);
  if (!Object.hasOwn(choice, 'selection')) return { choice, literal: false, strict: false };
  let response;
  try { response = project.propose(choice.selection); }
  catch (error) {
    return { choice, response: { status: 'error', code: error.code ?? 'Unknown' }, literal: false, strict: false };
  }
  // A rejected guess is never an intentional refusal. Check every proposal
  // against the original source span and complete graph using the transfer judge.
  const result = scoreTransfer(project.independent, expect, response);
  const coherent = choice.status === 'decline' ? response.status === 'declined' :
    response.status === 'proposed' && response.id === choice.selection[0] && response.value === choice.selection[1];
  return { choice, response, ...result, literal: coherent && result.literal, strict: coherent && result.strict };
}
