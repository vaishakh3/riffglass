import assert from 'node:assert/strict';
import test from 'node:test';
import { composeModel, draftModel, repaintModel } from 'riffglass';
import { graphics } from '../src/artifacts.mjs';
import { arrangeBrief, readBrief } from '../src/brief.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';
import { partContacts } from '../src/part-contact.mjs';

const tray = 'A wide #1366bb box tray';
const pegs = 'two narrow #a63a12 cylinders pegs';
const canonical = draftModel(tray + '. ' + pegs + ' below the tray.').plan;

test('support verb, underside, counted row and reverse declaration order agree on the same relative plan', () => {
  for (const phrase of [
    tray + ' on ' + pegs, tray + ' supported by ' + pegs,
    tray + ' resting on a pair of narrow #a63a12 cylinders pegs',
    'A wide box tray (#1366bb) sitting on two narrow cylinders pegs (#a63a12)',
    'Two narrow #a63a12 cylinders pegs support a wide #1366bb box tray',
    'Two narrow #a63a12 cylinders pegs support the tray. ' + tray,
    tray + '. ' + pegs + ' supporting it', tray + '. ' + pegs + ' supporting the tray',
    tray + '. ' + pegs + ' on its underside', tray + '. ' + pegs + ' on the lower face of the tray',
    tray + '. Under the tray, add ' + pegs, tray + '. Below the tray, ' + pegs,
  ]) {
    const text = '🧰 ' + phrase + '.';
    const { draft, hints } = readBrief(text);
    assert.deepEqual(draft.plan, canonical, text);
    assert.deepEqual(arrangeBrief(draft, hints), canonical);
    assert.deepEqual(draft.inventory.map(p => [p.id, p.count, p.defaultSide]),
      [['tray', 1, undefined], ['pegs', 2, undefined]]);
    for (const p of draft.inventory) {
      assert.equal(text.slice(p.swatch, p.swatch + 7), p.color);
      assert.ok(text.slice(p.start, p.end).includes(p.id));
    }
  }
});

test('both pins touch the underside, have a clear gap and remain centered after an editable thickness change', () => {
  const { plan } = draftModel(tray + ' rests on ' + pegs + '. Overall height 48 cm.');
  const { plan: recolored } = repaintModel(plan, 'Repaint id pegs #1d7755.');
  const text = composeModel(recolored);
  assert.match(text, /\.row\(2, .+\)\.place\(part_tray, "below"\)/);
  assert.equal(text, composeModel(plan).replace('#a63a12', '#1d7755'));
  const changed = text.replace('box(12m, 3m, 5m)', 'box(12m, 4m, 5m)');
  assert.notEqual(changed, text);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
  function height(source) {
    const program = compile('main.rg', () => source);
    const { id } = program.exports.get('Model');
    const mesh = core.createEvaluator([...reachable(program, id)]).evaluate(id);
    assert.deepEqual(mesh.map(p => [p.key, p.color]), [['tray', '#1366bb'], ['copy1/pegs', '#1d7755'], ['copy2/pegs', '#1d7755']]);
    const contacts = partContacts(mesh, true);
    assert.deepEqual(contacts.counts, { touch: 2, gap: 1 });
    assert.equal(contacts.unchecked, 0);
    for (const hit of contacts.shown.filter(p => p.kind === 'touch')) {
      assert.ok(hit.parts.includes('tray'));
      assert.deepEqual(hit.touchAxes, ['y']);
    }
    const [top, left, right] = mesh.map(piece => graphics.bounds([piece]));
    near(top[1][1] - left[1][0], 0.48);
    near(top[1][0], left[1][1]);
    near(top[1][0], right[1][1]);
    assert.ok(left[0][1] < right[0][0]);
    assert.ok(top[0][0] < left[0][0] && right[0][1] < top[0][1]);
    near(top[0][0] - left[0][0], right[0][1] - top[0][1]);
    for (const pin of [left, right]) {
      assert.ok(pin[2][0] > top[2][0] && pin[2][1] < top[2][1]);
      near(pin[2][0] + pin[2][1], top[2][0] + top[2][1]);
    }
    return top[1][0];
  }
  assert.ok(height(changed) < height(text));
});

test('keep support as a group name, resolve named anchors and do not flip an explicit upper face', () => {
  const { plan } = draftModel(tray + '. A #cdab12 cylinder support beneath it. A #ad2233 sphere on the support.');
  assert.equal(plan.parts[1].id, 'support');
  assert.deepEqual(plan.parts[2].place, { part: 'support', side: 'above' });
  const upper = draftModel(tray + '. Two #a63a12 cylinders on the upper face of the tray.');
  assert.deepEqual(upper.plan.parts[1].place, { part: 'tray', side: 'above' });
  assert.deepEqual(draftModel(tray + ' supporting two #a63a12 cylinders.').plan, upper.plan);
  assert.deepEqual(draftModel(tray + '. On the underside of the tray, put ' + pegs + '.').plan, canonical);
  const same = draftModel(tray + '. A #ef3423 sphere marker above it. ' + pegs + ' support the tray.');
  assert.deepEqual(same.plan.parts[2].place, { part: 'tray', side: 'below' });
  const unchanged = draftModel(tray + '. ' + pegs + '.');
  assert.equal(unchanged.inventory[1].defaultSide, true);
  const list = draftModel(tray + '. A #a286ff cylinder pin below the tray, a #b3dfe5 sphere.');
  assert.equal(list.inventory[2].defaultSide, true);
  assert.deepEqual(list.plan.parts[2].place, { part: 'pin', side: 'above' });
});

test('conflicting faces and unclear supports report the responsible UTF-16 span', () => {
  for (const [phrase, expected] of [
    [pegs + ' support the tray from the left', 'support'], [pegs + ' support it from above', 'support'],
    [pegs + ' on its underside and left', 'underside'], [pegs + ' supporting the missing panel', 'supporting'],
    ['A #aa1133 sphere on it. ' + pegs + ' support it', 'support'],
    ['A #aa1133 sphere on it. On its underside, put ' + pegs, 'underside'],
  ]) {
    const text = '🧰 ' + tray + '. ' + phrase + '.';
    assert.throws(() => draftModel(text), error => error.code === 'RG448' &&
      text.slice(+error.context.start, +error.context.end) === expected, text);
  }
});
