// An optional, conservative first pass over a short English parts list.
// Only explicit primitive, count and swatch bindings become geometry. This
// module knows nothing about evaluators, task names, scorers or model runtimes.
import { Diagnostic } from './diagnostic.mjs';

const shapes = new Map(Object.entries({
  box: 'box', boxes: 'box', cylinder: 'cylinder', cylinders: 'cylinder',
  sphere: 'sphere', spheres: 'sphere', cone: 'cone', cones: 'cone',
  torus: 'torus', tori: 'torus',
}));
const plurals = new Set(['boxes', 'cylinders', 'spheres', 'cones', 'tori']);
const amounts = ('zero one two three four five six seven eight nine ten eleven twelve thirteen ' +
  'fourteen fifteen sixteen seventeen eighteen nineteen twenty').split(' ');
const units = { m: 1, meters: 1, meter: 1, metre: 1, metres: 1, cm: 100, mm: 1000 };
const aliases = new Map(Object.entries({
  tiny: 'tiny', small: 'small', smaller: 'small', short: 'short', shorter: 'short',
  thin: 'thin', narrow: 'narrow', narrower: 'narrow', medium: 'medium', large: 'large', larger: 'large',
  tall: 'tall', taller: 'tall', high: 'tall', wide: 'wide', wider: 'wide', long: 'wide',
  broad: 'broad', broader: 'broad', deep: 'deep', flat: 'flat', low: 'flat',
}));
// Shared units before fitting the whole assembly. A radius is half a diameter.
const extents = {
  tiny: [1, 1, 1], small: [2, 2, 2], medium: [6, 4, 4], large: [10, 10, 10],
  narrow: [2, 5, 3], thin: [1, 7, 1], short: [4, 2, 4], deep: [3, 4, 10],
  broad: [10, 5, 8], flat: [12, 1, 5], tall: [2, 12, 2], wide: [12, 3, 5],
};
export const proportions = Object.freeze(Object.keys(extents));
const stop = new Set(('a an the this that these those my your each both another same single and or but also with as from ' +
  'by for to of in into on along at over under between near above below left right back front behind beside ' +
  'off top bottom middle around next toward towards rising rises resting sits sit sitting stands touches against ' +
  'is are be directly underneath atop beneath placed aligns identical end size height greater side ' +
  'centered centred spanning facing put place stack include build arrange give add make use create ' +
  'design set paint painted using colored coloured vertically horizontally aligned higher lower ' +
  'offset shift shifted biased it them their its named called across rests tilted leaning ' +
  'pair double copies unit group piece parts object overall finish perfect solid matching steel ceramic glossy metallic matte wooden metal smooth ' +
  'brushed polished color colour clear opaque reflective rear evenly taller ' +
  'touch touching meet meets covers align face faces axes axis upright opposite horizontal vertical direction diameter ' +
  'bottoms equal equally inwards outwards exact exactly sized must should center centre centerline central edges all serve serves act acts run ' +
  'takes holds carries previously repeat row panelled separated contains other sides').split(' '));
const connectors = new Set('and with then plus put place add make use create stack build arrange include give set attach mount'.split(' '));
const isColor = token => /^#[a-f0-9]{6}$/.test(token);
const isNumber = token => /^\d+(?:\.\d+)?$/.test(token);
const punctuation = token => /^[.,;:!?]$/.test(token);
const key = token => typeof token === 'string' && /^[a-z][a-z0-9]{0,27}$/.test(token) && !['x', 'y', 'z'].includes(token) && !shapes.has(token) && !stop.has(token) &&
  !aliases.has(token) && !amounts.includes(token) && !Object.hasOwn(units, token);
const rounded = x => Number(x.toFixed(6));

export function refuse(message, token) {
  const context = { kind: 'model-brief' };
  if (token) Object.assign(context, { start: String(token.start), end: String(token.end) });
  throw new Diagnostic('RG448', message, undefined, ['Use an explicit JSON model plan for other designs.'], context);
}

export function tokenize(brief) {
  if (typeof brief !== 'string' || brief.length > 8192 || Buffer.byteLength(brief) > 8192 || !brief.trim() || !brief.isWellFormed() || brief.includes('\0')) {
    refuse('Provide a nonempty part description of at most 8192 UTF-8 bytes.');
  }
  const tokens = [];
  for (const item of brief.matchAll(/#[\w-]*|[23]d\b|[a-z][a-z0-9_]*(?:['’][a-z]+)?|\d+(?:\.\d+)?|\r\n?|\n|\S/gi)) {
    let word = item[0].toLowerCase().replace('’', "'");
    if (/^[\n\r]/.test(word)) word = ';';
    if ((word === '-' || word === '•') && (!tokens.length || tokens.at(-1).word === ';') &&
        /\s/.test(brief[item.index + 1] ?? '')) continue;
    if (word.endsWith("'s")) word = word.slice(0, -2);
    const token = { word, start: item.index, end: item.index + item[0].length };
    if (token.word.startsWith('#') && !isColor(token.word)) refuse('Use a complete #RRGGBB swatch.', token);
    if (word.endsWith("n't") || (word === 'out' && tokens.at(-1)?.word === 'leave') ||
        ['not', 'either', 'except', 'instead', 'remove', 'never', 'skip', 'omit', 'exclude', 'excluding'].includes(word)) {
      refuse('List only the requested pieces. Alternatives and exclusions need a choice.', token);
    }
    if (['cube', 'cubes', 'pyramid', 'pyramids', 'capsule', 'capsules', 'plane', 'planes', 'ellipsoid', 'ellipsoids'].includes(token.word)) {
      refuse('Use box, cylinder, cone, sphere or torus for each piece.', token);
    }
    tokens.push(token);
    if (tokens.length > 1024) refuse('Shorten the part description to at most 1024 tokens.', token);
  }
  return tokens;
}

// Negating a gap is a contact request, not an instruction to omit a
// part. Only accept complete spatial phrases. "without a sphere" and
// "no gap or a second box" must still fail as ambiguous or subtractive.
function partsTokens(brief) {
  const tokens = tokenize(brief);
  const result = [];
  const separation = w => ['gap', 'gaps', 'overlap', 'overlaps', 'clearance', 'spacing'].includes(w);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], w = token.word;
    if (['without', 'no', 'avoid'].includes(w) && result.length) {
      let end = i + 1;
      if (tokens[end]?.word === 'a' && w !== 'no') end++;
      if (separation(tokens[end]?.word)) {
        end++;
        if (['and', 'or'].includes(tokens[end]?.word) && separation(tokens[end + 1]?.word)) end += 2;
        if (!tokens[end] || punctuation(tokens[end].word)) {
          i = end - 1;
          continue;
        }
      }
    }
    if (['without', 'no', 'avoid', 'or'].includes(w)) {
      refuse('List only the requested pieces. Alternatives and exclusions need a choice.', token);
    }
    // Resolve attachment phrases before finding the noun spans. A bare
    // "support" or "supports" is still a valid part name.
    const next = tokens[i + 1]?.word;
    const prev = tokens[i - 1]?.word;
    if (w === 'leave' || w === 'keep') {
      const rule = tokens.slice(i + 1, i + 10).map(t => t.word);
      if (rule.some((v, j) => v === 'face' && ['bare', 'empty', 'unoccupied'].includes(rule[j + 1]))) {
        refuse('Specify the occupied faces only. An exclusion needs an explicit plan.', token);
      }
    }
    if (w === 'one' && shapes.has(next)) {
      const clause = result.slice(result.findLastIndex(t => sentence(t.word)) + 1);
      const rule = tokens.slice(i + 2, i + 11).map(t => t.word);
      if (clause.some(t => ['row', 'line'].includes(t.word)) &&
          clause.some(t => plurals.has(t.word) && shapes.get(t.word) === shapes.get(next)) &&
          rule.includes('other') && rule.some(isDirection)) {
        refuse('Choose one axis for the row. Use a plan for individual copy positions.', token);
      }
    }
    if (w === 'supported' && next === 'by') {
      result.push({ ...token, word: 'above', support: true, end: tokens[++i].end });
    } else if (['support', 'supports', 'supporting'].includes(w) && !['named', 'called', 'the'].includes(prev) &&
        (['it', 'its', 'them', 'their', 'the', 'this', 'that', 'a', 'an'].includes(next) || quantity(next) !== undefined ||
         (w === 'supporting' && key(next)))) {
      result.push({ ...token, word: 'below', support: true });
    } else if ((w === 'underside' && (next === 'of' || ['the', 'its', 'their', 'on'].includes(prev))) ||
        (['lower', 'upper'].includes(w) && next === 'face')) {
      result.push({ ...token, word: w === 'upper' ? 'top' : 'bottom', support: true });
    } else result.push(token);
  }
  return result;
}

