// Project-facing control metadata. This part of authoring never plans a
// target, evaluates a mesh, reads a texture or writes a changed file.
import { types } from 'node:util';
import { reachable } from './compiler.mjs';
import { applyControlPatch, controlPatch, isHex6 } from './control-value.mjs';
import { resolveDirection } from './control-direction.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { partFields } from './part-fields.mjs';
import { partSpace } from './part-space.mjs';
import { partMetres } from './part-units.mjs';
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
function sheetRevision(project, sources, target, version = 'riffglass.control-sheet/1') {
  return hash(JSON.stringify([version, project.manifest,
    Array.from(sources, ([file, text]) => [file, hash(text)]), target]));
}

const color = c => c.format === 'hex6' || isHex6(c.value);

function otherTargets(program, target, controls, budget) {
  // Even the shortest row has an ID, a type and a value.
  if (controls.length * 12 > budget) return null;
  const others = new Map(controls.map(c => [c.id, []]));
  for (const item of program.exports.values()) {
    if (!controls.length) break;
    if (item.name === target) continue;
    for (const id of reachable(program, item.id, item.settings).keys()) {
      const users = others.get(id);
      if (!users) continue;
      // A shared literal can have many consumers. Stop once even their
      // names alone exceed the caller's limit. The caller checks final bytes.
      budget -= item.name.length + 2;
      if (budget < 0) return null;
      users.push(item.name);
    }
  }
  return others;
}

