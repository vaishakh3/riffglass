// Reject all source outside this narrow author contract before running
// the same compiler, GLB reader and preview checks as the field study.
import assert from 'node:assert/strict';
import { parse as sourceTree } from '../../../src/parser.mjs';
import { assetFromSource } from '../field-trials/assets.mjs';

export const hex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);
export const grid = n => Number.isFinite(n) && Math.abs(n) <= 3 && Number(n.toFixed(2)) === n;
const simple = name => typeof name === 'string' && /^[a-z]{2,20}$/.test(name);
const exported = name => typeof name === 'string' && /^[A-Z][a-zA-Z0-9]{1,19}$/.test(name);
const shapes = new Map([['box', ['width', 'height', 'depth']], ['roundedBox', ['width', 'height', 'depth', 'bevel']],
  ['sphere', ['radius']], ['cylinder', ['radius', 'height']], ['cone', ['radius', 'height']]]);

export function keys(value, names) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  assert.deepEqual(Object.keys(value).sort(), names.sort(), 'Unexpected or missing keys');
}

function args(node, name, count) {
  assert.ok(node?.kind === 'call' && node.callee?.name === name || node?.kind === 'method' && node.name === name, name);
  assert.ok(node.args.length === count && node.args.every(arg => !arg.name), name + ' arguments');
  return node.args.map(arg => arg.value);
}

function literal(node, color = false) {
  if (color) {
    assert.ok(node.kind === 'string' && hex(node.value), 'Use lowercase #rrggbb');
    return node.value;
  }
  const negative = node.kind === 'unary' && node.op === '-';
  const n = negative ? node.value : node;
  assert.ok(n.kind === 'number' && n.unit === 'm', 'Expected a literal in metres');
  const value = Number(n.value) * (negative ? -1 : 1);
  assert.ok(grid(value), 'Use a 0.01 m grid within ±3 m');
  return value;
}

