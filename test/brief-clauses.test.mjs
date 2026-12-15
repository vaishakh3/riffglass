import assert from 'node:assert/strict';
import test from 'node:test';
import { arrangeBrief, readBrief } from '../src/brief.mjs';
import { composeModel } from '../src/model-plan.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { graphics } from '../src/artifacts.mjs';
import { partContacts } from '../src/part-contact.mjs';
import { repaintModel } from '../src/repaint.mjs';

const rack = 'A broad #264353 box rack. ';
const tabs = 'Three small #d0b848 boxes tabs';
const label = 'a tiny #cc3311 box label';
const hinge = 'a small #11bbdd cylinder hinge';

function layout(text) {
  const { draft, hints } = readBrief(text);
  assert.deepEqual(arrangeBrief(draft, hints), draft.plan, text);
  return draft.plan;
}
function evaluate(plan) {
  const program = compile('main.rg', () => composeModel(plan));
  const { id } = program.exports.get('Model');
  return core.createEvaluator([...reachable(program, id)]).evaluate(id);
}
function invalid(text, reason) {
  assert.throws(() => layout(text), error => error.code === 'RG448' && reason.test(error.message) &&
    !!text.slice(+error.context.start, +error.context.end), text);
}

test('row endpoints and named axes can precede or follow the mounting face', () => {
  const paths = { x: 'right to left', y: 'bottom to top', z: 'rear to front' };
  for (const [i, face] of ['left', 'right', 'bottom', 'top', 'back', 'front'].entries()) {
    const normal = Math.floor(i / 2);
    const side = ['left', 'right', 'below', 'above', 'back', 'front'][i];
    for (const [axis, path] of Object.entries(paths)) {
      if ('xyz'[normal] === axis) continue;
      const where = 'on the ' + face + ' face of the rack';
      const requests = [
        tabs + ' in a line from ' + path + ' ' + where,
        tabs + ' ' + where + ' in a line running ' + path.split(' ').reverse().join('-'),
        tabs + ' ' + where + ', aligned along the ' + axis.toUpperCase() + ' axis',
      ];
      const plans = requests.map(text => layout(rack + text + '.'));
      for (const plan of plans) {
        const part = plan.parts[1];
        assert.deepEqual(part.place, { part: 'rack', side });
        assert.equal(part.row.axis ?? 'x', axis);
        assert.deepEqual(plan, plans[0]);
      }
      const mesh = evaluate(plans[0]);
      const contacts = partContacts(mesh, true);
      assert.deepEqual(contacts.counts, { touch: 3, gap: 3 });
      for (const hit of contacts.shown.filter(item => item.kind === 'touch')) {
        assert.ok(hit.parts.includes('rack'));
        assert.deepEqual(hit.touchAxes, ['xyz'[normal]]);
      }
    }
  }
  const cap = layout('A wide #114499 cylinder base. ' + tabs + ' on the base, running front to back.');
  assert.equal(cap.parts[1].row.axis, 'z');
  assert.deepEqual(partContacts(evaluate(cap), true).counts, { touch: 3, gap: 3 });
});

test('coordinated declarations share a support, explicit names and opposite faces retain their meanings', () => {
  const plan = layout(rack + 'The right face holds a horizontal row of two small #1188ff boxes bolts, ' +
    'and the left face carries a vertical row of three small #338811 boxes marks.');
  const [, bolts, marks] = plan.parts;
  assert.deepEqual([bolts.place, marks.place], [{ part: 'rack', side: 'right' }, { part: 'rack', side: 'left' }]);
  assert.deepEqual([bolts.row.count, bolts.row.axis, marks.row.count, marks.row.axis], [2, 'z', 3, 'y']);
  assert.deepEqual(partContacts(evaluate(plan), true).counts, { touch: 5, gap: 10 });
  const painted = repaintModel(plan, 'Paint all three marks #2233cc.').plan;
  assert.equal(composeModel(painted), composeModel(plan).replace('#338811', '#2233cc'));
  const pair = layout(rack + 'On the front and back of the rack put two small #7788aa spheres lamps.');
  assert.deepEqual(pair.parts.slice(1).map(p => p.place.side), ['front', 'back']);
  const child = layout(rack + 'Attach ' + label + ' on the front and ' + hinge + ' on the left of the label.');
  assert.deepEqual(child.parts[2].place, { part: 'label', side: 'left' });
});

test('an edge qualifies a face and named order survives a reversal of declaration order', () => {
  for (const text of [
    'On the rear face put ' + hinge + ' near the left end and ' + label + ' near the right edge.',
    'Place ' + label + ' and ' + hinge + ' on the back, with the label right of the hinge.',
    'Place ' + hinge + ' and ' + label + ' on the back, keeping the hinge to the left and the label to the right.',
    'At the right end of its back face attach ' + label + ', and at the left end of the same face attach ' + hinge + '.',
  ]) {
    const plan = layout(rack + text);
    const mesh = evaluate(plan);
    const range = key => graphics.bounds([mesh.find(piece => piece.key === key)])[0];
    assert.ok(range('hinge')[1] < range('label')[0], text);
    assert.deepEqual(partContacts(mesh, true).counts, { touch: 2, gap: 1 });
    for (const p of plan.parts.slice(1)) {
      assert.equal(p.place.part, 'rack');
      assert.equal(p.place.side, 'back');
    }
  }
  const single = layout(rack + 'Mount ' + label + ' on the front near its left edge.');
  assert.deepEqual(single.parts[1].place.align, [-1, 0, 0]);
});

test('guard explicit counts, unavailable orientations, order conflicts and unsupported measured separation', () => {
  const row = rack + tabs + ' on the front';
  for (const text of [', with exactly two tabs.', ', with four tabs in this row.', ', with a fourth matching tab.']) {
    invalid(row + text, /count/);
  }
  for (const text of [' in a row with the orientation from another file.', ' in a vertical row going left to right.',
    ' in a line from top to bottom and from right to left.', ' in a row along the z axis.']) {
    invalid(row + text, /orientation|across/);
  }
  const pair = rack + 'Place ' + label + ' and ' + hinge + ' on the front, with the hinge right of the label';
  invalid(pair + ' and the label right of the hinge.', /conflict/);
  invalid(pair + ' and the hinge left of the label.', /conflict/);
  for (const text of [' with 0.04 m clearance.', ' with a gap of 8 mm.', ' with zero gap and four millimetres between the parts.']) {
    invalid(row + text, /measured gap/);
  }
  invalid(row + ' and keep that face empty.', /occupied/);
  assert.equal(layout(row + ', with exactly three tabs in that row.').parts[1].row.count, 3);
  assert.equal(layout(rack + 'Exactly two boxes #ddeeff below the rack.').parts[1].row.count, 2);
  assert.equal(layout(row + ', without overlap. Overall height 14 cm.').height, 0.14);
});