export function controlSheet(project, sources, target, budget = Infinity) {
  const controls = targetControls(project, sources, target);
  const others = otherTargets(project.program, target, controls, budget);
  if (!others) return null;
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

// A separate revision namespace prevents a model response to an ID sheet
// being applied as a part edit, even with the identical source and target.
const partVersion = 'riffglass.part-sheet/1';

// Keep the reviewed set in the host. Reordering the same names is harmless,
// but a proposal must not quietly discard a lock or substitute another one.
const lockRevision = (revision, names) => hash(JSON.stringify([revision, names.toSorted()]));

export function partSheet(project, sources, target, budget = Infinity, options = {}) {
  if (!plain(options, false, ['spatial', 'preserveTargets'])) {
    throw new Diagnostic('RG429', 'Give part sheet options with spatial or preserveTargets.');
  }
  const { spatial, preserveTargets } = options;
  const guarded = Object.hasOwn(options, 'preserveTargets');
  if (guarded && (!plain(preserveTargets, true) || preserveTargets.length > 32 ||
      preserveTargets.some(name => typeof name !== 'string' || !project.program.exports.has(name)) ||
      new Set(preserveTargets).size !== preserveTargets.length)) {
    throw new Diagnostic('RG429', 'Give up to 32 distinct export names from this project in preserveTargets.');
  }
  const controls = new Map(targetControls(project, sources, target).map(c => [c.id, c]));
  const fields = partFields(project.program, target);
  // Spatial sheets also list the paths of other consumers. In the compact
  // locked view, walk only the protected exports, including their settings.
  if (guarded && fields.length * 12 > budget) return null;
  const others = guarded && spatial !== true ? undefined : otherTargets(project.program, target, fields, budget);
  if (others === null) return null;
  const locked = guarded && reachable(project.program, ...preserveTargets.flatMap(name => {
    const { id, settings } = project.program.exports.get(name);
    return [id, settings];
  }));
  const rows = fields.map(({ part, field, id }) => {
    const c = controls.get(id);
    return [part, field, c.value, field === 'color' ? null : [c.min, c.max], guarded ? locked.has(id) : others.get(id)];
  });
  const revision = sheetRevision(project, sources, target, partVersion);
  const sheet = { target, sheetRevision: guarded ? lockRevision(revision, preserveTargets) : revision,
    unit: 'm', columns: ['part', 'field', 'value', 'range', guarded ? 'locked' : 'also'], rows };
  if (guarded) sheet.preserveTargets = [...preserveTargets];
  if (spatial === true) {
    const { target: _, ...context } = partSpace(project, sources, target);
    sheet.spatial = context;
    const names = new Set([target]);
    for (const consumers of others.values()) for (const name of consumers) names.add(name);
    sheet.exports = Array.from(names, name => ({ name, path: project.program.exports.get(name).path }));
  }
  return sheet;
}

const decline = (reason, candidates = []) => ({ reason, candidates });

const storedField = field => field === 'diameter' ? 'radius' : field;

function partChoice(fields, controls, selection) {
  const [part, field] = selection, by = selection.length === 4;
  const diameter = field === 'diameter';
  const binding = fields.find(row =>
    row.part === part && row.field === storedField(field));
  if (!binding) return decline('Choose a part and field from this sheet. A radius also accepts diameter.');
  const control = controls.find(c => c.id === binding.id);
  const amount = selection.at(-1);
  if (field === 'color') {
    if (by) return decline('Choose an absolute #RRGGBB color.', [binding.id]);
    return { control, value: amount };
  }
  const value = partMetres(amount, { diameter, from: by ? control.value : undefined });
  if (value === undefined) {
    return decline('Use an exact length in m, cm or mm. Include a + or - sign for a change by an amount.', [binding.id]);
  }
  if (!['x', 'y', 'z'].includes(field) && value <= 0) {
    return decline('A part dimension must stay above zero.', [binding.id]);
  }
  return { control, value };
}

// Require plain data. Reject sparse or extended tuples, inherited properties,
// getters and proxies before accessing any proposed control or literal.
function plain(object, array, fields = ['sheetRevision', 'selection', 'part', 'preserveTargets', 'requirePart', 'requireChange']) {
  if (!object || typeof object !== 'object' || types.isProxy(object) || Array.isArray(object) !== array ||
      Object.getPrototypeOf(object) !== (array ? Array.prototype : Object.prototype)) return false;
  const keys = Reflect.ownKeys(object);
  if (array && keys.length !== object.length + 1) return false;
  return keys.every((key, i) => {
    if (array && key !== (i === object.length ? 'length' : String(i))) return false;
    if (!array && !fields.includes(key)) return false;
    return Object.hasOwn(Object.getOwnPropertyDescriptor(object, key), 'value');
  });
}

const shapes = ['box', 'roundedBox', 'cylinder', 'sphere', 'cone'];
const extremes = new Map([
  ['leftmost', [0, -1]], ['rightmost', [0, 1]], ['lowest', [1, -1]],
  ['highest', [1, 1]], ['backmost', [2, -1]], ['frontmost', [2, 1]],
]);

function partRequirement(input, byPart) {
  if (!Object.hasOwn(input, 'requirePart')) return;
  const rule = input.requirePart;
  const invalid = () => {
    throw new Diagnostic('RG429', 'Use requirePart with a part tuple. Give a primitive shape, current #RRGGBB or null paint, or a named extreme.');
  };
  if (!byPart || !plain(rule, false, ['shape', 'paint', 'extreme'])) invalid();
  const keys = Object.keys(rule);
  if (!keys.length || keys.length !== Reflect.ownKeys(rule).length) invalid();
  const result = Object.create(null);
  for (const key of keys) {
    const value = rule[key];
    if (key === 'shape' && !shapes.includes(value)) invalid();
    if (key === 'paint' && value !== null && !isHex6(value)) invalid();
    if (key === 'extreme' && !extremes.has(value)) invalid();
    result[key] = key === 'paint' && value !== null ? value.toLowerCase() : value;
  }
  return result;
}

// Check the caller's independent constraint against all authored origins,
// including fixed pieces. Never replace the proposed key with another one.
function checkPart(project, sources, target, key, { shape, paint, extreme }) {
  const space = partSpace(project, sources, target);
  if (!space.rows) return decline('Cannot check requirePart. ' + space.reason);
  const matches = space.rows.filter(row =>
    (shape === undefined || row[1] === shape) && (paint === undefined || row[4] === paint));
  const chosen = matches.find(row => row[0] === key);
  if (!chosen) return decline('The selected part does not match the required shape or current paint.');
  if (extreme === undefined) {
    if (matches.length !== 1) return decline('More than one part matches. Choose a more specific requirement.');
    return;
  }
  if (matches.length < 2) return decline('An extreme requires at least two matching parts.');
  const [axis, sign] = extremes.get(extreme);
  const origin = chosen[2][axis];
  for (const row of matches) {
    if (row === chosen) continue;
    const other = row[2][axis];
    // Allow for roundoff at the one-nanometre tie boundary.
    const tolerance = 1e-9 + 4 * Number.EPSILON * Math.max(1, Math.abs(origin), Math.abs(other));
    if (sign * (origin - other) <= tolerance) {
      return decline('The selected part is not uniquely ' + extreme + ' among the matching origins.');
    }
  }
}

function validChange(rule) {
  return plain(rule, true) && rule.length >= 1 && rule.length <= 3 && rule.every(v => typeof v === 'string') &&
    ['width', 'height', 'depth', 'radius', 'diameter', 'x', 'y', 'z', 'color'].includes(rule[0]) &&
    (rule.length !== 3 || (rule[1] === 'by' && rule[0] !== 'color'));
}

function changeRequirement(input, byPart) {
  if (!Object.hasOwn(input, 'requireChange')) return;
  const rule = input.requireChange;
  if (!byPart || !validChange(rule)) {
    throw new Diagnostic('RG429', 'Use requireChange with a part tuple. Give [field], [field, value] or [lengthField, "by", signedDelta].');
  }
  return rule;
}

// Compare the resulting literal on this binding, so 12 cm in diameter
// agrees with a 60 mm radius and a delta uses the saved field value.
function matchesChange(rule, field, { control, value }) {
  if (!control || storedField(rule[0]) !== storedField(field)) return false;
  if (field === 'color') {
    return isHex6(value) && (rule.length === 1 || (isHex6(rule[1]) && value.toLowerCase() === rule[1].toLowerCase()));
  }
  return rule.length === 1 || value === partMetres(rule.at(-1), {
    diameter: rule[0] === 'diameter', from: rule.length === 3 ? control.value : undefined,
  });
}

function checkSheet(project, sources, target, input, byPart, invalid) {
  const revision = input.sheetRevision;
  const preserve = Object.hasOwn(input, 'preserveTargets') ? input.preserveTargets : [];
  if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision) || !plain(preserve, true) ||
      preserve.some(name => typeof name !== 'string')) invalid();
  const expected = sheetRevision(project, sources, target, byPart ? partVersion : undefined);
  if (expected === revision) return preserve;
  if (byPart && Object.hasOwn(input, 'preserveTargets') && preserve.length <= 32 &&
      lockRevision(expected, preserve) === revision) return preserve;
  throw new Diagnostic('RG411', 'The control sheet changed. Reopen the project and review the new sheet.');
}

