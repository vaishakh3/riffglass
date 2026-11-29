import { parse, tokenize } from '../parser.mjs';

const opening = new Set(['{', '(', '[']);
const closing = new Set(['}', ')', ']']);

export function format(file, source, { tabSize, insertSpaces }) {
  parse(file, source);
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
    if (outputLength > 2 * 1024 * 1024) return source;
    lines[index] = indent.repeat(indentation) + content;
    for (const token of tokens) {
      if (opening.has(token.kind)) depth++;
      if (closing.has(token.kind)) depth--;
    }
  }
  return lines.join(newline).trimEnd() + newline;
}
