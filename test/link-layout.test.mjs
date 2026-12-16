import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSource, composeModel, layoutModel, linkLayout, preflightLayout, repaintModel } from 'riffglass';

const keys = { id: 'keys', shape: 'box', proportion: 'tiny', color: '#E87A66', count: 5 };
const knob = { id: 'knob', shape: 'cylinder', proportion: 'small', color: '#876943' };
const mast = { id: 'mast', shape: 'box', proportion: 'narrow', color: '#2c5435' };
const panel = { id: 'panel', shape: 'box', proportion: 'broad', color: '#233041' };
const inventory = Object.freeze({ height: 0.32, parts: Object.freeze([keys, knob, mast, panel].map(Object.freeze)) });
const links = 'keys front panel x\nknob above mast\npanel root\nmast above panel';

function invalid(input, text) {
  const result = linkLayout(input, text);
  assert.deepEqual(Object.keys(result).sort(), ['diagnostic', 'status']);
  assert.equal(result.status, 'invalid');
  assert.equal(result.diagnostic.code, 'RG446');
  return result.diagnostic.context;
}

test('links preserve the reviewed inventory and return a reusable, checked plan', () => {
  const expected = { height: 0.32, parts: [
    { ...keys, on: 'panel', side: 'front', axis: 'x' },
    { ...knob, on: 'mast', side: 'above' },
    { ...mast, on: 'panel', side: 'above' },
    panel,
  ] };
  const result = linkLayout(inventory, links);
  const { layout, plan, ...check } = result;
  assert.deepEqual(layout, expected);
  assert.deepEqual(plan, layoutModel(expected));
  assert.deepEqual(check, preflightLayout(expected));
  assert.equal(check.status, 'clear');
  assert.deepEqual(check.attachments, { total: 7, verified: 7 });
  assert.equal(check.otherTouches, 0);
  const reversed = links.split('\n').reverse().join(' \r\n\r\n\t').replaceAll(' ', '\t');
  assert.deepEqual(linkLayout(inventory, reversed + '\r\n'), result);
  const source = composeModel(plan);
  assert.deepEqual(checkSource(source), []);
  const edited = repaintModel(plan, 'Repaint id keys #023588.');
  assert.equal(composeModel(edited.plan), source.replace(keys.color, '#023588'));
  layout.parts[0].count++;
  assert.equal(keys.count, 5);
  assert.equal(composeModel(plan), source);
  assert.notEqual(layout.parts.at(-1), panel);
});

test('a different physically clear attachment is preserved for review', () => {
  const moved = linkLayout(inventory, links.replace('knob above mast', 'knob below panel'));
  assert.equal(moved.status, 'clear');
  assert.deepEqual(moved.plan.parts.find(p => p.id === 'knob').place, { side: 'below', part: 'panel' });
});

test('each line must be complete, unique and exact, with no interpretation of other statements', () => {
  const input = { parts: [panel, mast] };
  const lines = 'panel root\nmast above panel';
  for (const extra of ['skip', 'panel root', 'mast left panel', 'height 3', '# comment', '```', 'n'.repeat(4000)]) {
    const context = invalid(input, lines + '\n\n' + extra);
    assert.equal(context.parameter, 'links');
    assert.equal(context.line, '4');
    assert.ok(JSON.stringify(context).length < 128);
  }
  const missing = invalid(input, 'mast above panel');
  assert.equal(missing.part, 'panel');
  assert.equal(invalid(input, 'panel root\nmast above missing').part, 'mast');
  for (const text of [undefined, null, [], {}, '', '\t\n', 'panel root\nmast', 'panel root mast\nmast above panel',
    lines + ' x y', lines + ' #ffffff', lines + '\0', lines + '\r', lines.toUpperCase(),
    lines.replace('above', 'center'), lines.replace('above', 'a\u200bbove'), lines.replace(' ', '\u00a0')]) {
    invalid(input, text);
  }
});

test('inventory errors cannot silently change a piece or preset its attachment', () => {
  for (const input of [null, [], {}, { parts: [] }, { parts: [null] }, { parts: [panel, , mast] },
    { parts: [panel, panel] }, { parts: [panel], unknown: true }, { parts: [panel], height: 0.1234567 }]) {
    invalid(input, 'panel root');
  }
  for (const change of [{ on: 'panel' }, { side: 'above' }, { axis: 'x' }, { size: [2, 3, 4] },
    { shape: 'roundedBox' }, { color: '#abc' }, { proportion: 'huge' }, { id: 'bad-id' },
    { count: 0 }, { count: 1.5 }, { count: 25 }]) {
    invalid({ parts: [{ ...panel, ...change }] }, 'panel root');
  }
});

