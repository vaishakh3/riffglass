// One explicit, local edit. Match complete subjects and values from the
// published controls. Never evaluate a direction as code or a regular
// expression. A refusal is a normal outcome.
import { controlKey, isHex6 } from './control-value.mjs';
import { Diagnostic } from './diagnostic.mjs';

const words = text => controlKey(text).replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, ' ');
const article = /^(?:the|my|our|this|a|an) /u;
const increase = /^(?:raise|increase|extend|lengthen|stretch|boost|bump|push|widen|enlarge|grow) /u;
const decrease = /^(?:lower|decrease|shorten|reduce|cut|drop|trim|shrink|narrow) /u;
const suggestion = /^(?:(?:do you )?mind )?(?:trying|using|choosing|going with) /u;
const action = /^(?:set up|set|change|make sure|make|adjust|update|paint|repaint|colou?r|recolou?r|switch over|switch|turn|use|choose|select|move|slide|shift|position|place|tweak|enter|type|display|see|print|swap|dial in|rename|replace|give me|give|get|have|run|put|dial|tilt|write|tint|bring|pick|apply|take|try changing|try setting|try|go with|go for|let|show me|show|go to) /u;
const connector = /^(?:(?:set to|to|as|at|is|with|of|in|for|into|using|reads?|says?|shows?|displays?|be|should|must|will|=|:|→) )?(?:(?:be set to|set to|be|read|say|display|show|use) )?(?:(?:a |the )?value of )?/u;
const number = /^([+\-−]?(?:\d+(?:\.\d+)?|\.\d+))\s*([a-z°%]*)(?: (long|high|tall|wide|deep|thick|in (?:length|height|width|depth)))?$/u;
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
  const [, raw, suffix, dimension] = match;
  if (dimension) {
    const noun = { long: 'length', tall: 'height', high: 'height', wide: 'width', deep: 'depth', thick: 'thickness' };
    const axis = noun[dimension] ?? dimension.slice(3);
    if (control.type === 'Time') {
      if (dimension !== 'long') return;
    } else if (!['Length', 'Pixels', 'Float'].includes(control.type) ||
        ![control.label, control.name].some(label => label && [...namesOf(label)].some(name =>
          name === axis || name.endsWith(' ' + axis)))) return;
  }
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

const isColor = control => control.format === 'hex6' || isHex6(control.value);

