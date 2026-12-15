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

function arrayModel(expression) {
  return evaluate(setup + `const Model = ${expression}
export Model to "model.glb"`);
}

test('fitWithin limits both measured spans without enlarging an already fitting mesh', () => {
  assert.deepEqual(arrayModel('Knob.fitWithin(10m, 1000m)'), evaluate(setup, 'Knob'));
  assert.deepEqual(arrayModel('box(1m, 1m, 2m).fitWithin(1m, 1m)'), arrayModel('box(1m, 1m, 2m)'));
  const bounds = graphics.bounds(evaluate(setup, 'Panel'));
  for (const [width, height] of [[1.5, 10], [10, 0.3], [0.9, 0.4]]) {
    const mesh = arrayModel(`Panel.fitWithin(width = ${width}m, height = ${height}m)`);
    const [[left, right], [bottom, top]] = bounds;
    const factor = Math.min(1, width / (right - left), height / (top - bottom));
    graphics.bounds(mesh).forEach((span, axis) => {
      span.forEach((value, i) => close(value, bounds[axis][i] * factor));
    });
    assert.deepEqual(mesh.map(p => p.key), ['shell', 'lip']);
  }
  const shape = 'box(2m, 1m, 0.1m).withShape("lift", box(2m, 1m, 0.1m).at(0m, 1m, 0m)).at(2m, 0m, -3m)';
  assert.deepEqual(arrayModel(shape + '.fitWithin(1m, 1m)'), arrayModel(shape + '.scale(0.5, 0.5, 0.5)'));
  const [small] = arrayModel('box(1m, 1m, 1m).fitWithin(0.001m, 1m)');
  close(small.size[0], 0.001);
});

