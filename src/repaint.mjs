// Resolve one color control in an existing plan. No source search/replace,
// fuzzy matching, I/O or scene reconstruction. A row has one shared control.
import { composeModel } from './model-plan.mjs';
import { tokenize, quantity, refuse, shapeOf } from './brief.mjs';

const verbs = ['paint', 'repaint', 'color', 'colour', 'change', 'recolor', 'recolour', 'set', 'turn', 'make', 'replace'];
const keep = ['keep', 'preserve', 'leave', 'retain'];
const faces = { top: 'above', above: 'above', bottom: 'below', below: 'below', rear: 'back', back: 'back',
  front: 'front', left: 'left', right: 'right' };
const axes = { '+x': 'right', '-x': 'left', '+y': 'above', '-y': 'below', '+z': 'front', '-z': 'back' };
const colors = ('red green blue white black yellow orange purple pink brown gray grey violet teal gold golden silver cyan ' +
  'magenta ivory coral burgundy beige peach navy turquoise lavender amber mint indigo maroon lime jade crimson ochre ' +
  'olive plum rose bronze copper lilac scarlet raspberry cobalt rust aqua charcoal cream light pale dark bright deep ' +
  'warm cool ice sky ocean forest wine sea pastel soft vivid').split(' ');
const generic = ['the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'from', 'into', 'as', 'only', 'all', 'just',
  'both', 'please', 'color', 'colour', 'part', 'parts', 'group', 'row', 'copies', 'pieces', 'piece', 'side', 'face',
  'with', 'unchanged', 'intact', 'still', 'same', 'named', 'id', 'new'];
const unsupported = ['and', 'then', 'plus', 'but', 'also', 'except', 'other', 'everything', 'every',
  'move', 'shift', 'turn', 'tilt', 'raise', 'grow', 'shrink', 'resize', 'rotate', 'scale', 'add', 'delete', 'offset',
  'first', 'second', 'third', 'last', 'middle', 'single', 'each', 'lighter', 'darker', 'next'];
const swatch = t => t.word.startsWith('#');
const countOf = p => p.row?.count ?? p.radial?.count ?? 1;
const plural = (s, word) => s === word + 's' || (/[sxz]$|ch$|sh$/.test(word) && s === word + 'es');
function matchesName(p, word) {
  if (p.id === word) return true;
  return p.id.split('_').some(s => !shapeOf(s) && !Object.hasOwn(faces, s) &&
    (s === word || plural(s, word) || plural(word, s)));
}

