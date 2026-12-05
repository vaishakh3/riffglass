import { SymbolIndex } from './lsp/symbols.mjs';
import { loadProject } from './project.mjs';

const kinds = { let: 'local', var: 'local', const: 'constant', fn: 'function' };

// Names the project's own source declares and nothing uses. A name that starts with `_` is left alone,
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
    if (!kinds[kind] || references.length > writes || node.pub || name.startsWith('_') || packagePaths.has(definition.file)) continue;
    found.push({
      code: 'RG801', severity: 'warning', name,
      message: writes ? `The local ${name} is assigned and never read.` : `The ${kinds[kind]} ${name} is never used.`,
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
