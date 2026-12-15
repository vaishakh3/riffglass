// The plan is data. Only the bundled modules in this table are readable.
// The compiler selects dependencies, so the resulting .rg also works offline
// in another directory, including after the package has changed.
import { readFileSync } from 'node:fs';
import { compile, reachable } from './compiler.mjs';
import { declarations } from './source-spans.mjs';

// Input ranges mirror the dimensions the assets support. Names, types,
// units, defaults and the order of parameters come from the .rg declarations.
const catalogue = {
  ArcLamp: {
    file: 'lamp.rg', note: 'foot at origin, reaches left, height at hinge',
    height: [0.19, 0.6, 0.001], reach: [0.16, 0.36, 0.001], tilt: [-30, 30, 1], glow: [0, 65504, 0.1],
  },
  DeskFan: {
    file: 'fan.rg', note: 'foot at origin, height at pivot, faces +Z',
    height: [0.198, 0.36, 0.001], tilt: [-24, 8, 1], phase: [-360, 360, 1], blades: [3, 6, 1],
  },
  DeskPlant: {
    file: 'plant.rg', note: 'foot at origin, omit pot for indigo and terracotta',
    presets: { pot: '#245b95' },
  },
  FlatFile: {
    file: 'file.rg', note: 'top drawer opens toward +Z',
    width: [0.25, 0.6, 0.001], depth: [0.15, 0.45, 0.001], drawers: [1, 5, 1], open: [0, 1, 0.01],
  },
  Sketchbook: {
    file: 'book.rg', note: 'lying flat, spine at -X',
    width: [0.098, 0.28, 0.001], depth: [0.14, 0.36, 0.001], thickness: [0.012, 0.04, 0.001],
  },
  CedarPencil: {
    file: 'pencils.rg', note: 'flat end at origin, points up',
    length: [0.048, 0.22, 0.001],
  },
  PencilCup: {
    file: 'pencils.rg', note: 'grouped combines pencils for drawing',
    radius: [0.037, 0.056, 0.001], height: [0.078, 0.12, 0.001], count: [0, 10, 1], seed: [0, 2147483647, 1],
  },
};
export const recipeNames = Object.freeze(Object.keys(catalogue));

function load() {
  const files = new Set(Object.values(catalogue).map(item => item.file));
  const sources = new Map([['library.rg', [...files].map(file => `use "${file}"`).join('\n')]]);
  for (const file of ['finishes.rg', ...files]) {
    const source = readFileSync(new URL(`../docs/examples/workshop/lib/${file}`, import.meta.url), 'utf8');
    sources.set(file, source.replaceAll('\r\n', '\n'));
  }
  const project = compile('library.rg', file => sources.get(file));
  const blocks = new Map();
  for (const [file, text] of sources) {
    for (const { name, kind, start, end } of declarations(file, text)) {
      if (kind !== 'use') blocks.set(file + '#' + name, text.slice(start, end));
    }
  }
  const recipes = new Map();
  for (const name of recipeNames) {
    const spec = catalogue[name], id = spec.file + '#' + name;
    const params = project.declarations.get(id).params.map(({ name, annotation: type, fallback }) => {
      const negative = fallback.kind === 'unary' && fallback.op === '-';
      const literal = negative ? fallback.value : fallback;
      const numeric = literal.kind === 'number';
      const bounds = numeric ? spec[name] : undefined;
      const value = numeric ? Number(literal.value) * (negative ? -1 : 1) : literal.value;
      const unit = literal.unit ?? '';
      if (numeric ? !bounds || !(value >= bounds[0] && value <= bounds[1]) : !['bool', 'string'].includes(literal.kind)) {
        throw new Error(`Check the bundled recipe parameter ${id}.${name}.`);
      }
      // A blank native glaze uses the original two-tone finish. Keep a
      // separate valid color for the picker and the JSON example.
      const preset = spec.presets?.[name];
      return { name, type, value, unit, bounds, ...(preset && { preset }) };
    });
    recipes.set(name, { id, params });
  }
  return { project, blocks, recipes };
}

let library;
export function recipe(name) {
  library ??= load();
  return library.recipes.get(name);
}

export function recipeSource(names) {
  const ids = [...names].map(name => recipe(name).id);
  const used = reachable(library.project, ...ids);
  return Array.from(library.blocks).filter(([key]) => used.has(key)).map(([, source]) => source).join('\n\n');
}

export function recipeGuide(query) {
  const all = query === 'recipes';
  const names = all ? recipeNames : recipeNames.filter(name => name.toLowerCase() === query);
  if (!names.length) return;
  const example = catalogue[names[0]].presets ?? { color: '#d25c32' };
  const lines = [
    'Use riffglass compose or MCP patch mode "plan". Example for a whole module',
    JSON.stringify({ parts: [{ id: 'prop', recipe: names[0], args: example, at: [0, 0, 0] }] }),
    'Use recipe and optional args in place of shape, size and surface fields. Each arg becomes a control.',
    'Plain JSON numbers in metres and degrees, Int for whole numbers, colors #RRGGBB. Defaults below. Where present, fine false reduces detail.',
    'at moves the base. Use place for measured contact. See "plan" for row, radial and framing.',
  ];
  for (const name of names) {
    const args = recipe(name).params.map(({ name, type, value, bounds, preset }) =>
      `${name}:${type}=${preset ? 'omit' : JSON.stringify(value)}` + (bounds ? ` [${bounds[0]}..${bounds[1]}]` : ''));
    lines.push(`${name}(${args.join(', ')}) — ${catalogue[name].note}.`);
  }
  return lines.join('\n');
}