// Extract only measurements explicitly scoped to the whole design. A
// dimension on one piece is not an instruction to scale the assembly.
function heightPhrase(words, i, tokens) {
  if (['high', 'tall'].includes(words[i + 1]) && words[i + 2] === 'overall') {
    refuse('Specify a unit for the overall height.', tokens[i]);
  }
  let end = i + 2;
  if (words[end] === 'in' && words[end + 1] === 'height') end += 2;
  else if (['high', 'tall'].includes(words[end])) end++;
  else return;
  const scale = Object.hasOwn(units, words[i + 1]) ? units[words[i + 1]] : null;
  const suffix = words.slice(end, end + 4).join(' ');
  const full = words[end] === 'overall' ? 1 :
    ['from bottom to top', 'from top to bottom'].includes(suffix) ? 4 : 0;
  let start = i;
  while (['is', 'of', 'be', 'must', 'should', 'exactly', 'measures', 'measuring', ':', '='].includes(words[start - 1])) start--;
  if (words[start - 1] === 'overall') start--;
  else if (['whole', 'entire'].includes(words[start - 2]) &&
      ['assembly', 'arrangement', 'model', 'design', 'object', 'structure'].includes(words[start - 1])) start -= 2;
  else if (!full) {
    if (scale || /^(?:inches|inch|feet|foot|ft|in|(?:milli|centi)met(?:re|er)s?)$/.test(words[i + 1])) {
      refuse('Give an overall height. Use an explicit plan for individual dimensions.', tokens[i]);
    }
    return;
  }
  const prev = words[i - 1];
  if (!scale || ['-', '–', '—', '+', '−', '/', '×', 'x', '±', 'to', 'between', 'minus', 'plus'].includes(prev) ||
      (words[end + full] && ['each', 'apiece'].includes(words[end + full])) ||
      (['.', ','].includes(prev) && tokens[i - 1].end === tokens[i].start &&
        (prev === '.' || isNumber(words[i - 2]))) || isNumber(prev) ||
      (prev === 'and' && words.slice(Math.max(0, i - 5), i).includes('between')) ||
      (tokens[i - 1]?.end === tokens[i].start && /[a-z0-9]$/.test(prev))) {
    refuse('Specify one positive overall height in m, cm or mm.', tokens[i]);
  }
  return { start, end: end + full, value: Number(words[i]) / scale };
}

function heightRange(tokens) {
  const words = tokens.map(t => t.word);
  let range, phrase;
  function set(low, high, at) {
    if (range) refuse('Use a single overall height in m, cm or mm.', tokens[at]);
    range = [low, high];
    if (!range.every(Number.isFinite) || low < 0.001 || low > high || high > 100 ||
        range.some(x => Math.abs(x - rounded(x)) > 1e-10)) {
      refuse('Use an ordered height range within 0.001–100 m at micrometre precision.', tokens[at]);
    }
  }
  for (let i = 0; i < words.length; i++) {
    if (isNumber(words[i])) {
      const hit = heightPhrase(words, i, tokens);
      if (hit) {
        set(hit.value, hit.value, i);
        phrase = hit;
        i = hit.end - 1;
      }
      continue;
    }
    if (words[i] !== 'height') continue;
    let j = i + 1;
    while (['is', 'of', ':', '=', 'should', 'be', 'must', 'exactly'].includes(words[j])) j++;
    const between = ['between', 'from'].includes(words[j]);
    if (between) j++;
    if (!isNumber(words[j])) {
      if (between || (words[i - 1] === 'overall' && !['exceeds', 'greater'].includes(words[j])) || ['-', '+', '−'].includes(words[j]) || (words[j] === '.' && isNumber(words[j + 1]))) {
        refuse('Use positive metre, cm or mm values for height.', tokens[j]);
      }
      continue;
    }
    const low = Number(words[j++]);
    const u = Object.hasOwn(units, words[j]) ? units[words[j++]] : null;
    const two = ['to', '-', '–'].includes(words[j]) || (between && words[j] === 'and');
    if (between && !two) refuse('Specify both ends of the height range.', tokens[i]);
    let high = low, v = u;
    if (two) {
      j++;
      if (!isNumber(words[j])) refuse('Specify the upper end of the height range.', tokens[i]);
      high = Number(words[j++]);
      v = Object.hasOwn(units, words[j]) ? units[words[j]] : !words[j] || punctuation(words[j]) ? u : null;
    }
    if (!v || (i && ['part', 'each'].includes(words[i - 1]))) {
      refuse('Use a single overall height in m, cm or mm.', tokens[i]);
    }
    set(low / (u ?? v), high / v, i);
    // Other lengths are never implicit requests to resize the assembly.
    for (let k = i + 1; k < j; k++) tokens[k].overall = true;
    i = j - 1;
  }
  // Prevent 'high', 'tall', 'bottom' or 'top' in a global size from
  // describing a neighboring part. Keep original UTF-16 token offsets.
  if (phrase) tokens.splice(phrase.start, phrase.end - phrase.start);
  return range?.map(rounded);
}

// Find candidate noun phrases before assigning swatches. Mentions such as
// "both cylinders" may refer to an earlier row. They are not new objects.
const has = (list, words) => list.some(w => words.includes(w));
export const shapeOf = w => shapes.get(w);
export const quantity = w => w === 'pair' ? 2 : amounts.includes(w) ? amounts.indexOf(w) :
  isNumber(w) ? Number(w) : undefined;

function afterSwatch(words, i) {
  if (words[i] === '(' && isColor(words[i + 1]) && words[i + 2] === ')') return i + 3;
  return isColor(words[i]) ? i + 1 : i;
}

// Recognize a label only in the name slot next to the noun or its color.
// Leave swatches, directions and ordinary modifiers to their own readers.
function parenthesizedName(tokens, words, i) {
  if (words[i] !== '(') return;
  const token = tokens[i + 1], name = token?.word;
  const next = words[i + 2];
  if (stop.has(name) || aliases.has(name) || (['x', 'y', 'z'].includes(name) && next === 'axis') ||
      (quantity(name) !== undefined && (Object.hasOwn(units, next) || next === 'copies'))) return;
  if (!key(name) || connectors.has(name) || ordinal.includes(name) || next !== ')' ||
      words[i + 3] === ')' || token.end - token.start !== name.length) {
    refuse('Use one simple part name in parentheses.', token ?? tokens[i]);
  }
  return token;
}

