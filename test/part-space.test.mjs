import assert from 'node:assert/strict';
import test from 'node:test';
import { compile, reachable } from '../src/compiler.mjs';
import { applyControlPatch } from '../src/control-value.mjs';
import { partSpace } from '../src/part-space.mjs';
import { core } from '../src/project.mjs';
import { partSheet, proposeControl } from '../src/project-controls.mjs';

const target = 'Model', path = 'main.rg';
function setup(body, imports = {}) {
  const sources = new Map([[path, body + '\nexport Model to "model.glb"\n'], ...Object.entries(imports)]);
  const program = compile(path, file => sources.get(file));
  const project = {
    program, manifest: {}, target(name) { return program.exports.get(name); },
    plan() { assert.fail('Describing static parts must never plan a model'); },
  };
  const describe = () => partSpace(project, sources, target);
  const parts = () => {
    const { id } = project.target(target);
    return core.createEvaluator([...reachable(program, id)]).evaluate(id);
  };
  return { project, sources, describe, parts };
}

function compare(fixture, expected) {
  const result = fixture.describe();
  assert.deepEqual(result, {
    target, unit: 'm', columns: ['part', 'shape', 'at', 'dimensions', 'paint'], rows: expected,
  });
  const parts = fixture.parts();
  assert.equal(parts.length, expected.length);
  for (const [index, [key, , at, dims, paint]] of result.rows.entries()) {
    const part = parts[index];
    assert.equal(part.key, key);
    if (paint !== null) assert.equal(part.color, paint);
    const size = dims.radius === undefined ? [dims.width, dims.height, dims.depth] :
      [2 * dims.radius, dims.height ?? 2 * dims.radius, 2 * dims.radius];
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(Math.abs(part.center[axis] - at[axis]) < 1e-12, key);
      assert.ok(Math.abs(part.size[axis] - size[axis]) < 1e-12, key);
    }
  }
}

const x = 'const offset: Length = control(-0.2m, min = -0.5m, max = 0.5m, step = 0.01m)';
const fixed = 'const Stand = box(1m, 0.1m, 0.3m).paint("#2a5B86").namedPart("stand")';

test('static context includes fixed siblings and respects checked bindings, argument order and slash keys', () => {
  const fixture = setup([
    'use "frame.rg"', x, fixed, 'const depth = 0.3m', 'const ink: String = control("#AACCdd")',
    'const Handle = roundedBox(radius = 0.02m, depth = depth, height = 0.4m, width = 0.1m)',
    'const Painted = Handle.paint(hex = ink).namedPart(key = "case/arm").at(z = -0.12m, x = offset, y = 0.25m)',
    'const Model = merge([Stand, merge([Painted, Bead]), Stem, Cap])',
  ].join('\n'), { 'frame.rg': [
    'const offset = 0.2m', 'const ink = "#ABCDef"',
    'pub const Bead = sphere(0.09m).at(offset, 0.45m, 0.1m).paint(ink).namedPart("bead").smooth()',
    'pub const Stem = cylinder(height = 0.4m, radius = 0.08m).namedPart("stem").at(0m, 0.25m, 0m)',
    'pub const Cap = cone(0.07m, 0.5m).at(0m, 0.7m, 0m).paint("#123456").material().namedPart("cap")',
  ].join('\n') });
  const expected = [
    ['stand', 'box', [0, 0, 0], { width: 1, height: 0.1, depth: 0.3 }, '#2a5b86'],
    ['case/arm', 'roundedBox', [-0.2, 0.25, -0.12], { width: 0.1, height: 0.4, depth: 0.3, bevel: 0.02 }, '#aaccdd'],
    ['bead', 'sphere', [0.2, 0.45, 0.1], { radius: 0.09 }, '#abcdef'],
    ['stem', 'cylinder', [0, 0.25, 0], { radius: 0.08, height: 0.4 }, null],
    ['cap', 'cone', [0, 0.7, 0], { radius: 0.07, height: 0.5 }, '#123456'],
  ];
  compare(fixture, expected);
  const result = fixture.describe();
  result.rows[0][2][0] = 12;
  result.rows[1][3].bevel = 10;
  assert.deepEqual(fixture.describe().rows, expected);
  assert.deepEqual(partSheet(fixture.project, fixture.sources, target).rows.map(row => row.slice(0, 2)),
    [['case/arm', 'x'], ['case/arm', 'color']]);
});

