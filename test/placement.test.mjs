import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { composeModel, formatSource } from 'riffglass';
import { graphics } from '../src/artifacts.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';

function evaluate(source, name = 'Model') {
  const program = compile('main.rg', () => source);
  const { id } = program.exports.get(name);
  return core.createEvaluator([...reachable(program, id)]).evaluate(id);
}
const sides = ['left', 'right', 'below', 'above', 'back', 'front', 'center'];
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, `${a} differs from ${b}`);
const setup = `const Panel = merge([
    box(1m, 2m, 3m).at(2m, 0m, -3m).namedPart("shell"),
    cylinder(0.8m, 2m, 9).at(-1m, 1m, 0m).namedPart("lip")
]).rotate(3deg, 17deg, 2deg)
const Knob = merge([
    wheel(0.3m, 0.2m, 7).at(-1m, 0m, -1m).namedPart("rim"),
    box(0.1m, 0.4m, 0.8m).at(1m, 1m, 0m).namedPart("pin")
]).paint("#6a4dcc")
export Panel to "panel.glb"
export Knob to "knob.glb"
`;
function position(args) {
  return evaluate(setup + `const Model = Knob.place(${args})
export Model to "model.glb"`);
}

test('placement measures rotated groups and odd-sided wheels, preserving every part and spacing', () => {
  const ref = evaluate(setup, 'Panel'), original = evaluate(setup, 'Knob');
  const anchor = graphics.bounds(ref), before = graphics.bounds(original);
  for (const [side, name] of sides.entries()) {
    const axis = Math.floor(side / 2);
    const align = [0.5, 1, -1].map((v, i) => i === axis ? 0 : v);
    const gap = name === 'center' ? 0 : side % 2 ? 0.08 : -0.02;
    const after = position(`Panel, "${name}", ${gap}m, ${align.join(', ')}`);
    for (const [i, part] of after.entries()) {
      assert.deepEqual({ ...part, center: original[i].center }, original[i]);
      part.center.forEach((value, k) => close(value - after[0].center[k], original[i].center[k] - original[0].center[k]));
    }
    graphics.bounds(after).forEach(([min, max], i) => {
      const [lo, hi] = anchor[i];
      close(max - min, before[i][1] - before[i][0]);
      if (i === axis) close(side % 2 ? min - hi : lo - max, gap);
      else close(min + max - lo - hi, align[i] * ((hi - lo) - (max - min)));
    });
  }
  assert.deepEqual(position('Panel'), position('Panel, "above"'));
  assert.deepEqual(evaluate(setup, 'Panel'), ref);
  assert.deepEqual(evaluate(setup, 'Knob'), original);
});

test('placement rejects incorrect axis, bounds, unknown sides, units and moving a bound skin', () => {
  for (const args of ['Panel, "up"', 'Panel, "constructor"', 'Panel, "above", alignY = 0.1',
    'Panel, "center", 0.2m', 'Panel, "left", alignY = 1.1', 'Panel, "front", 12000m']) {
    assert.throws(() => position(args), e => e.code === 'RG302' && !!e.location?.line, args);
  }
  assert.throws(() => position('Panel, "above", 1'), /Length/);
  const arm = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8').replace(/^export .*$/gm, '');
  assert.throws(() => evaluate(arm + `
const Model = sleeve.skinned(armBones, 0.6m).place(sleeve)
export Model to "model.glb"`), /skinned mesh/);
});

const seat = { id: 'seat', shape: 'box', size: [1.2, 0.12, 0.5], at: [0, 0.6, 0], color: '#cb5422' };
const support = (id, x) => ({ id, shape: 'box', size: [0.1, 0.54, 0.44],
  place: { part: 'seat', side: 'below', align: [x, 0, 0] }, color: '#2f4259' });

test('relative model placement survives later source edits and keeps the same keys, with explicit offsets', () => {
  const source = composeModel({ parts: [seat, support('left', -1), support('right', 1),
    { id: 'pad', shape: 'box', size: [0.2, 0.05, 0.2], place: { part: 'right', side: 'below', gap: -0.01, offset: [0, 0, 0.1] }, color: '#101312' }] });
  assert.equal(formatSource(source), source);
  assert.match(source, /\.place\(part_seat, "below", alignX = -1\)/);
  for (const width of [1.2, 2]) {
    const [top, left, right, pad] = evaluate(source.replace('1.2m', width + 'm'));
    assert.deepEqual([top, left, right, pad].map(p => p.key), ['seat', 'left', 'right', 'pad']);
    close(left.center[0], -width / 2 + 0.05);
    close(right.center[0], width / 2 - 0.05);
    for (const leg of [left, right]) close(leg.center[1] + leg.size[1] / 2, top.center[1] - top.size[1] / 2);
    close(pad.center[0], right.center[0]);
    close(pad.center[1], -0.015);
    close(pad.center[2], 0.1);
  }
});

test('plan references cannot be both absolute and relative, missing, cyclic, or injected source', () => {
  const { place, ...leg } = support('leg', 0);
  const bad = (p, field) => assert.throws(() => composeModel({ parts: [seat, p] }),
    e => e.code === 'RG446' && e.context.parameter === 'parts[1]' + field);
  bad(leg, '');
  bad({ ...leg, place, at: [0, 0, 0] }, '');
  for (const [key, value, expected = key] of [
    ['part', 'missing'], ['part', 'leg'], ['part', 'seat)'], ['side', 'down'], ['side', 'front")'],
    ['gap', Infinity], ['align', [0, -1, 0], 'align[1]'], ['align', [1.1, 0, 0], 'align[0]'],
    ['offset', [0, 0, NaN], 'offset[2]'], ['offset', 'foo'],
  ]) bad({ ...leg, place: { ...place, [key]: value } }, '.place.' + expected);
  bad({ ...leg, place: { ...place, side: 'center', gap: 0.1 } }, '.place.gap');
  bad({ ...leg, place: { ...place, colors: [] } }, '.place');
});

test('fitSize preserves proportions, offsets, names and shape families across all three axes', () => {
  const input = evaluate(setup, 'Panel');
  const bounds = graphics.bounds(input);
  for (const [axis, name] of ['width', 'height', 'depth'].entries()) {
    const size = 1.25;
    const output = evaluate(setup + `const Model = Panel.fitSize(${size}m, "${name}")
export Model to "model.glb"`);
    const scale = size / (bounds[axis][1] - bounds[axis][0]);
    for (const [i, pair] of graphics.bounds(output).entries()) {
      for (const [j, value] of pair.entries()) close(value, bounds[i][j] * scale);
    }
    assert.deepEqual(output.map(p => p.key), input.map(p => p.key));
    assert.equal(core.triangleCount(output), core.triangleCount(input));
  }
  const parts = [seat, support('left', -0.9), support('right', 0.9)];
  const resized = composeModel({ parts, height: 0.9 });
  assert.equal(formatSource(resized), resized);
  const [, [lo, hi]] = graphics.bounds(evaluate(resized));
  close(hi - lo, 0.9);
  for (const args of ['2m, "large"', '0m', '-1m', '1001m', '0.001m']) {
    assert.throws(() => evaluate(setup + `const Model = Panel.fitSize(${args})
export Model to "model.glb"`), e => e.code === 'RG302' && !!e.location?.line);
  }
  assert.throws(() => composeModel({ parts, height: -1 }), e => e.context.parameter === 'height');
});
