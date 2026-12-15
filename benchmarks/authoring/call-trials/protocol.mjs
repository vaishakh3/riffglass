// All prompts and reference observations are built before loading the model.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { compile } from '../../../src/compiler.mjs';
import { Diagnostic } from '../../../src/diagnostic.mjs';
import { parse, tokenize } from '../../../src/parser.mjs';
import { core, hash, loadProject } from '../../../src/project.mjs';
import { limits } from '../literal/records.mjs';
import { cases, grammar, seed, system } from './cases.mjs';

const file = 'main.rg';
const template = fileURLToPath(new URL('../../../templates/asset/', import.meta.url));
export const baseline = '3d70f210c1850cd9730c47c293869d6436df1555';
// First errors from the parent of ed2c969, with no notes. Keep the old
// location, excerpt and text fixed even if a later compiler changes them.
const generic = {
  dial: ['RG101', 'Expected ), found ":".', 28, 1],
  stamp: ['RG101', 'Unknown statement const.', 5, 5],
  vane: ['RG101', 'Expected ), found ":".', 24, 1],
  cabin: ['RG204', 'Expected Mesh, found List<Mesh>.', 21, 1],
  flag: ['RG204', 'Expected Node3D, found Mesh.', 22, 5],
  case: ['RG204', 'Expected Clip, found Scene3D.', 22, 5],
};

function feedback({ id, broken, line, before }) {
  const [code, message, column, length] = generic[id];
  const location = { file, line, column, length };
  const sources = new Map([[file, broken]]);
  assert.equal(broken.split('\n')[line - 1], before);
  const old = new Diagnostic(code, message, location).format(sources);
  try {
    compile(file, () => broken);
  } catch (error) {
    assert.ok(error instanceof Diagnostic);
    assert.deepEqual(error.location, location);
    assert.equal(error.notes.length, 1);
    assert.ok(error.notes[0]);
    const guided = error.format(sources);
    assert.equal(guided, old + '\n  ' + error.notes[0]);
    return { generic: old, guided };
  }
  assert.fail('Fixture already compiles: ' + id);
}

// Compile only a single binding. At evaluation time allow plain values,
// lists and these small constructors. Never accept another module, command,
// unbounded loop, input path, export, or arbitrary operation from an answer.
const calls = new Set(['box', 'cylinder', 'fin', 'merge', 'object3d', 'point3', 'sceneShot']);
function simple(node) {
  if (node.kind === 'list') return node.items.every(simple);
  if (node.kind === 'call') return node.callee.kind === 'name' && calls.has(node.callee.name) &&
    node.args.every(arg => simple(arg.value));
  return ['name', 'string', 'number'].includes(node.kind);
}

const digest = value => hash(JSON.stringify(value, (_, v) => typeof v === 'bigint' ? { bigint: String(v) } : v));
function observe(project) {
  const mesh = project.plan(project.target('Model')).value;
  const { value, fps } = project.plan(project.target('Film'));
  const film = core.timeline(value);
  const result = { parts: mesh.length, triangles: core.triangleCount(mesh), mesh: digest(mesh),
    seconds: core.show(film.duration), fps: core.show(fps) };
  if (result.seconds === '1' && result.fps === '12') {
    result.frames = Array.from({ length: 12 }, (_, i) => digest(film.sample(core.frameTime(i, fps))));
  }
  return result;
}

function check(item, text) {
  const invalid = reason => ({ status: 'invalid', compiled: false, reason });
  if (!/^[\x20-\x7e]{1,144}$/.test(text) || !text.trim()) return invalid('Expected one printable source line.');
  const source = item.broken.replace(item.before, () => text);
  const local = item.kind === 'binding';
  let compiled = false;
  try {
    const tokens = tokenize(file, text, true);
    if (tokens.some(t => t.kind === 'comment')) return invalid('Unexpected comment.');
    const declarations = parse(file, local ? 'fn f() -> Mesh {\n' + text + '\n}' : text);
    const bindings = local ? declarations[0].body : declarations;
    const binding = bindings[0];
    if (declarations.length !== 1 || bindings.length !== 1 || binding.kind !== (local ? 'let' : 'const') ||
        binding.pub || binding.name !== item.before.trim().split(/[: ]/)[1]) return invalid('Expected one immutable binding of the original name.');
    const project = loadProject(template, new Map(), { overlay: new Map([[file, source]]), fileBudget: 1 });
    compiled = true;
    if (!simple(binding.value)) return { compiled, status: 'unsupported', reason: 'Outside the constructor subset.' };
    if (local && !tokens.some(t => t.kind === 'name' && t.value === 'amount')) {
      return { compiled, status: 'incorrect', reason: 'Lost amount parameter.' };
    }
    return { compiled, observed: observe(project) };
  } catch (error) {
    if (!(error instanceof Diagnostic) && !/^RG[0-9]{3}$/.test(error.code)) throw error;
    return { compiled, status: 'diagnostic', code: error.code, reason: error.message, location: error.location ?? null, notes: error.notes ?? [] };
  }
}

export function prepare() {
  assert.deepEqual(cases.map(c => c.id), Object.keys(generic));
  const schedule = [], inputs = [], references = {};
  for (const [index, item] of cases.entries()) {
    const messages = feedback(item);
    const reference = check(item, item.after);
    assert.equal(reference.observed?.frames?.length, 12, 'Invalid reference for ' + item.id);
    references[item.id] = reference.observed;
    for (const arm of index % 2 ? ['guided', 'generic'] : ['generic', 'guided']) {
      const prompt = item.task + '\nReplace line ' + item.line + ' of main.rg.\n\n' + item.broken +
        '\nCompiler feedback\n' + messages[arm];
      inputs.push({ system, grammar, seed, prompt });
      schedule.push({ id: item.id, kind: item.kind, arm, seed, feedback: messages[arm], promptSha256: hash(prompt) });
    }
  }
  assert.equal(schedule.length, 12);
  return { schedule, inputs, references };
}

export function score(book, index, answer) {
  const { id } = book.schedule[index];
  const skipped = status => ({ compiled: false, status });
  if (answer.incomplete || answer.stop === 'error') return skipped(answer.stop);
  if (['input_limit', 'abort', 'maxTokens'].includes(answer.stop) ||
      answer.input > limits.inputTokensPerAttempt || answer.output > limits.outputTokensPerAttempt) return skipped('budget');
  if (answer.calls !== 1 || !['eogToken', 'stopGenerationTrigger'].includes(answer.stop)) return skipped('error');
  const result = check(cases.find(c => c.id === id), answer.text);
  if (!result.observed) return result;
  const expected = book.references[id];
  const differences = Object.keys(expected).filter(k => !isDeepStrictEqual(expected[k], result.observed[k]));
  return { ...result, status: differences.length ? 'incorrect' : 'pass', differences };
}
