import assert from 'node:assert/strict';
import test from 'node:test';
import { composeModel, draftModel, repaintModel } from 'riffglass';
import { grounded } from '../benchmarks/authoring/grounded.mjs';
import { spatial } from '../benchmarks/authoring/spatial.mjs';

const brief = 'Two #883388 spheres pins left and right of a #aa8888 box centerpiece.';
const blocked = { get task() { throw Error('Read task ID'); }, get variant() { throw Error('Read variant'); },
  get track() { throw Error('Read private track'); }, get expected() { throw Error('Read expected plan'); } };
const ctx = extension => Object.assign(Object.create(blocked), { brief, contract: 'Deliver a model.' }, extension);

test('both arms share the v1 adapter and the resolved inventory, including directional names', () => {
  assert.equal(spatial.prompt, grounded.prompt);
  assert.equal(spatial.modes, grounded.modes);
  const { plan } = draftModel(brief);
  const ref = spatial.reference(ctx());
  assert.deepEqual(ref.plan, plan);
  for (const mode of spatial.modes) {
    const c = ctx({ mode: mode.id });
    const p = spatial.prompt(c);
    for (const group of plan.parts) assert.ok(p.includes(group.id));
    assert.ok(mode.grammar(c).length > 0);
    const text = mode.id === 'review' ? '[]' : '[["medium","origin"],["small","left a"],["small","right a"]]';
    assert.equal(composeModel(mode.lower(ctx({ mode: mode.id, text })).plan), composeModel(plan));
  }
  assert.equal(spatial.reference(ctx({ brief: 'Design a sculpture.' })).plan, null);
});

test('a reference revision sees the public request and its own approved plan only', () => {
  const parent = spatial.reference(ctx());
  const saved = structuredClone(parent);
  const request = 'Repaint the left pin #ff1133. Keep everything else unchanged.';
  const changed = spatial.reference(ctx({ parent, brief: request }));
  assert.deepEqual(changed.plan, repaintModel(parent.plan, request).plan);
  assert.deepEqual(changed.metadata, { operation: 'color', id: 'pins_left', before: '#883388', after: '#ff1133' });
  assert.deepEqual(parent, saved);
  assert.equal(spatial.reference(ctx({ parent, brief: 'Repaint the pin #aa2299.' })).plan, null);
  assert.equal(spatial.reference(ctx({ brief: request })).plan, null);
});
