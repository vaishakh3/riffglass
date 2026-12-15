// One fixed rule sheet, one API card per arm. Nothing is generated from
// a case except the final brief. No list of valid keys, IDs or answers in GBNF.
export const seed = 17;
export const system = [
  'Return exactly one compact JSON object for the requested Riffglass API.',
  'Use only the fields described. Do not write code, explanations, or a wrapper.',
  'If the assembly is impossible under these rules return exactly {"decline":true}.',
  'Do not alter the request to make it possible.',
].join(' ');

// Independent transcription of the public ratio convention, in XYZ order.
export const ratios = {
  tiny: [1, 1, 1], small: [2, 2, 2], medium: [6, 4, 4], large: [10, 10, 10],
  narrow: [2, 5, 3], thin: [1, 7, 1], short: [4, 2, 4], deep: [3, 4, 10],
  broad: [10, 5, 8], flat: [12, 1, 5], tall: [2, 12, 2], wide: [12, 3, 5],
};

export const rules = [
  'Return {"height":number,"parts":[...]} with overall height in metres. Each group is one part object with string fields id, shape and color. Copy every ID and #rrggbb exactly.',
  'Max 24 pieces including copies. One single root at the origin. Every other group touches one named single support, centered on its face. No cycles. Use side left (-X), right (+X), below (-Y), above (+Y), back (-Z) or front (+Z).',
  'Proportions before fitting to height, as [W,H,D] ratios: ' + JSON.stringify(ratios),
  'Sizes: box [W,H,D], cylinder or cone [W/2,H], sphere [W/2], torus [0.4W,0.1W]. Round final sizes and gaps to six decimal places at most.',
  'A row of n copies lies on one box face along axis x, y or z within that face. Span S = 0.88 times support length on that axis. Copy length L = min(natural length, S/(1.5n-0.5)). Gap = (S-nL)/(n-1).',
  'Shrink only the dimension controlling that length. For a box use its axis dimension. For round shapes use diameter W except on Y, where cylinder/cone use H, sphere W and torus 0.2W. Keep all rows centered.',
].join('\n');

export const cards = {
  compose: [
    'composeModel requires a numeric size array per part using the formulas above. List supports before children.',
    'The root has "at":[0,0,0]. Other parts have "place":{"part":"support_id","side":"face"}.',
    'Only for multiple copies add "row":{"count":n,"axis":"axis","gap":gap} on the part itself.',
  ].join(' '),
  layout: [
    'layoutModel requires a string proportion per part using a ratio name above. The API calculates sizes and gaps. Parts may be in any order.',
    'The root has no placement fields. Other parts have "on":"support_id","side":"face".',
    'Only for multiple copies add "count":n,"axis":"axis" on the part itself.',
  ].join(' '),
};

export function input(arm, brief) {
  return { system, grammar, seed, prompt: [rules, cards[arm], 'Request\n' + brief].join('\n\n') };
}

// At most four levels of containers, sufficient for either API. Strings
// need only the alphabet for IDs, keys, shapes, proportions and colors.
export const grammar = [
  'root ::= "{" ws (pair ("," ws pair)*)? "}"',
  'pair ::= str ws ":" ws value ws',
  'value ::= scalar | "{" ws (field ("," ws field)*)? "}" | "[" ws (item ws ("," ws item ws)*)? "]"',
  'field ::= str ws ":" ws item ws',
  'item ::= scalar | "{" ws (member ("," ws member)*)? "}" | "[" ws (inner ws ("," ws inner ws)*)? "]"',
  'member ::= str ws ":" ws inner ws',
  'inner ::= scalar | "{" ws (leaf ("," ws leaf)*)? "}" | "[" ws (scalar ws ("," ws scalar ws)*)? "]"',
  'leaf ::= str ws ":" ws scalar ws',
  'scalar ::= str | number | "true" | "false" | "null"',
  'str ::= "\\"" [a-zA-Z0-9_#-]* "\\""',
  'number ::= "-"? ("0" | [1-9] [0-9]*) ("." [0-9]+)? ([eE] [+-]? [0-9]+)?',
  'ws ::= [ \\t\\n\\r]*',
].join('\n');
