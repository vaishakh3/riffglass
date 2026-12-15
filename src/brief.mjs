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
  'off top bottom middle around next toward towards rising rises resting sits stands touches against ' +
  'is are be directly underneath atop beneath placed aligns identical end size height greater side ' +
  'centered centred spanning facing put place stack include build arrange give add make use create ' +
  'design set paint painted using colored coloured vertically horizontally aligned higher lower ' +
  'offset shift shifted biased it them their its named called across rests tilted leaning ' +
  'pair double copies unit group piece parts object overall finish perfect solid matching steel ceramic glossy metallic matte wooden metal smooth').split(' '));
const connectors = new Set('and with then plus put place add make use create stack build arrange include give set attach mount'.split(' '));
const isColor = token => /^#[a-f0-9]{6}$/.test(token);
const isNumber = token => /^\d+(?:\.\d+)?$/.test(token);
const punctuation = token => /^[.,;:!?]$/.test(token);
const key = token => /^[a-z]{2,28}$/.test(token) && !shapes.has(token) && !stop.has(token) &&
  !aliases.has(token) && !amounts.includes(token) && !Object.hasOwn(units, token);
const rounded = x => Number(x.toFixed(6));

function refuse(message, token) {
  const context = { kind: 'model-brief' };
  if (token) Object.assign(context, { start: String(token.start), end: String(token.end) });
  throw new Diagnostic('RG448', message, undefined, ['Use an explicit JSON model plan for other designs.'], context);
}

