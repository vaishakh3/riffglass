// A study of fixed inventories. This module is also used, unmodified, on
// unseen briefs. The host only receives the public brief and task contract.
import { readBrief, arrangeBrief, proportions } from '../../src/brief.mjs';
import { layoutGrammar, layoutPlan, layoutPrompt } from './layout.mjs';

const alphabet = 'abcdefghijklmnopqrstuvwx';
const directions = ['above', 'below', 'left', 'right', 'front', 'back', 'above-left', 'above-right', 'below-left', 'below-right'];
const quoted = value => JSON.stringify(JSON.stringify(value));
const alternatives = values => '(' + values.map(quoted).join(' | ') + ')';
const mode = ctx => ctx.mode === 'review';
const system = 'You design simple physical props. Return just valid JSON, on one line. Check the requested sizes, directions and colors.';

function firstPass(ctx) {
  try { return readBrief(ctx.brief); }
  catch (error) {
    if (error.code !== 'RG448') throw error;
    return { reason: error.message };
  }
}

function parts(plan) {
  return plan.parts.map(({ id, color, shape, row }, i) =>
    [alphabet[i], id, row?.count ?? 1, shape, color]);
}

function suggested(hints) {
  return hints.map(({ proportion, side, target, bias }, i) =>
    [proportion, i ? side + (bias ? '-' + bias : '') + ' ' + alphabet[target] : 'origin']);
}

function prompt(ctx) {
  const { brief, previous, parent, parentBrief, contract } = ctx;
  const lines = [contract, 'Request: ' + brief];
  if (parent) {
    lines.push('Original request: ' + parentBrief, 'Approved groups [key,name,count,shape,color]: ' +
      JSON.stringify(parts(parent.plan)), 'Return [key,"#RRGGBB"] to change one color only. ' +
      'Choose the group letter and the new hex color. The host preserves all other properties.');
  } else {
    const { draft, hints } = firstPass(ctx);
    if (!draft) lines.push(layoutPrompt('proportions'));
    else {
      lines.push('Fixed groups [key,name,count,shape,color]: ' + JSON.stringify(parts(draft.plan)),
        'The host fits everything to ' + draft.plan.height + ' m high, repeats groups in rows on X and builds the full turntable and exports.',
        'Give a JSON array with one [size,placement] pair for each group in order. Size choices in shared width/height/depth units: ' +
        'tiny 1/1/1, small 2/2/2, medium 6/4/4, large 10/10/10, narrow 2/5/3, thin 1/7/1, short 4/2/4, deep 3/4/10, ' +
        'broad 10/5/8, flat 12/1/5, tall 2/12/2, wide 12/3/5. Round shapes use width as diameter. ' +
        'Rows above or below are inset to fit the anchor.',
        'Use "origin" for the first placement. For each later one, write the direction then the earlier group letter as one string, e.g. "front a". ' +
        'Directions: ' + directions.join(', ') + '. Above is positive Y. Right is positive X. A compound direction shifts sideways by 30% of one width.');
      if (mode(ctx)) lines.push('Here is a proposed layout: ' + JSON.stringify(suggested(hints)),
        'Return [] to accept it unchanged if it fits the request. Otherwise return the full corrected array.');
    }
  }
  if (previous) {
    lines.push('Previous answer: ' + previous.text, 'Checker feedback: ' + JSON.stringify(previous.check.errors),
      'Correct your answer. Use the same JSON format.');
  }
  return lines.join('\n');
}

function grammar(ctx) {
  if (ctx.parent) {
    const keys = parts(ctx.parent.plan).map(row => row[0]);
    return 'root ::= "[" ' + alternatives(keys) + ' "," ' + JSON.stringify('"#') +
      ' [0-9a-fA-F]{6} ' + JSON.stringify('"]');
  }
  const { draft } = firstPass(ctx);
  if (!draft) return layoutGrammar('proportions');
  const rows = draft.inventory.map((_, i) => {
    const location = i ? 'direction [' + alphabet.slice(0, i) + '] ' + JSON.stringify('"') : quoted('origin');
    return '"[" size "," ' + location + ' "]"';
  });
  return [
    'root ::= "[" ' + rows.join(' "," ') + ' "]"' + (mode(ctx) ? ' | "[]"' : ''),
    'size ::= ' + alternatives(proportions),
    'direction ::= ' + directions.map(way => JSON.stringify('"' + way + ' ')).join(' | '),
  ].join('\n');
}

