import assert from 'node:assert/strict';
import test from 'node:test';
import { composeModel, Diagnostic, layoutModel, preflightLayout } from 'riffglass';
import { auditLayout } from '../src/placement-audit.mjs';

const base = { id: 'plate', shape: 'box', color: '#145577', proportion: 'small' };
const top = { ...base, id: 'knob', on: base.id, side: 'above' };
const side = { ...top, id: 'stop', side: 'right' };
const row = { ...top, id: 'stud', count: 3, axis: 'x' };

test('preflight returns the original validator diagnostic and legal transverse axes', () => {
  function invalid(layout) {
    const result = preflightLayout(layout);
    assert.equal(result.status, 'invalid');
    assert.throws(() => layoutModel(layout), error => {
      assert.ok(error instanceof Diagnostic);
      assert.deepEqual(result.diagnostic, error.toJSON());
      return true;
    });
    return result.diagnostic.context;
  }
  for (const input of [null, {}, { decline: true }, { parts: [] }, { parts: [null] },
    { parts: [base, , top] }, { parts: [base, top], other: true }, { height: 101, parts: [base] },
    { parts: [base, { ...row, count: 24 }] }]) invalid(input);
  assert.equal(invalid({ parts: [base, base] }).part, base.id);
  assert.deepEqual(invalid({ parts: [base, { ...top, axis: 'x' }] }).axes, []);
  for (const [axis, side, axes] of [['x', 'left', ['y', 'z']], ['y', 'below', ['x', 'z']], ['z', 'front', ['x', 'y']]]) {
    const problem = invalid({ parts: [{ ...row, side, axis }, base] });
    assert.equal(problem.parameter, 'parts[0].axis');
    assert.equal(problem.part, 'stud');
    assert.deepEqual(problem.axes, axes);
  }
  const missing = invalid({ parts: [base, { ...top, on: 'absent' }] });
  assert.equal(missing.part, top.id);
  assert.equal(missing.parameter, 'parts[1].on');
  assert.equal(invalid({ parts: [base, row, { ...side, on: row.id }] }).support, row.id);
  assert.equal(invalid({ parts: [{ ...base, shape: 'sphere' }, row] }).support, base.id);
  const follower = { ...row, on: top.id };
  const cycle = invalid({ parts: [follower, base, { ...top, on: side.id }, { ...side, on: top.id }] });
  assert.deepEqual(cycle.cycle, [top.id, side.id]);
});

test('a shared center identifies both editable IDs without guessing their order or mutating input', () => {
  const dial = { ...top, shape: 'cylinder' };
  const cap = { ...dial, id: 'cap', color: '#9ff816' };
  const parts = Object.freeze([dial, cap, base].map(p => Object.freeze(p)));
  const layout = Object.freeze({ height: 0.2, parts });
  const source = composeModel(layoutModel(layout));
  const result = preflightLayout(layout);
  assert.equal(result.status, 'review');
  assert.equal(result.totalIssues, 1);
  assert.deepEqual(result.attachments, { total: 2, verified: 2 });
  const [issue] = result.issues;
  assert.equal(issue.kind, 'shared-center');
  assert.equal(issue.contact, 'coincident');
  assert.deepEqual(issue.center, [0, 0.1, 0]);
  assert.deepEqual(issue.parts.map(p => [p.id, p.on, p.side]), [['cap', 'plate', 'above'], ['knob', 'plate', 'above']]);
  assert.deepEqual(preflightLayout({ ...layout, parts: [...parts].reverse() }), result);
  assert.equal(composeModel(layoutModel(layout)), source);
  assert.equal(preflightLayout({ parts: [dial, { ...cap, on: dial.id }, base] }).status, 'clear');
});

test('separate surfaces can share a center and a planned mount can miss a ring', () => {
  const board = { ...base, proportion: 'large' };
  const ring = { ...top, id: 'ring', shape: 'torus', proportion: 'large' };
  const nesting = preflightLayout({ parts: [board, ring, top] });
  assert.equal(nesting.status, 'review');
  assert.equal(nesting.issues[0].kind, 'shared-center');
  assert.equal(nesting.issues[0].contact, 'gap');
  assert.ok(nesting.issues[0].distance > 0);
  const unsupported = preflightLayout({ parts: [{ ...board, shape: 'torus' }, top] });
  assert.equal(unsupported.attachments.verified, 0);
  assert.equal(unsupported.issues[0].kind, 'support-gap');
  assert.equal(unsupported.issues[0].expectedAxis, 'y');
  assert.ok(unsupported.issues[0].distance > 0);
});

