// Project-facing control metadata. This part of authoring never plans a
// target, evaluates a mesh, reads a texture or writes a changed file.
import { types } from 'node:util';
import { reachable } from './compiler.mjs';
import { applyControlPatch, controlPatch, isHex6 } from './control-value.mjs';
import { resolveDirection } from './control-direction.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { hash } from './project.mjs';

// A rendering fingerprint deliberately excludes labels. An edit must
// instead notice renamed aliases, added consumers and changes in imports.
// Bind a reviewed choice to the proposed literal as well as the project.
export function controlRevision(project, sources, target, id, value) {
  const revisions = Array.from(sources, ([file, text]) => [file, hash(text)]);
  return hash(JSON.stringify([project.manifest, revisions, target, id, value]));
}

export function targetControls(project, sources, target) {
  const item = project.target(target);
  const graph = reachable(project.program, item.id, item.settings);
  const revisions = new Map();
  const controls = [];
  for (const [id, { type, name, control }] of graph) {
    if (!control) continue;
    const path = control.location.file;
    if (!revisions.has(path)) revisions.set(path, hash(sources.get(path)));
    controls.push({ id, name, type, ...structuredClone(control), path,
      sha256: revisions.get(path), readOnly: path.startsWith('@') });
  }
  return controls;
}

// Traverse backwards once for the selected literal. Dormant branches and
// export settings count too. An affected output need not change every pixel.
export function affectedTargets(program, id) {
  const users = new Map();
  for (const [name, decl] of program.declarations) {
    for (const refs of [decl.refs, decl.typeRefs]) {
      if (!refs) continue;
      for (const ref of refs) {
        let list = users.get(ref);
        if (!list) users.set(ref, list = []);
        list.push(name);
      }
    }
  }
  const reached = new Set([id]);
  for (const ref of reached) for (const name of users.get(ref) ?? []) reached.add(name);
  const targets = [];
  for (const item of program.exports.values()) {
    if (reached.has(item.id) || reached.has(item.settings)) targets.push(item.name);
  }
  return targets;
}

// A sheet is bound to one export and the loaded sources. The subsequent
// proposal still gets its own control-and-value revision for preview and apply.
function sheetRevision(project, sources, target) {
  return hash(JSON.stringify(['riffglass.control-sheet/1', project.manifest,
    Array.from(sources, ([file, text]) => [file, hash(text)]), target]));
}

const color = c => c.format === 'hex6' || isHex6(c.value);

export function controlSheet(project, sources, target, budget = Infinity) {
  const controls = targetControls(project, sources, target);
  // Even the shortest row has an ID, a type and a value.
  if (controls.length * 12 > budget) return null;
  const others = new Map(controls.map(c => [c.id, []]));
  for (const item of project.program.exports.values()) {
    if (!controls.length) break;
    if (item.name === target) continue;
    for (const id of reachable(project.program, item.id, item.settings).keys()) {
      const users = others.get(id);
      if (!users) continue;
      // A shared literal can have many consumers. Stop once even their
      // names alone exceed the caller's limit. The caller checks final bytes.
      budget -= item.name.length + 2;
      if (budget < 0) return null;
      users.push(item.name);
    }
  }
  const rows = controls.map(c => {
    const options = {};
    if (c.label !== c.name) options.label = c.label;
    if (c.unit) options.unit = c.unit;
    if (c.kind === 'number') {
      options.range = [c.min, c.max];
      options.step = c.step;
    }
    if (color(c)) options.format = 'hex6';
    if (c.readOnly) options.readOnly = true;
    if (c.aliases) options.aliases = c.aliases;
    if (c.choices) options.choices = c.choices.map(item => [item.label, item.value]);
    const also = others.get(c.id);
    if (also.length) options.also = also;
    const row = [c.id, c.type, c.value];
    if (Object.keys(options).length) row.push(options);
    return row;
  });
  return { target, sheetRevision: sheetRevision(project, sources, target), columns: ['id', 'type', 'value', 'options?'], rows };
}

