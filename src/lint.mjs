import { SymbolIndex } from './lsp/symbols.mjs';
import { loadProject } from './project.mjs';

const kinds = { let: 'local', var: 'local', const: 'constant', fn: 'function' };

// Names the project's own source declares and nothing uses. A name that starts with `_` is left alone,
// and so is anything `pub`, which another module may import later, and anything inside a package.
export function unusedNames(index, packagePaths = new Map()) {
  const seen = new Set();
  const found = [];
  for (const { symbol } of index.bindings()) {
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    const { name, kind, node, definition, references, writes } = symbol;
    if (!kinds[kind] || references.length > writes || node.pub || name.startsWith('_') || packagePaths.has(definition.file)) continue;
    found.push({
      code: 'RG801', severity: 'warning', name,
      message: writes ? `The local ${name} is assigned and never read.` : `The ${kinds[kind]} ${name} is never used.`,
      location: { file: definition.file, line: definition.line, column: definition.column, length: definition.length ?? name.length },
    });
  }
  return found;
}

export function warnings(root) {
  const index = new SymbolIndex();
  const packagePaths = new Map();
  loadProject(root, new Map(), { semantic: index, packagePaths });
  return unusedNames(index, packagePaths);
}

export const warningText = found => found.map(({ code, message, location: { file, line, column } }) =>
  `warning ${code} ${file}:${line}:${column}  ${message}`).join('\n');