function edit(parent, input) {
  const plan = structuredClone(parent.plan);
  if (!Array.isArray(input) || input.length !== 2 || typeof input[0] !== 'string' || input[0].length !== 1 ||
      typeof input[1] !== 'string' || !/^#[a-f0-9]{6}$/i.test(input[1])) throw Error('Use [letter,"#RRGGBB"].');
  const index = alphabet.indexOf(input[0]);
  if (!plan.parts[index]) throw Error('Choose an existing group letter.');
  plan.parts[index].color = input[1].toLowerCase();
  return { plan, metadata: { operation: 'color', group: index } };
}

function lower(ctx) {
  const input = JSON.parse(ctx.text);
  if (ctx.parent) return edit(ctx.parent, input);
  const { draft, hints, reason } = firstPass(ctx);
  if (!draft) return { plan: layoutPlan(input, 'proportions'), metadata: { operation: 'fallback', reason } };
  if (!Array.isArray(input)) throw Error('Use a JSON array of pairs.');
  const accept = mode(ctx) && !input.length;
  if (accept) return { plan: draft.plan, metadata: { operation: 'accepted', identical: true } };
  if (input.length !== draft.inventory.length) throw Error('Use exactly one pair per group.');
  const choices = input.map((pair, i) => {
    if (!Array.isArray(pair) || pair.length !== 2) throw Error('Each pair needs size and placement.');
    const [proportion, placement] = pair;
    if (i === 0 && placement === 'origin') return { proportion };
    const [direction, key, ...extra] = typeof placement === 'string' ? placement.split(' ') : [];
    if (!directions.includes(direction) || key?.length !== 1 || extra.length) throw Error('Specify a direction and one earlier letter.');
    const [side, bias] = direction.split('-');
    return { proportion, target: alphabet.indexOf(key), side, bias };
  });
  const plan = arrangeBrief(draft, choices);
  return { plan, metadata: { operation: 'layout', identical: JSON.stringify(plan) === JSON.stringify(draft.plan),
    changed: input.filter((row, i) => JSON.stringify(row) !== JSON.stringify(suggested(hints)[i])).length } };
}

// The no-inference reference only changes a swatch when it can bind an
// explicit current color or an unambiguous group name in the edit request.
function reference(ctx) {
  if (!ctx.parent) {
    const { draft, reason } = firstPass(ctx);
    return draft ? { plan: draft.plan, metadata: { operation: 'draft' } } : { plan: null, metadata: { reason } };
  }
  const words = ctx.brief.toLowerCase().match(/#[a-z0-9]+|[a-z]+/g) ?? [];
  const colors = words.filter(w => /^#[0-9a-f]{6}$/.test(w));
  const groups = parts(ctx.parent.plan);
  const current = groups.filter(row => colors.includes(row[4]));
  const added = colors.filter(c => !groups.some(row => row[4] === c));
  const named = groups.filter(row => row[1].split('_').some(w => words.includes(w) && w !== row[3]));
  const matching = groups.filter(row => words.includes(row[3]) || words.includes(row[3] + 's'));
  const candidates = current.length ? current : named.length ? named : matching;
  if (added.length !== 1 || candidates.length !== 1) {
    return { plan: null, metadata: { reason: 'No unique literal color change.' } };
  }
  return edit(ctx.parent, [candidates[0][0], added[0]]);
}

export const grounded = {
  id: 'riffglass-fixed-inventory/1',
  files: ['benchmarks/authoring/grounded.mjs', 'benchmarks/authoring/layout.mjs',
    'src/brief.mjs', 'src/model-plan.mjs'],
  metadata: { control: 'fixed inventory', treatment: 'same inventory plus suggested layout and acceptance shortcut',
    fallback: 'proportions', edit: 'single swatch', reference: 'literal draft and unambiguous color changes' },
  prompt, reference,
  modes: ['inventory', 'review'].map(id => ({ id, system, grammar, lower })),
};
