// A static decoding aid for the public layout trial subset. The original
// schema, layoutModel and physical checks remain mandatory on every reply.
import { grammar as json, ratios, seed, system } from './layout-trials/cards.mjs';

const words = Object.keys(ratios);
const literals = names => names.map(name => JSON.stringify(JSON.stringify(name))).join(' | ');

// At most 24 groups, with exactly one root at any index. Before the root
// we still need one. After it, only attached groups can follow. Keeping the
// shared prefix outside the choice avoids guessing root vs child at each ID.
const lists = ['need1 ::= part base'];
for (let n = 1; n < 24; n++) {
  lists.push('rest' + n + ' ::= (comma part attached' + (n === 1 ? '' : ' rest' + (n - 1)) + ')?',
    'need' + (n + 1) + ' ::= part (base rest' + n + ' | attached comma need' + n + ')');
}

// Fixed key order, ordinary decimal metres and lower-case hex. No input
// text, expected IDs, dimensions or example values enter this grammar.
export const layoutGrammar = String.raw`root ::= "{" ws ("\"decline\"" colon "true" | "\"height\"" colon height comma "\"parts\"" colon "[" ws need24 ws "]") ws "}"
part ::= "{" ws "\"id\"" colon id comma "\"shape\"" colon shape comma "\"color\"" colon color comma "\"proportion\"" colon proportion
base ::= single? ws "}"
attached ::= comma "\"on\"" colon id comma "\"side\"" colon face ws "}"
face ::= ("\"left\"" | "\"right\"") (single | row "\"" [yz] "\"")? | ("\"above\"" | "\"below\"") (single | row "\"" [xz] "\"")? | ("\"front\"" | "\"back\"") (single | row "\"" [xy] "\"")?
single ::= comma "\"count\"" colon "1"
row ::= comma "\"count\"" colon ([2-9] | "1" [0-9] | "2" [0-4]) comma "\"axis\"" colon
id ::= "\"" [a-z] [a-z0-9_]{0,39} "\""
shape ::= "\"box\"" | "\"cylinder\"" | "\"cone\"" | "\"sphere\"" | "\"torus\""
color ::= "\"#" [0-9a-f]{6} "\""
proportion ::= ${literals(words)}
height ::= "100" ("." "0"{1,6})? | [1-9] [0-9]? ("." [0-9]{1,6})? | "0." ([1-9] [0-9]{0,5} | "0" [1-9] [0-9]{0,4} | "00" [1-9] [0-9]{0,3})
colon ::= ws ":" ws
comma ::= ws "," ws
ws ::= [ \t\r\n]*
${lists.join('\n')}`;

export const example = {
  height: 1,
  parts: [
    { id: 'ledge', shape: 'box', color: '#284b61', proportion: 'flat' },
    { id: 'beads', shape: 'sphere', color: '#fc965e', proportion: 'small', on: 'ledge', side: 'above', count: 2, axis: 'x' },
  ],
};
export const card = [
  'Use layoutModel. Give height in metres (0.001 to 100) and parts in any order. Follow the field order shown.',
  'Copy each id, shape, lowercase #rrggbb color and proportion. Use unique IDs.',
  'Shapes are box, cylinder, cone, sphere, torus. Proportions are ' + words.join(', ') + '.',
  'One single root omits on and side. Attach each other group to a single support by ID using on and side.',
  'Sides are left/right (x), below/above (y), back/front (z). No cycles.',
  'Only rows add count and axis (x, y or z). Use a box support and an axis along its face. At most 24 pieces including copies.',
  'Example only\n' + JSON.stringify(example),
].join('\n');

export function input(arm, brief) {
  if (arm !== 'json' && arm !== 'fields') throw new RangeError('Unknown layout grammar');
  return { seed, system, grammar: arm === 'fields' ? layoutGrammar : json, prompt: card + '\n\nRequest\n' + brief };
}

// Input is an independently validated request array. Alternate order inside
// each class. Score both replies against the same layout entry in the book.
export function schedule(requests) {
  const next = { supported: 0, refusal: 0 };
  return requests.flatMap(({ id, brief, expected }) => {
    const kind = expected === null ? 'refusal' : 'supported';
    const order = next[kind]++ % 2 ? ['fields', 'json'] : ['json', 'fields'];
    return order.map(arm => ({ id, kind, arm, input: input(arm, brief) }));
  });
}

if (import.meta.main) process.stdout.write(layoutGrammar);
