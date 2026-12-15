// No oracle, examples, earlier requests or checklist of desired values here.
// Only current declarations, including their own labels and descriptions.
export const system = 'Edit this perfume film. Reply with one JSON array [key,value] using a quoted control key and a typed literal. If the request is impossible or out of range, reply []. Do not approximate.';

export function prompt(controls, request) {
  const rows = controls.map(({ key, value, label, description, min, max, unit }) => {
    const bounds = min === undefined ? '' : ' (' + min + ' to ' + max + (unit || '') + ')';
    return key + '=' + JSON.stringify(value) + ' ' + label + bounds + (description ? '. ' + description : '');
  });
  return ['Current controls', ...rows, '', 'Request', request].join('\n');
}

// Bound the local decoder. Numeric syntax deliberately allows impossible
// requests, so an engine rejection cannot be scored as model abstention.
export function grammar(controls) {
  const options = controls.map(({ key, value }) => {
    const kind = typeof value !== 'string' ? typeof value : value.startsWith('#') ? 'color' : 'title';
    return JSON.stringify('["' + key + '",') + ' space ' + kind + ' "]"';
  });
  return ['root ::= "[]" | ' + options.join(' | '), String.raw`space ::= " "?
boolean ::= "true" | "false"
number ::= "-"? ("0" | [1-9] [0-9]{0,2}) ("." [0-9]{1,6})?
color ::= "\"#" [A-Fa-f0-9]{6} "\""
title ::= "\"" [A-ZÀ-ÖØ-Þ ]{1,24} "\""`].join('\n');
}

// Grammar is an inference aid. Enforce the action boundary again before
// handing any value to the compiler. Never accept paths, source or commands.
export function decode(text, controls) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 256) return null;
  let action;
  try { action = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(action)) return null;
  if (action.length === 0) return action;
  if (action.length !== 2) return null;
  const [key, value] = action;
  const found = controls.find(control => control.key === key);
  if (!found || typeof value !== typeof found.value) return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  if (typeof value === 'string') {
    const pattern = found.value.startsWith('#') ? /^#[A-Fa-f0-9]{6}$/ : /^(?=.*[A-ZÀ-ÖØ-Þ])[A-ZÀ-ÖØ-Þ ]{1,24}$/;
    if (!pattern.test(value)) return null;
  }
  return action;
}