test('an incidental edge touch is legal and a crossing on perpendicular faces needs review', () => {
  const edge = preflightLayout({ parts: [base, top, side] });
  assert.equal(edge.status, 'clear');
  assert.equal(edge.otherTouches, 1);
  assert.equal(edge.totalIssues, 0);
  const crossed = preflightLayout({ parts: [base, { ...top, proportion: 'large' }, { ...side, proportion: 'medium' }] });
  assert.equal(crossed.status, 'review');
  assert.equal(crossed.issues[0].kind, 'overlap');
  assert.equal(crossed.issues[0].contact, 'crossing');
});

test('stacked rows can meet along edges or collide copy by copy', () => {
  const lower = { ...base, proportion: 'broad' };
  const upper = { ...top, proportion: 'broad' };
  const a = { ...row, side: 'front', proportion: 'narrow' };
  const b = { ...a, id: 'button', on: upper.id };
  const legal = preflightLayout({ parts: [a, b, lower, upper] });
  assert.equal(legal.status, 'clear');
  assert.deepEqual(legal.attachments, { total: 7, verified: 7 });
  const collision = preflightLayout({ parts: [lower, upper, { ...a, proportion: 'thin' }, { ...b, proportion: 'thin' }] });
  assert.equal(collision.totalIssues, 3);
  for (const [i, issue] of collision.issues.entries()) {
    assert.equal(issue.kind, 'overlap');
    assert.deepEqual(issue.parts.map(p => p.key), ['copy' + (i + 1) + '/button', 'copy' + (i + 1) + '/stud']);
    assert.ok(issue.parts.every(p => p.axis === 'x'));
  }
});

test('an ID named copy2 is distinct from the second physical instance of a row', () => {
  const support = { ...base, proportion: 'broad' };
  const middle = { ...row, proportion: 'tiny' };
  const single = { ...top, id: 'copy2', proportion: 'tiny' };
  const result = preflightLayout({ parts: [support, middle, single] });
  assert.equal(result.totalIssues, 1);
  assert.deepEqual(result.issues[0].parts.map(p => [p.key, p.id]), [['copy2', 'copy2'], ['copy2/stud', 'stud']]);
});

test('a measured touch on a different axis or the opposite face cannot verify a support', () => {
  const box = (key, center) => ({ kind: 'box', key, center, size: [1, 1, 1], color: '#123456' });
  const plan = layoutModel({ parts: [base, top] });
  for (const position of [[1, 0, 0], [0, -1, 0]]) {
    const result = auditLayout([box(base.id, [0, 0, 0]), box(top.id, position)], plan);
    assert.equal(result.status, 'incomplete');
    assert.equal(result.attachments.verified, 0);
    assert.equal(result.issues[0].kind, 'support-axis');
    assert.equal(result.issues[0].expectedAxis, 'y');
  }
});

test('respect contact budgets, preserve total counts, and bound repair context', () => {
  const parts = [base, ...Array.from({ length: 23 }, (_, i) => ({ ...top, id: 'item_' + i }))];
  const result = preflightLayout({ parts });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.contacts.total, 276);
  assert.ok(result.contacts.unchecked > 0);
  assert.ok(result.contacts.tests <= 120000);
  assert.equal(result.totalIssues, 253 + (23 - result.attachments.verified));
  assert.equal(result.issues.length, 6);
  assert.ok(JSON.stringify(result).length < 4096);
  const isolated = preflightLayout({ parts: [base] });
  assert.equal(isolated.status, 'clear');
  assert.equal(isolated.contacts.total, 0);
});

test('a long stack can be cleared by bounds beyond the pair measurement budget', () => {
  const parts = Array.from({ length: 24 }, (_, i) => ({
    ...base, id: 'p' + i, ...(i && { on: 'p' + (i - 1), side: 'above' }),
  }));
  const result = preflightLayout({ parts });
  assert.equal(result.status, 'clear');
  assert.deepEqual(result.attachments, { total: 23, verified: 23 });
  assert.equal(result.contacts.total, 276);
  assert.ok(result.contacts.separatedByBounds > 0);
  assert.equal(result.contacts.unchecked, 0);
});