function phrases(tokens) {
  const rows = [], words = tokens.map(t => t.word);
  let start = 0;
  for (const [pos, word] of words.entries()) {
    if (!shapes.has(word)) continue;
    let left = pos;
    while (left > start && pos - left < 14) {
      const before = words[left - 1];
      if (punctuation(before) || connectors.has(before)) break;
      // "A deck on two posts" binds on to the deck, just like "on a post".
      if (rows.length && isDirection(before) && words.slice(left, pos).some(w => quantity(w) !== undefined)) break;
      left--;
      if (['a', 'an', 'the', 'these', 'those', 'this', 'that'].includes(before)) break;
    }
    const before = words.slice(left, pos);
    let labelPos = afterSwatch(words, pos + 1);
    const naming = i => ['named', 'called'].includes(words[i]);
    if (words[labelPos] === 'is' && naming(labelPos + 1)) labelPos++;
    const named = naming(labelPos);
    if (named) labelPos++;
    const nameToken = parenthesizedName(tokens, words, labelPos);
    const next = words[labelPos] ?? '';
    const bound = before.some(isColor) || labelPos > pos + 1 || isColor(words[labelPos + 1]) ||
      (words[labelPos + 1] === '(' && isColor(words[labelPos + 2]));
    const explicit = named || (bound && ['stack', 'mount', 'stand', 'set'].includes(next));
    const plain = (key(next) && !connectors.has(next)) ||
      (explicit && /^[a-z][a-z0-9]{0,27}$/.test(next));
    const label = nameToken?.word ?? (plain ? next : null);
    if (named && !nameToken) {
      const word = tokens[labelPos], adjacent = tokens[labelPos + 1];
      if (!plain || word.end - word.start !== next.length ||
          (adjacent?.start === word.end && !punctuation(adjacent.word) &&
            adjacent.word !== '(' && !isColor(adjacent.word))) {
        refuse('Give the piece one simple name after named or called.', word ?? tokens[labelPos - 1]);
      }
    }
    const end = nameToken ? afterSwatch(words, labelPos + 3) - 1 : plain ? labelPos : pos;
    if (label) {
      const after = afterSwatch(words, end + 1);
      // A word in parentheses after an already named part may be a
      // material note, e.g. "box named cabinet (oak)".
      const another = key(words[after]) && (!words[after + 1] || punctuation(words[after + 1]));
      if (naming(after) || (words[after] === 'is' && naming(after + 1)) ||
          (nameToken && (another || parenthesizedName(tokens, words, after)))) {
        refuse('Give the piece only one name.', tokens[after]);
      }
    }
    rows.push({ pos, start: left, end, shape: shapes.get(word), before, nameToken,
      palette: before.filter(key).slice(-2), label });
    start = Math.max(pos + 1, end + 1);
  }
  if (!rows.length) refuse('Name at least one primitive and its #RRGGBB swatch.');
  return rows;
}

function countPieces(row, tokens) {
  const { before, pos, start } = row;
  const counts = before.filter(w => quantity(w) !== undefined);
  const index = start + before.indexOf(counts[0]);
  const prefix = tokens[index - 1], after = tokens[index + 1]?.word;
  if (counts.length > 1 || counts[0]?.includes('.') ||
      (counts.length && ((prefix && (['-', '+', '/', '−', ':'].includes(prefix.word) ||
        (prefix.word === '.' && prefix.end === tokens[index].start))) ||
        Object.hasOwn(units, after) || has(before, ['inches', 'feet', 'inch', 'ft', 'scale', 'pairs']))) ||
      (!counts.length && plurals.has(tokens[pos].word)) ||
      has(before, ['some', 'several', 'many', 'few', 'dozen', 'multiple', 'triple', 'double', 'half', 'hundred', 'thousand'])) {
    refuse('Give one unambiguous count for the repeated pieces.', tokens[pos]);
  }
  const count = counts.length ? quantity(counts[0]) : 1;
  if (!Number.isInteger(count) || count < 1 || count > 24) refuse('Use a count of 1–24.', tokens[pos]);
  return count;
}

// A support's name may introduce the primitive in apposition, as in
// "the anchor is arch, a ...". A bare comma after an attachment ("above
// arch, a ...") never gives the next object the support's name.
const supportNouns = ['root', 'anchor', 'support'];
function supportName(tokens, start) {
  if (start < 4 || !['a', 'an'].includes(tokens[start].word)) return;
  const [role, verb, name, mark] = tokens.slice(start - 4, start).map(t => t.word);
  if (supportNouns.includes(role) && ['is', 'use', 'choose', 'select'].includes(verb) &&
      [',', ':'].includes(mark) && key(name) && !connectors.has(name)) return { name, role };
}

// A swatch must be local to one noun. A semicolon or newline always
// separates declarations. A second name can reuse a preceding swatch.
function inventoryOf(tokens) {
  const candidates = phrases(tokens);
  for (const [i, token] of tokens.entries()) {
    if (!isColor(token.word)) continue;
    const next = candidates.findIndex(row => row.pos > i);
    const leads = next >= 0 && (i >= candidates[next].start || !next);
    const row = next < 0 ? candidates.at(-1) : candidates[leads ? next : next - 1];
    const between = tokens.slice(Math.min(i, row.pos) + 1, Math.max(i, row.pos));
    if (row.color || between.length > 6 || between.some(t => /[.!?;]/.test(t.word) ||
        (connectors.has(t.word) && t.word !== row.label))) {
      refuse('Bind one swatch close to each primitive, before it or just after it.', token);
    }
    row.color = token.word;
    row.swatch = i;
    row.start = Math.min(row.start, i);
    row.end = Math.max(row.end, i);
  }
  const rows = [], ids = new Set();
  for (const row of candidates) {
    const { pos, before, shape, palette } = row;
    const token = tokens[pos];
    if (!row.color && rows.some(r => r.shape === shape)) {
      const definite = has(before, ['the', 'this', 'that', 'those', 'these', 'both', 'its', 'their']);
      const property = ['height', 'width', 'depth', 'face', 'faces', 'axes', 'axis', 'diameter', 'side', 'sides', 'center'];
      if (definite || property.includes(tokens[pos + 1]?.word) || (plurals.has(token.word) &&
          !before.some(w => quantity(w) !== undefined) && has(before, ['all', 'each']))) continue;
    }
    if (has(before, ['rounded', 'hollow'])) refuse('Use a plan or source for modified primitive shapes.', token);
    row.count = countPieces(row, tokens);
    const introduced = supportName(tokens, row.start);
    if (introduced) {
      const { name, role } = introduced;
      if (row.count !== 1 || (row.label && row.label !== name) ||
          candidates.some(other => other !== row && other.label === name)) {
        refuse('Give one distinct name to a single support.', tokens[row.start - 2]);
      }
      row.label = name;
      row.declaredRoot = role === 'root';
      row.start -= 2;
    }
    if (!row.color) {
      const matches = rows.filter(r => palette.length && palette.every(w => r.palette.includes(w)));
      const prev = tokens[row.start - 1]?.word;
      const mixed = prev === 'and' && rows.some(r => r.palette.includes(tokens[row.start - 2]?.word)) &&
        row.start - 2 > rows.at(-1).end;
      if (mixed || new Set(matches.map(r => r.color)).size !== 1) {
        refuse('Give this part an unambiguous #RRGGBB swatch.', token);
      }
      row.color = matches[0].color;
      row.swatch = matches[0].swatch;
      row.reused = true;
    }
    const descriptors = before.filter(w => aliases.has(w));
    row.proportion = aliases.get(descriptors.find(w => w !== 'thin') ?? descriptors[0]);
    // "Two spheres serve as lights" gives a useful, editable name
    // without guessing a role for unlabeled parts.
    const roleStart = row.end + (tokens[row.end + 1]?.word === ')' ? 2 : 1);
    if (!row.label && ['serve', 'serves', 'act', 'acts'].includes(tokens[roleStart]?.word) &&
        tokens[roleStart + 1]?.word === 'as' && key(tokens[roleStart + 2]?.word)) {
      row.label = tokens[roleStart + 2].word;
      row.end = roleStart + 2;
    }
    const base = (row.label ?? [palette.at(-1), shape].filter(Boolean).join('_')).slice(0, 36);
    let id = base;
    for (let i = 2; ids.has(id); i++) id = base + '_' + i;
    row.id = id;
    ids.add(id);
    rows.push(row);
    if (rows.length > 24) refuse('Use at most 24 pieces.', token);
  }
  for (const row of rows) {
    if (row.nameToken && rows.some(other => other !== row && other.label === row.label)) {
      refuse('Use a distinct name for this group.', row.nameToken);
    }
  }
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  if (total > 24) refuse('Use at most 24 pieces including repeats.');
  for (let i = 0; i < tokens.length; i++) {
    if (!['exactly', 'only'].includes(tokens[i].word)) continue;
    const amount = quantity(tokens[i + 1]?.word);
    const label = tokens[i + 2]?.word === 'solid' ? i + 3 : i + 2;
    if (amount !== undefined && ['solids', 'pieces', 'parts', 'objects'].includes(tokens[label]?.word) && amount !== total) {
      refuse('The requested total does not match the colored pieces.', tokens[i + 1]);
    }
  }
  return rows;
}

