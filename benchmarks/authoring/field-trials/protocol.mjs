import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { parse } from '../layout-trials/cases.mjs';
import { limits } from '../literal/records.mjs';
import { asset, checkEdit, targets } from './assets.mjs';

export const seed = 17;
export const system = [
  'Change exactly one control of the saved 3D model. Reply with one JSON array only.',
  'Reply null if ambiguous, unsupported, conflicting, already satisfied or needing multiple controls.',
  'Never approximate, clamp, or explain.',
].join(' ');

export const rules = [
  'Each control ID is main.rg#name. namedPart gives the part key and paint sets color.',
  'Box arguments are width, height, depth. Cylinder arguments are radius, height. Diameter is twice radius.',
  'The at arguments are center x, y, z. Positive directions are right, up, front respectively.',
  'Sheet lengths and inclusive ranges are in metres. 1m = 100cm = 1000mm. Use #RRGGBB colors.',
  'The also list names other exports affected. They may change unless explicitly protected.',
].join(' ');

const typed = 'Return [id,value] using the exact full ID and an absolute JSON number in metres or quoted color.';
export const cards = {
  typed, annotated: typed + ' The binding column gives [part,field] for each ID.',
  part: 'Return [part,field,value] for an absolute value or [part,field,"by",delta] for a relative length.' +
    ' Quote every item. Lengths must include m, cm or mm. For delta include a + or - sign.' +
    ' A radius row also accepts field diameter with a diameter amount. Colors are absolute.',
};

// One syntax-only grammar for all arms. No enumeration of keys, units or values.
export const grammar = [
  'root ::= "null" | "[" ws value ws "," ws value ws ("," ws value ws ("," ws value ws)?)? "]"',
  'value ::= str | number',
  'str ::= "\\"" [a-zA-Z0-9_#.+ -]* "\\""',
  'number ::= "-"? ("0" | [1-9] [0-9]*) ("." [0-9]+)? ([eE] [+-]? [0-9]+)?',
  'ws ::= [ \\t\\r\\n]*',
].join('\n');
export const arms = Object.keys(cards);
const orders = ['012', '120', '201', '210', '102', '021'];

export function input(project, arm, request) {
  const { sheetRevision, ...sheet } = project.sheets[arm];
  const prompt = [rules, cards[arm], 'main.rg\n' + project.source, 'Sheet\n' + JSON.stringify(sheet),
    'Request\n' + request].join('\n\n');
  return { system, prompt, grammar, seed };
}

function exactKeys(item, keys) {
  assert.ok(item && typeof item === 'object' && !Array.isArray(item));
  assert.deepEqual(Object.keys(item).sort(), keys.sort());
}

export function readRequests(bytes, sha256) {
  assert.ok(bytes.length <= 65536, 'expected up to 64 KiB');
  assert.equal(hash(bytes), sha256, 'Request digest mismatch');
  const cases = parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  assert.ok(Array.isArray(cases) && cases.length === 16);
  const ids = new Set(), texts = new Set();
  const prose = s => typeof s === 'string' && s.trim() && s.isWellFormed() && !s.includes('\0') && Buffer.byteLength(s) <= 512;
  for (const c of cases) {
    const negative = c?.expected === null;
    exactKeys(c, ['id', 'target', 'request', 'expected', ...(negative ? ['reason'] : [])]);
    assert.ok(typeof c.id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(c.id) && !ids.has(c.id), 'invalid or duplicate ID');
    assert.ok(targets.includes(c.target) && prose(c.request) && !texts.has(c.request.trim()), 'invalid or duplicate request');
    ids.add(c.id);
    texts.add(c.request.trim());
    if (negative) assert.ok(prose(c.reason));
    else exactKeys(c.expected, ['part', 'field', 'value']);
  }
  return cases;
}

function validate(cases, project) {
  const subset = cases.filter(c => c.target === project.target);
  const edits = subset.map(c => c.expected).filter(Boolean), used = new Set();
  assert.ok(subset.length === 8 && edits.length === 6);
  for (const { part, field, value } of edits) {
    const f = project.fields.find(row => row.key === part && row.field === field);
    assert.ok(f && !used.has(f.id), 'expected six distinct offered fields');
    used.add(f.id);
    assert.notEqual(value, f.value);
    if (field === 'color') assert.ok(typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value));
    else assert.ok(Number.isFinite(value) && Number(value.toFixed(2)) === value && value >= f.range[0] && value <= f.range[1]);
  }
  assert.equal(edits.filter(e => e.field === 'color').length, 1);
  assert.equal(edits.filter(e => e.field.length === 1).length, 2);
  assert.ok(edits.some(e => e.field === 'radius'));
}

