import assert from 'node:assert/strict';
import test from 'node:test';
import { composeModel, draftModel, repaintModel } from 'riffglass';
import { graphics } from '../src/artifacts.mjs';
import { arrangeBrief, readBrief } from '../src/brief.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { partContacts } from '../src/part-contact.mjs';
import { core } from '../src/project.mjs';

const mast = 'A tall #225599 box mast. ';
const rungs = 'Three small #ffba12 boxes rungs';
const base = 'A broad #225599 box base. ';
const pin = 'A small #ffba12 box pin';
const stud = 'A small #31ab56 box stud';
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);
const invalid = error => error.code === 'RG448' && error.context.kind === 'model-brief';

function review(text) {
  const { draft, hints } = readBrief(text);
  const copy = structuredClone(draft);
  assert.deepEqual(arrangeBrief(draft, hints), copy.plan);
  assert.deepEqual(draft, copy);
  return draft.plan;
}

function evaluate(plan) {
  const program = compile('main.rg', () => composeModel(plan));
  const { id } = program.exports.get('Model');
  return core.createEvaluator([...reachable(program, id)]).evaluate(id);
}

test('a single row touches a named face with three copies and one editable swatch', () => {
  for (const [support, where, axis, face] of [
    [mast, 'in a vertical row on the right face of the mast', 'y', 'right'],
    [mast, 'on its left face', 'y', 'left'],
    ['A deep #225599 box mast. ', 'in a horizontal row on its left face', 'z', 'left'],
    [base, 'in a horizontal row on its front face', 'x', 'front'],
    ['A tall #225599 cylinder mast. ', 'on the back of the mast', 'y', 'back'],
  ]) {
    const text = support + rungs + ' ' + where + '. Overall height 50 cm.';
    const plan = review(text);
    const [anchor, child] = plan.parts;
    assert.equal(child.row.axis, axis);
    assert.equal(child.place.side, face);
    const mesh = evaluate(plan);
    assert.deepEqual(mesh.map(p => p.key), [anchor.id, 'copy1/rungs', 'copy2/rungs', 'copy3/rungs']);
    const contacts = partContacts(mesh, true);
    assert.equal(contacts.unchecked, 0);
    assert.deepEqual(contacts.counts, { touch: 3, gap: 3 });
    const normal = ['left', 'right'].includes(face) ? 'x' : 'z';
    for (const hit of contacts.shown.filter(row => row.kind === 'touch')) {
      assert.ok(hit.parts.includes(anchor.id));
      assert.deepEqual(hit.touchAxes, [normal]);
    }
    const k = 'xyz'.indexOf(axis);
    const [lo, hi] = graphics.bounds([mesh[0]])[k];
    const [a, b] = graphics.bounds(mesh.slice(1))[k];
    near(a + b, lo + hi);
    near(b - a, (hi - lo) * 0.88);
    const color = repaintModel(plan, 'Paint all three rungs #ab2144.').plan;
    assert.equal(composeModel(color), composeModel(plan).replace('#ffba12', '#ab2144'));
  }
});

test('vertical and depth fits use the repeated primitive’s physical extent', () => {
  for (const shape of ['boxes', 'cylinders', 'cones', 'spheres', 'tori']) {
    for (const [orientation, axis] of [['vertical', 1], ['horizontal', 2]]) {
      const plan = review('A small #223344 box panel. Three large #eecc33 ' + shape +
        ' tabs in a ' + orientation + ' row on the right face of the panel. Overall height 1 mm.');
      const [anchor, ...copies] = evaluate(plan);
      const [lo, hi] = graphics.bounds([anchor])[axis];
      const [a, b] = graphics.bounds(copies)[axis];
      near(b - a, 0.88 * (hi - lo));
      assert.ok(a > lo && b < hi);
      for (let i = 1; i < copies.length; i++) {
        assert.ok(graphics.bounds([copies[i - 1]])[axis][1] < graphics.bounds([copies[i]])[axis][0]);
      }
    }
  }
});