const directions = {
  above: 'above', atop: 'above', over: 'above', on: 'above', rising: 'above', rises: 'above', top: 'above',
  below: 'below', beneath: 'below', under: 'below', underneath: 'below', bottom: 'below',
  left: 'left', right: 'right', front: 'front', behind: 'back', back: 'back', rear: 'back', beside: 'right', side: 'right',
};
const opposite = { above: 'below', below: 'above', left: 'right', right: 'left', back: 'front', front: 'back' };
const isDirection = w => Object.hasOwn(directions, w);
const sentence = w => /^[.;!?]$/.test(w);
const ordinal = ['first', 'second', 'third', 'fourth'];
const role = w => key(w) || shapes.has(w);
const contactWords = ['touches', 'touch', 'touching', 'against', 'meets', 'meet', 'sits', 'rests', 'rest', 'placed'];

// Lateral offsets on top of a support do not change the attachment face.
const shiftWords = ['offset', 'shift', 'shifted', 'biased', 'toward', 'towards'];
function direction(words) {
  let list = words;
  const offset = words.findIndex(w => shiftWords.includes(w));
  if (offset >= 0) {
    list = [...words];
    for (let i = offset + 1; i < Math.min(offset + 7, words.length); i++) {
      if (['left', 'right'].includes(words[i])) { list[i] = ''; break; }
      if (isDirection(words[i]) || words[i] === ',') break;
    }
  }
  const specific = list.find(w => isDirection(w) && !['on', 'side'].includes(w));
  const cue = specific ?? list.find(isDirection);
  return cue && directions[cue];
}

// Reference words must resolve to a unique declared group. Do not silently
// move an attachment to the last piece when a requested name was misspelled.
function anchor(words, rows, self, token) {
  const others = rows.filter(r => r !== self);
  const order = ordinal.findIndex(w => words.includes(w));
  const keys = words.filter(w => !ordinal.includes(w) && (role(w) || (!isDirection(w) && others.some(r => r.label === w))));
  const names = keys.filter(w => others.some(r => r.label === w));
  const shape = keys.find(w => shapes.has(w));
  const palette = keys.filter(w => others.some(r => r.palette.includes(w)));
  // "Above post and roof" cannot resolve to post just because roof is
  // unknown. "Above them" is meaningful for one preceding repeated group.
  const joined = words.findIndex(w => w === 'and');
  const second = joined + (words[joined + 1] === 'the' ? 2 : 1);
  if (joined > 0 && prefixOfAnchor(words.slice(0, joined), rows, self) &&
      role(words[second]) && !connectors.has(words[second])) {
    refuse('Name one attachment group. Use a plan for separate supports.', token);
  }
  if (!names.length && !shape && !palette.length && has(words, ['them', 'their', 'both'])) {
    const prior = others.findLast(r => r.pos < self.pos);
    if (!prior || prior.count < 2 || (words.includes('both') && prior.count !== 2)) {
      refuse('Name one group as the support instead of a plural reference.', token);
    }
    return prior;
  }
  let options = others.filter(r => names.every(w => r.label === w) && (!shape || r.shape === shapes.get(shape))
    && palette.every(w => r.palette.includes(w)));
  if (shape && words.includes('the') && keys.some(w => !shapes.has(w) && !names.includes(w) && !palette.includes(w))) {
    refuse('Use the declared name or color for this primitive.', token);
  }
  // Definite names refer backwards when a later sentence happens
  // to introduce another object of the same kind.
  const earlier = options.filter(r => r.pos < self.pos);
  if (earlier.length) options = earlier;
  if (!names.length && !shape && !palette.length) {
    if (words.includes('it') || words.includes('its')) return;
    if (words.at(-1) === 'top' && has(words, ['above', 'below', 'behind'])) {
      refuse('Use a unique group name instead of a face direction.', token);
    }
    if (keys.length && !words.includes('align')) {
      refuse('Give the attachment an existing group name.', token);
    }
    return;
  }
  if (order >= 0 && options[order]) return options[order];
  if (options.length !== 1 || order > 0) refuse('Name one unambiguous attachment group.', token);
  return options[0];
}

// A later quantity can refer back to an already declared row. Check only
// named groups or unambiguous shapes, without treating the mention as a
// new declaration. Explicit distances need plan units and exact sizing.
function checkDetails(rows, tokens) {
  const words = tokens.map(t => t.word);
  const separation = w => ['gap', 'spacing', 'clearance', 'separation'].includes(w);
  const plural = w => /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' :
    /[sxz]$|ch$|sh$/.test(w) ? w + 'es' : w + 's';
  const length = w => /^(?:m|cm|mm|(?:centi|milli)?met(?:re|er)s?|inch|inches|feet|foot|ft)$/.test(w);
  for (const [i, w] of words.entries()) {
    const n = quantity(w);
    if (n !== undefined) {
      const unit = length(words[i + 1]);
      const next = words[i + (unit ? 2 : 1)];
      const before = words.slice(Math.max(0, i - 4), i);
      const previous = before.findLastIndex(separation);
      if (n && (separation(next) || (unit && ['apart', 'between'].includes(next)) ||
          (previous >= 0 && before.slice(previous + 1).every(t => ['of', 'is', 'at', 'exactly', '='].includes(t))))) {
        refuse('Give a single contact rule. Use an explicit plan for a measured gap.', tokens[i]);
      }
      // Feet can also name a group of supports. Require a dimension cue
      // for that ambiguous unit. Height ranges were consumed above.
      const feet = ['foot', 'feet'].includes(words[i + 1]);
      const size = ['wide', 'long', 'deep', 'tall', 'high', 'thick', 'across', 'width', 'height', 'depth', 'radius', 'diameter'];
      if (unit && !tokens[i].overall && (!feet || size.includes(next) || has(before, size))) {
        refuse('Use a numeric plan for individual dimensions. Only the overall height can be measured here.', tokens[i]);
      }
    }
    if (rows.some(r => i >= r.start && i <= r.end)) continue;
    if (w === 'orientation' && !has(words.slice(Math.max(i - 1, 0), i + 5), ['horizontal', 'vertical', 'x', 'y', 'z'])) {
      refuse('Specify the row orientation here, using horizontal, vertical or a named axis.', tokens[i]);
    }
    const order = ordinal.indexOf(w) + 1;
    const exact = n !== undefined && (['exactly', 'only', 'precisely'].includes(words[i - 1]) ||
      (words[i + 2] === 'in' && has(words.slice(i + 3, i + 6), ['row', 'line'])));
    if (!exact && !(order && ['identical', 'matching'].includes(words[i + 1]))) continue;
    const label = words[i + (order ? 2 : 1)];
    const groups = rows.filter(r => r.end < i && (r.shape === shapes.get(label) || (r.label && label &&
      (r.label === label || plural(r.label) === label || plural(label) === r.label))));
    if (groups.length !== 1) continue;
    if (exact ? groups[0].count !== n : order > groups[0].count) {
      refuse('Specify one consistent count for this group.', tokens[i]);
    }
  }
}