function selectControl(project, sources, target, controls, input) {
  const invalid = () => {
    throw new Diagnostic('RG429', 'Supply sheetRevision with one selection or part tuple (or null) and optional preserveTargets.');
  };
  if (!plain(input, false) || !Object.hasOwn(input, 'sheetRevision')) invalid();
  const byPart = Object.hasOwn(input, 'part');
  if (byPart === Object.hasOwn(input, 'selection')) invalid();
  const requirement = partRequirement(input, byPart);
  const change = changeRequirement(input, byPart);
  const preserve = checkSheet(project, sources, target, input, byPart, invalid);
  const selection = byPart ? input.part : input.selection;
  if (selection === null) return decline('No control selected.');
  if (!plain(selection, true)) invalid();
  let control, value;
  if (byPart) {
    if (![3, 4].includes(selection.length) || selection.some(v => typeof v !== 'string') ||
        (selection.length === 4 && selection[2] !== 'by')) invalid();
    if (requirement) {
      const refusal = checkPart(project, sources, target, selection[0], requirement);
      if (refusal) return refusal;
    }
    const result = partChoice(partFields(project.program, target), controls, selection);
    if (change && !matchesChange(change, selection[1], result)) {
      return decline('The proposed field or value does not match requireChange.');
    }
    if (!result.control) return result;
    ({ control, value } = result);
  } else {
    if (selection.length !== 2 || typeof selection[0] !== 'string' ||
        !['boolean','number','string'].includes(typeof selection[1])) invalid();
    control = controls.find(c => c.id === selection[0]);
    if (!control) return decline('Choose an exact ID from this control sheet.');
    value = selection[1];
  }
  return checkedChoice(project, control, value, preserve);
}

