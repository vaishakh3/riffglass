import { SymbolIndex } from './lsp/symbols.mjs';
import { loadProject } from './project.mjs';

const kinds = { let: 'local', var: 'local', const: 'constant', fn: 'function' };

// Names the project's own source declares and nothing uses, a function's parameters among them. A name that starts with `_` is left alone,
// and so is anything `pub`, which another module may import later, and anything inside a package.
export function unusedNames(index, packagePaths = new Map()) {
  const seen = new Set();
  const found = [];
  // Each pair of files where the first names something the second declares.
  const drawn = new Set();
  for (const { symbol } of index.bindings()) {
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    for (const { file } of symbol.references) drawn.add(`${file}\n${symbol.definition.file}`);
    const { name, kind, node, definition, references, writes } = symbol;
    // A function's parameter is the caller's to supply even when the body ignores it; a target's is a control.
    if (!(kinds[kind] || (kind === 'parameter' && node.ofFunction)) || references.length > writes || node.pub || name.startsWith('_') || packagePaths.has(definition.file)) continue;
    found.push({
      code: 'RG801', severity: 'warning', name,
      message: writes ? `The local ${name} is assigned and never read.` : `The ${kinds[kind] ?? 'parameter'} ${name} is never used.`,
      location: { file: definition.file, line: definition.line, column: definition.column, length: definition.length ?? name.length },
    });
  }
  for (const { node, file } of index.imports) {
    const { loc } = node;
    if (packagePaths.has(loc.file) || loc.file.startsWith('@') || drawn.has(`${loc.file}\n${file}`)) continue;
    found.push({
      code: 'RG802', severity: 'warning', name: node.path,
      message: `Nothing here uses a name from ${node.path}.`,
      location: { file: loc.file, line: loc.line, column: loc.column, length: loc.length ?? 3 },
    });
  }
  return found.sort((a, b) => a.location.file.localeCompare(b.location.file) || a.location.line - b.location.line || a.location.column - b.location.column);
}

export function warnings(root) {
  const index = new SymbolIndex();
  const packagePaths = new Map();
  loadProject(root, new Map(), { semantic: index, packagePaths });
  return unusedNames(index, packagePaths);
}

export const warningText = found => found.map(({ code, message, location: { file, line, column } }) =>
  `warning ${code} ${file}:${line}:${column}  ${message}`).join('\n');

// The line a warning's name is declared on, when that line holds the whole declaration and nothing else:
// a `use`, or a `let` or `const` whose brackets close on the line. A `var` that is assigned is left, since its assignments would remain.
export function removalFix({ code, name, message, location: { line } }, text) {
  const lines = text.split('\n');
  const written = lines[line - 1];
  if (written === undefined) return;
  const opening = code === 'RG802' ? /^\s*use\s+"[^"]*"\s*$/ : new RegExp(`^\\s*(let|const)\\s+${name}\\b`);
  if (!opening.test(written) || message.includes('assigned')) return;
  let depth = 0;
  for (const mark of written.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\/\/.*$/, '')) {
    if ('([{'.includes(mark)) depth++;
    else if (')]}'.includes(mark)) depth--;
    if (depth < 0) return;
  }
  if (depth) return;
  return {
    title: code === 'RG802' ? `Remove use "${name}"` : `Remove ${name}`,
    range: { start: { line: line - 1, character: 0 }, end: line < lines.length ? { line, character: 0 } : { line: line - 1, character: written.length } },
  };
}
