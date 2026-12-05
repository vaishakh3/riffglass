import { Diagnostic } from './diagnostic.mjs';
import { builtins } from './builtins.mjs';

// One edit apart: a letter added, dropped or changed, or two neighbors swapped.
export function nearby(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  return a.slice(i + 1) === b.slice(i + 1) ||
    a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

function offsetOf(text, { line, column }) {
  let offset = 0;
  for (let at = 1; at < line; at++) {
    const next = text.indexOf('\n', offset);
    if (next < 0) return -1;
    offset = next + 1;
  }
  return offset + column - 1;
}

// The word a diagnostic says it does not know, and the words that could stand there when the diagnostic lists them:
// a name, or a method, field or enum variant whose owner's members are in the diagnostic's note.
export function misspelled(error) {
  if (error?.code !== 'RG205') return null;
  const name = /^Unknown name ([A-Za-z_]\w*)\.$/.exec(error.message)?.[1];
  if (name) return { typo: name, known: null };
  const member = /^.+ has no (?:method|variant|field) ([A-Za-z_]\w*)\.$/.exec(error.message)?.[1];
  const listed = member && error.notes?.map(note => /^.+ has: (.+)\.$/.exec(note)?.[1]).find(Boolean);
  return listed ? { typo: member, known: listed.split(', ') } : null;
}

// Replacements for a misspelled name. `check(path, text)` compiles the project with that file replaced and returns
// the diagnostic that remains, if any. A replacement is offered only when the misspelling's own error goes away.
export function nameFixes(error, sources, declared, check) {
  if (!(error instanceof Diagnostic) || error.code !== 'RG205' || !error.location || error.location.file.startsWith('@')) return [];
  const { typo, known } = misspelled(error) ?? {};
  const { file, line, column, length } = error.location;
  const text = sources.get(file);
  if (!typo || typo.length !== length || text === undefined) return [];
  const offset = offsetOf(text, error.location);
  if (offset < 0 || text.slice(offset, offset + length) !== typo) return [];
  const names = [...new Set(known ?? [...declared, ...Object.keys(builtins)])].filter(name => name !== typo && nearby(typo, name)).sort().slice(0, 8);
  const fixes = [];
  for (const name of names) {
    const remaining = check(file, text.slice(0, offset) + name + text.slice(offset + length));
    const same = remaining?.code === 'RG205' && remaining.location?.file === file && remaining.location.line === line && remaining.location.column === column;
    if (same) continue;
    fixes.push({ title: `Replace ${typo} with ${name}`, path: file, line, column, length, replacement: name,
      ...(remaining && { remaining: { code: remaining.code, message: remaining.message, location: remaining.location } }) });
  }
  // Fixes that leave the project compiling come first.
  return fixes.sort((a, b) => Boolean(a.remaining) - Boolean(b.remaining)).slice(0, 5);
}