test('root, support, copy and axis rules keep the layout diagnostics', () => {
  const input = { parts: [panel, mast, keys] };
  const cycle = invalid(input, 'panel below mast\nmast above panel\nkeys front panel x');
  assert.deepEqual(cycle.cycle, ['panel', 'mast']);
  const repeated = invalid(input, 'panel root\nmast above keys\nkeys front panel x');
  assert.equal(repeated.part, 'mast');
  assert.equal(repeated.support, 'keys');
  assert.equal(invalid(inventory, links.replace('front panel', 'front knob')).support, 'knob');
  for (const bad of ['keys front panel', 'keys front panel z', 'keys front panel X']) {
    const axis = invalid(inventory, links.replace('keys front panel x', bad));
    assert.equal(axis.part, 'keys');
    assert.deepEqual(axis.axes, ['x', 'y']);
  }
  assert.deepEqual(invalid(inventory, links + ' x').axes, []);
  invalid(inventory, links.replace('mast above panel', 'mast root'));
  invalid(inventory, links.replace('keys front panel x', 'keys root'));
  invalid({ ...inventory, parts: [{ ...keys, count: 22 }, knob, mast, panel] }, links);
});

test('all six faces and all transverse axes remain available', () => {
  const support = { ...panel, id: 'root', count: 1 };
  for (const sides of [
    { left: 'z', right: 'y', front: 'x', back: 'y', above: 'x', below: 'z' },
    { left: 'y', right: 'z', front: 'y', back: 'x', above: 'z', below: 'x' },
  ]) {
    const rows = Object.keys(sides).map(id => ({ ...keys, id, count: 2 }));
    const text = rows.map(({ id }) => `${id} ${id} root ${sides[id]}`).join('\n');
    const result = linkLayout({ parts: [...rows, support] }, text + '\nroot root');
    assert.equal(result.status, 'clear');
    assert.equal(result.plan.height, 1);
    assert.equal(result.attachments.verified, 12);
    for (const part of result.plan.parts.slice(1)) {
      assert.equal(part.place.side, part.id);
      assert.equal(part.row.axis, sides[part.id]);
    }
  }
});

test('an unusable fitted dimension returns the original diagnostic without a partial plan', () => {
  const tall = { ...panel, proportion: 'tall' };
  const rings = { ...keys, shape: 'torus', count: 23 };
  const result = linkLayout({ height: 0.001, parts: [tall, rings] }, 'panel root\nkeys above panel x');
  const expected = preflightLayout({ height: 0.001, parts: [tall, { ...rings, side: 'above', on: 'panel', axis: 'x' }] });
  assert.equal(result.diagnostic.code, 'RG448');
  assert.deepEqual(result, expected);
});

test('surface review, unrequested touches and exhausted budgets stay visible', () => {
  const plate = { ...panel, proportion: 'small' };
  const a = { ...plate, id: 'a' }, b = { ...plate, id: 'b' };
  const input = { parts: [plate, a, b] };
  const collision = linkLayout(input, 'panel root\na above panel\nb above panel');
  assert.equal(collision.status, 'review');
  assert.equal(collision.issues[0].kind, 'shared-center');
  assert.equal(collision.issues[0].contact, 'coincident');
  const edge = linkLayout(input, 'panel root\na above panel\nb right panel');
  assert.equal(edge.status, 'clear');
  assert.equal(edge.otherTouches, 1);
  const many = Array.from({ length: 23 }, (_, i) => ({ ...plate, id: 'child_' + i }));
  const text = many.map(p => p.id + ' above panel').join('\n');
  const crowded = linkLayout({ parts: [plate, ...many] }, 'panel root\n' + text);
  assert.equal(crowded.status, 'incomplete');
  assert.ok(crowded.contacts.unchecked > 0);
  for (const { layout, plan, ...check } of [collision, edge, crowded]) {
    assert.deepEqual(check, preflightLayout(layout));
    assert.deepEqual(plan, layoutModel(layout));
  }
});

test('24 groups, long IDs, and the inclusive reply limit', () => {
  const parts = Array.from({ length: 24 }, (_, i) => ({ ...panel, id: ('p' + i + '_').padEnd(40, 'a') }));
  parts[0].id = 'constructor';
  const text = parts.map(({ id }, i) => i ? id + ' above ' + parts[i - 1].id : id + ' root').join('\n');
  const atLimit = text.padEnd(4096);
  const result = linkLayout({ parts }, atLimit);
  assert.equal(result.status, 'clear');
  assert.equal(result.attachments.verified, 23);
  for (const excess of [atLimit + ' ', text.padEnd(4095) + 'é']) {
    assert.equal(invalid({ parts }, excess).parameter, 'links');
  }
});