test('fitWithin checks units, size and scale limits, degenerate projections and skins', () => {
  assert.throws(() => arrayModel('Panel.fitWithin(1m)'), { code: 'RG206', message: /height/ });
  for (const args of ['1, 1m', '1m, 1s']) assert.throws(() => arrayModel(`Panel.fitWithin(${args})`), /Length/);
  for (const args of ['0m, 1m', '1m, -1m', '1001m, 1m', '1m, 1001m', '0.001m, 1m', '1m, 0.001m']) {
    assert.throws(() => arrayModel(`Panel.fitWithin(${args})`), e => e.code === 'RG302' && !!e.location?.line, args);
  }
  assert.throws(() => arrayModel('sheet(1m, 1m, 1, 1).fitWithin(2m, 2m)'), /nonzero width and height/);
  const program = compile('main.rg', () => `input item: Mesh = meshFile("item.glb")
const Model = item.fitWithin(1m, 1m)
export Model to "model.glb"`);
  const { id } = program.exports.get('Model');
  const face = [[0, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (const mesh of [[], [{ polygons: [face] }]]) {
    const evaluator = core.createEvaluator([...reachable(program, id)], { readMesh: () => mesh });
    assert.throws(() => evaluator.evaluate(id), { code: 'RG302', message: /nonzero width and height/ });
  }
  const arm = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8').replace(/^export .*$/gm, '');
  assert.throws(() => evaluate(arm + `
const Model = sleeve.skinned(armBones, 0.6m).fitWithin(10m, 10m)
export Model to "model.glb"`), /skinned mesh/);
});

test('row spaces measured groups around their current midpoint, preserving local origins, keys and paint', () => {
  for (const [axis, name] of ['x', 'y', 'z'].entries()) {
    for (const [count, gap] of [[1, 0], [3, -0.05], [4, 0.117]]) {
      const panel = evaluate(setup, 'Panel');
      const mesh = arrayModel(`Panel.row(${count}, ${gap}m, "${name}")`);
      const [lo, hi] = graphics.bounds(panel)[axis];
      assert.equal(mesh.length, count * 2);
      for (const [i, part] of mesh.entries()) {
        const copy = i >> 1;
        const original = panel[i % 2];
        const center = original.center.slice();
        center[axis] += (copy - (count - 1) / 2) * (hi - lo + gap);
        assert.deepEqual(part, { ...original, center, key: `copy${copy + 1}/${original.key}` });
      }
      const [start, end] = graphics.bounds(mesh)[axis];
      close(start + end, lo + hi);
      close(end - start, count * (hi - lo) + (count - 1) * gap);
    }
  }
  const spaced = arrayModel('Knob.row(3, 0.12m).place(Panel, "front").paintPart("copy2/rim", "#e74441")');
  close(graphics.bounds(spaced)[2][0], graphics.bounds(evaluate(setup, 'Panel'))[2][1]);
  assert.deepEqual(spaced.map(p => p.color), ['#6a4dcc', '#6a4dcc', '#e74441', '#6a4dcc', '#6a4dcc', '#6a4dcc']);
  assert.deepEqual(arrayModel('Knob.row(2)'), arrayModel('Knob.row(count = 2, gap = 0m, axis = "x")'));
  assert.deepEqual(arrayModel('box(1m, 2m, 3m).row(2).namedPart("pair")').map(p => p.key), ['pair', 'pair']);
});

test('radial matches individual rotations about each axis, including an off-center pivot and shape deltas', () => {
  const shape = 'box(0.15m, 0.04m, 0.4m)';
  const blade = `${shape}.withShape("bend", ${shape}.at(0m, 0.1m, 0m)).namedPart("blade").at(0.2m, 0m, 0m)`;
  for (const [axis, name] of ['x', 'y', 'z'].entries()) {
    const steps = 5;
    const offset = ['0m', '0m', '0m'];
    offset[(axis + 1) % 3] = '1.5m';
    const repeated = arrayModel(`${blade}.radial(${steps}, 1.5m, "${name}")`);
    for (let i = 0; i < steps; i++) {
      const angles = ['0deg', '0deg', '0deg'];
      angles[axis] = i * 72 + 'deg';
      const manual = arrayModel(`${blade}.at(${offset}).rotate(${angles}).namespaceParts("copy${i + 1}")`);
      assert.deepEqual(repeated[i], manual[0]);
    }
  }
  const axes = arrayModel('box(0.1m, 0.2m, 0.3m).radial(4, 1m)');
  for (const [i, expected] of [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]].entries()) {
    expected.forEach((x, j) => close(x, axes[i].center[j]));
  }
  const keys = arrayModel('Panel.radial(2, 0m).row(2)').map(p => p.key);
  assert.equal(new Set(keys).size, 8);
  assert.equal(keys[6], 'copy2/copy2/shell');
});

test('arrays bound geometry before expansion, validate parameters and preserve the skin and key guards', () => {
  for (const expr of ['Panel.row(0)', 'Knob.radial(-1, 1m)', 'Panel.row(257)', 'Panel.row(32).radial(9, 0.1m)',
    'Knob.radial(2, -0.1m)', 'Knob.radial(2, 0.1m, "X")', 'Knob.row(2, axis = "constructor")',
    'box(1m, 1m, 1m).row(2, -1m)', 'Knob.row(4, 9999m)', 'Panel.radial(1, 12000m)',
    'sphere(1m, 64).radial(34, 5m)', 'torus(1m, 0.1m, 64).row(33)']) {
    assert.throws(() => arrayModel(expr), e => e.code === 'RG302' && !!e.location?.line, expr);
  }
  assert.equal(arrayModel('box(1m, 1m, 1m).row(512)').length, 512);
  assert.equal(core.triangleCount(arrayModel('torus(1m, 0.1m, 64).row(32)')), 131072);
  assert.throws(() => arrayModel('Knob.row(2, 0.1)'), /Length/);
  assert.throws(() => arrayModel('Knob.radial(2.5, 1m)'), /Int/);
  const long = 'x'.repeat(62);
  assert.throws(() => arrayModel(`box(1m, 1m, 1m).namedPart("${long}/${long}").row(2)`), e => e.code === 'RG430');
  assert.throws(() => arrayModel('merge([Knob.row(2), Knob.radial(2, 2m)])'), /Repeated mesh part key/);
  const arm = readFileSync(new URL('../docs/examples/arm.rg', import.meta.url), 'utf8').replace(/^export .*$/gm, '');
  for (const method of ['row(2)', 'radial(2, 1m)']) {
    assert.throws(() => evaluate(arm + `
const Model = sleeve.skinned(armBones, 0.6m).${method}
export Model to "model.glb"`), /skinned mesh/);
  }
});

test('repetition cost examples agree with ordinary loops and hand-expanded geometry', async () => {
  const { compareDefinitions } = await import('../benchmarks/authoring/repetition.mjs');
  for (const { loop, merge, copies, triangles } of Object.values(compareDefinitions(t => t.length))) {
    assert.equal(triangles, 96);
    assert.ok(copies < loop && copies < merge);
  }
});

test('a repeated part is positioned once as a group and can anchor the next part', () => {
  const leg = { ...support('leg', 0), row: { count: 2, gap: 0.78 } };
  const parts = [seat, leg, { id: 'foot', shape: 'box', size: [0.2, 0.02, 0.2],
    place: { part: 'leg', side: 'below', align: [1, 0, 0] }, color: '#ed2030' }];
  const source = composeModel({ parts });
  assert.equal(formatSource(source), source);
  const [top, left, right, foot] = evaluate(source);
  assert.deepEqual([top, left, right, foot].map(p => p.key), ['seat', 'copy1/leg', 'copy2/leg', 'foot']);
  close(left.center[0], -0.44);
  close(right.center[0], 0.44);
  close(left.center[1], 0.27);
  close(foot.center[0], 0.39);
  close(foot.center[1], -0.01);
  const taller = evaluate(source.replace('0.12m', '0.16m'));
  close(taller[1].center[1], 0.25);
  close(taller[3].center[1], -0.03);
  const { row, ...base } = leg;
  const ring = { ...base, radial: { count: 4, radius: 0.35, axis: 'z' }, rotate: [0, 0, 10] };
  const rotor = composeModel({ parts: [seat, ring] });
  assert.equal(formatSource(rotor), rotor);
  assert.deepEqual(evaluate(rotor).slice(1).map(p => p.key),
    ['copy1/leg', 'copy2/leg', 'copy3/leg', 'copy4/leg']);
  assert.match(rotor, /\.radial\(4, 0\.35m, "z"\)\.place\(part_seat/);
});

test('a plan rejects invalid repetition and counts copies toward the same part limit', () => {
  const bad = (options, field) => assert.throws(() => composeModel({ parts: [seat, { ...support('leg', 0), ...options }] }),
    e => e.code === 'RG446' && e.context.parameter === 'parts[1]' + field);
  for (const count of [0, -1, 1.1, 25, '2', NaN, undefined]) bad({ row: { count } }, '.row.count');
  bad({ row: { count: 24 } }, '');
  bad({ radial: { count: 2 } }, '.radial.radius');
  bad({ radial: { count: 2, radius: -1 } }, '.radial.radius');
  bad({ row: { count: 2, gap: 200 } }, '.row.gap');
  bad({ radial: { count: 2, radius: 1, axis: 'x")' } }, '.radial.axis');
  bad({ row: { count: 2, pitch: 1 } }, '.row');
  bad({ row: null }, '.row');
  bad({ row: { count: 2 }, radial: {} }, '');
  assert.equal(evaluate(composeModel({ parts: [{ ...seat, row: { count: 24 } }] })).length, 24);
});