function checkedChoice(project, control, value, preserve) {
  const { id } = control;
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

function controlEdit(project, sources, { id, path, readOnly }, value) {
  if (readOnly) return decline('This control belongs to a locked package.');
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
  return { offset, before, after };
}

export function proposeControl(project, sources, target, request) {
  const controls = targetControls(project, sources, target);
  let affected;
  const decision = typeof request === 'string'
    ? resolveDirection(controls, request, id => affected = affectedTargets(project.program, id), target, project.program.exports.keys(),
      project.program.exports.get(target).type)
    : selectControl(project, sources, target, controls, request);
  const guarded = typeof request !== 'string' && Object.hasOwn(request, 'requireChange');
  if (!decision.control) return { target, status: 'declined', ...decision, ...(guarded && { candidates: [] }) };
  const { control, value } = decision;
  const { id, name, path, type, sha256: expectedSha256 } = control;
  const decline = reason => guarded
    ? { target, status: 'declined', reason: 'Cannot propose the required change.', candidates: [] }
    : { target, status: 'declined', reason, candidates: [id] };
  const edit = controlEdit(project, sources, control, value);
  if (edit.reason) return decline(edit.reason);
  const { offset, before, after } = edit;
  return { status: 'proposed', target, id, name, path, type, value, expectedSha256,
    revision: controlRevision(project, sources, target, id, value), offset, before, after,
    affectedTargets: decision.affected ?? affected ?? affectedTargets(project.program, id) };
}

// Match the entire saved assembly before looking for editable bindings.
// In particular an extra fixed piece cannot be silently excluded.
export function proposePartSet(project, sources, target, input) {
  const invalid = () => {
    throw new Diagnostic('RG429', 'Supply a part sheetRevision, shape, current paint, count from 2 to 8 and a change with a value.');
  };
  const required = ['sheetRevision', 'shape', 'paint', 'count', 'change'];
  if (!plain(input, false, [...required, 'preserveTargets']) || !required.every(key => Object.hasOwn(input, key))) invalid();
  const { shape, paint, count, change } = input;
  if (!shapes.includes(shape) || (paint !== null && !isHex6(paint)) || !Number.isInteger(count) || count < 2 || count > 8 ||
      !validChange(change) || change.length < 2) invalid();
  const preserve = checkSheet(project, sources, target, input, true, invalid);
  const refuse = reason => ({ status: 'declined', target, reason });
  const space = partSpace(project, sources, target);
  if (!space.rows) return refuse(space.reason);
  const savedPaint = paint === null ? null : paint.toLowerCase();
  const matches = space.rows.filter(row => row[1] === shape && row[4] === savedPaint);
  if (matches.length !== count) return refuse('The number of parts with this shape and paint differs from count.');

  const controls = targetControls(project, sources, target);
  const fields = partFields(project.program, target);
  const affected = new Set(), edits = [];
  let path, expectedSha256;
  for (const [part] of matches) {
    const { control, value, reason } = partChoice(fields, controls, [part, ...change]);
    if (!control) return refuse(reason);
    const choice = checkedChoice(project, control, value, preserve);
    if (choice.reason) return refuse(choice.reason);
    if (path && control.path !== path) return refuse('All controls must be in one local module.');
    path = control.path;
    expectedSha256 = control.sha256;
    const edit = controlEdit(project, sources, control, value);
    if (edit.reason) return refuse(edit.reason);
    for (const name of choice.affected) affected.add(name);
    edits.push({ part, field: storedField(change[0]), value, declaration: control.name, ...edit });
  }
  edits.sort((a, b) => a.offset - b.offset);
  const source = sources.get(path);
  const bytes = edits.reduce((n, e) => n + Buffer.byteLength(e.after) - Buffer.byteLength(e.before), Buffer.byteLength(source));
  if (bytes > 256_000) return refuse('The edited module would exceed 256,000 bytes.');
  return { status: 'proposed', target, sheetRevision: input.sheetRevision, path, expectedSha256, edits,
    affectedTargets: Array.from(affected) };
}

// The checked controls are distinct literals. Apply from the end so a
// change in the spelling of one number leaves all earlier offsets valid.
export function applyPartSetPatch(source, { edits }) {
  return edits.reduceRight((text, edit) => applyControlPatch(text, edit), source);
}