// Validate the literal graph independently of partFields and partSpace.
// Keep the hand table authoritative even for interchangeable controls.
function inspect(asset, index) {
  keys(asset, ['target', 'axis', 'twins', 'source', 'bindings']);
  const { target, axis, twins, source, bindings } = asset;
  assert.ok(exported(target) && axis === ['x', 'y'][index]);
  assert.ok(Array.isArray(twins) && twins.length === 2 && twins.every(simple) && twins[0] !== twins[1]);
  assert.ok(typeof source === 'string' && /^[\x20-\x7e\n]{1,4096}$/.test(source) &&
    !source.includes('//') && !source.includes('\\'), 'Use plain ASCII .rg source up to 4096 bytes');
  const tree = sourceTree('main.rg', source);
  const outputs = tree.filter(d => d.kind === 'export').map(({ name, path, fps }) => {
    assert.ok(exported(name) && path === name.toLowerCase() + '.glb' && !fps);
    return { name, path };
  });
  assert.ok(outputs.length === 2 && outputs.some(o => o.name === target) && outputs[0].path !== outputs[1].path);
  const other = outputs.find(o => o.name !== target);
  const declarations = new Map();
  for (const decl of tree.filter(d => d.kind !== 'export')) {
    const { name, kind } = decl;
    assert.ok(kind === 'const' && !declarations.has(name) &&
      (simple(name) || name === target || name === other.name), 'Use distinct direct constants only');
    declarations.set(name, decl);
  }
  const [list] = args(declarations.get(target)?.value, 'merge', 1);
  assert.ok(list.kind === 'list' && list.items.length >= 4 && list.items.length <= 10);
  const children = list.items.map(item => {
    assert.ok(item.kind === 'name' && simple(item.name));
    return item.name;
  });
  assert.equal(new Set(children).size, children.length);
  const controls = new Map();
  for (const [name, decl] of declarations) {
    if (children.includes(name) || name === target || name === other.name) continue;
    const { annotation, value: v } = decl;
    assert.ok(v.kind === 'call' && v.callee.name === 'control' && !v.args[0].name);
    const color = annotation === 'String';
    assert.ok(color || annotation === 'Length');
    assert.deepEqual(v.args.slice(1).map(a => a.name).sort(), color ? [] : ['max', 'min', 'step']);
    const value = literal(v.args[0].value, color);
    const range = Object.fromEntries(v.args.slice(1).map(a => [a.name, literal(a.value)]));
    if (!color) assert.ok(range.step === 0.01 && value - range.min >= 0.04 - 1e-9 &&
      range.max - value >= 0.04 - 1e-9, 'Use matching 0.01 m step and ±0.04 m or more headroom');
    controls.set(name, { value, ...range });
  }
  assert.equal(controls.size, 6);
  keys(bindings, [...controls.keys()]);
  const adjustable = index ? ['height', 'x', 'color'] : ['width', 'y', 'color'];
  const seen = new Set(), used = new Set(), variable = new Map();
  const rows = children.map(name => {
    const node = declarations.get(name)?.value;
    const [key] = args(node, 'namedPart', 1), [paint] = args(node.target, 'paint', 1);
    const at = args(node.target.target, 'at', 3), solid = node.target.target.target;
    assert.ok(key.kind === 'string' && simple(key.value) && !seen.has(key.value));
    const part = key.value, shape = solid?.callee?.name, dimensions = shapes.get(shape);
    seen.add(part);
    variable.set(part, name);
    const twin = twins.includes(part);
    assert.ok(dimensions && (!twin || shape === 'box'), 'Expected a supported primitive or twin box');
    function read(input, field) {
      if (!twin || !adjustable.includes(field)) return literal(input, field === 'color');
      assert.ok(input.kind === 'name' && controls.has(input.name) && !used.has(input.name), 'Use a unique control per binding');
      assert.deepEqual(bindings[input.name], [part, field], 'Hand binding differs from the source');
      used.add(input.name);
      const control = controls.get(input.name);
      if (field === adjustable[0]) assert.ok(control.min >= 0.02);
      return control.value;
    }
    const size = Object.fromEntries(args(solid, shape, dimensions.length).map((v, i) => [dimensions[i], read(v, dimensions[i])]));
    assert.ok(Object.values(size).every(d => d >= 0.02), 'Use dimensions of at least 0.02 m');
    return [part, shape, at.map((v, i) => read(v, 'xyz'[i])), size, read(paint, 'color')];
  });
  assert.equal(used.size, 6);
  const a = rows.find(r => r[0] === twins[0]), b = rows.find(r => r[0] === twins[1]);
  assert.ok(a && b);
  assert.deepEqual(a.slice(3), b.slice(3), 'Match twin sizes and paint');
  assert.ok(rows.every(row => twins.includes(row[0]) || row[4] !== a[4]), 'Distinct twin color');
  assert.ok(a[2].every((v, i) => i === index || v === b[2][i]));
  assert.ok(b[2][index] - a[2][index] >= a[3][adjustable[0]] + 0.02 - 1e-9, 'Give twins a clear gap');
  const shared = twins[1 - index], first = variable.get(twins[index]), second = variable.get(shared);
  const order = [...declarations.keys()];
  assert.ok(order.indexOf(first) < order.indexOf(second) && children.indexOf(first) > children.indexOf(second),
    'Reverse twin declarations and merge order as specified');
  const alias = declarations.get(other.name)?.value;
  assert.ok(alias?.kind === 'name' && alias.name === second, 'Share exactly the specified twin');
  for (const field of adjustable) {
    const [left, right] = Object.keys(bindings).filter(key => bindings[key][1] === field);
    assert.deepEqual(controls.get(left), controls.get(right), 'Match each pair of controls');
  }
  return { outputs, rows, shared, other, adjustable, privateNames: [...seen, ...controls.keys(), ...children] };
}

export async function assets(records) {
  assert.ok(Array.isArray(records) && records.length === 2);
  const result = new Map();
  for (const [i, record] of records.entries()) {
    const { target, bindings, source, twins } = record;
    const info = inspect(record, i);
    assert.ok(!result.has(target), 'Use distinct projects');
    const project = await assetFromSource(target, source, bindings);
    const { spatial, exports: files, ...sheet } = project.sdk.partSheet(target, { spatial: true });
    assert.deepEqual(sheet, project.sheets.part);
    assert.deepEqual(files, [info.outputs.find(o => o.name === target), info.other]);
    assert.deepEqual(spatial, { unit: 'm', columns: ['part', 'shape', 'at', 'dimensions', 'paint'], rows: info.rows });
    const mesh = project.meshes[target];
    assert.equal(mesh.length, info.rows.length);
    for (const [j, [key, , at, size, paint]] of info.rows.entries()) {
      const p = mesh[j], width = size.width ?? 2 * size.radius;
      assert.ok(key === p.key && paint === p.color);
      const measured = [...p.center, ...p.size];
      assert.ok([...at, width, size.height ?? width, size.depth ?? width].every((n, k) =>
        Math.abs(n - measured[k]) <= 1e-9), 'Source descriptor differs from evaluated geometry');
    }
    const secondary = project.meshes[info.other.name];
    assert.deepEqual(secondary, [mesh.find(p => p.key === info.shared)]);
    const front = twins.map(part => {
      const options = { part, size: '224x192', views: ['front'] };
      const [view] = project.sdk.inspect(target, options).report.tiles;
      const { visible, potential } = view.subject;
      assert.ok(!view.flags.length && visible >= 8 && visible === potential, 'Show both twins clearly from the front');
      return { part, visible, potential };
    });
    result.set(target, { ...project, ...info, files, spatial, twins, front });
  }
  return result;
}
