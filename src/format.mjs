import { parse, tokenize } from './parser.mjs';
import { Diagnostic } from './diagnostic.mjs';

const opening = new Set(['{', '(', '[']);
const closing = new Set(['}', ')', ']']);

const spacedBothSides = new Set(['=', '->', '=>', '==', '!=', '<=', '&&', '||', '+', '*', '/', '%']);

// One line with the spaces between its tokens made regular. `<`, `>`, `>=` and `-` keep the spacing they were written with,
// because a type argument and a comparison, or a negative and a subtraction, cannot be told apart from tokens alone.
function spaced(line, tokens) {
  let text = '';
  for (const [index, token] of tokens.entries()) {
    const start = token.loc.column - 1;
    const before = tokens[index - 1];
    if (before) {
      const written = start - (before.loc.column - 1 + before.loc.length);
      let gap = Math.min(written, 1);
      const [left, right] = [before.kind, token.kind];
      if (right === 'comment') gap = Math.max(written, 1);
      else if (right === ',' || right === ':' || right === ';') gap = 0;
      else if (left === ',' || left === ':' || left === ';') gap = 1;
      else if (spacedBothSides.has(left) || spacedBothSides.has(right)) gap = 1;
      else if (left === '(' || left === '[' || right === ')' || right === ']' || left === '.' || right === '.') gap = 0;
      else if (left === '{' && right === '}') gap = 0;
      else if (left === '{' || right === '}') gap = 1;
      else if (right === '{') gap = 1;
      text += ' '.repeat(gap);
    }
    text += line.slice(start, start + token.loc.length);
  }
  return text || line.trim();
}

export function format(file, source, options) {
  return formatModule(file, source, options).text;
}

export function formatModule(file, source, { tabSize = 4, insertSpaces = true } = {}) {
  const imports = parse(file, source).filter(node => node.kind === 'use');
  if (!source.trim()) return { text: source, imports };
  const byLine = Map.groupBy(tokenize(file, source, true), token => token.loc.line);
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const indent = insertSpaces ? ' '.repeat(Math.max(1, Math.min(tabSize, 8))) : '\t';
  const lines = source.split(/\r?\n/);
  // The line each open bracket was opened on. Brackets opened on one line indent what follows by one step, not one each.
  const open = [];
  let outputLength = 0;
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) {
      lines[index] = '';
      continue;
    }
    const tokens = byLine.get(index + 1) ?? [];
    const leadingClosers = tokens.findIndex(token => !closing.has(token.kind));
    const offset = leadingClosers === -1 ? tokens.length : leadingClosers;
    const closed = open.splice(Math.max(0, open.length - offset), offset);
    // A closer that leaves a bracket of its own line open sits level with that line.
    const partly = closed.some(opened => open.includes(opened)) ? 1 : 0;
    const continuation = tokens[0]?.kind === '.' ? 1 : 0;
    const indentation = Math.max(0, new Set(open).size - partly + continuation);
    const content = spaced(line, tokens);
    outputLength += indentation * indent.length + content.length;
    if (outputLength > 2 * 1024 * 1024) throw new Diagnostic('RG424', `Formatted source ${file} is too large.`);
    lines[index] = indent.repeat(indentation) + content;
    for (const token of tokens.slice(offset)) {
      if (opening.has(token.kind)) open.push(index);
      if (closing.has(token.kind)) open.pop();
    }
  }
  return { text: lines.join(newline).trimEnd() + newline, imports };
}
