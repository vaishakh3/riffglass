// Read one complete relationship. Match names only against the placement
// sheet. Preserve the exact keys when returning the typed request. No
// searching inside a longer instruction and no inferred supports or faces.
import { controlKey } from './control-value.mjs';

const relative = new Map([
  ['above', 'above'], ['over', 'above'], ['atop', 'above'], ['on top of', 'above'], ['on the top of', 'above'],
  ['below', 'below'], ['under', 'below'], ['underneath', 'below'], ['beneath', 'below'],
  ['behind', 'back'], ['in back of', 'back'], ['in front of', 'front'], ['out in front of', 'front'],
]);
const faces = new Map([
  ['left', 'left'], ['right', 'right'], ['front', 'front'], ['back', 'back'], ['rear', 'back'],
  ['top', 'above'], ['bottom', 'below'], ['underside', 'below'],
]);
const verb = /^(?:move|put|place|set|position|reposition|attach|reattach|mount|fix|fit|shift|slide|bring|relocate|stick|connect|snap|hang|sit|transfer) /;
const preposition = /^(?:(?:to|on|onto|at|against) )?(?:the )?/;
const article = /^(?:the|my|our|this) /;
const reserved = /(?:^| )(?:and|or|not|without|except|if|unless|before|after|then|both|either|instead|never|don't|but)(?: |$)/;
const suffix = / (?:face|side|surface|end)$/;

function names(key) {
  const literal = controlKey(key);
  const words = controlKey(key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' '));
  const labels = new Set([literal, words].filter(name => /[a-z0-9]/.test(name)));
  // A directional suffix may read more naturally before a noun. Every
  // alias participates in ambiguity checks, even on an immovable root.
  const suffix = /^(.+) (left|right|front|back|rear|top|bottom)$/.exec(words);
  if (suffix) labels.add(suffix[2] + ' ' + suffix[1]);
  return labels;
}

function faceName(text) {
  const name = text.replace(suffix, '').replace(/^(left|right)[ -]hand$/, '$1');
  return faces.get(name);
}

function relation(tail, name) {
  // Adverbs don't specify a displacement or a second direction.
  tail = tail.replace(/^(?:directly|immediately|exactly) /, '')
    .replace(/^(?:over|around) (?=to )/, '');
  const marker = name + "'s ";
  const rest = tail.replace(preposition, '');
  if (rest.startsWith(marker)) return faceName(rest.slice(marker.length));
  if (!tail.endsWith(' ' + name)) return;
  const before = tail.slice(0, -name.length - 1).replace(/ the$/, '');
  const direct = before.replace(/^to /, '');
  if (relative.has(direct)) return relative.get(direct);
  if (!before.endsWith(' of')) return;
  return faceName(before.slice(0, -3).replace(preposition, ''));
}

function instruction(text) {
  const phrase = controlKey(text).replaceAll('’', "'").replace(/[.?!]$/, '')
    .replace(/^please,? /, '').replace(/,? please$/, '')
    .replace(/^(?:can|could|would|will) you (?:please )?/, '')
    .replace(/^(?:can|could) we get /, '')
    .replace(/^just (?=(?:move|slide|shift|put|place) )/, '')
    .replace(/^(?:i'd like|i would like|i want|let's|we'd like|we want) /, '');
  if (reserved.test(phrase)) return;
  const subject = phrase.replace(/^(?:can|could|would|should) /, '');
  const action = phrase.replace(verb, '');
  if (phrase !== subject) return { subject, question: true };
  return { subject: action, command: action !== phrase };
}

function predicate(tail, { question, command }) {
  if (command) return tail;
  // Keep the rest of the sentence intact. A condition, measurement,
  // extra clause or unknown verb won't match any complete relationship.
  const link = /^(?:be (?:moved|placed|positioned|attached|mounted|set|put)|go|sit|be|rest) /;
  if (question) return link.test(tail) ? tail.replace(link, '') : '';
  const goal = tail.replace(/^(?:should|must|needs to|has to|to) /, '');
  if (goal !== tail) return goal.replace(link, '');
  return tail.replace(/^(?:goes|belongs|moved|placed|mounted|positioned|attached) /, '');
}

export function readPlacement({ parts }, text) {
  const input = instruction(text);
  if (!input) return;
  const subjects = new Set([input.subject, input.subject.replace(article, '')]);
  const labels = parts.flatMap(part => [...names(part.key)].map(name => ({ part, name })));
  const matches = [];
  for (const body of subjects) for (const { part, name } of labels) {
    if (!body.startsWith(name + ' ')) continue;
    const tail = predicate(body.slice(name.length + 1), input);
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
