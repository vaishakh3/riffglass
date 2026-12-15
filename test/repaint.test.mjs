import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSource, composeModel, draftModel, repaintModel } from 'riffglass';

const refused = e => e.code === 'RG448' && e.context.kind === 'model-brief';
const panel = draftModel('A #224455 box panel. Two #eec37e spheres serve as lamps. ' +
  'One on the front and one on the back of the panel.').plan;

test('a single control change preserves the plan and every unrelated source byte', () => {
  const original = { ...panel, duration: 3, background: '#eec37e', fps: 30, yaw: -180 };
  original.parts[1].roughness = 0.2;
  const snapshot = structuredClone(original);
  const result = repaintModel(original, 'Repaint only the front lamp (+Z) sky blue (#22BBDD). ' +
    'Keep the rear lamp #eec37e. Preserve geometry, surface finishes, other colors, lighting, camera and motion.');
  const { plan, id, before, after } = result;
  assert.deepEqual([id, before, after], ['lamps_front', '#eec37e', '#22bbdd']);
  assert.deepEqual(plan, { ...original, parts: original.parts.map(p => p.id === id ? { ...p, color: after } : p) });
  const source = composeModel(plan);
  assert.deepEqual(checkSource(source), []);
  assert.equal(source, composeModel(original).replace('color_lamps_front: String = control("#eec37e")',
    'color_lamps_front: String = control("#22bbdd")'));
  assert.equal(repaintModel(plan, 'Replace #22BBDD with #eec37e.').id, id);
  assert.deepEqual(repaintModel(plan, 'Replace #22BBDD with #eec37e.').plan, original);
  plan.parts[1].place.side = 'above';
  plan.parts[0].size[0] = 1;
  assert.deepEqual(original, snapshot);
});

test('an exact ID is distinct from a primitive, direction, or suffix in a longer name', () => {
  const original = {
    parts: [
      { id: 'sphere', at: [0, 0, 0], color: '#778899', shape: 'box', size: [2, 2, 2] },
      { id: 'back', place: { part: 'sphere', side: 'front' }, color: '#11aa44', shape: 'sphere', size: [0.5] },
      { id: 'indicator_light', place: { part: 'sphere', side: 'back' }, color: '#004466', shape: 'cylinder', size: [0.5, 1] },
    ],
  };
  for (const [name, id] of [['sphere', 'back'], ['back face', 'indicator_light'], ['id sphere', 'sphere'],
    ['named "back"', 'back'], ['id indicator_light', 'indicator_light'], ['-Z', 'indicator_light']]) {
    assert.equal(repaintModel(original, 'Paint the ' + name + ' #ff4400').id, id, name);
  }
  for (const name of ['id light', 'named front', 'id rear', 'named "indicator"', 'id cylinder',
    'front light', 'front light white', 'light in front of sphere', 'screen', 'left sphere', 'rear sphere']) {
    assert.throws(() => repaintModel(original, 'Paint the ' + name + ' #ffddee.'), refused, name);
  }
  assert.throws(() => repaintModel(original, 'Paint the sphere on the +Z face of the back #ffcc00.'), refused);
  assert.throws(() => repaintModel(original, 'Paint id back #ffddee. Keep id light #004466.'), refused);
  assert.throws(() => repaintModel(original, 'Repaint the cylinder above the indicator_light #dd1144.'), refused);
});

test('rows and radial patterns have one control, never one per instance', () => {
  const row = draftModel('A wide #006688 box deck. Three #eeffee cylinders buttons above it.').plan;
  const radial = structuredClone(row);
  delete radial.parts[1].row;
  radial.parts[1].radial = { count: 3, radius: 4 };
  for (const plan of [row, radial]) {
    for (const target of ['all three buttons', 'all 3', 'all three cylinders', 'id buttons']) {
      const { id, before, after } = repaintModel(plan, 'Repaint ' + target + ' violet (#7788EE). Keep everything else unchanged.');
      assert.deepEqual([id, before, after], ['buttons', '#eeffee', '#7788ee']);
    }
    for (const target of ['button 3', 'only button 3 of the row', 'the first button', 'two buttons',
      'all four buttons', 'button in the row', 'all three lamps', 'both cylinders', 'one cylinder', 'only the button']) {
      assert.throws(() => repaintModel(plan, 'Paint ' + target + ' #4411aa.'), refused, target);
    }
  }
  const req = 'Paint the row of three cylinders #991100.';
  assert.equal(repaintModel(row, req).id, 'buttons');
  assert.throws(() => repaintModel(radial, req), refused);
  const other = structuredClone(row);
  other.parts.push({ id: 'rear_button', shape: 'sphere', color: '#33ff11', size: [1], at: [1, 2, 3] });
  assert.throws(() => repaintModel(other, 'Paint all buttons #bbccee.'), refused);
});

