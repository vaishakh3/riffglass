// One explicit, local edit. Match complete subjects and values from the
// published controls. Never evaluate a direction as code or a regular
// expression. A refusal is a normal outcome.
import { controlKey, isHex6 } from './control-value.mjs';
import { Diagnostic } from './diagnostic.mjs';

const words = text => controlKey(text).replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, ' ');
const article = /^(?:the|my|our|this|a|an) /u;
const increase = /^(?:raise|increase|extend|lengthen) /u;
const decrease = /^(?:lower|decrease|shorten) /u;
const positive = /^(?:activate|enable|show|turn on|switch on) /u;
const negative = /^(?:deactivate|disable|hide|turn off|switch off) /u;
const action = /^(?:set|change|make|adjust|update|paint|repaint|color|colour|recolor|recolour|switch|turn|use|choose|select|move|rename|replace|give|raise|lower|increase|decrease|extend|shorten|lengthen|run|put|dial|tilt|write|tint|set up|bump|bring|pick|apply) /u;
const connector = /^(?:(?:to|as|at|is|with|of|reads?|says?|be|should|=|:|→) )?(?:be |read |say )?/u;
const number = /^([+\-−]?(?:\d+(?:\.\d+)?|\.\d+))\s*([a-z°%]*)(?: (?:long|high|tall))?$/u;
const units = new Map([
  ['Length', [['m', 'meter', 'meters', 'metre', 'metres'], ['cm', 'centimeter', 'centimeters', 'centimetre', 'centimetres'],
    ['mm', 'millimeter', 'millimeters', 'millimetre', 'millimetres']]],
  ['Time', [['s', 'sec', 'secs', 'second', 'seconds'], ['ms', 'millisecond', 'milliseconds']]],
  ['Angle', [['deg', '°', 'degree', 'degrees']]],
  ['Pixels', [['px', 'pixel', 'pixels']]],
]);

function numeric(control, text) {
  const match = number.exec(text);
  if (!match) return;
  const [, raw, suffix] = match;
  const decimal = raw.replace('−', '-');
  const value = Number(decimal);
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/u.test(raw))) return;
  if (control.type === 'Int' && /\.\d*[1-9]/u.test(raw)) return;
  const scale = exponent => {
    const result = Number(decimal + 'e' + exponent);
    if (Number.isFinite(result) && (result || value === 0)) return result;
  };
  if (control.type === 'Float' && suffix === '%' && control.min === 0 && control.max === 1) return scale(-2);
  if (!control.unit) return suffix === '' ? value : undefined;
  const unit = units.get(control.type)?.find(group => group.includes(suffix))?.[0];
  if (!unit) return;
  // Move the decimal point before conversion to Number. A valid request
  // right on a boundary should not fall outside by one rounding error.
  const powers = { m: 0, cm: -2, mm: -3, s: 0, ms: -3, deg: 0, px: 0 };
  return scale(powers[unit] - powers[control.unit]);
}

function literals(control, text, quote) {
  const values = new Set();
  const add = v => { if (v !== undefined) values.add(v); };
  const hex = control.format === 'hex6' || isHex6(control.value);
  if (text === '«value»' && quote !== undefined) {
    if (control.type === 'String' && (!hex || isHex6(quote))) add(quote);
    // A title in quotes is always literal. For a typed color, integer or
    // switch, a quoted preset is still a name, never an expression.
    if (control.kind !== 'string' || hex) {
      for (const choice of control.choices ?? []) if (words(choice.label) === words(quote)) add(choice.value);
    }
    return values;
  }
  for (const { label, value } of control.choices ?? []) {
    if (words(label) === text) add(value);
  }
  if (control.kind === 'boolean') {
    if (/^(?:true|on|yes|enabled|visible)$/u.test(text)) add(true);
    if (/^(?:false|off|no|disabled|hidden)$/u.test(text)) add(false);
  } else if (control.kind === 'number') {
    add(numeric(control, text));
  } else if (hex && isHex6(text)) add(text);
  return values;
}

