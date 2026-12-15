import assert from 'node:assert/strict';
import test from 'node:test';
import { slots, source } from '../benchmarks/authoring/literal/asset.mjs';
import { compile } from '../src/compiler.mjs';
import { partFields } from '../src/part-fields.mjs';

const length = name => `const ${name}: Length = control(1m, min = 0.1m, max = 3m, step = 0.1m)`;
const ink = 'const ink: String = control("#357abc")';
const field = (part, name, id) => ({ part, field: name, id: 'main.rg#' + id });
function fields(body, modules = {}) {
  const main = body + '\nexport Model to "model.glb"\n';
  const program = compile('main.rg', file => file === 'main.rg' ? main : modules[file],
    undefined, name => name + '/main.rg');
  return partFields(program, 'Model');
}

test('find every direct part field in the literal study from the checked source alone', () => {
  const program = compile('main.rg', () => source('riffglass'));
  const rows = partFields(program, 'Model');
  const byId = (a, b) => a.id.localeCompare(b.id);
  assert.deepEqual(rows.toSorted(byId), slots.map(({ part, field: name, id }) => field(part, name, id)).sort(byId));
  rows[0].id = 'changed';
  assert.notEqual(partFields(program, 'Model')[0].id, 'changed');
  assert.deepEqual(partFields(program, 'Film'), []);
  assert.deepEqual(partFields(program, 'Missing'), []);
});

test('bound argument positions survive reordering, nested merges and imported controls with matching names', () => {
  const piece = name => [length('same'), `pub const ${name} = sphere(same).namedPart("${name}")`].join('\n');
  const result = fields([
    'use "a.rg"', 'use "b.rg"', ...['aa', 'bb', 'cc', 'xx', 'yy', 'zz'].map(length), ink,
    'const Block = box(depth = cc, width = aa, height = bb).namedPart(key = "body/base")',
    'const Painted = Block.paint(hex = ink).at(z = zz, y = yy, x = xx)',
    'const Model = merge([Painted, merge([A, B])])',
  ].join('\n'), { 'a.rg': piece('A'), 'b.rg': piece('B') });
  assert.deepEqual(result, [
    field('body/base', 'width', 'aa'), field('body/base', 'height', 'bb'), field('body/base', 'depth', 'cc'),
    field('body/base', 'x', 'xx'), field('body/base', 'y', 'yy'), field('body/base', 'z', 'zz'),
    field('body/base', 'color', 'ink'),
    { part: 'A', field: 'radius', id: 'a.rg#same' }, { part: 'B', field: 'radius', id: 'b.rg#same' },
  ]);
});

test('reject sharing within a declaration, across parts, in expressions and in film settings', () => {
  const head = [length('w'), length('h'), ink].join('\n');
  const good = [field('base', 'height', 'h')];
  for (const width of ['w', 'w + 0.1m']) {
    const body = `const Model = box(w, h, ${width}).paint(ink).material(emissive = ink).namedPart("base")`;
    assert.deepEqual(fields(head + '\n' + body), good);
  }
  const body = [head,
    'const Base = box(w, h, 1m).paint(ink).namedPart("base")',
    'const Other = cylinder(w, 1m).namedPart("other")',
    'const Model = merge([Base, Other])',
    'const spin = Model.turntable(2s, background = ink)',
    'video Film { sequence [spin] }', 'export Film to "film.mp4" at 24fps',
  ].join('\n');
  assert.deepEqual(fields(body), good);
  const dormant = [
    head, 'const Model = box(w, h, 1m).paint(ink).namedPart("base")',
    'fn unused() -> Length { if false { return w } return 1m }',
    'const Hidden = ink',
  ].join('\n');
  assert.deepEqual(fields(dormant), good);
});

test('omit every colliding key, indirect scalar and locked control without losing independent siblings', () => {
  const result = fields([
    'use "@vendor"', length('a'), length('b'), length('c'), length('d'), 'const indirect = d',
    'const A = sphere(a).namedPart("same")',
    'const B = sphere(b).namedPart("same")',
    'const C = cone(indirect, c).paint(locked).namedPart("cap")',
    'const Model = merge([A, B, C])',
  ].join('\n'), { '@vendor/main.rg': 'pub ' + ink.replace('ink', 'locked') });
  assert.deepEqual(result, [field('cap', 'height', 'c')]);
});

test('never interpret a bevel or a torus major radius as a solid radius', () => {
  for (const shape of ['roundedBox(3m, 3m, 3m, r)', 'torus(r, 0.1m)']) {
    assert.deepEqual(fields([length('r'), ink, `const Model = ${shape}.paint(ink).namedPart("rim")`].join('\n')),
      [field('rim', 'color', 'ink')]);
  }
});

test('decline unknown construction, repeated meshes, transforms, ambiguous methods and dynamic names', () => {
  const head = [length('w'), ink, 'const Node = box(w, 1m, 1m).paint(ink).namedPart("base")'].join('\n');
  for (const expr of [
    'Node.fitSize(1m)', 'Node.rotate(0deg, 90deg, 0deg)', 'Node.row(2)', 'Node.place(Node, "right")',
    'Node.at(1m, 0m, 0m).at(0m, 1m, 0m)', 'Node.paint("#112233")', 'Node.namedPart("again")',
    'merge([Node, Node])', 'merge([Node, sphere(1m).namedPart(ink)])', 'sphere(w).namedPart("bad/key/")',
  ]) assert.deepEqual(fields(head + '\nconst Model = ' + expr), [], expr);
  assert.deepEqual(fields([length('w'), 'fn box(x: Length) -> Mesh { return sphere(x) }',
    'const Model = box(w).namedPart("ball")'].join('\n')), []);
});
