// Differential tests on synthetic programs only. No route or benchmark is started.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { program } from './plan.mjs';

const [before, after, mode] = process.argv.slice(2);
assert.ok(before && after && ['dispatch', 'classified', 'interaction'].includes(mode),
  'Use check.mjs BASE CANDIDATE dispatch|classified|interaction');

async function load(directory) {
  const source = file => import(pathToFileURL(resolve(directory, 'src', file + '.mjs')));
  const { compile, encodeProgram } = await source('compiler');
  const core = (await source('core')).createCore();
  function plan(text) {
    const files = typeof text === 'string' ? { 'main.rg': text } : text;
    const declarations = [...compile('main.rg', path => files[path]).declarations];
    const { language, usedNames } = encodeProgram(declarations);
    return { declarations, language: JSON.parse(language), usedNames };
  }
  function run(declarations, name = 'Output') {
    return core.createEvaluator(declarations).evaluate('main.rg#' + name);
  }
  const layout = (plans, value) => core.createEvaluator(plans).layout('main.rg#probe', value);
  return { plan, run, layout };
}

const reference = await load(before), candidate = await load(after);
function samePlan(a, b) {
  assert.deepEqual(b.usedNames, a.usedNames);
  const before = program(JSON.stringify(a.language)), after = program(JSON.stringify(b.language));
  assert.equal(before.digest, after.digest);
  assert.equal(after.bytes, before.bytes + 13 * (after.compact + after.interaction));
}
function same(text, name) {
  const a = reference.plan(text), b = candidate.plan(text);
  samePlan(a, b);
  const expected = reference.run(a.declarations, name);
  for (const plans of [b.declarations, b.language, a.language]) {
    assert.deepEqual(candidate.run(plans, name), expected);
  }
  return new Map(b.declarations).get('main.rg#' + (name ?? 'Output')).value;
}

const compact = mode === 'dispatch' ? undefined : 1;
const interaction = mode === 'interaction' ? 2 : undefined;

test('mark only resolved builtins and receiver types, preserving source argument order and defaults', () => {
  const point = same('const Output = point3(z = 3m, y = 2m, x = 1m).rotated(roll = 30deg)');
  assert.equal(point.dispatch, compact);
  assert.equal(point.target.dispatch, compact);
  assert.deepEqual(point.target.bound.map(arg => arg.index), [2, 1, 0]);
  assert.deepEqual(point.bound.map(arg => arg.index), [2, 0, 1]);
  assert.equal(same('const Output = [1, 2].at(1)').dispatch, compact);
  assert.equal(same('const Output = box(1m, 2m, 3m).at(1m, 2m, 3m)').dispatch, undefined);
  assert.equal(same('const Output = box(1m, 2m, 3m).scale(2, 2, 2)').dispatch, undefined);
  assert.equal(same('const Output = hudBar(0.25, 0, 0, 0.6, 0.3)').dispatch, interaction);
  assert.equal(same('const Output = hudText("Quiet", 0, 0)').dispatch, interaction);
  assert.equal(same('const Output = Option.Some(3)').dispatch, undefined);
  assert.equal(same('enum Steps { scale(n: Int) } const Output = Steps.scale(1)').dispatch, undefined);
  const shadowed = same({ 'main.rg': 'use "math.rg" const Output = abs(-3)',
    'math.rg': 'pub fn abs(n: Int) -> Int { return n - 5 }' });
  assert.equal(shadowed.dispatch, undefined);
  assert.equal(shadowed.binding, 'math.rg#abs');
  assert.equal(same('fn point3(n: Int) -> Int { return n + 1 } const Output = point3(3)').dispatch, undefined);
  assert.equal(same('fn hudBar(n: Int) -> Int { return n } const Output = hudBar(3)').dispatch, undefined);
});

test('signed angles, rounding, nested lists, list snapshots and lexical closures', () => {
  for (const expression of ['round(-2.5)', 'roundUp(-0.1)', 'angleDelta(0deg, 180deg)', 'atan2(0, 0)',
    'text(-0.002, 2)', 'point3(3m, 4m, -3m).yawTo(point3(3m, 2m, -3m))',
    '[[1, 2]].append([3, 4]).concat([[5]])', '[1, 2].updated(-1, 3)', 'range(4).at(9)',
    'range(5).map(a => [1, 2].map(b => a * 10 + b)).filter(c => c.length() == 2)']) {
    same('const Output = ' + expression);
  }
  same('fn first<T>(entries: List<T>) -> Option<T> { return entries.at(0) } const Output = first([1, 2])');
  same(`
    record Snapshot(items: List<Int>)
    fn build() -> List<Int> {
      var entries: List<Int> = []
      entries = entries.append(8)
      let first = Snapshot(entries)
      entries = entries.append(9)
      return first.items.concat(entries)
    }
    const Output = build()`);
});