const faceAxis = { left: 'x', right: 'x', above: 'y', below: 'y', front: 'z', back: 'z' };
const faceAction = w => connectors.has(w) || ['carries', 'holds', 'needs', 'has', 'bears', 'receives', 'install', 'fit'].includes(w);

// Remove only the words that specify a row axis or edge. Retain positions
// for diagnostics, and keep the attachment itself on either side of them.
// In "front to back on the right", Z is the row axis and +X the normal.
function modifiers(row, phrases, token) {
  const result = {};
  function set(key, value) {
    if (result[key] && result[key] !== value) {
      refuse(key === 'edge' ? 'Choose one edge for this piece.' : 'Choose one orientation for this row.', token);
    }
    result[key] = value;
  }
  for (const words of phrases) {
    for (let i = 0; i < words.length; i++) {
      const w = words[i], next = words[i + 1];
      if (row.count === 1 && ['left', 'right'].includes(w) && ['edge', 'end'].includes(next)) {
        set('edge', w);
        words[i] = words[i + 1] = '';
      }
      if (row.count < 2) continue;
      if (['x', 'y', 'z'].includes(w) && (['along', 'axis', 'orientation'].includes(words[i - 1]) ||
          next === 'axis' || (next === '-' && words[i + 2] === 'axis'))) {
        set('axis', w);
        if (words[i - 1] === 'orientation') words[i - 1] = '';
      }
      if (['vertical', 'horizontal'].includes(w) && (['row', 'line', 'orientation', 'arrangement'].includes(next) ||
          words[i - 1] === 'orientation' ||
          (next === 'and' && ['row', 'line'].includes(words[i + 3])) ||
          (has(words.slice(0, i), ['row', 'line']) && has(words.slice(Math.max(0, i - 3), i), ['is', 'strictly', 'both'])))) {
        set('orientation', w);
      }
      if (!['left', 'right', 'top', 'bottom', 'front', 'back', 'rear'].includes(w)) continue;
      const to = i + (next === '-' ? 2 : 1);
      const end = to + (words[to + 1] === '-' ? 2 : 1);
      if (words[to] !== 'to' || !isDirection(words[end]) || opposite[directions[w]] !== directions[words[end]]) continue;
      set('axis', faceAxis[directions[w]]);
      words.fill('', i, end + 1);
      i = end;
    }
    // A trailing "in a line running ..." describes the row, not
    // another possible group name.
    if (result.axis || result.orientation) {
      for (const [j, term] of words.entries()) {
        if ((term === 'line' && ['a', 'one', 'single', 'vertical', 'horizontal'].includes(words[j - 1])) ||
            (term === 'running' && ['row', 'line'].includes(words[j - 1]))) words[j] = 'row';
      }
    }
  }
  if (result.axis && result.orientation && (result.axis === 'y') !== (result.orientation === 'vertical')) {
    refuse('The requested axis and row orientation disagree.', token);
  }
  return result;
}

// "A and B on the same face, with B to the left of A" is one
// placement. Bind the two named pieces before resolving their order.
// Either name can appear first. Inverse statements must agree.
function orderedPair(rows, i, words, token) {
  const a = rows[i - 1], b = rows[i];
  if (a.count !== 1 || b.count !== 1 || !a.label || !b.label || a.label === b.label ||
      !words.includes(a.label) || !words.includes(b.label)) return;
  const names = [a.label, b.label];
  const head = words.slice(0, words.findIndex(w => names.includes(w) || [',', 'keeping', 'with', 'so', 'where'].includes(w)));
  const side = direction(head) ?? a.relation.side;
  if (!['front', 'back', 'above', 'below'].includes(side)) return;
  let first;
  for (const [start, w] of words.entries()) {
    if (!names.includes(w)) continue;
    let j = start + 1;
    while (['is', 'stays', 'sits', 'must', 'be', 'strictly', 'directly', 'on', 'at', 'to', 'the'].includes(words[j])) j++;
    const bias = words[j];
    if (bias !== 'left' && bias !== 'right') continue;
    if (words[j + 1] === 'of') {
      const subject = words[j + (words[j + 2] === 'the' ? 3 : 2)];
      if (subject === w || !names.includes(subject)) refuse('Order two distinct named pieces.', token);
    }
    const proposed = w === a.label ? bias : opposite[bias];
    if (first && proposed !== first) refuse('The left and right placement rules conflict.', token);
    first = proposed;
  }
  if (!first) return;
  const supports = rows.slice(0, i - 1);
  const target = anchor(head, supports, b, token) ?? a.relation.target ?? (supports.length === 1 ? supports[0] : undefined);
  if (!target || (a.relation.side && side !== a.relation.side)) refuse('Name one shared support and face for the pair.', token);
  Object.assign(a.relation, { target, side, bias: first });
  return { target, side, bias: opposite[first], size: b.proportion };
}

// An imperative can refer to the previous piece as its subject and
// introduce its support as the next declaration. Match the entire bridge
// before assigning either side: "put it above ...", never "put ... above it".
function forwardCommand(row, rows, words, token) {
  if (!['put', 'set', 'place', 'position', 'move', 'mount', 'attach'].includes(words[0])) return;
  let i = words[1] === 'the' ? 2 : 1;
  const subject = words[i++];
  const pronoun = ['it', 'them'].includes(subject);
  if (!pronoun && (!row.label || subject !== row.label)) return;
  if (words[i] === 'directly') i++;
  let end = words.length, role;
  if (words.at(-1) === ',' && supportNouns.includes(words.at(-2))) {
    role = words.at(-2);
    end -= 2;
    if (['only', 'sole', 'single'].includes(words[end - 1])) end--;
    if (words[end - 1] !== 'the') return;
    end--;
  }
  const face = words.slice(i, end);
  const direct = ['above', 'atop', 'over', 'on', 'below', 'beneath', 'under', 'underneath', 'behind'];
  if (!(face.length === 1 && direct.includes(face[0])) &&
      !/^(?:(?:on|in|to) )?(?:the )?(?:front|back|rear|left|right|top|bottom)(?: face)? of$/.test(face.join(' '))) return;
  if (pronoun && (subject === 'it') !== (row.count === 1)) {
    refuse('Match the pronoun to the piece count.', token);
  }
  if (!pronoun && rows.some(other => other !== row && other.label === subject)) {
    refuse('Use a unique name for the piece being placed.', token);
  }
  return { face, role, offset: i };
}