export async function prepare(bytes, sha256) {
  const cases = readRequests(bytes, sha256), projects = {}, schedule = [], inputs = [];
  const counts = { refusal: 0 };
  for (const target of targets) {
    projects[target] = await asset(target);
    validate(cases, projects[target]);
    counts[target] = 0;
  }
  for (const { id, target, request, expected } of cases) {
    const order = orders[counts[expected ? target : 'refusal']++];
    for (const index of order) {
      const arm = arms[index], message = input(projects[target], arm, request);
      schedule.push({ id, target, kind: expected ? 'edit' : 'refusal', arm, prompt: hash(message.prompt) });
      inputs.push(message);
    }
  }
  return { cases, projects, schedule, inputs, sha256 };
}

function binding(project, part, choice) {
  if (!part) return project.fields.find(f => f.id === choice[0]);
  const field = choice[1] === 'diameter' ? 'radius' : choice[1];
  return project.fields.find(f => f.key === choice[0] && f.field === field);
}

// Distinguish a missing/invalid unit from a numerical mismatch. Do not
// infer why a valid measurement came out wrong, even for a factor of 100.
function unitError(part, choice) {
  const amount = choice.at(-1);
  if (!part) return !Number.isFinite(amount);
  const by = choice.length === 4;
  return typeof amount !== 'string' || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+) ?(?:m|cm|mm)$/.test(amount) ||
    (by && !/^[+-]/.test(amount));
}

export function score(book, index, answer) {
  const { target, arm } = book.schedule[index], project = book.projects[target];
  const { expected } = book.cases[Math.floor(index / arms.length)];
  return scoreField(project, arm, expected, answer);
}

// A host may lock exports from the visible request. Never credit a blocked
// attempt as a deliberate refusal, even if this guard prevents a change.
export async function scoreField(project, arm, expected, answer, preserveTargets) {
  const { target } = project;
  const result = { completed: false, valid: false };
  const finish = status => ({ ...result, status });
  if (answer.stop === 'interrupted') return finish('interrupted');
  if (['abort', 'maxTokens', 'input_limit'].includes(answer.stop) || answer.input > limits.inputTokensPerAttempt ||
      answer.output > limits.outputTokensPerAttempt || answer.promptTokens > limits.inputTokensPerAttempt ||
      answer.contextMs + answer.inferenceMs > 1000 * limits.secondsPerAttempt) return finish('budget');
  if (answer.incomplete || answer.error || answer.calls !== 1 ||
      !['eogToken', 'stopGenerationTrigger'].includes(answer.stop)) return finish('error');
  result.completed = true;
  let choice;
  try { choice = parse(answer.text); } catch { return finish('invalid'); }
  const named = arm === 'part', string = x => typeof x === 'string';
  if (choice !== null && (!Array.isArray(choice) || !string(choice[0]) ||
    !(string(choice.at(-1)) || Number.isFinite(choice.at(-1))) ||
    (named ? !string(choice[1]) || !(choice.length === 3 || choice.length === 4 && choice[2] === 'by') : choice.length !== 2))) {
    return finish('invalid');
  }
  const request = { sheetRevision: project.sheets[arm].sheetRevision, [named ? 'part' : 'selection']: choice };
  const selected = choice && binding(project, named, choice);
  result.valid = choice === null || !named || string(choice.at(-1));
  result.decision = choice === null ? 'decline' : 'attempt';
  result.fieldMatch = Boolean(expected && selected?.key === expected.part && selected.field === expected.field);
  const unit = selected && selected.range && unitError(named, choice);
  if (!result.valid) return finish(unit ? 'unit' : 'invalid');
  try {
    const guarded = preserveTargets ? { ...request, preserveTargets } : request;
    const proposal = project.sdk.proposeControl(target, guarded);
    result.proposal = proposal;
    if (choice === null) {
      assert.equal(proposal.status, 'declined');
      return finish(expected ? 'declined' : 'pass');
    }
    if (!expected) return finish('attempted');
    if (!result.fieldMatch) return finish('field');
    if (unit) return finish('unit');
    if (proposal.status !== 'proposed') return finish('blocked');
    const value = typeof proposal.value === 'string' ? proposal.value.toLowerCase() : proposal.value;
    if (value !== expected.value) return finish('value');
    result.checked = await checkEdit(project, guarded, proposal, expected);
    return finish('pass');
  } catch (error) {
    result.failure = { code: error.code ?? error.name, message: error.message.split('\n')[0].slice(0, 240) };
    return finish('check');
  }
}