function select(plan, tokens, old, keeping = false) {
  tokens = tokens.filter(t => !['"', "'", '“', '”'].includes(t.word));
  let matches = plan.parts;
  const words = tokens.map(t => t.word);
  let bound = false, count, face, exactId;
  const whole = words.includes('all') || words.includes('both') || words.includes('pair');
  for (const [i, token] of tokens.entries()) {
    const w = token.word;
    // A literal ID takes precedence only with the explicit "id" marker.
    // "sphere" and "front" always retain their geometric meanings otherwise.
    if (['id', 'named'].includes(words[i - 1])) {
      if (!plan.parts.some(p => p.id === w)) refuse('Use an existing plan ID exactly.', token);
      matches = matches.filter(p => p.id === w);
      exactId = w;
      bound = true;
      continue;
    }
    if (w === 'id' || w === 'named') {
      if (exactId || bound || !words[i + 1]) refuse('Use one explicit plan ID.', token);
      continue;
    }
    if (swatch(token)) continue;
    if (w === 'row') {
      if (bound || face || words.slice(0, i).includes('in')) refuse('Name the whole row before the part description.', token);
      matches = matches.filter(p => p.row);
      continue;
    }
    if (['+', '-'].includes(w) && ['x', 'y', 'z'].includes(words[i + 1])) continue;
    const axis = ['+', '-'].includes(words[i - 1]) ? axes[words[i - 1] + w] : undefined;
    if (axis || Object.hasOwn(faces, w)) {
      if ((!axis && bound) || words.slice(i + 1).includes('of')) {
        refuse('Give a face before the group name, without another anchor.', token);
      }
      const side = axis ?? faces[w];
      if (face && face !== side) refuse('Choose one attachment direction.', token);
      face = side;
      continue;
    }
    if (unsupported.includes(w) || (!keeping && ['unchanged', 'intact', 'same', 'still'].includes(w))) {
      refuse('Request a single color edit.', token);
    }
    if (quantity(w) !== undefined || w === 'both') {
      if (count || bound || !/^[a-z]+$|^[1-9]\d?$/.test(w)) refuse('Give a count before the group name.', token);
      count = w === 'both' ? 2 : quantity(w);
      if (!(count >= 1 && count <= 24)) refuse('Use a group of 1 to 24 pieces.', token);
      continue;
    }
    if (shapeOf(w)) {
      matches = matches.filter(p => p.shape === shapeOf(w));
      bound = true;
    } else if (!generic.includes(w) && plan.parts.some(p => matchesName(p, w))) {
      matches = matches.filter(p => matchesName(p, w));
      bound = true;
    } else if (!generic.includes(w) && !['(', ')', ':', '"', "'", '“', '”', '='].includes(w)) {
      refuse('Use an existing group name, primitive, face or current swatch.', token);
    }
  }
  if (face) matches = matches.filter(p => p.place?.side === face);
  if (count) matches = matches.filter(p => countOf(p) === count);
  if (whole && matches.length !== 1) refuse('Specify a single whole group before giving a swatch.', tokens[0]);
  if (old) matches = matches.filter(p => p.color?.toLowerCase() === old);
  if (!old && !face && !bound && !(whole && count > 1)) {
    refuse('Use a group ID, primitive, face, repeated count or existing swatch.', tokens[0]);
  }
  if (matches.length !== 1 || !Object.hasOwn(matches[0], 'shape')) {
    refuse('Identify exactly one primitive group. Use its plan ID to disambiguate.', tokens[0]);
  }
  const match = matches[0];
  if (countOf(match) > 1 && !whole && !exactId && !words.includes('row')) {
    refuse('A repeated group shares one color. Use its exact ID or request every copy.', tokens[0]);
  }
  return match;
}

// "Paint the cone sky blue (#...)" and "keep the handle coral (#...)"
// use the literal swatch. Adjectives beside it never select another group.
function selector(plan, tokens, literal) {
  let end = tokens.indexOf(literal);
  if (tokens[end - 1]?.word === '(') end--;
  const dest = tokens.slice(0, end).findLastIndex(t => ['to', 'into', 'with'].includes(t.word));
  while (end > 1 && colors.includes(tokens[end - 1].word) &&
      !['id', 'the', 'only', 'a', 'an', 'named'].includes(tokens[end - 2].word)) {
    const word = tokens[end - 1].word;
    if (dest < 0 && (word === 'light' || plan.parts.some(p => matchesName(p, word)))) break;
    end--;
  }
  return tokens.slice(0, end);
}

function clauses(tokens) {
  const sentences = [];
  let clause = [];
  for (const [i, token] of tokens.entries()) {
    const w = token.word;
    if (['.', ';', '!', '?'].includes(w) || (['and', ',', 'while'].includes(w) && keep.includes(tokens[i + 1]?.word))) {
      if (clause.length) sentences.push(clause);
      clause = [];
    } else clause.push(token);
  }
  if (clause.length) sentences.push(clause);
  return sentences;
}

