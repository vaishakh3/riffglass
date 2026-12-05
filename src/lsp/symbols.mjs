import { displayType } from '../compiler.mjs';

const compareLocation = (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column;
const tokenKey = ({ line, column }) => `${line}:${column}`;

export function signature(kind, name, node) {
  const type = node.result ?? node.type ?? node.annotation;
  if (node.params && !['variant', 'enum'].includes(kind)) {
    const parameters = node.params.map(parameter => `${parameter.name}: ${displayType(parameter.annotation)}`).join(', ');
    const result = node.result && kind !== 'record' ? ` -> ${displayType(node.result)}` : '';
    const generic = node.typeParams?.length ? `<${node.typeParams.map(parameter => parameter.value + (parameter.bound ? `: ${parameter.bound.value}` : '')).join(', ')}>` : '';
    return `${kind === 'builtin' ? 'fn' : kind} ${name}${generic}(${parameters})${result}`;
  }
  if (kind === 'variant' && node.params.length) {
    return `${name}(${node.params.map(parameter => `${parameter.name}: ${displayType(parameter.annotation)}`).join(', ')})`;
  }
  if (kind === 'enum' && node.variants) {
    const generic = node.typeParams?.length ? `<${node.typeParams.map(parameter => parameter.value).join(', ')}>` : '';
    return `enum ${name}${generic} { ${node.variants.map(variant => variant.params.length ? signature('variant', variant.name, variant) : variant.name).join(', ')} }`;
  }
  return `${kind} ${name}${type ? `: ${displayType(type)}` : ''}`;
}

export class SymbolIndex {
  #nodes = new WeakMap();
  #files = new Map();
  modules = new Map();
  imports = [];

  #add(loc, entry) {
    if (!this.#files.has(loc.file)) this.#files.set(loc.file, new Map());
    this.#files.get(loc.file).set(tokenKey(loc), { loc, ...entry });
  }

  define(node, kind, type) {
    const definition = node.nameLoc ?? node.loc;
    const symbol = { name: node.name, kind, node, definition, references: [], writes: 0, type };
    this.#nodes.set(node, symbol);
    this.#add(definition, { symbol });
  }

  // `type` is what the symbol means at this use, when a generic declaration's parameters are filled in there.
  // `write` marks an assignment, which does not count as a use of the name.
  reference(node, loc, type, write) {
    const symbol = this.#nodes.get(node);
    if (!symbol || this.#files.get(loc.file)?.get(tokenKey(loc))?.symbol === symbol) return;
    symbol.references.push(loc);
    if (write) symbol.writes++;
    this.#add(loc, { symbol, type });
  }

  uses(node, file) {
    this.imports.push({ node, file });
  }

  detail(loc, type, unit) {
    this.#add(loc, { detail: `${displayType(type)}${unit ? ` · ${unit}` : ''}` });
  }

  builtin(name, loc, descriptor) {
    this.#add(loc, { detail: signature('builtin', name, descriptor) });
  }

  visible(file, declarations) {
    this.modules.set(file, Array.from(declarations.values(), decl => this.#nodes.get(decl)));
  }

  at(file, { line, character }) {
    for (const item of this.#files.get(file)?.values() ?? []) {
      const start = item.loc.column - 1;
      if (line === item.loc.line - 1 && character >= start && character < start + item.loc.length) return item;
    }
  }

  bindings() {
    const ordered = [...this.#files.values()].flatMap(tokens => [...tokens.values()])
      .filter(item => item.symbol).sort((a, b) => compareLocation(a.loc, b.loc));
    const definitions = new Map();
    ordered.forEach(({ loc, symbol }, index) => {
      if (loc === symbol.definition) definitions.set(symbol, index);
    });
    return ordered.map(({ symbol }) => ({ symbol, target: definitions.get(symbol) }));
  }
}
