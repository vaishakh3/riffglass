// Recognize a single editable start angle from checked bindings. No clip,
// camera, frame or mesh evaluation belongs in this source check.
import { meshMethods } from './builtins.mjs';
import { controlPatch } from './control-value.mjs';
import { core } from './project.mjs';

function usedElsewhere(declarations, input, owner) {
  // Includes export settings, imported modules and unused aliases. A second
  // edge out of the edited chain would also change a different expression.
  for (const decl of declarations.values()) {
    if (decl !== owner && (decl.refs.has(input.id) || decl.typeRefs?.has(input.id))) return true;
  }
  return false;
}

export function orbitSource(project, sources, targetName, { shot, part, control }) {
  const { declarations, exports } = project.program;
  const item = exports.get(targetName);
  const film = declarations.get(item?.id);
  const sequence = film?.body?.[0];
  if (item?.type !== 'Video' || film?.kind !== 'video' || film.body.length !== 1 ||
      sequence?.kind !== 'sequence' || sequence.value.kind !== 'list') {
    return { reason: 'Choose a film with one direct sequence of named clips.' };
  }

  const file = film.loc.file;
  const source = sources.get(file);
  if (file.startsWith('@') || typeof source !== 'string' || item.loc.file !== file) {
    return { reason: 'Choose a film in the local entry module.' };
  }
  for (const [path, text] of sources) {
    if (path !== file && text === source) return { reason: 'The film source is loaded under multiple paths.' };
  }
  const local = (ref, type) => {
    const decl = ref.kind === 'name' && declarations.get(ref.binding);
    if (decl?.kind === 'const' && decl.type === type && decl.loc.file === file) return decl;
  };

  // The dependency graph stores sets, so inspect each sequence occurrence
  // and each argument too. Two uses in one declaration have only one edge.
  let clip;
  const names = new Set();
  for (const ref of sequence.value.items) {
    const candidate = local(ref, 'Clip');
    const call = candidate?.value;
    const label = call?.kind === 'method' && call.name === 'shot' && call.bound[0].value;
    if (label?.kind !== 'string' || names.has(label.value)) {
      return { reason: 'Use distinct literal shot names on local clip constants.' };
    }
    names.add(label.value);
    if (label.value === shot) clip = candidate;
  }
  const orbit = clip?.value.target;
  if (orbit?.kind !== 'method' || orbit.name !== 'orbit' || !local(orbit.target, 'Mesh')) {
    return { reason: 'Choose a named shot directly attached to an orbit of a local mesh.' };
  }

  const args = Object.fromEntries(orbit.bound.map(({ index, value }) => [meshMethods.orbit.params[index].name, value]));
  if (args.part.kind !== 'string' || !core.validPartKey(part) || args.part.value !== part ||
      !['literal', 'string'].includes(args.id.kind) || args.id.value !== 'product') {
    return { reason: 'Choose the exact part named in an orbit of the product actor.' };
  }
  const angle = local(args.start, 'Angle');
  const start = angle?.control;
  const yaw = local(args.yaw, 'Angle')?.control;
  const padding = local(args.padding, 'Float')?.control;
  const aspect = args.aspect.kind === 'literal' ? args.aspect.value :
    args.aspect.kind === 'number' ? Number(args.aspect.value) : NaN;
  if (start?.unit !== 'deg' || angle.id !== control || yaw?.unit !== 'deg' || !padding ||
      !local(args.duration, 'Time')?.control || !local(args.elevation, 'Angle')?.control ||
      !local(args.background, 'String')?.control || !(aspect >= 0.1 && aspect <= 10) ||
      !(padding.value >= 0 && padding.value <= 0.45)) {
    return { reason: 'Use the exact start control ID, direct local orbit controls and a literal or default aspect.' };
  }
  // Confirm the exact token the control editor would replace. A signed
  // literal has an outer unary node, with its digits in the operand.
  const signed = angle.value.kind === 'unary';
  const literal = signed ? angle.value.value : angle.value;
  const { before } = controlPatch(source, angle, start.value);
  if (before !== (signed ? '-' : '') + literal.value + 'deg') {
    return { reason: 'Review the current source and choose a direct signed degree literal.' };
  }
  if (args.yaw.binding === control || args.elevation.binding === control ||
      usedElsewhere(declarations, angle, clip) || usedElsewhere(declarations, clip, film)) {
    return { reason: 'The selected angle must drive only the start of one shot in one film.' };
  }
  return { start: start.value, yaw: yaw.value, min: start.min, max: start.max, step: start.step,
    aspect, padding: padding.value };
}