function tokenize(brief) {
  if (typeof brief !== 'string' || brief.length > 8192 || Buffer.byteLength(brief) > 8192 || !brief.trim() || !brief.isWellFormed() || brief.includes('\0')) {
    refuse('Provide a nonempty part description of at most 8192 UTF-8 bytes.');
  }
  const tokens = [];
  for (const item of brief.matchAll(/#[\w-]*|[a-z]+(?:'[a-z]+)?|\d+(?:\.\d+)?|\S/gi)) {
    const token = { word: item[0].toLowerCase(), start: item.index, end: item.index + item[0].length };
    if (token.word.startsWith('#') && !isColor(token.word)) refuse('Use a complete #RRGGBB swatch.', token);
    if (['not', 'no', 'without', 'either', 'except', 'or', 'instead', 'avoid', 'remove', 'never', "don't", 'omit', 'exclude', 'excluding'].includes(token.word)) {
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

function heightRange(tokens) {
  const words = tokens.map(t => t.word);
  let range;
  for (const [i, word] of words.entries()) {
    if (word !== 'height') continue;
    let j = i + 1;
    if (['is', 'of', ':', '='].includes(words[j])) j++;
    const between = ['between', 'from'].includes(words[j]);
    if (between) j++;
    if (!isNumber(words[j])) {
      if (between || ['-', '+'].includes(words[j]) || (words[j] === '.' && isNumber(words[j + 1]))) {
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
    if (!v || range || (i && ['part', 'each'].includes(words[i - 1]))) {
      refuse('Use a single overall height in m, cm or mm.', tokens[i]);
    }
    range = [low / (u ?? v), high / v];
    if (!range.every(Number.isFinite) || range[0] < 0.001 || range[0] > range[1] || range[1] > 100 ||
        range.some(x => Math.abs(x - rounded(x)) > 1e-10)) {
      refuse('Use an ordered height range within 0.001–100 m at micrometre precision.', tokens[i]);
    }
  }
  return range?.map(rounded);
}

// A phrase begins at an article, conjunction, command or punctuation after
// the previous primitive. Keep the bounds so the caller can audit the binding.
function phrases(tokens) {
  const rows = [], words = tokens.map(t => t.word);
  for (const [pos, word] of words.entries()) {
    if (!shapes.has(word)) continue;
    const previous = rows.at(-1);
    let start = pos;
    const limit = previous ? previous.pos + 1 : 0;
    while (start > limit && pos - start < 14) {
      const before = words[start - 1];
      if (punctuation(before) || connectors.has(before)) break;
      start--;
      if (['a', 'an', 'the'].includes(before)) break;
    }
    if (start > limit && pos - start === 14 && !punctuation(words[start - 1])) {
      refuse('Keep the description of one piece close to its primitive.', tokens[pos]);
    }
    const before = words.slice(start, pos);
    // A definite back reference can identify a named anchor, but cannot
    // silently introduce a new piece. A fresh swatch makes it a new row.
    const followedByColor = words.slice(pos + 1, pos + 5);
    const bound = followedByColor.findIndex(w => punctuation(w) || connectors.has(w) || shapes.has(w));
    if (previous && before[0] === 'the' && words.slice(Math.max(limit, start - 3), start)
      .some(w => Object.hasOwn(directions, w)) && !before.some(isColor) &&
      !followedByColor.slice(0, bound < 0 ? undefined : bound).some(isColor)) {
      const earlier = rows.filter(r => r.shape === shapes.get(word) &&
        before.filter(key).every(w => r.palette.includes(w)));
      if (earlier.length === 1) continue;
      refuse('Name one earlier part for this attachment.', tokens[pos]);
    }
    if (before.includes('rounded') || before.includes('hollow')) {
      refuse('Use a plan or source for modified primitive shapes.', tokens[pos]);
    }
    const counts = before.filter(x => amounts.includes(x) || isNumber(x) || x === 'pair');
    const countAt = counts.length ? start + before.indexOf(counts[0]) : -1;
    const prefix = tokens[countAt - 1];
    if (counts.length > 1 || counts[0]?.includes('.') ||
        (prefix && (['-', '+', '/', '−'].includes(prefix.word) ||
          (prefix.word === '.' && prefix.end === tokens[countAt].start))) ||
        (!counts.length && plurals.has(word)) ||
        before.some(w => ['some', 'several', 'many', 'few', 'dozen', 'multiple', 'triple', 'double', 'half', 'hundred', 'thousand'].includes(w))) {
      refuse('Give one unambiguous count for the repeated pieces.', tokens[pos]);
    }
    const [n] = counts;
    const count = !n ? 1 : n === 'pair' ? 2 : isNumber(n) ? Number(n) : amounts.indexOf(n);
    if (!Number.isInteger(count) || count < 1 || count > 24) refuse('Use a count of 1–24.', tokens[pos]);
    const sizeWords = before.filter(w => aliases.has(w));
    const proportion = aliases.get(sizeWords.find(w => w !== 'thin') ?? sizeWords[0]);
    const labelPos = pos + (['named', 'called'].includes(words[pos + 1]) ? 2 : 1);
    const next = words[labelPos];
    const label = key(next ?? '') && !connectors.has(next) ? next : null;
    const palette = before.filter(key).slice(-2);
    rows.push({ pos, start, end: label ? labelPos : pos, shape: shapes.get(word), count, palette, label, proportion });
    if (rows.length > 24) refuse('Use at most 24 pieces.', tokens[pos]);
  }
  if (!rows.length) refuse('Name at least one primitive and its #RRGGBB swatch.');
  if (rows.reduce((sum, row) => sum + row.count, 0) > 24) refuse('Use at most 24 pieces including repeats.');
  return rows;
}

// A trailing swatch belongs to the preceding noun phrase. A leading
// swatch after a conjunction belongs to the next noun phrase.
function swatches(tokens, rows) {
  const palette = new Map();
  for (const [i, token] of tokens.entries()) {
    if (!isColor(token.word)) continue;
    const next = rows.findIndex(row => row.pos > i);
    const leads = next >= 0 && (i >= rows[next].start || !next);
    const row = next < 0 ? rows.at(-1) : rows[leads ? next : next - 1];
    const between = tokens.slice(Math.min(i, row.pos) + 1, Math.max(i, row.pos));
    if (row.color || between.length > 6 || between.some(t => /[.!?;]/.test(t.word) || connectors.has(t.word))) {
      refuse('Bind one swatch close to each primitive, before it or just after it.', token);
    }
    row.color = token.word;
    row.swatch = i;
    for (const word of row.palette) {
      if (!palette.has(word)) palette.set(word, []);
      palette.get(word).push(row);
    }
  }
  const ids = new Set();
  for (const row of rows) {
    if (!row.color) {
      // Prefer the entire name (e.g. dark blue) to an ambiguous qualifier.
      const choices = row.palette.length ? (palette.get(row.palette.at(-1)) ?? []) : [];
      const matches = choices.filter(r => row.palette.every(w => r.palette.includes(w)));
      if (new Set(matches.map(r => r.color)).size !== 1) {
        refuse('Give this part an unambiguous #RRGGBB swatch.', tokens[row.pos]);
      }
      row.color = matches[0].color;
      row.swatch = matches[0].swatch;
      row.reused = true;
    }
    const name = (row.label ?? [row.palette.at(-1), row.shape].filter(Boolean).join('_')).slice(0, 36);
    let id = name;
    for (let i = 2; ids.has(id); i++) id = name + '_' + i;
    row.id = id;
    ids.add(id);
  }
}

const directions = {
  above: 'above', atop: 'above', over: 'above', on: 'above', rising: 'above', rises: 'above',
  below: 'below', beneath: 'below', under: 'below', underneath: 'below',
  left: 'left', right: 'right', front: 'front', behind: 'back', back: 'back', beside: 'right', side: 'right',
};

// Infer a suggestion only. Callers see the exact parts list and can
// replace each independent choice or use normal ModelPlan operations.
function attachments(rows, tokens) {
  const words = tokens.map(t => t.word);
  const hints = rows.map(() => ({}));
  for (const [i, row] of rows.entries()) {
    if (!i) continue;
    const earlier = rows.slice(0, i);
    const after = words.slice(row.end + 1, rows[i + 1]?.start).filter(w => !isColor(w));
    const nameMatches = word => earlier.filter(r => r.label === word || r.palette.includes(word) || r.shape === word);
    const relative = after.slice(0, 18);
    const first = relative.findIndex(punctuation);
    const local = first < 0 ? relative : relative.slice(0, first);
    const prefix = words.slice(earlier.at(-1).pos + 1, row.start);
    const split = prefix.findLastIndex(w => punctuation(w) || connectors.has(w));
    const leading = split < 0 ? [] : prefix.slice(split + 1);
    let index = -1;
    for (const w of [...local, ...leading]) {
      const matches = nameMatches(w);
      if (matches.length === 1) { index = rows.indexOf(matches[0]); break; }
    }
    const direction = list => list.find(w => Object.hasOwn(directions, w) && !['on', 'side'].includes(w)) ??
      list.find(w => Object.hasOwn(directions, w));
    const cue = direction(local) ?? direction(leading) ?? direction(words.slice(row.start, row.pos));
    const side = cue ? directions[cue] : 'above';
    const target = index < 0 ? i - 1 : index;
    const hint = { target, side };
    if (!cue) hint.assumed = true;
    if (side === 'above' || side === 'below') {
      const offset = relative.findIndex(w => ['offset', 'shift', 'shifted', 'biased', 'toward', 'towards'].includes(w));
      if (offset >= 0) {
        const tail = relative.slice(offset + 1, offset + 7);
        const direction = tail.find(w => w === 'left' || w === 'right');
        if (direction && !tail.some(w => nameMatches(w).length)) hint.bias = direction;
      }
    }
    hints[i] = hint;
  }
  return hints;
}

function dims(shape, [w, h, d]) {
  if (shape === 'box') return [w, h, d];
  if (shape === 'torus') return [w * 0.4, w * 0.1];
  if (shape === 'sphere') return [w / 2];
  return [w / 2, h];
}

function sizeOf(shape, amount, count, target) {
  const size = [...extents[amount]];
  // Center a row under or over its anchor. Reserve space between repeated
  // pieces and inset the first and last centers equally.
  let gap = 0;
  if (count > 1) {
    const span = target ? target * 0.88 : size[0] * (2 * count - 1);
    const width = Math.min(size[0], span / (1.5 * count - 0.5));
    gap = Math.min(100, (span - width * count) / (count - 1));
    size[0] = width;
  }
  return { dims: dims(shape, size), width: size[0], span: count * size[0] + (count - 1) * gap, gap };
}

function arrange(rows, hints, height) {
  const widths = [];
  const parts = [];
  for (const [i, row] of rows.entries()) {
    const { id, shape, color, count } = row;
    const { target, side, bias } = hints[i];
    const targetWidth = side === 'above' || side === 'below' ? widths[target] : undefined;
    const { dims: size, width, span, gap } = sizeOf(shape, hints[i].proportion, count, targetWidth);
    widths.push(span);
    const part = { id, shape, color, size: size.map(rounded) };
    if (count > 1) part.row = { count, gap: rounded(gap) };
    if (i === 0) part.at = [0, 0, 0];
    else {
      part.place = { part: rows[target].id, side };
      if (bias) part.place.offset = [rounded((bias === 'right' ? 0.3 : -0.3) * width), 0, 0];
    }
    parts.push(part);
  }
  // In very small objects (e.g. a 2 mm bead) the default shared units
  // could force fitSize below its minimum scale. Reduce all authored
  // dimensions together, using an upper bound on the Y span.
  const maxHeight = parts.reduce((sum, { shape, size }) => sum +
    (shape === 'torus' ? size[1] * 2 : shape === 'sphere' ? size[0] * 2 : size[1]), 0);
  const scale = Math.min(1, height * 990 / maxHeight);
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
  const tokens = tokenize(brief);
  const rows = phrases(tokens);
  swatches(tokens, rows);
  const height = heightRange(tokens);
  const goal = height ? rounded((height[0] + height[1]) / 2) : 1;
  const hints = attachments(rows, tokens);
  const inventory = rows.map(({ id, start, end, shape, count, color, swatch, reused, proportion }, i) => {
    hints[i].proportion = proportion ?? (count > 1 && hints[i].side === 'below' ? 'narrow' : 'medium');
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
  return arrange(inventory, hints, plan.height);
}
