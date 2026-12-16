import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { graphics } from '../src/artifacts.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { partContacts } from '../src/part-contact.mjs';
import { auditPlacement } from '../src/placement-audit.mjs';
import { core } from '../src/project.mjs';

function evaluate(source) {
  const program = compile('main.rg', () => source);
  const { id } = program.exports.get('Model');
  return core.createEvaluator([...reachable(program, id)]).evaluate(id);
}

function review(file, child, support, side, previous, followers = []) {
  const source = readFileSync(new URL('../docs/release/agent-proof/' + file + '.rg', import.meta.url), 'utf8');
  const draft = source.replace(previous, 'part_' + support + ', "' + side + '"');
  return auditPlacement(evaluate(source), evaluate(draft), { child, support, side, followers });
}

function accepted(result, keys) {
  assert.equal(result.eligible, true, result.reasons.join(' '));
  assert.equal(result.units, 'm');
  assert.deepEqual(result.moved.map(p => p.key), keys);
  assert.deepEqual(result.changed, []);
  assert.deepEqual(result.unexpected, []);
  assert.equal(result.contact.kind, 'touch');
  assert.equal(result.contacts.unchecked, 0);
}

const train = 'spatial/assets/recheck-t4a';
test('a fitted train lamp moves alone or translates with the wagon', () => {
  const lamp = review(train, 'lamp', 'engine', 'front', 'part_wagon, "back"');
  accepted(lamp, ['lamp']);
  const [{ before, after, delta }] = lamp.moved;
  assert.deepEqual(lamp.contact.touchAxes, ['z']);
  assert.ok(Math.abs(delta[2] - 4 / 3) < 1e-14);
  assert.ok(Math.abs(after[2][0] - before[2][0] - delta[2]) < 1e-14);
  const wagon = review(train, 'wagon', 'engine', 'right', 'part_engine, "back"', ['lamp']);
  accepted(wagon, ['wagon', 'lamp']);
  for (const { delta: [x, y, z] } of wagon.moved) {
    assert.ok(Math.abs(x - 0.8) < 1e-14 && y === 0 && Math.abs(z - 8 / 15) < 1e-14);
  }
  const resized = review(train, 'wagon', 'engine', 'above', 'part_engine, "back"', ['lamp']);
  assert.equal(resized.eligible, false);
  assert.deepEqual(resized.changed, ['engine', 'wagon', 'stack', 'lamp']);
  assert.ok(resized.unexpected.includes('engine'));
  assert.deepEqual(resized.risk.parts, ['wagon', 'stack']);
});

test('the buoy and eye move across their anchors with passive and repeated pieces fixed', () => {
  const buoy = review('fixed/buoy', 'ivory_box', 'teal_cylinder', 'left', 'part_teal_cylinder, "right"');
  accepted(buoy, ['ivory_box']);
  assert.deepEqual(buoy.moved[0].delta, [-1.5, 0, 0]);
  const eye = review('spatial/assets/v1-t2e', 'eye', 'body', 'back', 'part_body, "front"');
  accepted(eye, ['eye']);
  assert.equal(eye.contacts.total, 6);
});

const box = (key, x, y = 0, z = 0) => ({ key, kind: 'box', center: [x, y, z], size: [1, 1, 1], color: '#384259' });
const base = box('base', 0), left = box('lamp', -1), right = box('lamp', 1);
const request = { child: 'lamp', support: 'base', side: 'right' };
const check = (...others) => auditPlacement([base, left, ...others], [base, right, ...others], request);

test('verify the sign of all six faces and the contact query tolerance', () => {
  const faces = ['left', 'right', 'below', 'above', 'back', 'front'];
  for (const [i, side] of faces.entries()) {
    const p = box('lamp', 0);
    p.center[i >> 1] = i % 2 ? 1 : -1;
    const saved = [base, box('lamp', 4)], draft = [p, base];
    accepted(auditPlacement(saved, draft, { ...request, side }), ['lamp']);
    assert.equal(auditPlacement(saved, draft, { ...request, side: faces[i ^ 1] }).eligible, false);
  }
  accepted(auditPlacement([base, left], [base, box('lamp', 1 + 1e-9)], request), ['lamp']);
  assert.equal(auditPlacement([base, left], [base, box('lamp', 1 - 1e-9)], request).eligible, false);
  assert.equal(auditPlacement([base, right], [base, box('lamp', -1 + 1e-9)], { ...request, side: 'left' }).eligible, false);
  assert.equal(auditPlacement([base, left], [base, box('lamp', 1 + 1e-5)], request).eligible, false);
});

test('opposing world extents can leave a sphere above the hole of a ring', () => {
  const source = side => evaluate([
    'const Base = torus(2m, 0.3m).namedPart("base")',
    'const Lamp = sphere(0.2m).place(Base, "' + side + '").namedPart("lamp")',
    'const Model = merge([Base, Lamp])', 'export Model to "model.glb"',
  ].join('\n'));
  const draft = source('above');
  const [ring, lamp] = draft.map(part => graphics.bounds([part]));
  assert.ok(Math.abs(lamp[1][0] - ring[1][1]) < 1e-14);
  const audit = auditPlacement(source('right'), draft, { ...request, side: 'above' });
  assert.equal(audit.eligible, false);
  assert.equal(audit.contact.kind, 'gap');
});

