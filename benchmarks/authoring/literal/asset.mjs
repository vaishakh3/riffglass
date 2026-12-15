// The expected solids are independent of all three native source modules.
// No parsing the submitted geometry to decide what it should have been.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const hash = value => createHash('sha256').update(value).digest('hex');
export const tools = ['riffglass', 'three', 'blender'];
export const sourceNames = { riffglass: 'synth.rg', three: 'synth.mjs', blender: 'synth.py' };
export const camera = { center: 0.15, distance: 2.45 };

const parts = [
  { id: 'chassis', shape: 'box', size: [1.20, 0.20, 0.72], at: [0, 0.10, 0], color: '#253957' },
  { id: 'pad_left', shape: 'box', size: [0.32, 0.05, 0.14], at: [-0.30, 0.225, -0.20], color: '#36cfa2' },
  { id: 'pad_right', shape: 'box', size: [0.32, 0.05, 0.14], at: [0.30, 0.225, -0.20], color: '#36cfa2' },
  { id: 'dial_left', shape: 'cylinder', size: [0.09, 0.12], at: [-0.35, 0.26, 0.14], color: '#fff1cb' },
  { id: 'dial_mid', shape: 'cylinder', size: [0.09, 0.12], at: [0, 0.26, 0.14], color: '#fff1cb' },
  { id: 'dial_right', shape: 'cylinder', size: [0.09, 0.12], at: [0.35, 0.26, 0.14], color: '#fff1cb' },
];
const limits = { radius: [0.05, 0.13], width: [0.16, 0.48], z: [0.04, 0.22] };

export const slots = [
  ['a', 'dial_right', 'radius'], ['b', 'pad_left', 'color'], ['c', 'dial_mid', 'z'],
  ['d', 'pad_right', 'width'], ['e', 'dial_mid', 'color'], ['f', 'dial_left', 'radius'],
  ['g', 'dial_right', 'z'], ['h', 'pad_right', 'color'], ['i', 'dial_mid', 'radius'],
  ['j', 'dial_left', 'color'], ['k', 'pad_left', 'width'], ['l', 'dial_left', 'z'],
  ['m', 'dial_right', 'color'],
].map(([id, part, field]) => {
  const p = parts.find(p => p.id === part);
  const value = field === 'color' ? p.color : field === 'z' ? p.at[2] : p.size[0];
  return { id, part, field, value, range: limits[field] };
});

export function validate(edit) {
  assert.ok(Array.isArray(edit) && edit.length === 2, 'Expected one slot and value.');
  const [id, value] = edit;
  const slot = slots.find(s => s.id === id);
  assert.ok(slot, 'Unknown control.');
  if (slot.range) {
    assert.ok(Number.isFinite(value) && value === +value.toFixed(2), 'Use whole centimetres in metres.');
    const [lo, hi] = slot.range;
    assert.ok(value >= lo && value <= hi, 'Outside the control range.');
  } else {
    assert.ok(typeof value === 'string' && /^#[a-f0-9]{6}$/.test(value), 'Expected a lowercase hex color.');
  }
  assert.notEqual(value, slot.value, 'Control unchanged.');
  return slot;
}

export function scene(edit = null) {
  const input = { parts: structuredClone(parts) };
  if (edit === null) return input;
  const { field, part } = validate(edit);
  const target = input.parts.find(p => p.id === part);
  if (field === 'color') target.color = edit[1];
  else if (field === 'z') target.at[2] = edit[1];
  else target.size[0] = edit[1];
  return input;
}

export function source(tool) {
  assert.ok(tools.includes(tool));
  return readFileSync(new URL(sourceNames[tool], import.meta.url), 'utf8');
}

function literal(tool, value) {
  if (typeof value === 'string') return JSON.stringify(value);
  return value.toFixed(2) + (tool === 'riffglass' ? 'm' : '');
}

// Render exactly one reviewed parameter default. No model string is ever
// interpreted as code. JS and Python launches use only immutable modules.
export function revised(tool, edit = null) {
  const parent = source(tool);
  if (edit === null) return { source: parent, override: {} };
  const slot = validate(edit);
  const before = literal(tool, slot.value), after = literal(tool, edit[1]);
  const prefix = tool === 'riffglass'
    ? 'const ' + slot.id + ': ' + (slot.range ? 'Length' : 'String') + ' = control('
    : slot.id + ' = ';
  const offset = parent.indexOf(prefix + before);
  assert.ok(offset >= 0 && offset === parent.lastIndexOf(prefix + before), 'Unknown literal location.');
  const start = offset + prefix.length;
  const patched = parent.slice(0, start) + after + parent.slice(start + before.length);
  return { source: patched, override: { [slot.id]: edit[1] }, patch: { start, before, after } };
}
