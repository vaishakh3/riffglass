// Read one complete relationship. Match names only against the placement
// sheet. Preserve the exact keys when returning the typed request. No
// searching inside a longer instruction and no inferred supports or faces.
import { controlKey } from './control-value.mjs';

const relative = new Map([
  ['above', 'above'], ['over', 'above'], ['atop', 'above'], ['on top of', 'above'], ['on the top of', 'above'],
  ['below', 'below'], ['under', 'below'], ['underneath', 'below'], ['beneath', 'below'],
  ['behind', 'back'], ['in back of', 'back'], ['in front of', 'front'],
]);
const faces = new Map([
  ['left', 'left'], ['right', 'right'], ['front', 'front'], ['back', 'back'], ['rear', 'back'],
  ['top', 'above'], ['bottom', 'below'], ['underside', 'below'],
]);
const verb = /^(?:move|put|place|set|position|reposition|attach|reattach|mount|fix|fit|shift|relocate|stick|connect|snap|hang|sit|transfer) /;
const preposition = /^(?:(?:to|on|onto|at|against) )?(?:the )?/;
const article = /^(?:the|my|our|this) /;
const reserved = /(?:^| )(?:and|or|not|without|except|if|unless|before|after|then|both|either|instead|never|don't|but)(?: |$)/;
const suffix = / (?:face|side|surface|end)$/;

function names(key) {
  const literal = controlKey(key);
  const words = controlKey(key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' '));
  return new Set([literal, words].filter(name => /[a-z0-9]/.test(name)));
}

function relation(tail, name) {
  // The support can follow the face or own it.
  const marker = name + "'s ";
  const rest = tail.replace(preposition, '');
  if (rest.startsWith(marker)) return faces.get(rest.slice(marker.length).replace(suffix, ''));
  if (!tail.endsWith(' ' + name)) return;
  const before = tail.slice(0, -name.length - 1).replace(/ the$/, '');
  const direct = before.replace(/^to /, '');
  if (relative.has(direct)) return relative.get(direct);
  // "attach the knob to the panel on the left" is ambiguous about
  // which panel. Only an explicit relationship or face can qualify.
  if (!before.endsWith(' of')) return;
  const face = before.slice(0, -3).replace(preposition, '').replace(suffix, '').replace(/^(left|right)[ -]hand$/, '$1');
  return faces.get(face);
}

export function readPlacement({ parts }, text) {
  const phrase = controlKey(text).replaceAll('’', "'").replace(/[.?!]$/, '')
    .replace(/^(?:can|could|would) you /, '').replace(/^please,? /, '').replace(/,? please$/, '');
  if (reserved.test(phrase)) return;
  const action = phrase.replace(verb, '');
  const subjects = new Set([action, action.replace(article, '')]);
  const labels = parts.flatMap(part => [...names(part.key)].map(name => ({ part, name })));
  const matches = [];
  for (const body of subjects) for (const { part, name } of labels) {
    if (!body.startsWith(name + ' ')) continue;
    let tail = body.slice(name.length + 1);
    if (action === phrase) {
      tail = tail.replace(/^(?:(?:should|must|needs to) (?:go|sit|be placed|be attached|be moved|be)|goes|belongs) /, '');
    }
    for (const label of labels) {
      const side = relation(tail, label.name);
      if (side) matches.push({ child: part.key, support: label.part.key, side });
    }
  }
  if (matches.length !== 1) return;
  const move = matches[0];
  const byKey = new Map(parts.map(part => [part.key, part]));
  const child = byKey.get(move.child);
  if (!child.support || (child.support === move.support && child.side === move.side)) return;
  const seen = new Set([move.child]);
  for (let key = move.support; key; key = byKey.get(key)?.support) {
    if (seen.has(key)) return;
    seen.add(key);
  }
  return move;
}