test('missing, repeated and anonymous keys or a stationary child cannot certify a move', () => {
  for (const draft of [[base], [base, right, right], [base, right, box('extra', 5)], [base, box(undefined, 1)], [base, left]]) {
    assert.equal(auditPlacement([base, left], draft, request).eligible, false);
  }
  for (const followers of [['base'], ['lamp'], ['missing']]) {
    assert.equal(auditPlacement([base, left], [base, right], { ...request, followers }).eligible, false);
  }
  assert.equal(auditPlacement([base, right], [base, right], request).eligible, false);
});

test('report unrelated movement, divergent followers, altered materials and local polygon edits', () => {
  const saved = [base, left, box('tip', -2)];
  const draft = [base, right, box('tip', 3)];
  const wrong = auditPlacement(saved, draft, { ...request, followers: ['tip'] });
  assert.equal(wrong.eligible, false);
  assert.deepEqual(wrong.unexpected, ['tip']);
  const drift = auditPlacement(saved, draft, request);
  assert.deepEqual(drift.unexpected, ['tip']);
  assert.equal(drift.eligible, false);
  const shifted = auditPlacement([base, left], [box('base', 1e-6), box('lamp', 1 + 1e-6)], request);
  assert.deepEqual(shifted.unexpected, ['base']);
  assert.equal(shifted.eligible, false);
  const repainted = auditPlacement([base, left], [base, { ...right, color: '#51fa00' }], request);
  assert.equal(repainted.eligible, false);
  assert.deepEqual(repainted.changed, ['lamp']);
  const polygons = graphics.faces(base).map(f => f.points);
  const bent = structuredClone(polygons);
  bent[0][0][2] += 1e-6;
  const deformed = auditPlacement([base, { ...left, kind: 'solid', polygons }],
    [base, { ...right, kind: 'solid', polygons: bent }], request);
  assert.equal(deformed.eligible, false);
  assert.deepEqual(deformed.changed, ['lamp']);
});

test('all descendants must follow the child, including a named grandchild', () => {
  const branch = x => [base, box('lamp', x), box('arm', x, 1), box('arm/tip', x, 2)];
  const saved = branch(-1), draft = branch(1);
  const inputs = structuredClone([saved, draft]);
  const proposal = { ...request, followers: ['arm', 'arm/tip'] };
  accepted(auditPlacement(saved, draft, proposal), ['lamp', 'arm', 'arm/tip']);
  assert.deepEqual([saved, draft], inputs);
  draft[3] = saved[3];
  const missed = auditPlacement(saved, draft, proposal);
  assert.equal(missed.eligible, false);
  assert.deepEqual(missed.unexpected, ['arm/tip']);
});

test('retain a secondary touch and reject new contacts or draft overlaps', () => {
  accepted(check({ ...box('rail', 0, -1), size: [4, 1, 1] }), ['lamp']);
  for (const obstacle of [box('stop', 1), box('stop', 1.3, 0.2, 0.1), { ...box('stop', 1), size: [0.1, 0.1, 0.1] }]) {
    const risk = check(obstacle);
    assert.equal(risk.eligible, false);
    assert.ok(['coincident', 'crossing', 'inside'].includes(risk.risk.kind));
    assert.deepEqual(risk.risk.parts, ['lamp', 'stop']);
  }
});

test('even a contact outside the compact sample counts against a 24-piece move', () => {
  const chain = Array.from({ length: 21 }, (_, i) => box('row' + i, i, 5));
  const saved = [...chain, base, left, box('stop', 2)];
  const draft = [...chain, base, right, box('stop', 2)];
  assert.ok(!partContacts(draft, true).shown.some(hit => hit.parts.includes('stop')));
  const risk = auditPlacement(saved, draft, request);
  assert.equal(risk.eligible, false);
  assert.deepEqual(risk.risk, { parts: ['lamp', 'stop'], kind: 'new-touch' });
  accepted(check(...chain, box('stop', 3)), ['lamp']);
  assert.equal(check(...chain, box('stop', 3), box('extra', 4)).eligible, false);
  const dense = check(...chain.map(p => box(p.key, 4)));
  assert.equal(dense.eligible, false);
  assert.ok(dense.contacts.unchecked > 0);
});

test('inconclusive surface work and excessive tessellation decline instead of assuming contact', () => {
  const source = side => evaluate([
    'const Base = cylinder(1m, 1m, 350).namedPart("base")',
    'const Lamp = cylinder(1m, 1m, 350).place(Base, "' + side + '").namedPart("lamp")',
    'const Model = merge([Base, Lamp])', 'export Model to "model.glb"',
  ].join('\n'));
  const audit = auditPlacement(source('below'), source('above'), { ...request, side: 'above' });
  assert.equal(audit.eligible, false);
  assert.equal(audit.contact.kind, 'unchecked');
  assert.equal(audit.contacts.unchecked, 1);
  const polygons = Array(4096).fill(graphics.faces(base)[0].points);
  const heavy = Array.from({ length: 9 }, (_, i) => ({ ...box('wall' + i, i), kind: 'solid', polygons }));
  const tooLarge = check(...heavy);
  assert.equal(tooLarge.eligible, false);
  assert.equal(tooLarge.contact, undefined);
});