test('position on a face survives a size change but is not carried to a different support or face', () => {
  const text = mast + 'A broad #bb2211 box plate below the mast. ' + rungs + ' in a vertical row on the right face of the mast.';
  const { draft, hints } = readBrief(text);
  const choices = structuredClone(hints);
  choices[0].proportion = 'tiny';
  const changed = arrangeBrief(draft, choices);
  assert.equal(changed.parts[2].row.axis, 'y');
  assert.ok(changed.parts[2].row.gap < draft.plan.parts[2].row.gap);
  for (const edit of [{ target: 1 }, { side: 'above' }]) {
    const moved = arrangeBrief(draft, hints.with(2, { ...hints[2], ...edit }));
    assert.equal(moved.parts[2].row.axis, undefined);
  }
  assert.deepEqual(draft.plan, draftModel(text).plan);
});

test('two explicit opposite shifts reserve disjoint space on one box, regardless of declaration order', () => {
  for (const side of ['above', 'below', 'on the front of', 'on the back of']) {
    const place = ' ' + side + ' the base, shifted ';
    const left = pin + place + 'left.', right = stud + place + 'right.';
    for (const order of [[left, right], [right, left]]) {
      const plan = review(base + order.join(' '));
      const mesh = evaluate(plan);
      const contacts = partContacts(mesh, true);
      assert.deepEqual(contacts.counts, { touch: 2, gap: 1 });
      const control = id => plan.parts.find(p => p.id === id);
      assert.deepEqual(control('pin').place.align, [-0.85, 0, 0]);
      assert.deepEqual(control('stud').place.align, [0.85, 0, 0]);
      const color = repaintModel(plan, 'Paint id pin #204456.').plan;
      assert.equal(composeModel(color), composeModel(plan).replace('#ffba12', '#204456'));
    }
  }
  const mixed = review(base + pin + ' above the base shifted right. A small #cc1122 sphere stud above the base shifted left.');
  assert.deepEqual(partContacts(evaluate(mixed), true).counts, { touch: 2, gap: 1 });
});

test('keep free rows, unqualified siblings, different faces and single offsets unchanged', () => {
  const row = { count: 3, gap: 2 };
  assert.deepEqual(review(rungs).parts[0].row, row);
  assert.deepEqual(review(mast + rungs + ' to the right of the mast.').parts[1].row, row);
  assert.deepEqual(review(base + rungs + ' on its front face.').parts[1].row, row);
  const unchanged = review(base + pin + ' on the front of the base. ' + stud + ' on the front of the base.');
  for (const p of unchanged.parts.slice(1)) assert.deepEqual(p.place, { part: 'base', side: 'front' });
  const split = review(base + pin + ' above the base, shifted left. ' + stud + ' below the base, shifted right.');
  assert.deepEqual(split.parts[1].place.offset, [-0.6, 0, 0]);
  assert.deepEqual(split.parts[2].place.offset, [0.6, 0, 0]);
});

test('one shifted badge keeps the requested offset and surface contact on a vertical face', () => {
  for (const side of ['front', 'back']) for (const [shift, sign] of [['left', -1], ['right', 1]]) {
    const plan = review(base + pin + ' on the ' + side + ' of base, shifted ' + shift + '.');
    assert.deepEqual(plan.parts[1].place, { part: 'base', side, offset: [0.6 * sign, 0, 0] });
    const mesh = evaluate(plan);
    const bounds = mesh.map(piece => graphics.bounds([piece]));
    const centers = bounds.map(box => (box[0][0] + box[0][1]) / 2);
    near(centers[1] - centers[0], 0.3 * sign * (bounds[1][0][1] - bounds[1][0][0]));
    const [hit] = partContacts(mesh, true).shown;
    assert.equal(hit.kind, 'touch');
    assert.deepEqual(hit.touchAxes, ['z']);
  }
});

test('an orphaned row, conflicting directions and unsupported contact layouts stop before lowering', () => {
  for (const text of [
    rungs + ' in a vertical row on the right face.',
    mast + rungs + ' in a vertical and horizontal row on its right face.',
    mast + rungs + ' in a vertical row on the missing box.',
    'A tall #005577 cylinder mast. ' + rungs + ' in a horizontal row on the left face of the mast.',
    'Two #003366 boxes bases. ' + rungs + ' in a vertical row on the right face of the bases.',
    base + pin + ' above the base, shifted left and right.',
    mast + pin + ' above the mast, shifted left. ' + stud + ' above the mast, shifted right.',
  ]) assert.throws(() => draftModel(text), invalid, text);
});
