import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { Box3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { composeModel, layoutModel, repaintModel } from 'riffglass';
import { encodeGlb, graphics, meshBuffers } from '../../../src/artifacts.mjs';
import { compile, reachable } from '../../../src/compiler.mjs';
import { partContacts } from '../../../src/part-contact.mjs';
import { core, hash } from '../../../src/project.mjs';
import { verifyModel } from '../judge.mjs';
import { limits } from '../literal/records.mjs';
import { input, seed } from './cards.mjs';
import { nextColor, normal, parse, readSuite, reference, schema } from './cases.mjs';

const keys = p => p.row ? Array.from({ length: p.row.count }, (_, i) => 'copy' + (i + 1) + '/' + p.id) : [p.id];
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, label + ' expected ' + b + ', got ' + a);
const sourceHash = text => ({ bytes: Buffer.byteLength(text), sha256: hash(text) });

function evaluate(source) {
  const program = compile('main.rg', () => source);
  const { id } = program.exports.get('Model');
  return core.createEvaluator([...reachable(program, id)]).evaluate(id);
}

function semantics(plan, goal) {
  assert.equal(plan.height, goal.height, 'overall height');
  assert.equal(plan.parts.length, goal.parts.length, 'group count');
  for (const p of goal.parts) {
    const q = plan.parts.find(r => r.id === p.id);
    assert.ok(q, 'missing group ' + p.id);
    for (const k of ['shape', 'color']) assert.equal(q[k], p[k], p.id + ' ' + k);
    if (p.place) assert.deepEqual(q.place, p.place, p.id + ' support and side');
    else assert.ok(q.at?.every(n => n === 0), p.id + ' origin');
    assert.equal(q.row?.count ?? 1, p.row?.count ?? 1, p.id + ' count');
    if (p.row) assert.equal(q.row.axis ?? 'x', p.row.axis, p.id + ' axis');
  }
}

function geometry(mesh, goal, target) {
  const [lo, hi] = graphics.bounds(mesh)[1];
  near(hi - lo, goal.height, 1e-8 * goal.height, 'height');
  const expected = goal.parts.flatMap(keys).sort();
  assert.deepEqual(mesh.map(p => p.key).sort(), expected, 'physical keys');
  const bounds = {};
  for (const p of goal.parts) for (const key of keys(p)) {
    const part = mesh.find(r => r.key === key);
    assert.equal(part.color, p.color, key + ' color');
    const box = graphics.bounds([part]);
    if (target) box.flat().forEach((v, i) => near(v, target[key].flat()[i], 1e-6 * goal.height, key + ' bounds'));
    bounds[key] = box;
  }
  return bounds;
}

function contacts(mesh, goal) {
  const pieces = goal.parts.flatMap(p => keys(p).map(key => ({ key, place: p.place })));
  let touches = 0, gaps = 0;
  for (const [i, a] of pieces.entries()) for (const b of pieces.slice(i + 1)) {
    const edge = a.place?.part === b.key ? a.place : b.place?.part === a.key ? b.place : null;
    const pair = [a.key, b.key], label = pair.join(' / ');
    const result = partContacts(mesh, pair);
    assert.ok(result.checked === 1 && !result.unchecked && result.shown.length === 1, label + ' incomplete contact query');
    const [hit] = result.shown;
    assert.equal(hit.kind, edge ? 'touch' : 'gap', label + ' relation');
    if (edge) {
      assert.deepEqual(hit.touchAxes, [normal[edge.side]], label + ' normal');
      touches++;
    } else gaps++;
  }
  assert.equal(touches, mesh.length - 1);
  return { touches, gaps };
}

function repaint(plan, source, mesh, id) {
  const saved = structuredClone(plan);
  const edit = repaintModel(plan, 'Repaint id ' + id + ' ' + nextColor + '.');
  assert.deepEqual(saved, plan, 'repaint mutated parent plan');
  const group = saved.parts.find(p => p.id === id);
  const { color } = group;
  group.color = nextColor;
  assert.deepEqual(edit, { plan: saved, id, before: color, after: nextColor }, 'unexpected plan changes');
  const control = 'const color_' + id + ': String = control("' + color + '")';
  const changed = composeModel(edit.plan);
  assert.ok(source.includes(control) && changed === source.replace(control, control.replace(color, nextColor)),
    'expected exactly one literal change');
  const selected = new Set(keys(group));
  const expected = mesh.map(p => selected.has(p.key) ? { ...p, color: nextColor } : p);
  const repainted = evaluate(changed);
  assert.ok(isDeepStrictEqual(repainted, expected), 'repaint affected geometry, finish, or another color');
  return { source: sourceHash(changed), mesh: repainted };
}