// Require plain data. Reject sparse or extended tuples, inherited properties,
// getters and proxies before accessing any proposed control or literal.
function plain(object, array) {
  if (!object || typeof object !== 'object' || types.isProxy(object) || Array.isArray(object) !== array ||
      Object.getPrototypeOf(object) !== (array ? Array.prototype : Object.prototype)) return false;
  const keys = Reflect.ownKeys(object);
  if (array && keys.length !== object.length + 1) return false;
  return keys.every((key, i) => {
    if (array && key !== (i === object.length ? 'length' : String(i))) return false;
    if (!array && !['sheetRevision', 'selection', 'preserveTargets'].includes(key)) return false;
    return Object.hasOwn(Object.getOwnPropertyDescriptor(object, key), 'value');
  });
}

function selectControl(project, sources, target, controls, input) {
  const invalid = () => {
    throw new Diagnostic('RG429', 'Supply sheetRevision, selection ([control ID, typed value] or null) and optional preserveTargets.');
  };
  if (!plain(input, false) || !Object.hasOwn(input, 'sheetRevision') || !Object.hasOwn(input, 'selection')) invalid();
  const { sheetRevision: revision, selection } = input;
  const preserve = Object.hasOwn(input, 'preserveTargets') ? input.preserveTargets : [];
  if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision) || !plain(preserve, true) ||
      preserve.some(name => typeof name !== 'string')) invalid();
  if (sheetRevision(project, sources, target) !== revision) {
    throw new Diagnostic('RG411', 'The control sheet changed. Reopen the project and review the new sheet.');
  }
  const decline = (reason, candidates = []) => ({ reason, candidates });
  if (selection === null) return decline('No control selected.');
  if (!plain(selection, true) || selection.length !== 2 || typeof selection[0] !== 'string' ||
      !['boolean','number','string'].includes(typeof selection[1])) invalid();
  const [id, value] = selection;
  const control = controls.find(c => c.id === id);
  if (!control) return decline('Choose an exact ID from this control sheet.');
  if (typeof value === 'string' && (value.length > 4096 || /[\p{Bidi_Control}\p{Cs}\p{Cc}]/u.test(value))) {
    return decline('Use up to 4096 characters without control characters.', [id]);
  }
  if (color(control)) {
    if (!isHex6(value)) return decline('Use a #RRGGBB color.', [id]);
    if (value.toLowerCase() === control.value.toLowerCase()) return decline('The value is already set.', [id]);
  }
  const affected = affectedTargets(project.program, id);
  if (preserve.some(name => !project.program.exports.has(name) || affected.includes(name))) {
    return decline('An export marked for preservation is unknown or depends on this control.', [id]);
  }
  return { control, value, affected };
}

export function proposeControl(project, sources, target, request) {
  const controls = targetControls(project, sources, target);
  let affected;
  const decision = typeof request === 'string'
    ? resolveDirection(controls, request, id => affected = affectedTargets(project.program, id), target, project.program.exports.keys(),
      project.program.exports.get(target).type)
    : selectControl(project, sources, target, controls, request);
  if (!decision.control) return { target, status: 'declined', ...decision };
  const { control, value } = decision;
  const { id, name, path, type, sha256: expectedSha256 } = control;
  const decline = reason => ({ target, status: 'declined', reason, candidates: [id] });
  if (control.readOnly) return decline('This control belongs to a locked package.');
  const source = sources.get(path);
  let patch;
  try {
    patch = controlPatch(source, project.program.declarations.get(id), value);
  } catch (error) {
    if (!(error instanceof Diagnostic)) throw error;
    return decline(error.message);
  }
  const { offset, before, after } = patch;
  if (before === after) return decline('The value is already set.');
  if (Buffer.byteLength(applyControlPatch(source, patch)) > 256_000) return decline('The edited module would exceed 256,000 bytes.');
  return { status: 'proposed', target, id, name, path, type, value, expectedSha256,
    revision: controlRevision(project, sources, target, id, value), offset, before, after,
    affectedTargets: decision.affected ?? affected ?? affectedTargets(project.program, id) };
}
