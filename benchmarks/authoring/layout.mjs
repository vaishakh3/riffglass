// Experimental input for the pilot. Only the model chooses how many
// rows, what geometry to use, and which earlier object to attach it to.
// Lower to the public ModelPlan. There is no brief or expected answer here.
const letters = 'abcdefghijklmnopqrstuvwx';
const profiles = {
  box: {
    tiny: [1, 1, 1], small: [2, 2, 2], medium: [5, 5, 5], large: [10, 10, 10],
    wide: [12, 4, 3], broad: [10, 3, 7], flat: [12, 1, 5], tall: [2, 12, 2],
    thin: [1, 8, 1], narrow: [2, 6, 3], deep: [3, 4, 10],
  },
  cylinder: {
    tiny: [1, 1], small: [1, 2], medium: [3, 6], large: [5, 10],
    wide: [6, 4], broad: [5, 7], flat: [6, 1], tall: [2, 12], thin: [1, 10], narrow: [2, 4],
  },
  sphere: { tiny: [1], small: [2], medium: [3], large: [5] },
};
const sides = ['above', 'below', 'left', 'right', 'front', 'back', 'above-left', 'above-right', 'below-left', 'below-right'];
export const layoutModes = ['dimensions', 'proportions'];

function words(mode) {
  if (!layoutModes.includes(mode)) throw Error('Unknown layout mode.');
  return mode === 'proportions';
}

export function layoutPlan(input, mode) {
  const named = words(mode);
  if (!Array.isArray(input) || input.length !== 3) throw Error('Use [height, count, parts].');
  const [height, count, rows] = input;
  if (!Number.isInteger(count) || count < 1 || count > 24 || !Array.isArray(rows) || rows.length !== count) {
    throw Error('Supply the stated number of rows, from 1 to 24.');
  }
  const parts = [];
  for (const [i, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== 6 || row[0] !== letters[i]) throw Error('Use six fields and consecutive IDs starting with a.');
    const [id, amount, shape, size, color, relation] = row;
    if (!['one', 'pair'].includes(amount) || typeof shape !== 'string' || !Object.hasOwn(profiles, shape)) {
      throw Error('Use one or pair and box, cylinder or sphere.');
    }
    const table = profiles[shape];
    const dims = named ? typeof size === 'string' && Object.hasOwn(table, size) && table[size] : size;
    if (!Array.isArray(dims) || dims.length !== table.small.length || dims.some(x => !Number.isInteger(x) || x < 1 || x > 24)) {
      throw Error(named ? 'Choose a listed proportion.' : 'Use 1–24 units per dimension.');
    }
    const width = dims[0] * (shape === 'box' ? 1 : 2);
    const part = { id, shape, size: dims, color };
    if (amount === 'pair') part.row = { count: 2, gap: 2 * width };
    if (i === 0 && relation === 'origin') part.at = [0, 0, 0];
    else {
      if (typeof relation !== 'string') throw Error('Supply a placement.');
      const [direction, anchor, ...extra] = relation.split(' ');
      if (extra.length || !sides.includes(direction) || !parts.some(p => p.id === anchor)) {
        throw Error('Start at origin. Attach each later part to an earlier ID.');
      }
      const [side, bias] = direction.split('-');
      part.place = { part: anchor, side };
      // Offset by 30% of this solid's width. It still covers the centerline.
      if (bias) part.place.offset = [(bias === 'right' ? 3 : -3) * width / 10, 0, 0];
    }
    parts.push(part);
  }
  return { height, parts };
}

export function layoutPrompt(mode) {
  const size = words(mode)
    ? 'Choose a size word for each part. Sizes before fitting, in shared units (box width/height/depth, cylinder radius/height, sphere radius) ' +
      Object.entries(profiles).map(([shape, sizes]) => shape + ' ' + Object.entries(sizes)
        .map(([key, values]) => key + '=' + values.join('/')).join(' ')).join('. ')
    : 'Choose a size array in shared units. Each number is a whole number from 1 to 24. Box [width,height,depth], cylinder [radius,height], sphere [radius]. Larger numbers give larger dimensions.';
  return `Return just JSON [overall height in metres, number of rows, [rows]]. Choose a height in the requested range. Count the requested parts before writing. Include each exactly once. One row for each distinct part or pair. No extra decoration.
A row is [id, quantity, shape, size, color, placement]. Letters a,b,c,... are assigned in order. Use "one" for a single part or "pair" for two identical copies side by side along X, separated by two widths of empty space. The pair is one row. Choose box, cylinder or sphere and the exact #RRGGBB.
${size}
First part at "origin". Attach every later part by giving the direction and earlier letter in one string, e.g. "front a". Directions ${sides.join(', ')}. Above goes up. Right means positive X. A compound direction touches above or below with a sideways shift. Each direction places the new part or pair as a unit.
The host scales everything together to your chosen height and creates named editable parts, controls, fixed lighting, camera, a full turn and both exports.`;
}

const quote = value => JSON.stringify(JSON.stringify(value));
const options = values => '(' + values.map(quote).join(' | ') + ')';

// Unique count prefixes select the number of rows before any row tokens.
// All counts and choices are available for every brief in both arms.
export function layoutGrammar(mode) {
  const named = words(mode);
  const rules = [
    'root ::= "[" height "," (' + [...letters].map((_, i) =>
      JSON.stringify((i + 1) + ',[') + ' ' + [...letters.slice(0, i + 1)].map(c => 'row' + c).join(' "," ')).join(' | ') + ') "]]"',
    'height ::= ("0" | [1-9] [0-9]?) ("." [0-9]{1,3})?',
    'color ::= ' + JSON.stringify('"#') + ' [0-9a-fA-F]{6} ' + JSON.stringify('"'),
    'quantity ::= ' + options(['one', 'pair']),
    'direction ::= (' + sides.map(way => JSON.stringify('"' + way + ' ')).join(' | ') + ')',
  ];
  if (!named) rules.push('unit ::= [1-9] | "1" [0-9] | "2" [0-4]');
  const form = Object.entries(profiles).map(([shape, table]) => {
    const dimensions = named ? options(Object.keys(table)) :
      '"[" ' + table.small.map(() => 'unit').join(' "," ') + ' "]"';
    return quote(shape) + ' "," ' + dimensions;
  });
  rules.push('form ::= ' + form.join(' | '));
  for (const [i, id] of [...letters].entries()) {
    const placement = i ? 'direction [' + letters.slice(0, i) + '] ' + JSON.stringify('"') : quote('origin');
    rules.push(`row${id} ::= "[" ${quote(id)} "," quantity "," form "," color "," ${placement} "]"`);
  }
  return rules.join('\n');
}
