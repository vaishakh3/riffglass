import { Diagnostic } from './diagnostic.mjs';
import { builtins } from './builtins.mjs';
import { tokenize } from './parser.mjs';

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

// A value to stand in for an argument of a plain type until the author writes the one they mean.
const placeholders = { Length: '1m', Time: '1s', Angle: '0deg', Int: '1', Float: '1.0', String: '""', Bool: 'false', Point3: 'point3(0m, 0m, 0m)' };

// Change only direct argument labels inside one bounded, single-line call.
// The tokenizer skips comments and keeps strings opaque. A typed initializer
// is deliberately left alone, since discarding its annotation changes intent.
function argumentLabels(error, text, offset) {
  const { file: path, line, column } = error.location;
  if (text[offset] !== ':') return null;
  const row = text.slice(offset, offset + 2049).split('\n', 1)[0];
  if (row.length > 2048) return null;
  let tokens;
  try { tokens = tokenize(path, row); }
  catch (error) { if (error instanceof Diagnostic) return null; throw error; }
  let depth = 0, length = 0, replacement = '';
  for (const [index, token] of tokens.entries()) {
    if (token.kind === ')' && depth === 0) {
      return { title: 'Use = for named arguments', intent: 'syntax', path, line, column, length, replacement };
    }
    if (['(', '['].includes(token.kind)) depth++;
    if ([')', ']'].includes(token.kind) && --depth < 0) return null;
    if (token.kind !== ':' || depth !== 0) continue;
    if (index && (tokens[index - 1]?.kind !== 'name' || tokens[index - 2]?.kind !== ',')) return null;
    if (tokens[index + 1]?.kind === 'name' && ['=', '<'].includes(tokens[index + 2]?.kind)) return null;
    const pos = token.loc.column - 1;
    const left = /\s/.test(text[offset + pos - 1]) ? '' : ' ';
    const right = /\s/.test(text[offset + pos + 1]) ? '' : ' ';
    replacement += row.slice(length, pos) + left + '=' + right;
    length = pos + 1;
  }
  return null;
}

// A suggestion is never a write. An unambiguous token correction can be
// distinguished from choices of position, spelling, units and missing code.
export function syntaxFix(error, text) {
  const { context, location } = error ?? {};
  if (!context || !location || text === undefined) return null;
  const offset = offsetOf(text, location);
  if (offset < 0) return null;
  const { file: path, line, column, length } = location;
  if (context.kind === 'argument-label') return argumentLabels(error, text, offset);
  if (context.kind === 'local-binding' && text.slice(offset, offset + length) === 'const') {
    return { title: 'Use let for a local binding', path, line, column, length, replacement: 'let', intent: 'syntax' };
  }
  if (context.kind === 'export' && text.slice(offset, offset + 2) === '()') {
    return { title: 'Export the name without parentheses', path, line, column, length: 2, replacement: '', intent: 'syntax' };
  }
  if (context.kind === 'module' && text.slice(offset, offset + length) === context.actual) {
    return { title: 'Use the Riffglass module syntax', path, line, column, length, replacement: 'use', intent: 'syntax' };
  }
  if (context.kind === 'unknown-argument' && text.slice(offset, offset + length) === context.actual) {
    const choices = context.expected.split(', ').filter(name => name && nearby(name, context.actual));
    if (choices.length === 1) return { title: `Replace ${context.actual} with ${choices[0]}`, path, line, column, length,
      replacement: choices[0], intent: 'spelling' };
  }
  return null;
}