function relation(row, i, rows, tokens) {
  const words = tokens.map(t => t.word);
  const previous = rows[i - 1], next = rows[i + 1];
  const before = words.slice(previous ? previous.end + 1 : 0, row.start);
  const after = words.slice(row.end + 1, next?.start);
  const boundary = before.findLastIndex(sentence);
  const joined = i > 1 && boundary < 0 && before.includes('and');
  const prefix = before.slice((joined ? before.lastIndexOf('and') : boundary) + 1);
  const last = after.findIndex(sentence);
  let suffix = last < 0 ? after : after.slice(0, last);
  // A part can be declared first and attached in a following sentence.
  // Retain the nearest relation, ignoring order-of-list and row directions.
  const followStart = after.findLastIndex(sentence);
  const tail = after.slice(followStart + 1);
  const again = tail.some(w => shapes.get(w) === row.shape || w === row.label) ||
    has(tail, ['it', 'them', 'bottoms', 'tops']);
  // "Under the shelf, put two pins" starts a new command. Its reference
  // to the shelf does not move that shelf below the following pins.
  const spansNext = next && last >= 0 && again && !isDirection(tail[0]) && direction(tail) &&
    !has(tail, [',', 'then', 'and']);
  const forward = next && last >= 0 && last === followStart && forwardCommand(row, rows, tail, tokens[row.pos]);
  const initial = suffix;
  if (forward) suffix = forward.face;
  else if (spansNext) suffix = tail;
  // A coordinated command has its own face and possibly a different
  // row direction. Do not let its leading clause modify the first group.
  const join = suffix.lastIndexOf('and');
  if (next && join >= 0 && suffix.slice(join + 1).some(faceAction)) suffix = suffix.slice(0, join + 1);
  // A prefix applies to this group only when it starts a new command or
  // sentence, e.g. "Below the shelf, put a ...". A previous part's suffix
  // must never carry over into a new comma-separated group.
  const split = prefix.findLastIndex(faceAction);
  const command = split >= 0 && !['and', 'with', 'then', 'plus'].includes(prefix[split]);
  const beforeCommand = command && direction(prefix.slice(0, split));
  const fresh = (!previous || before.some(sentence)) && isDirection(prefix[0]) && prefix.includes(',');
  const leading = previous?.relation.forward ? [] : split < 0 ? (fresh ? prefix : []) :
    beforeCommand ? prefix.slice(0, split) : prefix.slice(split + 1);
  const pos = tokens[row.pos];
  if (joined && before.every(w => [')', ',', 'and'].includes(w))) {
    const pair = orderedPair(rows, i, after, pos);
    if (pair) return pair;
  }
  const noun = [...row.before];
  const phrases = [noun, leading, suffix];
  if (forward) phrases.push(initial);
  const { axis, orientation, edge } = modifiers(row, phrases, pos);
  const comma = suffix.indexOf(',');
  const attachment = comma < 0 ? suffix : suffix.slice(0, comma);
  if (comma >= 0 && ['above', 'below'].includes(direction(attachment)) && has(attachment, ['it', 'them'])) {
    suffix = attachment;
  }
  const local = direction(suffix) ? suffix : direction(leading) ? leading : noun;
  const cue = direction(local);
  const explicit = local === suffix || local === leading;
  if (forward) {
    if ([noun, leading, initial].some(words => direction(words) || has(words, contactWords))) {
      refuse('Give the piece only one attachment.', pos);
    }
    if (forward.role === 'root') next.declaredRoot = true;
    if (forward.role && rows.some(r => r !== next && r.label === forward.role)) {
      refuse('Name the support unambiguously.', pos);
    }
  }
  let target = forward ? next : undefined;
  const paired = row.count === 2;
  const continuation = last >= 0 ? after.slice(last + 1) : [];
  const follow = continuation.slice(0, continuation.findIndex(sentence) < 0 ? undefined : continuation.findIndex(sentence));
  const detail = paired && !cue && direction(follow) ? follow : local;
  let sides;
  const labels = detail.filter(w => isDirection(w) && !['on', 'side'].includes(w)).map(w => directions[w]);
  const start = forward ? row.end + followStart + 2 + forward.offset
    : local === suffix ? row.end + 1 + (spansNext ? followStart + 1 : 0)
    : local === leading ? row.start - (beforeCommand ? prefix.length : leading.length)
    : row.start;
  const support = tokens.slice(start, start + local.length).find(t => t.support);
  if ((local.includes('side') && !labels.length) || local.includes('beside')) {
    refuse('Name the attachment face explicitly, such as the left or the right side.', pos);
  }
  if (support && labels.some(side => side !== directions[support.word])) {
    refuse('A support needs one clear face. Specify above, below, left, right, front or back.', support);
  }
  for (const [a, b] of [['left', 'right'], ['front', 'back'], ['above', 'below']]) {
    if (!labels.includes(a) || !labels.includes(b) || (cue && ![a, b].includes(cue)) ||
        has(detail, ['row', 'along'])) continue;
    if (!paired) refuse('Specify a pair for opposite faces.', pos);
    sides = labels.indexOf(a) < labels.indexOf(b) ? [a, b] : [b, a];
    break;
  }
  if (paired && has(follow, ['each', 'opposite']) && has(follow, ['side', 'sides']) && !sides && !cue) {
    sides = ['left', 'right'];
  }
  // A link between two declarations ("a cap above a frame") gives an
  // edge to the following object, regardless of declaration order.
  const link = next && (last < 0 || spansNext) && (sides || !has(suffix, [',', 'and', 'with', 'then', 'plus'])) &&
    (cue || has(suffix, contactWords)) && (local === suffix || !cue);
  if (link && !has(suffix, ['it', 'its', 'them', 'their'])) {
    const label = prefixOfAnchor(suffix, rows, row);
    if (!label) target = next;
  }
  if (!target && (cue || sides) && explicit) {
    // Stop after the object of the preposition. Later clauses may discuss
    // the same noun again with a different grammatical role.
    const mark = detail.findIndex(w => isDirection(w) || contactWords.includes(w));
    const from = mark < 0 || prefixOfAnchor(detail.slice(0, mark), rows, row) ? 0 : mark;
    const ref = detail.slice(from, from + 16);
    const boundary = ref.indexOf(',');
    target = anchor(boundary < 0 ? ref : ref.slice(0, boundary), rows, row, support ?? pos);
  }
  if (!target && sides && !cue) target = anchor(detail, rows, row, pos);
  if (support && !target && (i !== 1 || !has(local, ['it', 'its', 'them', 'their']))) {
    refuse('Name the supported group or describe the other piece explicitly.', support);
  }
  if (!target && cue && !previous && has(local, ['it', 'its', 'them', 'their'])) {
    refuse('Give the first attachment a named support.', pos);
  }
  // Parallel attachments such as "against its left face and ... against
  // its right face" refer to the same supporting part.
  if (!target && previous && (previous.relation.sides || previous.relation.side === opposite[cue]) &&
      has(local, ['its', 'their', 'face', 'side'])) {
    target = previous.relation.target;
    if (!target && previous.relation.side) target = rows[i - 2];
  }
  const side = sides?.[0] ?? cue ?? (joined && edge ? previous.relation.side : undefined);
  if (edge && !['above', 'below', 'front', 'back'].includes(side)) {
    refuse('Name the face before specifying its left or right edge.', pos);
  }
  // Relative height and offset are hints. An explicit scale in the plan
  // always remains available when the words do not specify a dimension.
  const match = has(row.before, ['equally', 'matching', 'identical', 'same']) &&
    rows.slice(0, i).findLast(r => r.shape === row.shape && r.color === row.color);
  const size = match ? match.relation.size ?? (row.shape === 'sphere' ? 'small' : 'medium') :
    row.proportion ?? (has(suffix, ['wider', 'broader']) ? 'wide' :
    has(suffix, ['taller', 'higher']) ? 'tall' : undefined);
  const hint = { target, side, sides, size };
  if (forward) hint.forward = true;
  if (joined && !target && previous.relation.side && (edge || (['left', 'right', 'front', 'back'].includes(side) &&
      !has(local, ['it', 'them'])))) hint.parallel = true;
  if (edge) Object.assign(hint, { edge, bias: edge });
  if (row.count > 1 && !sides && side) {
    const normal = faceAxis[side];
    const along = axis ?? (orientation === 'vertical' ? 'y' : orientation ? (normal === 'x' ? 'z' : 'x') : undefined);
    if (along && normal === along) refuse('The row must run across the support face.', pos);
    if (along && !(normal === 'y' && along === 'x')) hint.axis = along;
    else if (normal !== 'y' && has(local, ['face', 'against', 'on'])) hint.axis = 'face';
  }
  if (['above', 'below', 'front', 'back'].includes(side)) {
    // A shift in the following sentence belongs to that command.
    const relative = after.slice(0, last < 0 ? 22 : Math.min(22, last));
    const offset = relative.findIndex(w => shiftWords.includes(w));
    if (offset >= 0) {
      const end = relative.indexOf(',', offset);
      const tail = relative.slice(offset + 1, end < 0 ? offset + 7 : Math.min(end, offset + 7));
      const bias = tail.find(w => w === 'left' || w === 'right');
      if (bias && !prefixOfAnchor(tail, rows, row)) {
        if (tail.includes(opposite[bias]) || (edge && edge !== bias)) refuse('Choose one direction for the shift.', pos);
        hint.bias = bias;
      }
    }
  }
  return hint;
}

