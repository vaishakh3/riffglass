import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSource, composeModel, Diagnostic, layoutModel, repaintModel } from 'riffglass';

const casework = { id: 'casework', shape: 'box', color: '#23547b', proportion: 'wide' };
const dial = { id: 'dial', shape: 'cylinder', color: '#ea943b', proportion: 'small', on: 'casework', side: 'above' };
const vents = { id: 'vents', shape: 'box', color: '#aad5de', proportion: 'tiny', on: 'casework', side: 'back', count: 5, axis: 'x' };

function invalid(input, dimensions = false) {
  assert.throws(() => layoutModel(input), error => error instanceof Diagnostic &&
    (error.code === 'RG446' || (dimensions && error.code === 'RG448')), JSON.stringify(input));
}

test('a frozen layout with forward references produces reusable parts after their supports', () => {
  const stud = { id: 'stud', shape: 'sphere', color: '#fae7b5', proportion: 'tiny', on: 'dial', side: 'above' };
  const parts = [stud, vents, dial, { ...casework, count: 1 }].map(p => Object.freeze({ ...p }));
  const input = Object.freeze({ parts: Object.freeze(parts) });
  const copy = structuredClone(input);
  const plan = layoutModel(input);
  assert.deepEqual(input, copy);
  assert.deepEqual(plan, layoutModel(copy));
  assert.equal(plan.height, 1);
  const ids = plan.parts.map(p => p.id);
  assert.deepEqual(ids.slice().sort(), parts.map(p => p.id).sort());
  for (const p of parts) {
    const q = plan.parts[ids.indexOf(p.id)];
    assert.equal(q.shape, p.shape);
    assert.equal(q.color, p.color);
    if (!p.on) assert.deepEqual(q.at, [0, 0, 0]);
    else {
      assert.ok(ids.indexOf(p.on) < ids.indexOf(p.id));
      assert.equal(q.place.part, p.on);
      assert.equal(q.place.side, p.side);
    }
  }
  const source = composeModel(plan);
  assert.deepEqual(checkSource(source), []);
  const edit = repaintModel(plan, 'Repaint id vents #52c181.');
  assert.equal(composeModel(edit.plan), source.replace(vents.color, '#52c181'));
  assert.equal(composeModel(plan), source);
});

test('one rooted layout rejects disconnected cycles, missing supports, duplicate IDs and extra roots', () => {
  for (const parts of [
    [{ ...dial, on: 'dial' }],
    [casework, { ...dial, on: 'absent' }],
    [casework, { ...dial, on: 'rim' }, { ...dial, id: 'rim', on: 'dial' }],
    [casework, { ...casework, id: 'second' }],
    [casework, dial, { ...dial, side: 'below' }],
    [{ ...casework, side: 'above' }],
    [casework, { ...casework, id: 'hinge', on: 'casework' }],
  ]) invalid({ parts });
});

test('rows need a transverse axis and a single box support, and cannot be supports', () => {
  for (const parts of [
    [{ ...casework, count: 2, axis: 'z' }],
    [casework, { ...dial, axis: 'x' }],
    [casework, { ...dial, count: 2 }],
    [casework, { ...vents, axis: 'z' }],
    [casework, { ...vents, axis: 'w' }],
    [casework, { ...vents, side: 'center' }],
    [casework, dial, { ...vents, on: 'dial' }],
    [casework, vents, { ...dial, on: 'vents' }],
  ]) invalid({ parts });
});

test('reject malformed records, sparse arrays, unknown fields and unsupported values directly', () => {
  for (const input of [null, [], {}, { parts: [] }, { parts: [null] }, { parts: [casework, , dial] },
    { parts: [casework], duration: 2 }]) invalid(input);
  for (const change of [
    { id: 'Upper' }, { id: 'a'.repeat(41) }, { color: '#aac' }, { color: 123 },
    { shape: 'roundedBox' }, { shape: 'constructor' }, { proportion: 'compact' },
    { proportion: '__proto__' }, { size: [1, 2, 3] }, { at: [0, 0, 0] },
  ]) invalid({ parts: [{ ...casework, ...change }] });
  for (const count of [0, -1, 1.5, '5', NaN]) invalid({ parts: [casework, { ...vents, count }] });
});

test('height precision, identifier length and the expanded part budget have inclusive limits', () => {
  const body = { ...casework, id: 'b'.repeat(40) };
  for (const height of [0.001, 0.123456, 100]) {
    const plan = layoutModel({ height, parts: [body] });
    assert.equal(plan.height, height);
    assert.equal(plan.parts[0].id, body.id);
    assert.deepEqual(checkSource(composeModel(plan)), []);
  }
  for (const height of [0.000999, 100.000001, 0.1234567, Infinity, NaN, '1', null]) {
    invalid({ height, parts: [body] }, true);
  }
  const front = { ...vents, id: 'grille', side: 'front', count: 11 };
  const parts = [casework, dial, front, { ...vents, count: 11 }];
  const plan = layoutModel({ parts });
  assert.equal(plan.parts.reduce((sum, p) => sum + (p.row?.count ?? 1), 0), 24);
  assert.deepEqual(checkSource(composeModel(plan)), []);
  invalid({ parts: parts.with(2, { ...front, count: 12 }) });
});

test('a fitted object and its default turntable must both be usable at the requested height', () => {
  const flat = { ...casework, proportion: 'flat' };
  function outside(parts, height) {
    assert.throws(() => layoutModel({ parts, height }), error =>
      error instanceof Diagnostic && error.code === 'RG446' && error.context?.parameter === 'height');
  }
  for (const shape of ['box', 'cylinder', 'cone']) outside([{ ...flat, shape }], 100);
  assert.equal(layoutModel({ parts: [flat], height: 83.333333 }).height, 83.333333);
  outside([flat], 83.333334);
  const row = Array.from({ length: 15 }, (_, i) => ({
    ...flat, id: 'p' + i, ...(i && { on: 'p' + (i - 1), side: 'right' }),
  }));
  outside(row.slice(0, 5), 80); // Individual sizes pass. The camera would be out of range.
  outside(row, 80);
  assert.equal(layoutModel({ parts: row, height: 1 }).parts.length, 15);
});

test('side-by-side parts share height when fitting millimetre objects', () => {
  const frame = { ...casework, proportion: 'thin' };
  const neighbor = { ...frame, id: 'post', on: frame.id, side: 'right' };
  const rings = { ...vents, proportion: 'small', shape: 'torus', side: 'front' };
  const plan = layoutModel({ height: 0.001, parts: [frame, neighbor, rings] });
  assert.equal(plan.height, 0.001);
  assert.deepEqual(checkSource(composeModel(plan)), []);
  const upright = { ...frame, proportion: 'tall' };
  const row = { ...rings, count: 10, proportion: 'tiny' };
  assert.equal(layoutModel({ height: 0.001, parts: [upright, row] }).parts.length, 2);
});