// The common reader checks validator errors, triangle count, global bounds
// and palette. Also inspect each part by the persistent key in the editable file.
async function exportsFor(mesh) {
  const data = meshBuffers(mesh);
  const standard = await verifyModel(encodeGlb(data, 'Model'), mesh);
  const bytes = encodeGlb(data, 'Model', undefined, { editable: true });
  const editable = await verifyModel(bytes, mesh);
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  scene.updateMatrixWorld(true);
  const pending = new Map(mesh.map(p => [p.key, p]));
  scene.traverse(node => {
    if (!node.isMesh) return;
    const key = node.userData.riffglassPart, part = pending.get(key);
    assert.ok(part, 'unexpected or duplicated editable node');
    pending.delete(key);
    assert.equal('#' + node.material.color.getHexString(), part.color, key + ' editable color');
    const box = new Box3().setFromObject(node, true);
    graphics.bounds([part]).forEach(([min, max], k) => {
      near(box.min.getComponent(k), min, 1e-5, key + ' editable min');
      near(box.max.getComponent(k), max, 1e-5, key + ' editable max');
    });
  });
  assert.equal(pending.size, 0, 'missing editable node');
  return { standard, editable };
}

async function check(plan, goal, id, result, target) {
  result.status = 'api';
  const source = composeModel(plan);
  result.source = sourceHash(source);
  result.status = 'compile';
  const mesh = evaluate(source);
  result.compiled = true;
  result.status = 'semantics';
  semantics(plan, goal);
  result.status = 'geometry';
  result.bounds = geometry(mesh, goal, target);
  result.status = 'contacts';
  result.pairs = contacts(mesh, goal);
  result.status = 'repaint';
  const changed = repaint(plan, source, mesh, id);
  result.repaint = { id, source: changed.source };
  result.status = 'glb';
  result.glb = { before: await exportsFor(mesh), after: await exportsFor(changed.mesh) };
  result.status = 'pass';
}

// Build the reference before inference. The high-level API is only invoked
// on the layout arm's submitted object, never to create a grading key.
export async function prepare(bytes, digest) {
  const requests = readSuite(bytes, digest);
  const schedule = [], inputs = [], references = new Map();
  const counts = { supported: 0, refusal: 0 };
  for (const { id, brief, expected } of requests) {
    const kind = expected === null ? 'refusal' : 'supported';
    if (expected) {
      const plan = reference(expected);
      const result = {};
      await check(plan, plan, expected.repaint, result);
      references.set(id, { plan, result });
    }
    const order = counts[kind]++ % 2 ? ['layout', 'compose'] : ['compose', 'layout'];
    for (const arm of order) {
      const message = input(arm, brief);
      inputs.push(message);
      schedule.push({ id, kind, arm, seed, prompt: sourceHash(message.prompt) });
    }
  }
  return { requestsSha256: digest, schedule, inputs, references };
}

export async function score(book, index, answer) {
  const { id, arm, kind } = book.schedule[index];
  const skipped = status => ({ status, completed: false, schemaValid: false });
  if (answer.stop === 'interrupted') return skipped('interrupted');
  if (['abort', 'input_limit', 'maxTokens'].includes(answer.stop) || answer.input > limits.inputTokensPerAttempt ||
    answer.output > limits.outputTokensPerAttempt || answer.promptTokens > limits.inputTokensPerAttempt ||
    answer.contextMs + answer.inferenceMs > 1000 * limits.secondsPerAttempt) return skipped('budget');
  if (answer.incomplete || answer.error || answer.calls !== 1 ||
      !['eogToken', 'stopGenerationTrigger'].includes(answer.stop)) return skipped('error');
  const result = { completed: true, schemaValid: false, status: 'json' };
  try {
    assert.ok(typeof answer.text === 'string' && Buffer.byteLength(answer.text) <= 16384, 'invalid answer size');
    const value = parse(answer.text);
    result.status = 'schema';
    result.decision = schema(arm, value);
    result.schemaValid = true;
    if (result.decision === 'decline') result.status = kind === 'refusal' ? 'pass' : 'declined';
    else if (kind === 'refusal') result.status = 'attempted';
    else {
      result.status = 'api';
      const plan = arm === 'layout' ? layoutModel(value) : value;
      const ref = book.references.get(id);
      await check(plan, ref.plan, ref.result.repaint.id, result, ref.result.bounds);
    }
  } catch (error) {
    result.failure = { code: error.code ?? error.name, reason: error.message.split('\n')[0].slice(0, 240) };
  }
  return result;
}