function prefixOfAnchor(words, rows, self) {
  return rows.some(r => r !== self && words.some(w => r.label === w || r.palette.includes(w) || shapes.get(w) === r.shape));
}

// Order the layout by dependency. One pair on opposite faces requires two
// separately editable declarations. A spaced row remains a single group.
function attachments(rows, tokens) {
  for (const [i, row] of rows.entries()) {
    row.relation = relation(row, i, rows, tokens);
  }
  // If several parts surround a following body, attach every explicit
  // side to the same body. A bare body stays at the origin in that case.
  const first = rows[0].relation;
  const next = rows[1]?.relation;
  if (!first.target && first.side && next) {
    if (next.side === opposite[first.side] && rows[2]) {
      first.target = next.target ?? rows[2];
      next.target = first.target;
    } else if (!next.target && !next.side) first.target = rows[1];
  }
  for (const [i, row] of rows.entries()) {
    const hint = row.relation;
    if (i && !hint.target && !rows.slice(0, i).some(r => r.relation.target === row)) {
      const prior = rows[i - 1];
      hint.target = prior.relation.sides || hint.parallel ? prior.relation.target : prior;
    }
  }
  // Size a free row against a box above or below it. For example a top
  // over two posts would otherwise sit in empty space between them.
  for (const row of rows) {
    const { side, target, sides, bias } = row.relation;
    if (['above', 'below'].includes(side) && row.shape === 'box' && row.count === 1 && target?.count > 1 && !sides && !bias &&
        !target.relation.target && !target.relation.side) {
      target.relation.target = row;
      target.relation.side = opposite[side];
      row.relation = { size: row.relation.size };
    }
  }
  const ready = new Map(), active = new Set(), ordered = [], hints = [];
  const used = new Set(rows.map(r => r.id));
  function visit(row) {
    if (ready.has(row)) return ready.get(row);
    if (active.has(row)) refuse('Use a group layout without circular attachments.', tokens[row.pos]);
    active.add(row);
    const { target, side, sides, size, bias } = row.relation;
    if (target?.relation.sides) refuse('A split pair has two anchors. Name the support instead.', tokens[row.pos]);
    const parent = target ? visit(target) : ordered.length ? 0 : undefined;
    const faces = sides ?? [side];
    if (sides && parent === undefined) refuse('Name a support for the opposite faces.', tokens[row.pos]);
    const index = ordered.length;
    for (const face of faces) {
      let id = row.id;
      if (sides) {
        const base = id.slice(0, 29) + '_' + face;
        id = base;
        for (let n = 2; used.has(id); n++) id = base + '_' + n;
        used.add(id);
      }
      const copy = { ...row, id, count: sides ? 1 : row.count };
      ordered.push(copy);
      const hint = parent === undefined ? {} : { target: parent, side: face ?? 'above' };
      if (parent !== undefined && !face) hint.assumed = true;
      if (parent !== undefined && bias && ['above', 'below'].includes(face)) hint.bias = bias;
      // Favor clearance on the side of the supporting object. Boxes keep
      // their depth when they serve as a shelf for a repeated row.
      const shelf = rows.some(r => r.relation.target === row && r.count > 1 && !r.relation.sides);
      const round = row.shape === 'sphere' || row.shape === 'torus';
      hint.proportion = size ?? (row.count > 1 && face === 'below' ? 'narrow' :
        shelf && row.shape === 'box' ? 'broad' : round && parent !== undefined ? 'small' : 'medium');
      hints.push(hint);
    }
    active.delete(row);
    ready.set(row, index);
    return index;
  }
  for (const row of rows) {
    const index = visit(row);
    if (row.declaredRoot && (index !== 0 || row.count !== 1 || row.relation.target || row.relation.side)) {
      refuse('Use one unattached piece as the root.', tokens[row.pos]);
    }
  }
  return { ordered, hints };
}

function dims(shape, [w, h, d]) {
  if (shape === 'box') return [w, h, d];
  if (shape === 'torus') return [w * 0.4, w * 0.1];
  if (shape === 'sphere') return [w / 2];
  return [w / 2, h];
}

// For round solids a horizontal span is a diameter. Spheres use it
// on every axis. The torus tube diameter is one fifth of its width.
function sizeOf(shape, amount, count, target, axis = 'x') {
  const size = [...extents[amount]];
  let gap = 0;
  if (count > 1) {
    const dim = shape === 'box' ? 'xyz'.indexOf(axis) :
      axis === 'y' && ['cylinder', 'cone'].includes(shape) ? 1 : 0;
    const ratio = axis === 'y' && shape === 'torus' ? 0.2 : 1;
    const natural = size[dim] * ratio;
    const span = target ? target * 0.88 : natural * (2 * count - 1);
    const length = Math.min(natural, span / (1.5 * count - 0.5));
    gap = Math.min(100, (span - length * count) / (count - 1));
    size[dim] = length / ratio;
  }
  const width = size[0];
  return { dims: dims(shape, size), width, span: axis === 'x' ? count * width + (count - 1) * gap : width, gap };
}

function faceRow(anchor, side, axis, freeWidth) {
  if (!axis) return;
  if (!anchor) refuse('Name a support for a mounted row.');
  // The side wall of a cylinder has just one straight contact line.
  if (anchor.row || !['box', 'cylinder'].includes(anchor.shape) ||
      (anchor.shape === 'cylinder' && faceAxis[side] !== 'y' && !['face', 'y'].includes(axis))) {
    if (axis !== 'face') refuse('Mount this row on one box or use a vertical row on one cylinder.');
    return;
  }
  if (axis !== 'face') return axis;
  if (anchor.shape === 'cylinder') return 'y';
  const [width, height, depth] = anchor.size;
  if (side === 'left' || side === 'right') return height >= depth ? 'y' : 'z';
  // Keep a free X row when it already fits across the front or back.
  if (freeWidth > width) return height > width ? 'y' : 'x';
}

