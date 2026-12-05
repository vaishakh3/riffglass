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

// Where the block that opens after `from` closes, passing over strings and comments. -1 when it does not.
function blockEnd(text, from) {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    const character = text[at];
    if (character === '"') {
      for (at++; at < text.length && text[at] !== '"'; at++) if (text[at] === '\\') at++;
    } else if (character === '/' && text[at + 1] === '/') {
      at = text.indexOf('\n', at);
      if (at < 0) return -1;
    } else if (character === '{') depth++;
    else if (character === '}' && --depth === 0) return at;
    else if (character === '}' && depth < 0) return -1;
  }
  return -1;
}

// The edit that gives a match the arms it is missing: one empty arm for each, written before the match closes.
export function armFix(error, text) {
  const arms = error?.code === 'RG209' && error.location && error.notes?.map(note => /^Arms to add: (.+)\.$/.exec(note)?.[1]).find(Boolean);
  if (!arms || text === undefined) return null;
  const start = offsetOf(text, error.location);
  if (start < 0 || !text.startsWith('match', start)) return null;
  const end = blockEnd(text, start);
  if (end < 0) return null;
  const lineStart = text.lastIndexOf('\n', end - 1) + 1;
  const closing = text.slice(lineStart, end);
  // A match written on one line is left alone.
  if (closing.trim() || text.lastIndexOf('\n', end) < start) return null;
  const previous = text.slice(text.lastIndexOf('\n', lineStart - 2) + 1, lineStart - 1);
  const indent = previous.trim() && /^\s*/.exec(previous)[0].length > closing.length ? /^\s*/.exec(previous)[0] : `${closing}    `;
  const names = arms.split('; ').map(arm => /^\w+/.exec(arm)[0]);
  return { title: `Add ${names.length === 1 ? 'an arm' : 'arms'} for ${names.join(', ')}`, path: error.location.file,
    line: text.slice(0, lineStart).split('\n').length, column: 1, length: 0, replacement: arms.split('; ').map(arm => `${indent}${arm}\n`).join('') };
}

// Every fix on offer for a diagnostic. `check(path, text)` compiles the project with that file replaced and returns
// the diagnostic that remains, if any.
export function fixesFor(error, sources, declared, check) {
  if (!(error instanceof Diagnostic) || !error.location || error.location.file.startsWith('@')) return [];
  const text = sources.get(error.location.file);
  const arm = armFix(error, text);
  if (!arm) return nameFixes(error, sources, declared, check);
  const offset = offsetOf(text, arm);
  const remaining = check(arm.path, text.slice(0, offset) + arm.replacement + text.slice(offset));
  if (remaining?.code === 'RG209' && remaining.location?.line === error.location.line && remaining.location.file === arm.path) return [];
  return [{ ...arm, ...(remaining && { remaining: { code: remaining.code, message: remaining.message, location: remaining.location } }) }];
}
