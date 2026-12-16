import assert from 'node:assert/strict';
import test from 'node:test';
import { composeModel, draftModel, repaintModel } from 'riffglass';
import { arrangeBrief, readBrief } from '../src/brief.mjs';

test('a name in parentheses keeps the original UTF-16 span and swatch in either order', () => {
  for (const phrase of [
    'A #AB330F torus (Dial2)', 'A torus (Dial2) #AB330F', 'A torus #AB330F (Dial2)',
    'A torus (Dial2) (#AB330F)', 'A torus (#AB330F) (Dial2)',
  ]) {
    const text = '🧭 ' + phrase + '.';
    const { inventory: [part], plan } = draftModel(text);
    assert.equal(part.id, 'dial2');
    assert.equal(text.slice(part.start, part.end), phrase);
    assert.equal(text.slice(part.swatch, part.swatch + 7), '#AB330F');
    assert.deepEqual(plan, draftModel('A #ab330f torus named dial2.').plan);
  }
});

test('a row references its later support by name and repaints as one group', () => {
  const text = 'Three tiny #2288aa cylinders (rivets) in a row along the y axis on the back of panel. ' +
    'The anchor is panel, a tall #fea773 box (panel).';
  const { draft, hints } = readBrief(text);
  const { inventory, plan } = draft;
  assert.deepEqual(plan, arrangeBrief(draft, hints));
  assert.deepEqual(inventory.map(p => p.id), ['panel', 'rivets']);
  assert.equal(text.slice(inventory[1].start, inventory[1].end), 'Three tiny #2288aa cylinders (rivets)');
  assert.deepEqual(plan.parts[1].place, { part: 'panel', side: 'back' });
  assert.equal(plan.parts[1].row.count, 3);
  assert.equal(plan.parts[1].row.axis, 'y');
  const edit = repaintModel(plan, 'Repaint id rivets #334455.');
  assert.equal(edit.id, 'rivets');
  assert.equal(composeModel(edit.plan), composeModel(plan).replace('#2288aa', '#334455'));
});

test('a named support can follow a command or carry a wide top on two struts', () => {
  const { plan } = draftModel('A #112233 sphere (gem). Attach gem behind a #445566 cylinder (shaft).');
  assert.deepEqual(plan.parts[1].place, { part: 'shaft', side: 'back' });
  const text = 'A #334455 box (base). Two narrow #775533 cylinders (struts) above base. ' +
    'A wide #991122 box (worktop) above struts.';
  const stack = draftModel(text).plan;
  assert.deepEqual(stack, draftModel(text.replaceAll(/\(([a-z]+)\)/g, 'named $1')).plan);
  assert.deepEqual(stack.parts[2].place, { part: 'struts', side: 'above' });
});

test('existing names, modifiers, swatches and placement parentheses keep their meaning', () => {
  for (const text of [
    'A box named mat (#112233).', 'A box (#112233) mat.', 'A #112233 box mat (polished metal).',
    'A #112233 box called mat (dark blue).', 'A #112233 box named mat (oak).', 'A #112233 box mat (oak).',
  ]) {
    assert.deepEqual(draftModel(text).plan, draftModel('A #112233 box mat.').plan);
  }
  const body = 'A #112233 box mat. A tiny #445566 sphere ';
  assert.deepEqual(draftModel(body + '(above mat).').plan, draftModel(body + 'above mat.').plan);
});

test('malformed names, duplicate bindings and conflicting support names refuse', () => {
  for (const phrase of [
    '()', '(blade', '(blade))', '((blade))', '(blade knob)', '(blade-knob)', '(blade_1)', '(27)', '(blade) (knob)',
    '(blade) is named knob', '(blade) called knob', '(blade) knob', '(blade). A #445566 cone blade', '(blade). A #445566 cone (blade)',
  ]) assert.throws(() => draftModel('A #112233 box ' + phrase + '.'), { code: 'RG448' }, phrase);
  assert.throws(() => draftModel('The root is dial, a #112233 cylinder (ring).'), { code: 'RG448' });
  const bad = '🧭 A #112233 box (bad_name).';
  assert.throws(() => draftModel(bad), e => e.code === 'RG448' && bad.slice(+e.context.start, +e.context.end) === 'bad_name');
});

test('names introduced explicitly are never dropped or truncated to another part', () => {
  for (const text of ['named wall_panel', 'called maple-rail', 'named "ledge"', 'named (top)',
    'is named shelf-top', 'named', 'called oaké', 'called name_2', 'named cabinet is called hood']) {
    assert.throws(() => draftModel('A #447755 box ' + text + '.'), { code: 'RG448' }, text);
  }
  assert.equal(draftModel('A #447755 box is called Tray2.').plan.parts[0].id, 'tray2');
});

test('a width or depth is not an instruction to create a default part and resize the model', () => {
  for (const tail of ['4 cm wide', 'depth 42mm', 'measuring 6 inches', '(12 cm wide)', 'radius of 0.42 metres', 'one foot wide', 'two inches deep']) {
    const text = 'A #447755 box shelf ' + tail + '. Overall height 40 cm.';
    assert.throws(() => draftModel(text), e => e.code === 'RG448' && /dimension/.test(e.message), text);
  }
  assert.equal(draftModel('A #447755 box shelf. Height from 7cm to 25cm.').plan.height, 0.16);
});

test('a missing side or plural support cannot quietly fall back to the last part', () => {
  const base = 'A wide #916632 box deck. A #557788 box post above deck. A #314568 cylinder cap ';
  for (const relation of ['above both', 'above them', 'above post and roof', 'above the post and the roof',
    'on the side of post', 'beside the post']) {
    assert.throws(() => draftModel(base + relation + '.'), { code: 'RG448' }, relation);
  }
  assert.equal(draftModel(base + 'on the left side of post.').plan.parts[2].place.side, 'left');
  const row = 'A #224477 box mat. Two narrow #445588 boxes pegs above mat. A #226633 box lid above them.';
  assert.equal(draftModel(row).plan.parts[2].place.part, 'pegs');
});