// Quoted text is opaque. In particular its case, internal spaces and words
// such as "and", "preserve" or the name of another control are significant.
function clause(request) {
  if (/[«»\p{Bidi_Control}\p{Cs}]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(request)) return;
  const quotes = [];
  const masked = request.replace(/"([^"\r\n]*)"|“([^”\r\n]*)”|(?<!\p{L})'([^'\r\n]*)'(?!\p{L})|‘([^’\r\n]*)’/gu,
    (_, straight, curly, single, other) => { quotes.push(straight ?? curly ?? single ?? other); return '«value»'; });
  if (quotes.length > 1 || /["“”‘’']/u.test(masked)) return;
  let text = words(masked).replace(/[.?!]+$/u, '').trim()
    .replace(/^(?:(?:could|can|would|will) you |i (?:want|would like) )?(?:please[, ]+)?/u, '')
    .replace(/,? please$/u, '').replace(/\s*([=:→])\s*/gu, ' $1 ').trim();
  // A preservation clause can describe untouched objects, but never
  // contain another edit or value. Keep it for contradicting-target checks.
  const tail = /(?:[,.;] ?| )(?:and |while )?(keep|leave|preserve|keeping|leaving|preserving|without changing|without touching) (.+)$/u.exec(text);
  const keep = tail?.[2] ?? '';
  if (tail) {
    text = text.slice(0, tail.index).trim();
    if (/[«»#=:\d.;]|\b(?:to|set|change|make|update|adjust|turn|switch|instead|except|but|then|if|unless|add|remove|paint|enable|disable|on|off|use|raise|lower|move|rename)\b/u.test(keep)) return;
    if (/^(?:keep|leav)/u.test(tail[1]) && !/ (?:unchanged|the same|as (?:it is|they are|is)|intact|alone|untouched|fixed|as before)$/u.test(keep)) return;
    if (/^(?:it|that|this|everything|all)(?! else)(?: |$)/u.test(keep)) return;
  }
  if (/\b(?:and|or|then|but|if|unless|except|not|never|unchanged|keep|leave|preserve|instead|by|from|don|without)\b/u.test(text) ||
      /[,;!?]/u.test(text)) return;
  return { text, keep, quote: quotes[0] };
}

const splitName = name => words(name.replace(/([a-z])([A-Z])/gu, '$1 $2'));

function protectedName(keep, name) {
  const pad = ' ' + keep.replace(/, */gu, ' ') + ' ';
  return [words(name), splitName(name)].some(key => key && pad.includes(' ' + key + ' '));
}

function subjectNames(control) {
  const names = [control.name, control.id, control.label, ...(control.aliases ?? [])];
  return new Set(names.map(words).filter(Boolean));
}

function readings(text, name) {
  const outputs = new Set();
  const take = rest => {
    if (!rest.startsWith(name + ' ')) return;
    const value = rest.slice(name.length).trimStart();
    if (/^\+/u.test(value)) return;
    if ((increase.test(text) || decrease.test(text)) && !value.startsWith('to ')) return;
    outputs.add(value.replace(connector, ''));
  };
  const subject = text.replace(article, '');
  take(subject);
  const command = text.replace(action, '').replace(article, '');
  take(command);
  // "Use jade for pot color" and "switch shadows off".
  for (const separator of [' for ', ' on ', ' to ']) {
    const cut = command.lastIndexOf(separator);
    if (cut > 0 && !increase.test(text) && !decrease.test(text) &&
        command.slice(cut + separator.length).replace(article, '') === name) {
      outputs.add(command.slice(0, cut));
    }
  }
  if (positive.test(text) && text.replace(positive, '').replace(article, '') === name) outputs.add('true');
  if (negative.test(text) && text.replace(negative, '').replace(article, '') === name) outputs.add('false');
  return outputs;
}

export function resolveDirection(controls, request, consumers = () => []) {
  if (typeof request !== 'string' || !request.trim() || request.length > 512) {
    throw new Diagnostic('RG429', 'Supply a single nonempty control direction of up to 512 characters.');
  }
  const candidates = new Set();
  const refuse = reason => ({ reason, candidates: [...candidates].slice(0, 8) });
  const parsed = clause(request);
  if (!parsed) return refuse('Give one direct change, with one subject and one value.');
  const { text, quote, keep } = parsed;
  const matches = [];
  const subjects = new Map();
  for (const control of controls) {
    const names = subjectNames(control);
    const values = new Map();
    for (const name of names) {
      for (const rest of readings(text, name)) {
        candidates.add(control.id);
        if (!subjects.has(name)) subjects.set(name, new Set());
        subjects.get(name).add(control.id);
        for (const value of literals(control, rest, quote)) values.set(value, name);
      }
    }
    if (!values.size) continue;
    if (keep && [control.name, ...names].some(name => protectedName(keep, name))) {
      return refuse('The same control is marked for change and preservation.');
    }
    for (const [value, subject] of values) matches.push({ control, value, subject });
  }
  if (matches.length > 1 || (matches.length && subjects.get(matches[0].subject).size > 1)) {
    return refuse('More than one control or value matches. Use a unique name and explicit value.');
  }
  if (!matches.length) return refuse(candidates.size
    ? 'Give an absolute typed value, an exact preset or quoted text. Include the unit for a quantity.'
    : 'Name one reachable control by label, alias or source name.');
  const { control, value } = matches[0];
  if (control.value === value || (isHex6(value) && isHex6(control.value) && controlKey(control.value) === controlKey(value))) {
    return refuse('The value is already set.');
  }
  if ((increase.test(text) && !(typeof value === 'number' && value > control.value)) ||
      (decrease.test(text) && !(typeof value === 'number' && value < control.value))) {
    return refuse('That value conflicts with the requested direction.');
  }
  if (keep && consumers(control.id).some(name => protectedName(keep, name))) {
    return refuse('An export marked for preservation depends on this control.');
  }
  return { control, value };
}
