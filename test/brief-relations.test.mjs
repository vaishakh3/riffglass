import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkSource, composeModel, draftModel, openProject } from 'riffglass';
import { arrangeBrief, readBrief } from '../src/brief.mjs';
import { initializeProject } from '../src/templates.mjs';

const invalid = e => e.code === 'RG448' && e.context.kind === 'model-brief';
const placed = text => draftModel(text).plan.parts.map(p => [p.id, p.place?.side, p.place?.part]);

function view(t, plan) {
  const source = composeModel(plan);
  assert.deepEqual(checkSource(source), []);
  const root = mkdtempSync(join(tmpdir(), 'rg-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), source);
  return openProject(root).mesh('Model');
}

function span(mesh, name, axis) {
  const indices = mesh.groups.find(g => g.part === name).indices;
  let min = Infinity, max = -Infinity;
  for (const index of indices) {
    const p = mesh.positions[3 * index + axis];
    min = Math.min(p, min);
    max = Math.max(p, max);
  }
  return [min, max];
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} must equal ${b}`);

test('attachment order can differ from text order and still preserve the original phrase and swatch', t => {
  const brief = '🌐 A #ff0000 sphere cap above a #222222 box tray. A #ffff99 cone badge in front of the cap.';
  const { draft, hints } = readBrief(brief);
  const { inventory, plan } = draft;
  assert.deepEqual(inventory.map(p => p.id), ['tray', 'cap', 'badge']);
  assert.ok(inventory[1].start < inventory[0].start);
  for (const p of inventory) {
    assert.ok(brief.slice(p.start, p.end).includes(p.id));
    assert.equal(brief.slice(p.swatch, p.swatch + 7), p.color);
  }
  assert.deepEqual(arrangeBrief(draft, hints), plan);
  const mesh = view(t, plan);
  near(span(mesh, 'cap', 1)[0], span(mesh, 'tray', 1)[1]);
  near(span(mesh, 'badge', 2)[0], span(mesh, 'cap', 2)[1]);
  assert.deepEqual(placed('A #114411 cone tip above the pipe. A #221122 cylinder pipe above the foot. A #664433 box foot.'), [
    ['foot', undefined, undefined], ['pipe', 'above', 'foot'], ['tip', 'above', 'pipe'],
  ]);
});

test('opposite sides split controls, share one swatch span and touch the intended faces in the exported mesh', t => {
  const brief = 'A wide #553311 box case. Two #f8ecbf spheres serve as lights. ' +
    'Put one against the front and the other against the rear of the case. Overall height 42 cm.';
  const { inventory, plan } = draftModel(brief);
  const [body, front, back] = inventory;
  assert.deepEqual(inventory.map(p => [p.id, p.count]), [['case', 1], ['lights_front', 1], ['lights_back', 1]]);
  assert.equal(front.swatch, back.swatch);
  assert.equal(front.start, back.start);
  assert.equal(front.end, back.end);
  assert.equal(brief.slice(front.swatch, front.swatch + 7), front.color);
  assert.equal(composeModel(plan).match(/const color_/g).length, 3);
  const mesh = view(t, plan);
  near(mesh.bounds.max[1] - mesh.bounds.min[1], 0.42);
  const [lo, hi] = span(mesh, body.id, 2);
  near(span(mesh, front.id, 2)[0], hi);
  near(span(mesh, back.id, 2)[1], lo);
  for (const axis of [0, 1]) {
    const center = id => { const [min, max] = span(mesh, id, axis); return (min + max) / 2; };
    near(center(body.id), center(front.id));
    near(center(body.id), center(back.id));
  }
  assert.deepEqual(placed('Two #c4e3ae sphere buds left and right of a #777777 cylinder stem.'), [
    ['stem', undefined, undefined], ['buds_left', 'left', 'stem'], ['buds_right', 'right', 'stem'],
  ]);
  const row = draftModel('A wide #ff7744 box shelf. Two #f8f888 cylinders on it, one on the left and one on the right.');
  assert.equal(row.plan.parts[1].row.count, 2);
  assert.deepEqual(row.plan.parts[1].place, { part: 'shelf', side: 'above' });
});

test('later mentions and modifiers retain the right support across sentences, newlines and apostrophes', () => {
  for (const separator of ['. ', '; ', '\n', '\r\n', '\n- ', '\n• ']) {
    const text = ['Box cabinet #eeff33', 'Sphere dial #ddee55 above cabinet',
      'Two cylinders feet #999988 below cabinet', 'Overall height 78 cm'].join(separator);
    const { inventory, plan } = draftModel(text);
    assert.deepEqual(inventory.map(p => p.count), [1, 1, 2]);
    assert.deepEqual(plan.parts[2].place, { part: 'cabinet', side: 'below' });
    assert.ok(inventory.slice(1).every((p, i) => p.start >= inventory[i].end));
    assert.equal(plan.height, 0.78);
    assert.ok(plan.parts[2].row.gap > 0);
  }
  const start = 'A #eeeeee box drawer. A #445553 sphere knob above it. ';
  for (const mark of ["'", '’']) {
    assert.deepEqual(placed(start + 'A #ffee88 box lip on the drawer' + mark + 's back.').at(-1), ['lip', 'back', 'drawer']);
  }
  for (const prefix of ['To the left of the drawer, add', 'To the left of the drawer put']) {
    assert.deepEqual(placed(start + prefix + ' a #eefefe cone tag.').at(-1), ['tag', 'left', 'drawer']);
  }
  const trio = placed('A #111111 box core. A #aa2233 sphere light on its left face. A #338888 sphere light on its right face. Both spheres touch the box.');
  assert.deepEqual(trio.slice(1), [['light', 'left', 'core'], ['light_2', 'right', 'core']]);
  for (const [side, sign] of [['left', -1], ['right', 1]]) {
    const tip = draftModel(start + 'A #dd3366 cone tip on the drawer, shifted ' + side + '.').plan.parts.at(-1);
    assert.equal(tip.place.side, 'above');
    assert.equal(tip.place.part, 'drawer');
    assert.equal(Math.sign(tip.place.offset[0]), sign);
  }
});

test('unsafe quantities, exclusions, ambiguous faces, missing names and attachment cycles stop before generation', () => {
  for (const text of [
    'Two pairs of #adfc98 cylinders.', 'A 1:12 scale #ff0011 box.', 'A 12 cm tall #ddee44 cone.',
    'A 6mm #ff2299 box tab.', 'A #11cc44 sphere above itself.', 'A #22ccff box above it.',
    'A #112233 box lid above the base. A #445566 box base above the lid.',
    'A #aa1122 cylinder top above the stem. A #0099cc cylinder stem on the absent box.',
    'A #11bbff box tray. A #ffaabb sphere above the unknown box.',
    'A #11bbff box tray. A #ffaabb sphere above the bell.',
    'A #445566 sphere light. A #112233 box foot. A #aa1111 sphere light. A #55cc33 torus around the left of the light.',
    'A #eedddd box base. A #cccccc sphere on its left and right.',
    'A #eedddd box base. Three #cccccc spheres on its left and right.',
    'A #eeeeee box. Two #ffaabb spheres left and right of it. A #223366 cone above the spheres.',
    'A #001122 box stand. Don’t add a #778899 sphere.', 'Leave out the #ff7788 sphere.',
    'A #001122 box drawer. A #aa2233 sphere knob. Use exactly three solid parts.',
    'A box case (#33ccff). Overall height exactly 103 m.',
    'A brushed copper box base #bc8058. A brushed steel cylinder cap above the base.',
  ]) assert.throws(() => draftModel(text), invalid, text);
});

test('contact instructions can exclude spacing without excluding an actual piece', t => {
  for (const request of ['no gap', 'without a gap', 'without overlap', 'no overlap or gap', 'avoid overlaps', 'no gap or overlap']) {
    const text = 'A #444455 box base. A wide #e9dcee cylinder mount above the base, ' + request + '.';
    const { plan } = draftModel(text);
    assert.deepEqual(plan.parts.map(p => p.id), ['base', 'mount']);
    assert.deepEqual(plan.parts[1].place, { part: 'base', side: 'above' });
    if (request === 'no gap or overlap') {
      const mesh = view(t, plan);
      near(span(mesh, 'base', 1)[1], span(mesh, 'mount', 1)[0]);
    }
  }
  const name = draftModel('A #eeeeee box plinth. A cylinder stack (#112233) above the plinth. A #ff11aa sphere on the stack.');
  assert.equal(name.plan.parts[1].id, 'stack');
  assert.equal(name.plan.parts[2].place.part, 'stack');
  for (const option of ['without a', 'no', 'avoid', 'or', 'without a gap or a', 'no spacing and no', 'no gaps, without a']) {
    const text = 'A #112233 box stand ' + option + ' #aabbcc cylinder knob.';
    assert.throws(() => draftModel(text), invalid, text);
  }
});