function literals(control, text, quote) {
  const values = new Set();
  const add = v => { if (v !== undefined) values.add(v); };
  const hex = isColor(control);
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
    .replace(/\bit['’]s /gu, 'it is ')
    .replace(/\bi['’]d like /gu, 'i would like ').replace(/\blet['’]s /gu, 'let us ')
    .replace(/(\p{L})['’]s (?=\p{L})/gu, '$1 ')
    .replace(/[.?!]+$/u, '').trim().replace(/,? (?:please|thanks|thank you|this time|for me)$/u, '')
    .replace(/\s*([=:→])\s*/gu, ' $1 ').trim();
  if (/["“”‘’']/u.test(text)) return;
  return { text, quotes };
}

const lead = /^(?:(?:please|now|actually|on second thought|this time)[, ]+)?(?:(?:could|can|would|will) (?:(?:you|we|i) )?|i (?:want|would like|need|would prefer)(?: to)? |let us |how about )?(?:please[, ]+)?(?:just |only )?/u;
const withoutArticle = text => text.replace(article, '');
const namesOf = (name, names = new Set()) => names.add(words(name)).add(
  words(name.replace(/([a-z\d])([A-Z])/gu, '$1 $2').replace(/([A-Z])([A-Z][a-z])/gu, '$1 $2')));

function namesFor(control, type) {
  const names = new Set([words(control.id)]);
  for (const name of [control.name, control.label, ...(control.aliases ?? [])]) {
    if (name) namesOf(name, names);
  }
  // Keep the entire noun phrase. In "lamp color", "lamp" can be
  // qualified by "color", in either order. Never just guess "color".
  for (const name of [...names]) {
    const pair = /^([\p{L} ]+) (\p{L}+)$/u.exec(name);
    if (pair && !/\b(?:and|of|by|for|in|to|on|with)\b/u.test(name)) {
      for (const link of [' of the ', ' for the ', ' on the ']) {
        const inverse = pair[2] + link + pair[1];
        names.add(inverse);
        if (type === 'Video' && control.type === 'String' && !isColor(control)) names.add(inverse + ' shot');
      }
    }
  }
  for (const name of names) {
    if (control.kind === 'boolean' && /^(?:show|group|display|include|animate|enable) (?!the )/u.test(name)) {
      names.add(name.replace(' ', ' the '));
    }
    if (/\bcolour\b/u.test(name)) names.add(name.replace(/\bcolour\b/gu, 'color'));
    else if (/\bcolor\b/u.test(name)) names.add(name.replace(/\bcolor\b/gu, 'colour'));
  }
  names.delete('');
  return names;
}

// Some requests treat the object as the color control, e.g. "paint
// the desk" for "desk color". Never shadow an actual name or use a
// shorthand shared by more than one object.
function vocabulary(controls, type) {
  const vocab = controls.map(control => ({ control, names: namesFor(control, type) }));
  const short = new Map();
  for (const { control, names } of vocab) {
    if (!isColor(control)) continue;
    for (const name of names) {
      const object = /^([\p{L} ]+) (?:colou?r|finish)$/u.exec(name)?.[1];
      if (!object || /\b(?:and|of|by|for|in|to|on|with)\b/u.test(object)) continue;
      short.set(object, short.has(object) && short.get(object) !== names ? null : names);
    }
  }
  for (const { names } of vocab) for (const name of names) {
    short.delete(name);
    // "Keep the frame" may include dimensions, e.g. a separate
    // Frame width. A color shorthand must be unique across all types.
    for (let i = name.indexOf(' '); i !== -1; i = name.indexOf(' ', i + 1)) {
      const prefix = name.slice(0, i);
      if (short.has(prefix) && short.get(prefix) !== names) short.delete(prefix);
    }
  }
  for (const [name, names] of short) names?.add(name);
  return vocab;
}

const preserve = /^(keep|leave|preserve|hold|keeping|leaving|preserving|without (?:changing|touching|altering|affecting|adjusting|modifying|moving)) (.+)$/u;
const asIs = / (?:exactly )?(?:unchanged|the same|as (?:it is|they are|is)|where (?:it is|they are)|intact|alone|untouched|fixed|as before|as written|as they were|as it was)$/u;

// Only discard a clause after validating it against the project. In
// particular, never ignore everything after a word such as "preserve".
function guarded(text, vocab) {
  const keep = /^(.+?) (?:looks|is) (?:good|fine),? so (?:keep|leave) it[.;] (.+)$/u.exec(text);
  if (keep) return [keep[2], ['preserve', keep[1]]];
  const both = /^(.+) (?:for|on|in) both (?:the )?(\p{L}+)$/u.exec(text);
  if (both) return [both[1], ['both', both[2]]];
  let match = /^(.+?)[.;,?] (?:but |then |and )?(.+)$/u.exec(text);
  if (!match) match = /^(.+?) but (.+)$/u.exec(text);
  if (!match) match = /^(.+?) and (.+)$/u.exec(text);
  if (match && preserve.test(match[1])) return [match[2], preserve.exec(match[1]).slice(1)];
  if (match) {
    const passive = /^(.+?) (?:should|must) (?:stay|remain|be left) (.+)$/u.exec(match[2]);
    if (passive && (' ' + passive[2]).replace(asIs, '') === '') {
      return [match[1], ['preserve', passive[1] + ' ' + passive[2]]];
    }
    const permission = /^it is (?:fine|ok|okay) if (.+) changes?(?: too| as well)?$/u.exec(match[2]);
    if (permission) return [match[1], ['allow', permission[1]]];
    if (preserve.test(match[2])) return [match[1], preserve.exec(match[2]).slice(1)];
  }
  // A declared name such as "Hold time" can start with a preservation
  // verb. Keep it intact after an explicit assignment verb.
  const assignment = /^(?:set|change|adjust|update) (.+?) (?:to|=|:) /u.exec(text);
  if (assignment && /^hold /u.test(withoutArticle(assignment[1])) &&
    vocab.some(row => row.names.has(withoutArticle(assignment[1])))) return [text];
  match = /(?:[,.;?] ?| )(?:and |while )?((?:keep|leave|preserve|hold|keeping|leaving|preserving|without) .+)$/u.exec(text);
  if (match && preserve.test(match[1])) return [text.slice(0, match.index), preserve.exec(match[1]).slice(1)];
  return [text];
}

function endsIn(name, phrase) {
  return name === phrase || name.endsWith(' ' + phrase);
}

function protectedEdit(guard, vocab, outputs, control, affects, target, subject, quotes) {
  const [verb, phrase] = guard;
  const named = (entries, key) => {
    const bare = withoutArticle(key);
    return entries.filter(({ names }) => names.has(key) || names.has(bare));
  };
  const known = key => named(vocab, key).length || named(outputs, key).length;
  // Permission to change multiple outputs must account for the entire
  // dependency set. "Both" needs two exports with a shared last noun.
  if (verb === 'both') {
    if (outputs.length !== 2 || affects.length !== 2 || known(phrase)) return true;
    for (const { names } of vocab) for (const name of names) {
      if (endsIn(name, 'both ' + phrase) || endsIn(name, 'both the ' + phrase)) return true;
    }
    return outputs.some(o => !affects.includes(o.name) || [...o.names].some(name => named(vocab, name).length) ||
      ![...o.names].some(name => name.split(' ').at(-1) + 's' === phrase));
  }
  const unchanged = verb === 'allow' ? phrase : phrase.replace(asIs, '').replace(/^the same /u, '');
  const explicitState = /^(?:keep|leave|hold)/u.test(verb) && unchanged === phrase;
  // A label can itself end in an apparent modifier. Do not silently
  // protect a different setting after shortening the name.
  if (phrase !== unchanged && known(phrase)) return true;
  if (/^(?:all |the )?other (?:exports|outputs)$/u.test(unchanged)) {
    return verb === 'allow' || !!known(unchanged) || explicitState || affects.length !== 1 || affects[0] !== target;
  }
  if (/^(?:everything else|the rest|all else|all other (?:settings|controls)|the remaining (?:settings|controls))$/u.test(unchanged)) {
    return verb === 'allow' || !!known(unchanged);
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
  if (verb === 'allow') {
    const remaining = new Set(affects.filter(name => name !== target));
    for (const item of parts) {
      const matches = named(outputs, item);
      if (matches.length !== 1 || named(vocab, item).length || !remaining.delete(matches[0].name)) return true;
    }
    return remaining.size !== 0;
  }
  let bare = false, stated = false;
  for (const item of parts) {
    const fixed = explicitState && / at (.+)$/u.exec(item);
    if (fixed) {
      // Never shorten a complete name, merge two readings of "at" or
      // allow a claim about an export's value to stand in for a control.
      const key = item.slice(0, fixed.index);
      const controls = named(vocab, key);
      const noun = withoutArticle(key);
      if (known(item) || known(verb + ' ' + key) || fixed[1].includes(' at ') ||
          endsIn(subject, noun) || subject.startsWith(noun + ' ') ||
          named(outputs, key).length || controls.length !== 1) return true;
      const other = controls[0].control;
      if (other.id === control.id) return true;
      const expected = readValue(other, fixed[1], quotes);
      if (expected.size !== 1 || !same(other.value, expected.values().next().value)) return true;
      stated = true;
      continue;
    }
    const state = explicitState && / (on|off|disabled|enabled|true|false)$/u.exec(item);
    if (state && known(item)) return true;
    const key = state ? item.slice(0, state.index) : item;
    const noun = withoutArticle(key);
    // A different control called Width must not hide "widen the page,
    // leave width alone". Preserve an explicitly stated switch separately.
    if (!state && (endsIn(subject, noun) || subject.startsWith(noun + ' '))) return true;
    const exports = named(outputs, key), matches = named(vocab, key);
    if (exports.length) {
      if (exports.length > 1 || matches.length || explicitState || affects.includes(exports[0].name)) return true;
      continue;
    }
    // A protected sibling may share the edited label's qualifier.
    // "Panel width ... leave height alone" needs an unambiguous Panel height.
    if (!matches.length && !state && !explicitState && /^\p{L}+$/u.test(noun)) {
      const label = words(control.label ?? '');
      const qualifier = label.slice(0, label.lastIndexOf(' ') + 1);
      const siblings = [...vocab, ...outputs].filter(row => [...row.names].some(name => endsIn(name, noun)));
      if (qualifier && siblings.length === 1 && words(siblings[0].control?.label ?? '') === qualifier + noun) {
        matches.push(siblings[0]);
      }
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

// A target sets the scope of the request. Keep type-specific
// descriptions out of the vocabulary for other kinds of projects.
function scopes(target, type, exports, vocab) {
  const names = target ? namesOf(target) : new Set();
  for (const noun of { Video: ['video', 'film', 'cut', 'ad'], Game: ['game'], Mesh: ['model', 'asset'] }[type] ?? []) {
    if (!exports.some(name => name !== target && namesOf(name).has(noun))) names.add(noun);
  }
  // Do not turn a control name into a throwaway contextual clause.
  for (const name of names) if (vocab.some(row => row.names.has(name))) names.delete(name);
  return names;
}

function context(text, names) {
  const scoped = /^(?:for|in|on) (.+?), (.+)$/u.exec(text);
  if (scoped && names.has(withoutArticle(scoped[1]))) return scoped[2].replace(lead, '');
  return text;
}

function trailingScope(text, scopes) {
  const suffix = /^(.+) (?:for|on|in) (.+)$/u.exec(text);
  if (suffix && scopes.has(withoutArticle(suffix[2]))) return suffix[1];
}

function direction(request, names, vocab) {
  const parsed = unpack(request);
  if (!parsed) return;
  const { quotes } = parsed;
  const opening = parsed.text.replace(lead, '');
  const raw = context(opening, names);
  let exclusive = /\b(?:only|just) (?:in|for|on) /u.test(parsed.text);
  if (exclusive && raw === opening) return;
  // Check signs before topic rewriting can insert "to". A negative
  // displacement is as ambiguous as a positive one. Keep explicit
  // destinations, previous values and hyphenated source IDs distinct.
  const unsigned = parsed.text.replace(/(?:^| )(?:to|=|:) [−+\-](?=[\d.])/gu, ' ')
    .replace(/(?:^| )from [−\-](?=[\d.])/gu, ' ');
  if (/\+(?=[\d.])|(?:^|[^\p{L}\p{N}_.])[−\-](?=[\d.])/u.test(unsigned)) {
    // A named quantity of -N is an absolute setting. Require a complete
    // numeric label and typed literal here, before any topic rewrites.
    const amount = /^(?:(?:try|use|choose|set|get|have|give me) )?(?:an? |the )(.+) of ([−-].+)$/u.exec(raw.replace(suggestion, 'try '));
    if (!amount || !vocab.some(({ control, names }) => control.kind === 'number' &&
      names.has(amount[1]) && numeric(control, amount[2]) !== undefined)) return;
  }
  let [body, guard] = guarded(raw, vocab);
  if (body.endsWith(' only') && trailingScope(body.slice(0, -5), names)) {
    // The qualifier can be part of an authored name, e.g. "Title in
    // Trailer only". Removing it would redirect the edit to "Title".
    if (vocab.some(row => [...row.names].some(name => endsIn(body, name)))) return;
    body = body.slice(0, -5);
    exclusive = true;
  }
  body = body.replace(lead, '');
  // Keep a leading subject bound to its own value. "For width, change
  // height to …" must never silently bypass the first subject.
  const topic = /^(?:for|on|about) (.+?)(?:, | (?=i would like |i want |i need ))(.+)$/u.exec(body);
  if (topic) {
    const tail = topic[2].replace(lead, '').replace(/^(?:use|try|go with|pick|choose|put|write|make it|set it to|change it to) /u, '');
    body = topic[1] + ' to ' + tail;
  }
  // Resolve "that" only when the second clause confirms a complete
  // instruction or applies the single swatch specified in the first.
  let sample = /^match (.+) to (?:my|the|this) (?:swatch|colou?r),? (#[0-9a-f]{6})$/u.exec(body);
  const boundary = body.lastIndexOf('. ');
  if (boundary >= 0) {
    const next = body.slice(boundary + 2).replace(lead, '');
    const first = body.slice(0, boundary);
    if (next === 'do that') body = first;
    if (/^(?:apply|use) that colou?r$/u.test(next)) {
      sample = /^(?:the |my )?swatch for (.+) is (#[0-9a-f]{6})$/u.exec(first);
    }
  }
  if (sample) return { body: sample[1], swatch: sample[2], guard, quotes, exclusive };
  let before, correction, excluded;
  const alternative = /^(.+), not (.+)$/u.exec(body);
  if (alternative) {
    body = alternative[1];
    excluded = alternative[2];
  }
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
    const fix = /^(.+?)[.,;] (?:sorry,? )?(?:i meant|i mean|make that|actually,?(?: use| make that)?) (.+)$/u.exec(body);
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
  if (excluded && (correction || before)) return;
  return { body: body.replace(lead, ''), guard, correction, before, quotes, exclusive, excluded };
}

// Preserve the identity of the matched subject even if a supplied
// literal is invalid. Retrying on a shorter subject could edit another
// control. Value-first readings have a separate, directional grammar.
function readings({ body, swatch }, scopes, type) {
  const attempts = [];
  const put = (text, reverse, sign = 0) => {
    const rest = text.replace(/^(?:just|only) /u, '');
    for (const subject of new Set([rest, withoutArticle(rest)])) {
      if (subject) attempts.push({ subject, sign, reverse });
    }
  };
  // A verb can supply part of a label, but not hide an independent
  // control named by the original phrase or the unmodified noun.
  const inflect = (verb, noun, phrase, reverse, extra = []) => {
    const plain = withoutArticle(noun);
    const forms = new Set([phrase(noun), phrase(plain)]);
    const alternatives = [verb + noun, verb + plain, noun, plain, ...forms, ...extra];
    for (const form of forms) put(form, { ...reverse, alternatives });
  };
  if (swatch) {
    put(body, { value: swatch, color: true });
    return attempts;
  }
  const preview = /^see how (.+) looks (?:on|for|as|in) (.+)$/u.exec(body);
  if (preview) put(preview[2], { value: preview[1] });
  const up = increase.test(body), down = decrease.test(body);
  const prefix = suggestion.exec(body)?.[0];
  const verb = prefix ? 'try ' : (up ? increase : down ? decrease : action).exec(body)?.[0] ?? '';
  const rest = body.slice((prefix ?? verb).length);
  const absolute = /^(?:activate|enable|show|turn on|switch on|put on|deactivate|disable|hide|turn off|switch off|shut off) (.+)$/u.exec(body);
  if (absolute) {
    const negative = /^(?:deactivate|disable|hide|turn off|switch off|shut off) /u.test(body);
    const name = absolute[1].replace(/^(?:the )?(?:option|setting) to /u, '');
    put(name, { bool: !negative });
    if (body.startsWith('hide ') && name === absolute[1]) inflect('hide ', name, n => 'show ' + n, { bool: false });
    const scoped = trailingScope(name, scopes);
    if (scoped) put(scoped, { bool: !negative });
  }
  if (/^(?:show|group|display|include|animate|enable) /u.test(body)) put(body, { bool: true });
  const withSwitch = /^(?:see|show|show me|render|preview) (.+?) (with|without) (.+)$/u.exec(body);
  if (withSwitch && scopes.has(withoutArticle(withSwitch[1]))) put(withSwitch[3], { bool: withSwitch[2] === 'with' });
  const sign = up ? 1 : down ? -1 : 0;
  // Expand a dimensional verb to its property, preserving the full
  // object name, explicit endpoint and requested direction.
  const axis = /^(?:widen|narrow) $/u.test(verb) ? 'width' :
    /^(?:lengthen|shorten) $/u.test(verb) ? 'length' : undefined;
  if (axis) {
    const to = rest.indexOf(' to ');
    if (to > 0) put(rest.slice(0, to).replace(/ itself$/u, '') + ' ' + axis + rest.slice(to), undefined, sign);
  }
  const property = /^give (.+?) an? (\p{L}+) of (.+)$/u.exec(body);
  if (property) {
    const [, object, name, value] = property;
    inflect('give ', object, n => n + ' ' + name, { quantity: true, value }, [name]);
  }
  const timed = /^run (.+) for (.+)$/u.exec(body);
  if (timed) inflect('run ', timed[1], n => n + ' duration', { type: 'Time', quantity: true, value: timed[2] });
  const edge = /^(open|close) with (.+) «value»$/u.exec(body);
  if (edge && type === 'Video') {
    const when = edge[1] === 'open' ? 'opening' : 'closing';
    inflect(edge[1] + ' with ', edge[2], n => when + ' ' + n, { literal: true, value: '«value»' });
  }
  const label = /^label (.+) «value» (?:in|as) its (\p{L}+)$/u.exec(body);
  if (label) put(label[2] + ' on the ' + withoutArticle(label[1]), { type: 'String', value: '«value»' });
  put(body);
  if (verb) put(rest, undefined, sign);
  // A trailing context can mention the selected export. Avoid
  // suppressing any other export or control, including a shared one.
  const scoped = trailingScope(rest, scopes);
  if (scoped) put(scoped, undefined, sign);
  const within = /^(.+?) (?:in|on|for) (.+?) (to|at|should|is|=|:) (.+)$/u.exec(rest);
  if (within && scopes.has(withoutArticle(within[2]))) {
    put(within[1] + ' ' + within[3] + ' ' + within[4], undefined, sign);
  }
  // "Extend the film to a running time of …" carries the sign of the
  // original verb. The entire inner subject must still match a label.
  const span = /^(.+?) (?:to|with) (?:an? |the )?(.+?) of (.+)$/u.exec(rest);
  if (span && scopes.has(withoutArticle(span[1]))) put(span[2] + ' to ' + span[3], undefined, sign);
  const run = /^(.+?) (?:run|last) (?:for )?(.+)$/u.exec(body);
  if (run && scopes.has(withoutArticle(run[1]))) {
    put('duration', { value: run[2], type: 'Time' });
  }
  if (!verb || /^(?:use|choose|select|go with|try|apply|pick|put|paint|repaint|give|give me|write|make|have|get|type|print|display|enter|show) $/u.test(verb)) {
    valueFirst(rest);
    if (scoped) valueFirst(scoped);
  }
  function valueFirst(rest) {
    // When the request gives both a parameter and its owner, require both
    // names to identify the same control. Do not infer the owner.
    const qualified = /^(.+) as (.+?) for (.+)$/u.exec(rest);
    if (qualified) {
      const [, value, key, owner] = qualified;
      const full = key + ' for ' + owner;
      const alternatives = [key, owner, full].flatMap(s => [s, withoutArticle(s)]);
      put(key, { value, quantity: true, also: withoutArticle(owner), alternatives });
    }
    // An article can introduce a measurement before the complete noun.
    // Try both splits so a unit word cannot shadow a longer label.
    const amount = /^an? ((?:\d+(?:\.\d+)?|\.\d+)[a-z°%]*) (.+)$/u.exec(rest);
    if (amount) {
      const unit = /^([a-z°%]+) (.+)$/u.exec(amount[2]);
      const alternatives = [withoutArticle(rest), amount[2]];
      if (unit) alternatives.push(unit[2]);
      const complete = name => !article.test(name) && !/^(?:just|only) /u.test(name);
      if (complete(amount[2])) put(amount[2], { quantity: true, alternatives, value: amount[1] });
      if (unit && complete(unit[2])) {
        put(unit[2], { quantity: true, alternatives, value: amount[1] + ' ' + unit[1] });
      }
    }
    // A count can qualify an object via a complete "items per unit"
    // label. It must be an integer and the object must be explicit.
    const rate = /^(\d+) (\p{L}+) (?:per|on each|for each) (\p{L}+) for (.+)$/u.exec(rest);
    if (rate) put(withoutArticle(rate[4]) + ' ' + rate[2] + ' per ' + rate[3], { type: 'Int', value: rate[1] });
    for (const separator of [' for ', ' on ', ' as ', ' in ', ' to ']) {
      if (separator === ' to ' && !/^(?:apply|give|give me) $/u.test(verb)) continue;
      for (const cut of new Set([rest.indexOf(separator), rest.lastIndexOf(separator)])) {
        if (cut > 0) put(rest.slice(cut + separator.length), { value: rest.slice(0, cut) });
      }
    }
    // A leading quoted string or color cannot be a free-standing
    // control. For other values require an article or a known preset.
    const first = /^(«value»|#[a-f0-9]{6}) (.+)$/u.exec(rest);
    if (first) put(first[2], { value: first[1] });
    const named = /^(.+?) the (.+)$/u.exec(rest);
    if (named && verb) put(named[2], { value: named[1] });
    if (/^(?:try|use|choose|select|pick|go with) $/u.test(verb)) {
      const option = /^(?:the |an? )?(\p{L}+) (.+)$/u.exec(rest);
      if (option) put(option[2], { preset: option[1] });
    }
  }
  return attempts;
}

function readValue(control, text, quotes) {
  if (text === '«second»') return literals(control, '«value»', quotes[1]);
  if (control.kind === 'string' && /^(?:the )?(?:text|words?|string|phrase) «value»$/u.test(text)) {
    return literals(control, '«value»', quotes[0]);
  }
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
  const rest = subject.slice(name.length + 1).replace(/^(?:setting|option|value) (?=to |at |of |: |is )/u, '');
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

export function resolveDirection(controls, request, consumers = () => [], target, exports = [], type) {
  if (typeof request !== 'string' || !request.trim() || request.length > 512) {
    throw new Diagnostic('RG429', 'Supply a single nonempty control direction of up to 512 characters.');
  }
  const candidates = new Set();
  const refuse = reason => ({ reason, candidates: [...candidates].slice(0, 8) });
  const vocab = vocabulary(controls, type);
  const targets = Array.from(exports);
  const scope = scopes(target, type, targets, vocab);
  const parsed = direction(request, scope, vocab);
  if (!parsed) return refuse('Give one direct change, with one subject and one value.');
  const { guard, correction, before, quotes } = parsed;
  const attempts = readings(parsed, scope, type);
  const matches = [];
  const subjects = new Map();
  for (const { control, names } of vocab) {
    const values = new Map();
    for (const name of names) {
      for (const { subject, sign, reverse } of attempts) {
        let reading;
        if (reverse) {
          if (subject !== name) continue;
          if (reverse.also && !names.has(reverse.also)) continue;
          if (reverse.alternatives && vocab.some(row => row.control.id !== control.id &&
              reverse.alternatives.some(term => row.names.has(term)))) {
            return refuse('Overlapping names match different controls. Use a unique label or the source ID.');
          }
          if (reverse.preset && !control.choices?.some(choice => words(choice.label) === reverse.preset)) continue;
          reading = { text: reverse.preset ?? reverse.value, bool: reverse.bool };
        } else reading = readAfter(subject, sign, name);
        if (!reading) continue;
        // Bare value-first readings must consume the entire named subject.
        if (reading.bool !== undefined && control.kind !== 'boolean') continue;
        candidates.add(control.id);
        if (!subjects.has(name)) subjects.set(name, new Set());
        subjects.get(name).add(control.id);
        if (reading.text === '' || (reverse?.type && reverse.type !== control.type)) continue;
        if (reverse?.literal && (control.type !== 'String' || isColor(control))) continue;
        if (reverse?.quantity && (control.kind !== 'number' || numeric(control, reading.text) === undefined)) continue;
        if (reverse?.color && !isColor(control)) continue;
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
  if (parsed.excluded) {
    // "Not Teal" might protect an output or a control called Teal.
    // A qualified "not the Teal preset" can still name a choice.
    const term = withoutArticle(parsed.excluded);
    if (targets.some(t => namesOf(t).has(term)) || vocab.some(row => row.names.has(term))) {
      return refuse('The excluded value also names a control or export. Name the exact preset or literal.');
    }
    const other = readValue(control, parsed.excluded, quotes);
    if (other.size !== 1 || same(value, other.values().next().value)) {
      return refuse('Use a single destination and a different, explicit value for the excluded alternative.');
    }
  }
  if (same(control.value, value)) return refuse('The value is already set.');
  if (sign && (typeof value !== 'number' || Math.sign(value - control.value) !== sign)) {
    return refuse('That value conflicts with the requested direction.');
  }
  if (parsed.exclusive && consumers(control.id).some(name => name !== target)) {
    return refuse('That change would also affect another export.');
  }
  if (guard) {
    const outputs = targets.map(name => ({ name, names: namesOf(name) }));
    if (protectedEdit(guard, vocab, outputs, control, consumers(control.id), target, name, quotes)) {
      return refuse('The preservation request is unclear or conflicts with this edit. Check the shared controls and exports.');
    }
  }
  return { control, value };
}
