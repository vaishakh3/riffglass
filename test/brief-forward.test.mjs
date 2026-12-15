import assert from 'node:assert/strict';
import test from 'node:test';
import { arrangeBrief, readBrief } from '../src/brief.mjs';

function placed(text, ids, side) {
  const { draft, hints } = readBrief(text);
  assert.deepEqual(draft.plan, arrangeBrief(draft, hints), text);
  assert.deepEqual(draft.inventory.map(p => p.id), ids, text);
  assert.deepEqual(draft.plan.parts[1].place, { part: ids[0], side }, text);
  for (const p of draft.inventory) {
    assert.equal(text.slice(p.swatch, p.swatch + 7), p.color, text);
    assert.ok(text.slice(p.start, p.end).includes(p.id), text);
    assert.equal(p.defaultSide, undefined, text);
  }
  return draft.plan;
}

test('a command can place its subject against a support introduced by that same command', () => {
  for (const command of ['Position it', 'Move the jewel', 'Place jewel']) {
    placed('💎 A sphere called jewel in #823725. ' + command +
      ' to the right of an amber #3244ff cylinder spine.', ['spine', 'jewel'], 'right');
  }
  placed('A torus named halo in #223344. Attach halo to the left of the anchor, ' +
    'a cylinder named axle in #998855.', ['axle', 'halo'], 'left');
});

test('support definitions bind the introduced name and keep the color near the shape', () => {
  for (const intro of ['The anchor is lintel:', 'For the support select lintel,', 'The root is lintel,']) {
    placed('A #aabbcc torus trim below lintel. ' + intro +
      ' a wide box in #123456.', ['lintel', 'trim'], 'below');
  }
});

test('a plural command retains the row axis from the declaration', () => {
  const plan = placed('Three #111222 cylinders studs along the z axis. ' +
    'Mount them on the left of a deep #93828a box frame.', ['frame', 'studs'], 'left');
  assert.equal(plan.parts[1].row.axis, 'z');
  assert.equal(plan.parts[1].row.count, 3);
});

test('inconsistent commands, conflicting names, unresolved references and unsafe layouts refuse', () => {
  for (const text of [
    'Three #111222 cylinders studs along the x axis. Mount them on the left of a deep #93828a box frame.',
    'Two #111222 spheres marks. Attach it on the back of a tall #93828a box frame.',
    'A #334455 box panel. A #667788 cone bud above panel. Move it behind a #778899 box trim.',
    'A #aabbcc torus trim below lintel. The support is lintel, a wide box named sill in #123456.',
    'A #aabbcc torus trim below lintel. The anchor is trim, a wide box in #123456.',
    'A #aabbcc torus trim below lintel. The support is sill, a wide box in #123456.',
    'A #112233 cone cap above rod. The root is rod, a #556677 box above base. A #998877 cylinder base.',
    'A #777777 box named pad. Set pad beneath a #112233 cylinder mount above pad.',
    'A #334455 box rack. A row of 12 #884422 cones ridges above rack. A row of 12 #123456 spheres beads below rack.',
  ]) assert.throws(() => readBrief(text), { code: 'RG448' }, text);
});