// Only distribute two opposite, explicit shifts on one rectangular face.
// Unqualified siblings have no reliable order. Keep their original layout.
function separate(parts, shifts) {
  for (const [i, shift] of shifts.entries()) {
    if (!shift) continue;
    const { part, side } = parts[i].place;
    const anchor = parts.find(p => p.id === part);
    if (anchor.shape !== 'box' || anchor.row) continue;
    const pair = parts.filter(p => p.place?.part === part && p.place.side === side);
    if (pair.length !== 2 || pair[0] !== parts[i] || pair.some(p => p.row) ||
        shifts[parts.indexOf(pair[1])] !== opposite[shift]) continue;
    const width = anchor.size[0];
    const widths = pair.map(p => p.shape === 'box' ? p.size[0] :
      p.shape === 'torus' ? 2 * (p.size[0] + p.size[1]) : 2 * p.size[0]);
    const total = widths[0] + widths[1];
    if (total >= width) refuse('Choose narrower pieces or a wider box for two lateral shifts.');
    // Use the row inset where possible, otherwise share the available
    // clearance equally between the internal gap and the outer margins.
    const span = Math.max(0.88 * width, (width + total) / 2);
    for (const [j, p] of pair.entries()) {
      const sign = shifts[parts.indexOf(p)] === 'left' ? -1 : 1;
      p.place = { part, side, align: [rounded(sign * (span - widths[j]) / (width - widths[j])), 0, 0] };
    }
  }
}

// Use the occupied height, including vertical rows, to keep fitSize
// within its scale range on millimetre designs. Adjacent pieces may
// share the same height. All shifts produced here are horizontal.
function layoutHeight(parts, hints) {
  let low = Infinity, high = -Infinity;
  const centers = [], halves = [];
  for (const [i, { shape, size, row }] of parts.entries()) {
    const length = shape === 'torus' ? size[1] * 2 : shape === 'sphere' ? size[0] * 2 : size[1];
    const half = (row?.axis === 'y' ? row.count * length + (row.count - 1) * row.gap : length) / 2;
    const { target, side } = hints[i];
    const direction = side === 'above' ? 1 : side === 'below' ? -1 : 0;
    const center = i === 0 ? 0 : centers[target] + direction * (halves[target] + half);
    centers.push(center);
    halves.push(half);
    low = Math.min(low, center - half);
    high = Math.max(high, center + half);
  }
  return high - low;
}

export function arrange(rows, hints, height, original = []) {
  const widths = [], shifts = [];
  const parts = [];
  for (const [i, row] of rows.entries()) {
    const { id, shape, color, count } = row;
    const { target, side, bias } = hints[i];
    const anchor = parts[target];
    // Keep a draft's face layout when an adapter replays that attachment.
    // Changing the face or the anchor invalidates its particular axis.
    const old = anchor && original[i]?.place?.part === anchor.id && original[i].place.side === side ? original[i] : undefined;
    const freeWidth = extents[hints[i].proportion][0] * (2 * count - 1);
    const axis = faceRow(anchor, side, row.relation?.axis ?? old?.row?.axis, freeWidth);
    const targetSize = axis === 'z' && anchor.shape === 'cylinder' ? 2 * anchor.size[0] :
      axis ? anchor.size['xyz'.indexOf(axis)] : side === 'above' || side === 'below' ? widths[target] : undefined;
    const { dims: size, width, span, gap } = sizeOf(shape, hints[i].proportion, count, targetSize, axis);
    widths.push(span);
    const part = { id, shape, color, size: size.map(rounded) };
    if (count > 1) part.row = { count, gap: rounded(gap), ...(axis ? { axis } : {}) };
    if (i === 0) part.at = [0, 0, 0];
    else {
      part.place = { part: anchor.id, side };
      const align = old?.place.align?.[0];
      const oldShift = align ?? old?.place.offset?.[0];
      shifts[i] = ['front', 'back'].includes(side) ?
        row.relation?.bias ?? (oldShift && (oldShift < 0 ? 'left' : 'right')) : bias;
      if (shifts[i]) part.place.offset = [rounded((shifts[i] === 'right' ? 0.3 : -0.3) * width), 0, 0];
      if (shifts[i] && (row.relation?.edge || Math.abs(align) === 1)) {
        if (anchor.shape !== 'box' || anchor.row || width >= anchor.size[0]) {
          refuse('Use one wider box as the support for an edge placement.');
        }
        part.place = { part: anchor.id, side, align: [shifts[i] === 'left' ? -1 : 1, 0, 0] };
      }
    }
    parts.push(part);
  }
  separate(parts, shifts);
  const scale = Math.min(1, height * 990 / layoutHeight(parts, hints));
  const resize = x => rounded(x * scale);
  for (const part of parts) {
    if (scale < 1) {
      part.size = part.size.map(resize);
      if (part.row) part.row.gap = resize(part.row.gap);
      if (part.place?.offset) part.place.offset = part.place.offset.map(resize);
    }
    if (part.size.some(x => x < 0.001) || (part.shape === 'cone' && part.size[0] * part.size[1] < 0.000002)) {
      refuse('Use an explicit plan for these repeated dimensions.');
    }
  }
  return { height, parts };
}

/** A reviewable ModelPlan, with source spans and assumptions. Does not
 * compile, call a model, access a project or perform any I/O. */
export function draftModel(brief) {
  return readBrief(brief).draft;
}

// A host can show or replace the suggested layout without giving it any
// opportunity to drop a row, rewrite dimensions in metres or recolor a part.
export function readBrief(brief) {
  const tokens = partsTokens(brief);
  const height = heightRange(tokens);
  const input = inventoryOf(tokens);
  checkDetails(input, tokens);
  const goal = height ? rounded((height[0] + height[1]) / 2) : 1;
  const { ordered: rows, hints } = attachments(input, tokens);
  const inventory = rows.map(({ id, start, end, shape, count, color, swatch, reused, proportion }, i) => {
    if (!reused) { start = Math.min(start, swatch); end = Math.max(end, swatch); }
    return { id, shape, count, color, start: tokens[start].start, end: tokens[end].end,
      swatch: tokens[swatch].start, ...(reused && { reused: true }),
      ...(proportion && { proportion }), ...(hints[i].assumed && { defaultSide: true }) };
  });
  const draft = { inventory, ...(height && { height }), plan: arrange(rows, hints, goal) };
  return { draft, hints };
}

/** Internal adapter. Parsed inventory and goal come from readBrief. Each
 * supplied choice must be complete and point strictly backwards. */
export function arrangeBrief({ inventory, plan }, choices) {
  if (!Array.isArray(choices) || choices.length !== inventory.length) refuse('Supply one placement per group.');
  const hints = [];
  for (const [i, hint] of choices.entries()) {
    if (!hint || !proportions.includes(hint.proportion)) refuse('Choose a supported proportion.');
    const { proportion, side, target, bias } = hint;
    if (!i ? (side !== undefined || target !== undefined || bias !== undefined) :
        !Number.isInteger(target) || target < 0 || target >= i ||
        !['above', 'below', 'left', 'right', 'front', 'back'].includes(side) ||
        (bias !== undefined && (!['above', 'below'].includes(side) || !['left', 'right'].includes(bias)))) {
      refuse('Use the origin first. Attach later pieces to earlier groups.');
    }
    hints.push({ proportion, side, target, bias });
  }
  return arrange(inventory, hints, plan.height, plan.parts);
}