// Only check preservation claims with a clear subject. Keeping a swatch
// is an assertion about an existing group, never another proposed edit.
function checkConstraint(plan, target, [verb, ...rule]) {
  if (!keep.includes(verb.word)) refuse('Only one change is supported.', verb);
  const literals = rule.filter(swatch);
  if (literals.length > 1) refuse('Use one existing color per preservation rule.', literals[1]);
  if (literals.length) {
    if (rule.slice(rule.indexOf(literals[0]) + 1).some(t => ![')', 'unchanged', 'intact'].includes(t.word))) {
      refuse('End the preservation rule with the existing swatch.', verb);
    }
    const expected = select(plan, selector(plan, rule, literals[0]), literals[0].word, true);
    if (expected === target) refuse('Cannot change and keep the same group.', verb);
    return;
  }
  const allowed = ['all', 'other', 'the', 'else', 'everything', 'unchanged', 'intact', 'as', 'is', 'same', 'and', ',',
    'rest', 'of', 'original', 'geometry', 'parts', 'shapes', 'positions', 'sizes', 'colors', 'colours', 'materials',
    'surface', 'finishes', 'lighting', 'camera', 'backdrop', 'background', 'motion', 'animation', 'framing', 'settings'];
  const subjects = ['rest', 'everything', 'geometry', 'parts', 'shapes', 'positions', 'sizes', 'colors', 'colours', 'materials',
    'finishes', 'lighting', 'camera', 'backdrop', 'background', 'motion', 'animation', 'framing', 'settings'];
  const words = rule.map(t => t.word);
  if (words.includes(target.id)) refuse('Cannot change and keep the same group.', verb);
  // "The rest of the model unchanged" refers to the whole assembly.
  // Reject a part name or an additional operation in the noun slot.
  if (words.length === 6 && words.slice(0, 4).join(' ') === 'the rest of the' &&
      ['unchanged', 'intact'].includes(words[5]) && /^[a-z]+$/.test(words[4]) &&
      !plan.parts.some(p => matchesName(p, words[4])) && !shapeOf(words[4]) &&
      !unsupported.includes(words[4]) && !verbs.includes(words[4])) return;
  const otherColors = words.some((w, i) => ['colors', 'colours'].includes(w) && words[i - 1] === 'other');
  if (!words.some(w => subjects.includes(w)) || words.some((w, i) => !allowed.includes(w) ||
      (w === 'everything' && words[i + 1] !== 'else') ||
      (['colors', 'colours', 'parts', 'materials'].includes(w) && words[i - 1] !== 'other') ||
      (w === 'finishes' && !otherColors && !['surface', 'other'].includes(words[i - 1])))) {
    refuse('Specify what must stay unchanged.', verb);
  }
}

/** A bounded, offline edit. Return the complete plan plus a human-reviewable
 * one-control diff, and never mutate or alias the caller's nested data. */
export function repaintModel(plan, request) {
  composeModel(plan);
  const tokens = tokenize(request);
  const excluded = tokens.find(t => ['without', 'no', 'avoid', 'or'].includes(t.word));
  if (excluded) refuse('Give a single affirmative color edit.', excluded);
  const [change, ...constraints] = clauses(tokens);
  if (change?.[0]?.word === 'please') change.shift();
  if (!verbs.includes(change?.[0]?.word)) refuse('Start with a paint or color change request.', change?.[0]);
  const action = change.shift();
  const swatches = change.filter(swatch);
  if (swatches.length < 1 || swatches.length > 2) refuse('Give one new #RRGGBB, optionally after an old one.', action);
  if (swatches.length === 2) {
    const middle = change.slice(change.indexOf(swatches[0]) + 1, change.indexOf(swatches[1]));
    if (!middle.some(t => ['to', 'into', 'with'].includes(t.word))) refuse('Separate old and new swatches with “to”.', swatches[1]);
  }
  const last = swatches.at(-1);
  if (change.some(t => t.word === 'from') && swatches.length !== 2) refuse('Give the old color and its replacement.', last);
  if (change.slice(change.indexOf(last) + 1).some(t => ![')', '"', "'", '”'].includes(t.word))) {
    refuse('End the request with the new swatch.', last);
  }
  const after = last.word;
  const target = select(plan, selector(plan, change, last), swatches.length === 2 ? swatches[0].word : undefined);
  const { id, color: before } = target;
  if (after === before.toLowerCase()) refuse('The selected group already has this color.', swatches.at(-1));
  for (const rule of constraints) checkConstraint(plan, target, rule);
  const copy = structuredClone(plan);
  copy.parts[plan.parts.indexOf(target)].color = after;
  composeModel(copy);
  return { plan: copy, id, before, after };
}
