// Source addresses come from the parser. Offsets are UTF-16 like the rest of
// the compiler. Replacements splice the exact string, including existing CRLF.
import { parse } from './parser.mjs';

export function offsets(text) {
  const starts = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return starts;
}

export function declarations(path, text) {
  const starts = offsets(text), spans = [];
  const index = loc => starts[loc.line - 1] + loc.column - 1;
  parse(path, text, (decl, first, last) => {
    spans.push({ kind: decl.kind, name: decl.name ?? decl.path, line: first.line, endLine: last.line,
      start: index(first), end: index(last) + last.length });
  });
  return spans;
}
