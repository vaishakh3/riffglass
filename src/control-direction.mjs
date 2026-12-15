// One explicit, local edit. Match complete subjects and values from the
// published controls. Never evaluate a direction as code or a regular
// expression. A refusal is a normal outcome.
import { controlKey, isHex6 } from './control-value.mjs';
import { Diagnostic } from './diagnostic.mjs';

const words = text => controlKey(text).replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, ' ');
const article = /^(?:the|my|our|this|a|an) /u;
const increase = /^(?:raise|increase|extend|lengthen|stretch|boost|bump|push) /u;
const decrease = /^(?:lower|decrease|shorten|reduce|cut|drop|trim|shrink) /u;
const action = /^(?:set up|set|change|make|adjust|update|paint|repaint|colou?r|recolou?r|switch|turn|use|choose|select|move|rename|replace|give me|give|get|have|run|put|dial|tilt|write|tint|bring|pick|apply|take|try|go with|go for|let|show me|show|go to) /u;
const connector = /^(?:(?:set to|to|as|at|is|with|of|in|for|into|using|reads?|says?|be|should|must|will|=|:|→) )?(?:be |read |say |show |use )?/u;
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

// Keep the literal bytes separate from lookup keys. A second quoted
// string is allowed only as part of a checked replacement or correction.
function unpack(request) {
  if (/[«»\p{Bidi_Control}\p{Cs}]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(request)) return;
  const quotes = [];
  const masked = request.replace(/"([^"\r\n]*)"|“([^”\r\n]*)”|(?<!\p{L})'([^'\r\n]*)'(?!\p{L})|‘([^’\r\n]*)’/gu,
    (_, straight, curly, single, other) => {
      quotes.push(straight ?? curly ?? single ?? other);
      return quotes.length === 1 ? '«value»' : '«second»';
    });
  // Compatibility folding must not turn 2² or ½ into a new number.
  if (quotes.length > 2 || /[\p{No}\p{Nl}]/u.test(masked)) return;
  const text = words(masked)
    .replace(/\bi['’]d like /gu, 'i would like ').replace(/\blet['’]s /gu, 'let us ')
    .replace(/(\p{L})['’]s (?=\p{L})/gu, '$1 ')
    .replace(/[.?!]+$/u, '').trim().replace(/,? please$/u, '')
    .replace(/\s*([=:→])\s*/gu, ' $1 ').trim();
  if (/["“”‘’']/u.test(text)) return;
  return { text, quotes };
}

const lead = /^(?:(?:please|now)[, ]+)?(?:(?:could|can|would|will) (?:(?:you|we|i) )?|i (?:want|would like)(?: to)? |let us )?(?:please[, ]+)?(?:just |only )?/u;
const withoutArticle = text => text.replace(article, '');
const namesOf = (name, names = new Set()) => names.add(words(name)).add(
  words(name.replace(/([a-z\d])([A-Z])/gu, '$1 $2').replace(/([A-Z])([A-Z][a-z])/gu, '$1 $2')));

function namesFor(control) {
  const names = new Set([words(control.id)]);
  for (const name of [control.name, control.label, ...(control.aliases ?? [])]) {
    if (name) namesOf(name, names);
  }
  // Invert a complete noun phrase, retaining every word of the label.
  for (const name of [...names]) {
    const pair = /^([\p{L} ]+) (\p{L}+)$/u.exec(name);
    if (pair && !/\b(?:and|of|by|for|in|to|on|with)\b/u.test(name)) {
      names.add(pair[2] + ' of the ' + pair[1]);
    }
  }
  for (const name of names) {
    if (/\bcolour\b/u.test(name)) names.add(name.replace(/\bcolour\b/gu, 'color'));
    else if (/\bcolor\b/u.test(name)) names.add(name.replace(/\bcolor\b/gu, 'colour'));
  }
  names.delete('');
  return names;
}

const preserve = /^(keep|leave|preserve|hold|keeping|leaving|preserving|without (?:changing|touching|altering|affecting|adjusting|modifying)) (.+)$/u;
const asIs = / (?:unchanged|the same|as (?:it is|they are|is)|where (?:it is|they are)|intact|alone|untouched|fixed|as before|as they were|as it was)$/u;

// Only discard a clause after validating it against the project. In
// particular, never ignore everything after a word such as "preserve".
function guarded(text) {
  let match = /^(.+?)[.;,] (?:but |then |and )?(.+)$/u.exec(text);
  if (!match) match = /^(.+?) and (.+)$/u.exec(text);
  if (match && preserve.test(match[1])) return [match[2], preserve.exec(match[1])];
  match = /(?:[,.;] ?| )(?:and |while )?((?:keep|leave|preserve|hold|keeping|leaving|preserving|without) .+)$/u.exec(text);
  if (match && preserve.test(match[1])) return [text.slice(0, match.index), preserve.exec(match[1])];
  return [text];
}

function protectedEdit(guard, vocab, outputs, control, affects) {
  const [, verb, phrase] = guard;
  const unchanged = phrase.replace(asIs, '');
  const explicitState = /^(?:keep|leave|hold)/u.test(verb) && unchanged === phrase;
  const named = (entries, key) => entries.filter(({ names }) => names.has(key) || names.has(withoutArticle(key)));
  const known = key => named(vocab, key).length || named(outputs, key).length;
  // A label can itself end in an apparent modifier. Do not silently
  // protect a different setting after shortening the name.
  if (phrase !== unchanged && known(phrase)) return true;
  if (/^(?:everything else|all else|all other (?:settings|controls)|the remaining (?:settings|controls))$/u.test(unchanged)) {
    return !!known(unchanged);
  }

  // Index complete phrases at conjunction boundaries. "News and Weather"
  // may name one control, two controls, or a separate output. If a split
  // competes with a compound name, require the author to disambiguate.
  const parts = unchanged.split(' and ');
  if (parts.length > 1) {
    const compounds = new Set();
    for (const { names } of [...vocab, ...outputs]) {
      for (const name of names) if (name.includes(' and ')) compounds.add(name);
    }
    if (compounds.size) {
      for (let i = 0; i < parts.length - 1; i++) {
        let key = parts[i];
        for (let j = i + 1; j < parts.length; j++) {
          key += ' and ' + parts[j];
          if (compounds.has(key) || compounds.has(withoutArticle(key))) return true;
        }
      }
    }
  }
  let bare = false, stated = false;
  for (const item of parts) {
    const state = explicitState && / (on|off|disabled|enabled|true|false)$/u.exec(item);
    if (state && known(item)) return true;
    const key = state ? item.slice(0, state.index) : item;
    const exports = named(outputs, key), matches = named(vocab, key);
    if (exports.length) {
      if (exports.length > 1 || matches.length || explicitState || affects.includes(exports[0].name)) return true;
      continue;
    }
    if (matches.length !== 1 || matches[0].control.id === control.id) return true;
    const other = matches[0].control;
    if (state) {
      stated = true;
      if (other.kind !== 'boolean' || other.value !== /^(?:on|enabled|true)$/u.test(state[1])) return true;
    } else bare = true;
  }
  // "Keep A and B on" may require the same state for both. Require
  // separate states instead of silently treating A as "unchanged".
  if (bare && stated) return true;
  return false;
}

function context(text, target) {
  if (target) for (const name of namesOf(target)) {
    for (const prefix of ['for ', 'in ', 'on ']) {
      const marker = prefix + name + ', ';
      if (text.startsWith(marker)) return text.slice(marker.length).replace(lead, '');
    }
  }
  return text;
}

function direction(request, target) {
  const parsed = unpack(request);
  if (!parsed) return;
  const { quotes } = parsed;
  const raw = context(parsed.text.replace(lead, ''), target);
  let [body, guard] = guarded(raw);
  let before, correction;
  const swap = /^(?:swap|replace|change) («value») (?:with|for|to) («second») (?:in|on|for|as) (.+)$/u.exec(body);
  const replace = /^(?:set|change|switch|rename|update) (.+?) from (.+?) to (.+)$/u.exec(body);
  if (replace) {
    before = replace[2];
    body = replace[1] + ' to ' + replace[3];
  } else if (swap) {
    before = swap[1];
    body = swap[3] + ' to ' + swap[2];
  } else {
    // A correction must name exactly one original edit. Both values
    // must be meaningful for that same control.
    const fix = /^(.+?)[.,;] (?:sorry,? )?(?:i meant|i mean|make that|actually,?(?: use)?) (.+)$/u.exec(body);
    const rethink = /^i had (.+) in mind for (.+), but use (.+) instead$/u.exec(body);
    if (fix) {
      body = fix[1].replace(/^i said /u, 'use ');
      correction = fix[2];
    } else if (rethink) {
      body = 'use ' + rethink[1] + ' for ' + rethink[2];
      correction = rethink[3];
    }
  }
  if (/[,;!?]/u.test(body) || /\b(?:unless|except|never|then|instead|not|but|if|or)\b/u.test(body)) return;
  return { body: body.replace(lead, ''), guard, correction, before, quotes };
}

// Preserve the identity of the matched subject even if a supplied
// literal is invalid. Retrying on a shorter subject could edit another
// control. Value-first readings have a separate, directional grammar.
function readings({ body }, target) {
  const attempts = [];
  const put = (text, reverse, sign = 0) => {
    const rest = text.replace(/^(?:just|only) /u, '');
    for (const subject of new Set([rest, withoutArticle(rest)])) {
      if (subject) attempts.push({ subject, sign, reverse });
    }
  };
  const up = increase.test(body), down = decrease.test(body);
  const verb = (up ? increase : down ? decrease : action).exec(body)?.[0] ?? '';
  const rest = body.slice(verb.length);
  const absolute = /^(?:activate|enable|show|turn on|switch on|put on|deactivate|disable|hide|turn off|switch off|shut off) (.+)$/u.exec(body);
  if (absolute) {
    const negative = /^(?:deactivate|disable|hide|turn off|switch off|shut off) /u.test(body);
    put(absolute[1], { bool: !negative });
  }
  if (target) for (const name of namesOf(target)) {
    for (const prefix of ['see ', 'show ', 'show me ', 'render ', 'preview ']) {
      for (const word of ['with', 'without']) {
        const start = prefix + name + ' ' + word + ' ';
        if (body.startsWith(start)) put(body.slice(start.length), { bool: word === 'with' });
      }
    }
  }
  put(body);
  if (verb) put(rest, undefined, up ? 1 : down ? -1 : 0);
  if (!verb || /^(?:use|choose|select|go with|try|apply|pick|put|paint|repaint|give|give me|write|make|have|get) $/u.test(verb)) {
    for (const separator of [' for ', ' on ', ' as ', ' in ', ' to ']) {
      if (separator === ' to ' && !/^(?:apply|give|give me) $/u.test(verb)) continue;
      const cut = rest.lastIndexOf(separator);
      if (cut > 0) put(rest.slice(cut + separator.length), { value: rest.slice(0, cut) });
    }
  }
  return attempts;
}

function readValue(control, text, quotes) {
  if (text === '«second»') return literals(control, '«value»', quotes[1]);
  const values = literals(control, text, quotes[0]);
  // Only exact presets can take articles and nouns such as "setting".
  const option = withoutArticle(text).replace(/ (?:preset|setting|option|finish)$/u, '');
  for (const choice of control.choices ?? []) {
    if (words(choice.label) === option) values.add(choice.value);
  }
  return values;
}

function readAfter(subject, sign, name) {
  // Record omitted values too. In "change background color", Color
  // might also be a preset for an unrelated Background control.
  if (subject === name) return { text: '' };
  if (!subject.startsWith(name + ' ')) return;
  const rest = subject.slice(name.length + 1);
  if (rest.startsWith('+') || /^(?:by|from|plus|minus) /u.test(rest)) return;
  const trend = /^(up|down) to (.+)$/u.exec(rest);
  if (trend) {
    const requested = trend[1] === 'up' ? 1 : -1;
    if (sign && sign !== requested) return;
    return { text: trend[2], sign: requested };
  }
  if (sign && !rest.startsWith('to ')) return;
  return { text: rest.replace(connector, ''), sign };
}

const same = (a, b) => a === b || (isHex6(a) && isHex6(b) && controlKey(a) === controlKey(b));

export function resolveDirection(controls, request, consumers = () => [], target, exports = []) {
  if (typeof request !== 'string' || !request.trim() || request.length > 512) {
    throw new Diagnostic('RG429', 'Supply a single nonempty control direction of up to 512 characters.');
  }
  const candidates = new Set();
  const refuse = reason => ({ reason, candidates: [...candidates].slice(0, 8) });
  const parsed = direction(request, target);
  if (!parsed) return refuse('Give one direct change, with one subject and one value.');
  const vocab = controls.map(control => ({ control, names: namesFor(control) }));
  const { guard, correction, before, quotes } = parsed;
  const attempts = readings(parsed, target);
  const matches = [];
  const subjects = new Map();
  for (const { control, names } of vocab) {
    const values = new Map();
    for (const name of names) {
      for (const { subject, sign, reverse } of attempts) {
        let reading;
        if (reverse) {
          if (subject !== name) continue;
          reading = { text: reverse.value, bool: reverse.bool };
        } else reading = readAfter(subject, sign, name);
        if (!reading) continue;
        // Bare value-first readings must consume the entire named subject.
        if (reading.bool !== undefined && control.kind !== 'boolean') continue;
        candidates.add(control.id);
        if (!subjects.has(name)) subjects.set(name, new Set());
        subjects.get(name).add(control.id);
        if (reading.text === '') continue;
        const options = reading.bool === undefined ? readValue(control, reading.text, quotes) : new Set([reading.bool]);
        if (options.size !== 1) {
          if (options.size > 1) return refuse('That value has more than one meaning. Use an explicit value.');
          continue;
        }
        if (before) {
          const prior = readValue(control, before, quotes);
          if (prior.size !== 1 || !same(prior.values().next().value, control.value)) continue;
        }
        const final = correction ? readValue(control, correction, quotes) : options;
        for (const value of final) values.set(value, { name, sign: reading.sign });
      }
    }
    for (const [value, { name, sign }] of values) matches.push({ control, value, name, sign });
  }
  if (matches.length > 1 || (matches.length && subjects.get(matches[0].name).size > 1)) {
    return refuse('More than one control or value matches. Use a unique name and explicit value.');
  }
  if (!matches.length) return refuse(candidates.size
    ? 'Give an absolute typed value, an exact preset or quoted text. Include the unit for a quantity.'
    : 'Name one reachable control by label, alias or source name.');
  const { control, value, name, sign } = matches[0];
  for (const [other, ids] of subjects) {
    if ((other.endsWith(' ' + name) || other.startsWith(name + ' ')) && [...ids].some(id => id !== control.id)) {
      return refuse('Overlapping names match different controls. Use a unique label or the source ID.');
    }
  }
  if (same(control.value, value)) return refuse('The value is already set.');
  if (sign && (typeof value !== 'number' || Math.sign(value - control.value) !== sign)) {
    return refuse('That value conflicts with the requested direction.');
  }
  if (guard) {
    const outputs = Array.from(exports, name => ({ name, names: namesOf(name) }));
    if (protectedEdit(guard, vocab, outputs, control, consumers(control.id))) {
      return refuse('The preservation request is unclear or conflicts with this edit. Check the shared controls and exports.');
    }
  }
  return { control, value };
}