test('signed centimetre adjustments and millimetre diameters agree after checked edits in metres', () => {
  const fixture = setup([x, 'const size: Length = control(0.14m, min = 0.08m, max = 0.4m, step = 0.01m)',
    'const Model = cylinder(size, 0.4m).at(offset, 0.22m, -0.125m).namedPart("peg")'].join('\n'));
  const { project, sources } = fixture;
  const { sheetRevision } = partSheet(project, sources, target);
  for (const [part, value, radius] of [
    [['peg', 'x', 'by', '-12cm'], -0.32, 0.14],
    [['peg', 'x', 'by', '+75mm'], -0.125, 0.14],
    [['peg', 'diameter', '340mm'], -0.2, 0.17],
  ]) {
    const change = proposeControl(project, sources, target, { part, sheetRevision });
    assert.equal(change.status, 'proposed');
    const body = applyControlPatch(sources.get(path), change).split('\nexport ')[0];
    compare(setup(body), [['peg', 'cylinder', [value, 0.22, -0.125], { radius, height: 0.4 }, null]]);
  }
});

test('authored translation and radius are independent of tessellated bounds', () => {
  const fixture = setup('const Model = cylinder(1m, 2m, sides = 7).at(-0.1m, 0m, 0m).namedPart("base")');
  assert.deepEqual(fixture.describe().rows, [['base', 'cylinder', [-0.1, 0, 0], { radius: 1, height: 2 }, null]]);
  const [part] = fixture.parts();
  assert.ok(part.center[0] > -0.1);
  assert.ok(part.size[0] < 2);
  assert.equal(part.size[1], 2);
});

function declined(result) {
  assert.deepEqual(Object.keys(result), ['target', 'reason']);
  assert.ok(result.reason.length > 0);
}

test('unsupported transforms, computed fields and ambiguous names never yield partial rows', () => {
  for (const item of [
    'Stand', 'Stand.at(0m, 0m, 0m)', 'sphere(1m).namedPart("stand")', 'sphere(1m)',
    'sphere(1m).namedPart("bad/key/")', 'sphere(1m).namedPart(name)', 'sphere(-1m).namedPart("bad")',
    'sphere(1m + 2m).namedPart("ball")', 'sphere(1m).namedPart("ball").at(offset + 0.1m, 0m, 0m)',
    'sphere(1m).namedPart("ball").at(alias, 0m, 0m)', 'sphere(1m).namedPart("ball").paint("blue")',
    'sphere(1m).namedPart("ball").material(2)', 'sphere(1m).namedPart("ball").smooth(0deg)',
    'sphere(0.2m, 512, 10).namedPart("large")', 'cone(0.001m, 0.001m).namedPart("small")',
    'sphere(1m).namedPart("ball").at(-10001m, 0m, 0m)', 'roundedBox(1m, 1m, 1m, 0.6m).namedPart("bad")',
    'torus(1m, 0.2m).namedPart("ring")', 'merge([sphere(1m).namedPart("ball")]).at(1m, 0m, 0m)',
    ...['.rotate(0deg, 60deg, 0deg)', '.fitSize(2m)', '.row(2)', '.place(Stand, "above")',
      '.at(0m, 0m, 0m).at(0m, 1m, 0m)', '.paint("#123456").paint("#123456")', '.namedPart("new")']
      .map(method => 'sphere(1m).namedPart("ball")' + method),
  ]) {
    const body = [x, fixed, 'const name = "ball"', 'const alias = offset',
      'const Model = merge([Stand, ' + item + '])'].join('\n');
    declined(setup(body).describe());
  }
  declined(setup('fn box(x: Length) -> Mesh { return sphere(x) }\nconst Model = box(1m).namedPart("ball")').describe());
});

test('refuse missing targets, alias cycles and over-budget lists as a whole', () => {
  const fixture = setup(fixed + '\nconst Model = Stand');
  declined(partSpace(fixture.project, fixture.sources, 'Missing'));
  // The compiler ordinarily rejects cycles. Check termination even on a damaged binding.
  const model = fixture.project.program.declarations.get('main.rg#Model');
  model.value.binding = model.id;
  declined(fixture.describe());
  let leaf = fixture.project.program.declarations.get('main.rg#Stand').value;
  for (let i = 0; i < 2048; i++) {
    leaf = { kind: 'call', builtin: 'merge', bound: [{ value: { kind: 'list', items: [leaf] } }] };
  }
  model.value = leaf;
  declined(fixture.describe());
  const list = n => Array.from({ length: n }, (_, i) => 'sphere(1m).namedPart("item' + i + '")').join(', ');
  assert.equal(setup('const Model = merge([' + list(128) + '])').describe().rows.length, 128);
  declined(setup('const Model = merge([merge([' + list(128) + ']), sphere(1m).namedPart("extra")])').describe());
});