test('no targeting by guess, stale old color, disagreement with a keep rule, second action or unbounded request', () => {
  const edited = repaintModel(panel, 'Paint id lamps_front #4499cc.').plan;
  for (const subject of ['lamps', 'spheres', 'parts']) {
    assert.throws(() => repaintModel(edited, 'Paint id lamps_back #fffefe. Keep all ' + subject + ' #4499cc.'), refused);
  }
  const snapshot = structuredClone(panel);
  for (const text of [
    '', null, {}, '\0', '\ud800', 'paint '.repeat(1025), '🦆'.repeat(2049), 'paint', 'Paint the panel blue.',
    'Paint the panel from #eeeedd.', 'Paint the panel from #000000 to #123456.', 'Change #eec37e to #fffccc.',
    'Paint panel #ffaabb or #ffaacc.', 'Make the panel #224455.', 'Move the lamp left and paint it #eeffdd.',
    'Paint the lamp #ffffff.', 'Paint the front lamp (-Z) #556677.', 'Paint the back sphere #eeffbb and move it.',
    'Paint the panel #ffff22. Also repaint the rear lamp #dd2222.', 'Paint both lamps #ffffff.',
    'Paint the front lamp #eeff11. Keep the front lamp #eec37e.',
    'Paint the panel #ffffee. Keep the rear lamp #998877.', 'Paint the front lamp #ddffee. Keep its color #224455.',
    ...['all parts unchanged', 'everything', 'all colors and other settings unchanged', 'all unchanged',
      'everything and all other settings unchanged'].map(rule => 'Paint panel #ddffaa. Keep ' + rule + '.'),
  ]) assert.throws(() => repaintModel(panel, text), refused, String(text).slice(0, 80));
  assert.deepEqual(panel, snapshot);
  assert.throws(() => repaintModel({ parts: [] }, 'Paint the lamp #ffffff.'), { code: 'RG446' });
});

test('recipe assemblies are preserved but cannot be repainted as a single primitive', () => {
  const plan = { parts: [{ id: 'lamp', recipe: 'ArcLamp', at: [0, 0, 0] },
    { id: 'block', shape: 'box', color: '#eeff88', size: [1, 2, 3], place: { part: 'lamp', side: 'left' } }] };
  assert.throws(() => repaintModel(plan, 'Paint id lamp #112233.'), refused);
  const result = repaintModel(plan, 'Change the block from #EEFF88 to #EE5522.');
  assert.deepEqual(result.plan.parts[0], plan.parts[0]);
  assert.deepEqual(checkSource(composeModel(result.plan)), []);
});

test('separate destination shades from named parts and preserve unrelated model settings', () => {
  const { plan } = draftModel('A #336688 box drawer. Two #ffff66 spheres knobs on it.');
  const result = repaintModel(plan, 'Change both knobs to ice blue (#6688ff). Leave the rest of the dresser unchanged. ' +
    'Preserve geometry, finishes, other colors, lighting, camera, backdrop and motion.');
  assert.equal(result.id, 'knobs');
  assert.equal(result.after, '#6688ff');
  assert.deepEqual(result.plan.parts[0], plan.parts[0]);
  assert.equal(result.plan.parts[1].row.count, 2);
  for (const bad of ['Leave the rest of the knobs unchanged.', 'Keep the rest of the move unchanged.',
    'Preserve all finishes.', 'Preserve all colors.', 'Leave the rest of the drawer unchanged and move it.',
    'Keep the drawer or the knobs #336688.']) {
    assert.throws(() => repaintModel(plan, 'Change both knobs to #ffee44. ' + bad), refused, bad);
  }
  const ice = draftModel('A #eeffee box ice. A #553311 sphere cap in front of it.').plan;
  assert.throws(() => repaintModel(ice, 'Paint the front ice blue (#3300cc).'), refused);
  assert.equal(repaintModel(ice, 'Paint the cap to ice blue (#3300cc).').id, 'cap');
});
