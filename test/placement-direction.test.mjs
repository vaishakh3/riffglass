import assert from 'node:assert/strict';
import test from 'node:test';
import { readPlacement } from '../src/placement-direction.mjs';

const stand = { key: 'workStand' };
const panel = { key: 'front_panel', support: stand.key, side: 'above' };
const knob = { key: 'big-knob', support: panel.key, side: 'front' };
const sheet = { parts: [stand, panel, knob], passive: ['copy1/screw', 'copy2/screw'] };

test('one complete relationship, preserving authored names across spelling and word order', () => {
  const change = (phrase, side, support = stand.key) => {
    assert.deepEqual(readPlacement(sheet, phrase), { child: knob.key, support, side }, phrase);
  };
  change('Please move the big knob to the left of the work stand.', 'left');
  change('Would you position the big-knob on the workStand’s right side?', 'right');
  change('reattach BIG-KNOB to the rear face of the front_panel', 'back', panel.key);
  change('Big knob above the work stand!', 'above');
  change('Mount the big knob on the underside of the front panel', 'below', panel.key);
  change('The Big knob should sit in front of the workStand', 'front');
  change('   Put the big knob\nunderneath the front panel, please.', 'below', panel.key);
  change('Can you move the big knob behind the work stand?', 'back');
  change('Shift the big knob to the right-hand side of workStand.', 'right');
  change('Move the big knob onto the top of the work stand', 'above');
  change('Can the big knob be moved to the left of the work stand?', 'left');
  change("I'd like the big knob on top of the work stand.", 'above');
  change('I would like the big knob to sit above the front panel', 'above', panel.key);
  change('Move big-knob over to the rear of work stand', 'back');
  change('Place the big knob around to the front of the work stand.', 'front');
  change('Would the big knob go directly beneath the work stand?', 'below');
  change('Mount the big knob directly behind the work stand', 'back');
  change('Slide big-knob to the left side of the front panel', 'left', panel.key);
  change('Just slide the big knob to the right of the work stand', 'right');
  change('Bring the big knob out in front of the work stand', 'front');
  change('Can we get the big knob on the back of the work stand?', 'back');
});

test('partial, conditional, compound, cyclic, ambiguous, passive and unchanged moves give no answer', () => {
  for (const text of [
    'move workStand to the right of big-knob', 'move front panel beneath big knob',
    'put the big knob in front of the front panel', 'put the big knob on the front panel',
    'put it behind the work stand', 'move the knob behind the work stand',
    'put the big knob behind', 'turn the big knob to the right', 'move big-knob left by 2cm',
    'move big-knob 1m above workStand', 'do not put big-knob above workStand',
    'if it fits, put the big knob below workStand', 'put big-knob below workStand if possible',
    'put big-knob above workStand and make it red', 'put big-knob above or below workStand',
    'put big-knob above workStand. Move front_panel above big-knob.', 'put big-knob behind copy2/screw',
    'Could the big knob be on either side of workStand?', 'I want a big knob beside the work stand',
    'Can the big knob go above the front panel if it fits?', 'move big-knob left to the top of workStand',
    'Just slide big-knob 2cm behind workStand', 'Bring big-knob out from behind workStand',
    'Can we get big-knob right of the front panel or the work stand?',
    'put big-knob off the left of workStand', 'put big-knob under the left of workStand',
    'put big-knob left of big-knob', 'workStand below front_panel',
  ]) assert.equal(readPlacement(sheet, text), undefined, text);
  for (const key of ['bigKnob', 'Big_Knob', 'BIG-KNOB']) {
    // Even an immovable root can make the name ambiguous.
    assert.equal(readPlacement({ parts: [...sheet.parts, { key }] }, 'put big knob above workStand'), undefined);
  }
  const mirror = { key: 'cover_left', support: stand.key, side: 'left' };
  const cover = { parts: [...sheet.parts, mirror] };
  assert.deepEqual(readPlacement(cover, 'Mount the left cover below the front panel'),
    { child: mirror.key, support: panel.key, side: 'below' });
  cover.parts.push({ key: 'left_cover' });
  assert.equal(readPlacement(cover, 'Mount the left cover below the front panel'), undefined);
  const duplicate = { parts: [...sheet.parts, { key: 'work_stand' }] };
  assert.equal(readPlacement(duplicate, 'put big-knob above work stand'), undefined);
  assert.equal(readPlacement(duplicate, 'put big-knob above work_stand').support, 'work_stand');
});