// The edit that gives a call the argument it is missing, by name, with a placeholder value of the argument's type.
export function argumentFix(error, text) {
  const name = error?.code !== 'RG206' || !error.location ? undefined : /^Missing argument ([A-Za-z_]\w*)\.$/.exec(error.message)?.[1];
  const takes = !name ? undefined : error.notes?.map(note => /^Takes \((.*)\)\.$/.exec(note)?.[1]).find(Boolean);
  const type = name && (error.context?.expected ?? takes?.split(', ').map(parameter => /^(\w+): (\w+)$/.exec(parameter)).find(found => found?.[1] === name)?.[2]);
  if (!type || !Object.hasOwn(placeholders, type) || text === undefined) return null;
  if (type === 'Point3' && error.context?.shadowed === 'point3') return null;
  const open = offsetOf(text, error.location) + error.location.length;
  if (open < error.location.length || text[open] !== '(') return null;
  let depth = 0;
  let close = -1;
  for (let at = open; at < text.length && close < 0; at++) {
    if (text[at] === '"') {
      for (at++; at < text.length && text[at] !== '"'; at++) if (text[at] === '\\') at++;
    } else if (text[at] === '/' && text[at + 1] === '/') {
      at = text.indexOf('\n', at);
      if (at < 0) return null;
    } else if ('([{'.includes(text[at])) depth++;
    else if (')]}'.includes(text[at]) && --depth === 0) close = at;
  }
  if (close < 0 || text[close] !== ')') return null;
  // The new argument goes after the last one, on its line.
  let end = close;
  while (end > open + 1 && /\s/.test(text[end - 1])) end--;
  if (end === open + 1) end = close;
  // After a comment the argument would be part of the comment.
  if (text.slice(text.lastIndexOf('\n', end - 1) + 1, end).includes('//')) return null;
  const before = text.slice(0, end);
  return { title: `Add ${name} = ${placeholders[type]}`, path: error.location.file, line: before.split('\n').length,
    column: end - before.lastIndexOf('\n'), length: 0, replacement: `${end === close && !text.slice(open + 1, close).trim() ? '' : text[end - 1] === ',' ? ' ' : ', '}${name} = ${placeholders[type]}` };
}

// Every fix on offer for a diagnostic. `check(path, text)` compiles the project with that file replaced and returns
// the diagnostic that remains, if any.
const units = { Length: 'm', Time: 's', Angle: 'deg', Pixels: 'px', Fps: 'fps' };

// The edit that gives a bare number the unit its place asks for: `box(0.08, …)` where a length belongs, or `span / 2 + 3`.
// The number is taken to be in meters, seconds or degrees; the title says so, since it may have been meant otherwise.
export function unitFix(error, text) {
  if (text === undefined) return null;
  let wanted;
  let at = error.location;
  if (error.code === 'RG204') wanted = /^Expected (Length|Time|Angle|Pixels|Fps), found (?:Int|Float)\.$/.exec(error.message)?.[1];
  else if (error.code === 'RG207') {
    const sides = error.notes?.map(note => /^(?:Left|Right) operand at (\d+):(\d+) has type (\w+)\.$/.exec(note));
    if (!/^Operator [+-] cannot combine /.test(error.message) || sides?.length !== 2 || !sides.every(Boolean)) return null;
    const bare = sides.filter(side => ['Int', 'Float'].includes(side[3]));
    wanted = sides.find(side => Object.hasOwn(units, side[3]))?.[3];
    if (bare.length !== 1) return null;
    at = { line: Number(bare[0][1]), column: Number(bare[0][2]) };
  }
  if (!wanted) return null;
  const offset = offsetOf(text, at);
  const number = offset < 0 ? null : /^\d+(?:\.\d+)?(?![\w.])/.exec(text.slice(offset))?.[0];
  if (!number || /[\w.]/.test(text[offset - 1] ?? '')) return null;
  return { title: `Write ${number} as ${number}${units[wanted]}`, path: error.location.file, line: at.line, column: at.column + number.length,
    length: 0, replacement: units[wanted] };
}

export function fixesFor(error, sources, declared, check) {
  if (!(error instanceof Diagnostic) || !error.location || error.location.file.startsWith('@')) return [];
  const text = sources.get(error.location.file);
  const arm = syntaxFix(error, text) ?? armFix(error, text) ?? argumentFix(error, text) ?? unitFix(error, text);
  if (!arm) return nameFixes(error, sources, declared, check);
  const offset = offsetOf(text, arm);
  const remaining = check(arm.path, text.slice(0, offset) + arm.replacement + text.slice(offset + arm.length));
  // Never suggest rewriting call labels until real name resolution and
  // type checking have accepted the entire edited project.
  if (remaining && ['argument-label', 'local-binding'].includes(error.context?.kind)) return [];
  // A call may lack several arguments: the next one missing from the same call is a step forward, not the same error.
  if (remaining?.code === error.code && remaining.message === error.message && remaining.location?.line === error.location.line && remaining.location.file === arm.path) return [];
  return [{ intent: 'review', ...arm, ...(remaining && { remaining: { code: remaining.code, message: remaining.message, location: remaining.location } }) }];
}
