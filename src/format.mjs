import { parse, tokenize } from './parser.mjs';
import { Diagnostic } from './diagnostic.mjs';

const opening = new Set(['{', '(', '[']);
const closing = new Set(['}', ')', ']']);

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
  let depth = 0;
  let outputLength = 0;
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) {
      lines[index] = '';
      continue;
    }
    const tokens = byLine.get(index + 1) ?? [];
    const leadingClosers = tokens.findIndex(token => !closing.has(token.kind));
    const offset = leadingClosers === -1 ? tokens.length : leadingClosers;
    const continuation = tokens[0]?.kind === '.' ? 1 : 0;
    const indentation = Math.max(0, depth - offset + continuation);
    const content = line.trim();
    outputLength += indentation * indent.length + content.length;
    if (outputLength > 2 * 1024 * 1024) throw new Diagnostic('RG424', `Formatted source ${file} is too large.`);
    lines[index] = indent.repeat(indentation) + content;
    for (const token of tokens) {
      if (opening.has(token.kind)) depth++;
      if (closing.has(token.kind)) depth--;
    }
  }
  return { text: lines.join(newline).trimEnd() + newline, imports };
}
