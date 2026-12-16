// Authored primitive inputs only. 'at' translates the primitive origin.
// The dimensions describe the ideal shape, not a measured bounding box.
// Odd polygon counts need not reach both ±radius. Null paint means no
// paint was specified. Lighting, materials and the default tint are separate.
// Editable bindings and affected exports still come from partSheet.
import { isHex6 } from './control-value.mjs';
import { core } from './project.mjs';

const maxRows = 128;

// Checked arguments can arrive in any order. Do not follow scalar aliases
// or execute an expression, even if it is constant for this model.
function inputs(call, declarations) {
  const args = [];
  for (const { index, value } of call.bound) {
    let node = value;
    if (node.kind === 'name') {
      const decl = declarations.get(node.binding);
      if (decl?.kind !== 'const') return;
      node = decl.value;
    }
    // The compiler stores a control's checked initial literal in decl.value.
    if (node.kind === 'string' || node.kind === 'literal') args[index] = node.value;
    else if (node.kind === 'number') args[index] = Number(node.value);
    else if (node.kind === 'unary' && node.op === '-' && node.value.kind === 'number') {
      args[index] = -Number(node.value.value);
    } else return;
    if (typeof args[index] === 'number' && !Number.isFinite(args[index])) return;
  }
  return args;
}

function dimensions(shape, args) {
  const size = value => value >= 0.001 && value <= 1000;
  const between = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
  if (shape === 'box' || shape === 'roundedBox') {
    const [width, height, depth, bevel, steps] = args;
    if (![width, height, depth].every(size)) return;
    if (shape === 'box') return { width, height, depth };
    if (between(steps, 1, 8) && bevel >= 0 && bevel <= Math.min(width, height, depth) / 2) {
      return { width, height, depth, bevel };
    }
    return;
  }
  // Keep these hints inside a conservative 1 mm to 1 km envelope.
  // This does not certify the mesh or its runtime face budget.
  const [radius] = args;
  if (!size(radius) || radius > 500) return;
  if (shape === 'sphere') {
    const [, sides, bands] = args;
    if (between(sides, 6, 512) && (bands === 0 || between(bands, 3, 255) && sides * bands <= 4096)) {
      return { radius };
    }
  } else if (shape === 'cone' || shape === 'cylinder') {
    const [, height, sides] = args;
    if (!size(height) || !between(sides, 6, 512)) return;
    if (shape === 'cone' && radius * height < 2e-6) return;
    return { radius, height };
  }
}

export function partSpace(project, _sources, target) {
  const { declarations, exports } = project.program;
  const item = exports.get(target);
  const decline = reason => ({ target, reason });
  if (item?.type !== 'Mesh') return decline('Choose a mesh export.');
  const rows = [], keys = new Set(), seen = new Set();
  const pending = [{ kind: 'name', binding: item.id }];
  let visited = 0;
  while (pending.length) {
    let node = pending.pop();
    const methods = new Map();
    while (true) {
      if (++visited > 2048) return decline('Use fewer mesh references, merges and methods.');
      if (node.kind !== 'name' && node.kind !== 'method') break;
      if (node.kind === 'name') {
        const decl = declarations.get(node.binding);
        if (decl?.kind !== 'const' || seen.has(decl.id)) return decline('Use each mesh constant only once.');
        seen.add(decl.id);
        node = decl.value;
      } else {
        if (!['at', 'paint', 'namedPart', 'smooth', 'material'].includes(node.name) || methods.has(node.name)) {
          return decline('Use only direct, unrepeated at, paint, namedPart, smooth and material methods.');
        }
        const args = inputs(node, declarations);
        if (!args) return decline('Use literals, literal constants or direct controls as method inputs.');
        if (node.name === 'namedPart' && node.bound[0].value.kind !== 'string') {
          return decline('Give each primitive a literal part key.');
        }
        if (node.name === 'smooth' && !(args[0] > 0 && args[0] <= 180)) {
          return decline('Use a crease angle above 0° and at most 180°.');
        }
        if (node.name === 'material') {
          const [metallic, roughness, emissive, strength] = args;
          if (![metallic, roughness].every(n => n >= 0 && n <= 1) || !isHex6(emissive) ||
              !(strength >= 0 && strength <= 65504)) return decline('Use valid material inputs.');
        }
        methods.set(node.name, args);
        node = node.target;
      }
    }
    if (node.kind !== 'call' || !node.builtin) return decline('Use built-in primitives and direct merges.');
    if (node.builtin === 'merge') {
      const list = node.bound[0].value;
      if (list.kind !== 'list' || !list.items.length || ['at', 'paint', 'namedPart'].some(k => methods.has(k))) {
        return decline('Merge an explicit list. Apply names, positions and paint to individual primitives.');
      }
      if (rows.length + pending.length + list.items.length > maxRows) {
        return decline('Describe at most ' + maxRows + ' primitives at once.');
      }
      for (let i = list.items.length - 1; i >= 0; i--) pending.push(list.items[i]);
      continue;
    }

    const key = methods.get('namedPart')?.[0];
    if (!core.validPartKey(key) || keys.has(key)) return decline('Give each primitive a unique, valid part key.');
    keys.add(key);
    const args = inputs(node, declarations);
    const shape = node.builtin, size = args && dimensions(shape, args);
    if (!size) return decline('Use box, roundedBox, sphere, cylinder or cone with direct dimensions in range.');
    const at = methods.get('at') ?? [0, 0, 0];
    if (at.some(n => Math.abs(n) > 10000)) return decline('Use positions within 10,000 m of the origin on each axis.');
    const paint = methods.get('paint')?.[0];
    if (paint !== undefined && !isHex6(paint)) return decline('Use #RRGGBB paint.');
    rows.push([key, shape, at, size, paint?.toLowerCase() ?? null]);
  }
  return { target, unit: 'm', columns: ['part', 'shape', 'at', 'dimensions', 'paint'], rows };
}
