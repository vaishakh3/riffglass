import { Diagnostic } from './diagnostic.mjs';

// Normalize lookup keys only. A control's actual string value is always preserved.
export const controlKey = text => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
export const isHex6 = value => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

function controlLiteral(control, value) {
  const fail = message => { throw new Diagnostic('RG429', message, control.location); };
  if (typeof value !== control.kind) fail(`Set ${control.label} with a ${control.kind} value.`);
  if (control.format === 'hex6' && !isHex6(value)) fail(`${control.label} needs a #RRGGBB color.`);
  if (typeof value !== 'number') return JSON.stringify(value);
  if (control.type === 'Int' && !Number.isSafeInteger(value)) fail(`${control.label} needs a whole number.`);
  if (!Number.isFinite(value) || value < control.min || value > control.max) {
    fail(`${control.label} needs a value from ${control.min}${control.unit} to ${control.max}${control.unit}.`);
  }
  const [significand, exponent] = String(value).split('e');
  if (exponent === undefined) {
    return significand + (control.type === 'Float' && !Number.isSafeInteger(value) && Number.isInteger(value) ? '.0' : '') + control.unit;
  }
  const negative = significand.startsWith('-');
  const [integer, fractional = ''] = (negative ? significand.slice(1) : significand).split('.');
  const digits = integer + fractional;
  const index = integer.length + Number(exponent);
  const decimal = index <= 0 ? '0.' + '0'.repeat(-index) + digits :
    index >= digits.length ? digits.padEnd(index, '0') : digits.slice(0, index) + '.' + digits.slice(index);
  return (negative ? '-' : '') + decimal + (control.type === 'Float' && !decimal.includes('.') ? '.0' : '') + control.unit;
}

export function controlPatch(source, declaration, value) {
  const control = { ...declaration.control, type: declaration.type };
  const { file, line, column, length } = control.location;
  if (file.startsWith('@')) throw new Diagnostic('RG429', 'Controls defined inside locked packages are read-only.', control.location);
  const lines = source.split('\n');
  const offset = lines.slice(0, line - 1).reduce((position, text) => position + text.length + 1, 0) + column - 1;
  const before = source.slice(offset, offset + length);
  const after = control.value === value ? before : controlLiteral(control, value);
  return { offset, before, after, previousLine: lines[line - 1].replace(/\r$/, '') };
}

export function applyControlPatch(source, { offset, before, after }) {
  return source.slice(0, offset) + after + source.slice(offset + before.length);
}