test('typed collision, rigid motion and screen queries agree with the original and old plans', () => {
  const setup = `
    const origin = point3(0m, 0m, 0m)
    const boxSize = point3(1m, 0.1m, 1m)
    const floor = boxCollider("floor", point3(0m, -0.1m, 0m), boxSize).withContact(rolling = 0.12)
    const world = collisionWorld([floor])
    const ball = sphereBody("ball", point3(0m, 0.25m, 0m), 0.125m).withVelocity(point3(0.2m, 0m, 0m)).withSpin(1deg, 2deg, 3deg)
    const focus = point3(0m, 0m, 2m)
    const eye = perspective(focus, origin, 40deg)
  `;
  for (const expression of ['world.castSphere(focus, origin, 0.05m)', 'world.simulateSpheres([ball], 50ms)',
    'world.overlapBox(origin, boxSize)', 'eye.project(origin)', 'eye.unproject(0.5, 0.5, 1m)',
    'ball.node(box(1m, 1m, 1m))', 'body("box", origin, boxSize).withVelocity(focus).push(focus).movedTo(origin)',
    'walker(origin, point3(0.3m, 1m, 0.3m)).movedTo(focus)', 'rampColliders("ramp", origin, boxSize)',
    'meshColliders("mesh", box(1m, 1m, 1m), origin)',
    'scene3d([object3d("cube", box(1m, 1m, 1m), origin)], eye).pick(0.5, 0.5)']) {
    assert.equal(same(setup + 'const Output = ' + expression).dispatch, interaction);
  }
  assert.equal(same(setup + 'const Output = eye.rolled(5deg)').dispatch, undefined);
});

function diagnostic(run) {
  try { run(); } catch (error) {
    assert.match(error.code, /^RG/);
    return { code: error.code, message: error.message, location: error.location };
  }
  assert.fail('Expected a diagnostic');
}

test('invalid types, named arguments and target-before-arguments faults keep the same location', () => {
  for (const text of ['const Output = point3(1, 2, 3)', 'const Output = [1].map(1)',
    'const Output = abs(nonsense = -2)', 'const Output = point3(1m, 0m, 0m).add(0m)']) {
    assert.deepEqual(diagnostic(() => candidate.plan(text)), diagnostic(() => reference.plan(text)));
  }
  for (const text of ['const Output = point3(10001m, 0m, 0m).scale(sqrt(-1))',
    'const Output = point3(z = 1m * sqrt(-1), y = 0m, x = 1m / 0)',
    'const Output = point3(1m, 2m, 3m).scale(10000)', 'const Output = range(4096).append(0)',
    'const Output = clamp(0, 9, 3)', 'const Output = hudBar(2, 0, 0, 0.2, 0.3)',
    'const Output = sphereBody("detached", point3(0m, 0m, 0m), 0m)']) {
    const a = reference.plan(text), b = candidate.plan(text);
    const expected = diagnostic(() => reference.run(a.declarations));
    assert.deepEqual(diagnostic(() => candidate.run(b.declarations)), expected);
    assert.deepEqual(diagnostic(() => candidate.run(b.language)), diagnostic(() => reference.run(a.language)));
  }
});

test('host-injected prepared image data still fails on all four fast paths', () => {
  for (const [result, expression] of [
    ['Int', 'round(dispatch)'],
    ['Point3', 'point3(1m, 2m, 3m).scale(dispatch)'],
    ['HudItem', 'hudBar(dispatch, 0, 0, 1, 1)'],
    ['BoxCollider', 'boxCollider("floor", point3(0m, 0m, 0m), point3(1m, 1m, 1m)).withContact(rolling = dispatch)'],
  ]) {
    const source = 'fn probe(dispatch: Float) -> ' + result + ' { return ' + expression + ' }';
    const a = reference.plan(source), b = candidate.plan(source);
    samePlan(a, b);
    const sky = { rgbe: [55, 70, 81, 128] };
    for (const form of ['declarations', 'language']) {
      const expected = diagnostic(() => reference.layout(a[form], sky));
      assert.equal(expected.code, 'RG435');
      assert.deepEqual(diagnostic(() => candidate.layout(b[form], sky)), expected);
    }
  }
});

test('the 120,000 unit layout limit still charges each copied list element', () => {
  const source = `
    fn probe(n: Int) -> Int {
      let list = range(2048)
      var total = 0
      for i in range(n) { total = total + list.concat(list).length() }
      return total
    }`;
  const a = reference.plan(source), b = candidate.plan(source);
  for (const form of ['declarations', 'language']) {
    assert.equal(reference.layout(a[form], 29), 29 * 4096);
    assert.equal(candidate.layout(b[form], 29), 29 * 4096);
    const expected = diagnostic(() => reference.layout(a[form], 30));
    assert.equal(expected.code, 'RG303');
    assert.deepEqual(diagnostic(() => candidate.layout(b[form], 30)), expected);
  }
});

test('the sky receiver remains on the ordinary method path and accepts prepared sky data', () => {
  const source = `
    fn probe(image: Texture) -> Scene3D {
      let at = point3(0m, 0m, 0m)
      let eye = perspective(point3(0m, 0m, 2m), at, 40deg)
      let cube = object3d("cube", box(1m, 1m, 1m), at)
      return scene3d([cube], eye).lit(point3(1m, 2m, 3m)).withSkyImage(image)
    }`;
  const a = reference.plan(source), b = candidate.plan(source);
  samePlan(a, b);
  const sky = { width: 4, height: 4, rgbe: Array(64).fill(128) };
  for (const form of ['declarations', 'language']) {
    assert.deepEqual(candidate.layout(b[form], sky), reference.layout(a[form], sky));
  }
});
