// A direct, editable argument of one named primitive. Do not infer a field
// from a control's spelling, a label, a matching number or a rendered frame.
import { isHex6 } from './control-value.mjs';
import { core } from './project.mjs';

// Only a solid's own radius can be addressed as half its diameter. A bevel
// radius and a torus's major radius have different meanings.
const dimensions = new Map([
  ['box', ['width', 'height', 'depth']],
  ['roundedBox', ['width', 'height', 'depth']],
  ['sphere', ['radius']],
  ['cylinder', ['radius', 'height']],
  ['cone', ['radius', 'height']],
  ['torus', []],
]);

// A control can have another use in the same declaration (where refs is
// a Set), in another part, or outside the selected mesh, e.g. a backdrop.
// A film merely using the finished model is fine.
function sharedInputs(declarations, mesh) {
  const shared = new Set(), seen = new Set();
  for (const [id, decl] of declarations) {
    if (!mesh.has(id)) {
      for (const ref of decl.refs) shared.add(ref);
      continue;
    }
    const stack = [decl.value];
    while (stack.length) {
      const node = stack.pop();
      if (node.kind === 'name' && node.binding) {
        if (seen.has(node.binding)) shared.add(node.binding);
        seen.add(node.binding);
      }
      // Checked calls retain both args and the same values again in bound.
      for (const [key, child] of Object.entries(node)) {
        if (key !== 'bound' && child && typeof child === 'object') stack.push(child);
      }
    }
  }
  return shared;
}

export function partFields(program, exportName) {
  const item = program.exports.get(exportName);
  if (item?.type !== 'Mesh') return [];
  const { declarations } = program;
  const mesh = new Set(), keys = new Set(), duplicate = new Set(), fields = [];
  const pending = [{ kind: 'name', binding: item.id }];
  while (pending.length) {
    let node = pending.pop();
    const methods = new Map();
    while (node.kind === 'name' || node.kind === 'method') {
      if (node.kind === 'name') {
        const decl = declarations.get(node.binding);
        // Do not expand a DAG of repeated meshes or reinterpret a recipe.
        if (decl?.kind !== 'const' || mesh.has(decl.id)) return [];
        mesh.add(decl.id);
        node = decl.value;
      } else {
        if (!['material', 'smooth'].includes(node.name)) {
          if (!['namedPart', 'paint', 'at'].includes(node.name) || methods.has(node.name)) return [];
          methods.set(node.name, node);
        }
        node = node.target;
      }
    }
    // Unknown construction could duplicate a key, transform a part or
    // move its neighbors. Require the entire exported mesh to be understood.
    if (node.kind !== 'call') return [];
    if (node.builtin === 'merge') {
      const list = node.bound[0].value;
      if (methods.size || list.kind !== 'list' || !list.items.length) return [];
      for (let i = list.items.length - 1; i >= 0; i--) pending.push(list.items[i]);
      continue;
    }
    const names = dimensions.get(node.builtin);
    if (!names) return [];
    const key = methods.get('namedPart')?.bound[0].value;
    if (!key) continue;
    if (key.kind !== 'string' || !core.validPartKey(key.value)) return [];
    const part = key.value;
    if (keys.has(part)) duplicate.add(part);
    keys.add(part);

    function collect(call, labels) {
      // Bound indices survive named arguments in any source order.
      if (!call) return;
      for (const [index, field] of labels.entries()) {
        const value = call.bound.find(arg => arg.index === index)?.value;
        if (value?.kind !== 'name') continue;
        const source = declarations.get(value.binding);
        if (!source?.control || source.control.location.file.startsWith('@')) continue;
        if (field === 'color' && !isHex6(source.control.value)) continue;
        fields.push({ part, field, id: source.id });
      }
    }
    collect(node, names);
    collect(methods.get('at'), ['x', 'y', 'z']);
    collect(methods.get('paint'), ['color']);
  }
  if (!fields.length) return [];
  const shared = sharedInputs(declarations, mesh);
  return fields.filter(({ part, id }) => !duplicate.has(part) && !shared.has(id));
}
