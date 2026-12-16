// Discover relations in checked source. Only an explicit size adjustment
// needs the host's saved mesh. It checks the actual draft before returning.
import { types } from 'node:util';
import { graphics } from './artifacts.mjs';
import { reachable } from './compiler.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { parse } from './parser.mjs';
import { affectedTargets, controlRevision } from './project-controls.mjs';
import { core, hash } from './project.mjs';
import { readPlacement } from './placement-direction.mjs';
import { declarations, offsets } from './source-spans.mjs';

const faces = ['left', 'right', 'below', 'above', 'back', 'front'];
const primitives = ['box', 'roundedBox', 'sphere', 'wheel', 'cylinder', 'cone', 'torus'];
const identifier = name => typeof name === 'string' && /^[A-Za-z_]\w*$/.test(name) && !['true', 'false'].includes(name);
const argument = (node, index) => node?.bound.find(arg => arg.index === index)?.value;
const zero = node => node.kind === 'literal' ? node.value === 0 : node.kind === 'number' && Number(node.value) === 0;

// Only the members of the exported merge emit parts. A referenced anchor
// can be reachable from the target without belonging to that merge.
function placements(project, target) {
  const item = project.target(target);
  const { declarations } = project.program;
  const root = declarations.get(item.id);
  let merge = root.kind === 'const' && root.value;
  if (merge?.kind === 'method' && merge.name === 'fitSize') merge = merge.target;
  const list = merge?.kind === 'call' && merge.builtin === 'merge' && argument(merge, 0);
  if (item.type !== 'Mesh' || list?.kind !== 'list' || !list.items.length) {
    return { reason: 'Choose a Mesh export merging a list of named constants, optionally fitted with fitSize.' };
  }
  const limit = { reason: 'Choose a model of up to 24 parts including row copies.' };
  if (list.items.length > 24) return limit;
  const byId = new Map(), parts = new Map(), physical = new Set(), passive = [];
  let file;
  for (const ref of list.items) {
    const decl = ref.kind === 'name' && declarations.get(ref.binding);
    if (decl?.kind !== 'const' || !identifier(decl.name) || ref.name !== decl.name) {
      return { reason: 'Each merge member must directly name a part constant.' };
    }
    file ??= decl.loc.file;
    if (file.startsWith('@') || decl.loc.file !== file) {
      return { reason: 'Choose parts declared together in one writable module.' };
    }
    let node = decl.value;
    const methods = new Map();
    while (node.kind === 'method') {
      if (!['namedPart', 'paint', 'smooth', 'material', 'at', 'place', 'row'].includes(node.name) || methods.has(node.name)) {
        return { reason: 'Use a direct primitive with a single name and at most one placement.' };
      }
      if (node.name === 'row' && methods.has('namedPart')) {
        return { reason: 'Name the part before repeating it in a row.' };
      }
      methods.set(node.name, node);
      node = node.target;
    }
    if (node.kind !== 'call' || !primitives.includes(node.builtin)) {
      return { reason: 'Choose direct primitive declarations without aliases or recipes.' };
    }
    const name = argument(methods.get('namedPart'), 0);
    if (name?.kind !== 'string' || !core.validPartKey(name.value) || parts.has(name.value)) {
      return { reason: 'Give each part a distinct literal namedPart key.' };
    }
    const key = name.value;
    const row = methods.get('row'), count = argument(row, 0);
    if (row && (count.kind !== 'number' || Number(count.value) < 1)) {
      return { reason: 'Use a positive literal copy count for passive rows.' };
    }
    const copies = row ? Number(count.value) : 1;
    if (physical.size + copies > 24) return limit;
    for (let i = 1; i <= copies; i++) {
      const label = row ? `copy${i}/${key}` : key;
      if (!core.validPartKey(label) || physical.has(label)) return { reason: 'Row copies need distinct, valid part keys.' };
      physical.add(label);
      if (row) passive.push(label);
    }
    const place = methods.get('place'), anchor = argument(place, 0), face = argument(place, 1);
    if (place && (anchor.kind !== 'name' || face.kind !== 'string' || !faces.includes(face.value))) {
      return { reason: 'Each placement needs a direct anchor name and an explicit literal face.' };
    }
    if (place && (methods.has('at') || place.bound.some(({ index, value }) => index >= 2 && !zero(value)))) {
      return { reason: 'Use direct placements without an at offset, gap or alignment adjustment.' };
    }
    const part = { key, decl, row, anchor, face };
    byId.set(decl.id, part);
    parts.set(key, part);
  }
  for (const part of parts.values()) {
    if (!part.anchor) continue;
    const base = byId.get(part.anchor.binding);
    if (!base || base.row || part.anchor.name !== base.decl.name) {
      return { reason: 'Each anchor must be a single part in the exported merge.' };
    }
    part.support = base.key;
  }
  return { parts, passive, physical, root };
}

// The revision namespace is disjoint from control IDs (file#name).
const sheetHash = (project, sources, target) => controlRevision(project, sources, target, 'riffglass.placement-sheet/1', null);

export function placementSheet(project, sources, target, budget = Infinity) {
  const { parts, passive, reason } = placements(project, target);
  const sheet = { target, sheetRevision: sheetHash(project, sources, target), parts: [] };
  if (reason) sheet.reason = reason;
  else {
    for (const { key, row, support, face } of parts.values()) {
      if (!row) sheet.parts.push(support ? { key, support, side: face.value } : { key });
    }
    if (passive.length) sheet.passive = passive;
  }
  return Buffer.byteLength(JSON.stringify(sheet)) > budget ? null : sheet;
}

// Reject getters, proxies, unrecognized fields and sparse or extended arrays
// before reading the requested names, including preservation constraints.
function plain(value, array) {
  if (!value || typeof value !== 'object' || types.isProxy(value) || Array.isArray(value) !== array ||
      Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) return false;
  const keys = Reflect.ownKeys(value);
  if (array && (value.length > 32 || keys.length !== value.length + 1)) return false;
  return keys.every((key, index) => (array ? key === (index === value.length ? 'length' : String(index)) :
    ['sheetRevision', 'child', 'support', 'side', 'preserveTargets', 'move', 'keepPartSizes'].includes(key)) &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

function validateRequest(request, direction = false) {
  const invalid = () => { throw new Diagnostic('RG429', 'Give sheetRevision, child, support, side and optional preserveTargets.'); };
  if (!plain(request, false) || !Object.hasOwn(request, 'sheetRevision') ||
      typeof request.sheetRevision !== 'string' || !/^[0-9a-f]{64}$/.test(request.sheetRevision)) invalid();
  if (Object.hasOwn(request, 'keepPartSizes') && request.keepPartSizes !== true) {
    throw new Diagnostic('RG429', 'Set keepPartSizes to true or omit it.');
  }
  const fields = ['child', 'support', 'side'];
  if (direction) {
    if (fields.some(key => Object.hasOwn(request, key)) || typeof request.move !== 'string' ||
        !request.move.trim() || request.move.length > 512) {
      throw new Diagnostic('RG429', 'Give one placement direction in move, up to 512 characters, without typed fields.');
    }
  } else if (Object.hasOwn(request, 'move') ||
      fields.some(key => !Object.hasOwn(request, key) || typeof request[key] !== 'string')) invalid();
  const preserve = Object.hasOwn(request, 'preserveTargets') ? request.preserveTargets : [];
  if (!plain(preserve, true) || preserve.some(name => typeof name !== 'string') || new Set(preserve).size !== preserve.length) invalid();
  return preserve;
}

// Resolve text at preview time. Save operations accept the exact typed
// request returned by the review and never reinterpret instructions.
export function selectPlacement(project, sources, target, input) {
  if (!plain(input, false) || !Object.hasOwn(input, 'move')) return { request: input };
  const preserveTargets = validateRequest(input, true);
  const { sheetRevision, move } = input;
  const sheet = placementSheet(project, sources, target);
  if (sheet.sheetRevision !== sheetRevision) stale();
  const relation = readPlacement(sheet, move);
  if (!relation) return { status: 'declined', target, reason: sheet.reason ??
    'Give one changed relation with a placed part, a face and a named support. Use exact keys for ambiguous names.' };
  const request = { sheetRevision, ...relation };
  if (Object.hasOwn(input, 'preserveTargets')) request.preserveTargets = preserveTargets;
  if (Object.hasOwn(input, 'keepPartSizes')) request.keepPartSizes = true;
  return { request };
}

export function placementRevision(project, sources, target, request) {
  const preserve = validateRequest(request);
  const { sheetRevision, child, support, side } = request;
  const choice = [sheetRevision, child, support, side, preserve];
  if (Object.hasOwn(request, 'keepPartSizes')) choice.push(true);
  return controlRevision(project, sources, target, 'riffglass.placement/1', choice);
}

function stale() {
  throw new Diagnostic('RG411', 'The placement source changed. Review the current sheet and preview again.');
}

const axes = ['width', 'height', 'depth'];
const validSize = n => Number.isFinite(n) && n >= 0.001 && n <= 1000;

// Use the same token in the checked declaration and in the source reparse.
// Parentheses, reordered labels, comments and the axis spelling stay intact.
function fitToken(call, starts) {
  if (call?.kind !== 'method' || call.name !== 'fitSize' ||
      call.target.kind !== 'call' || call.target.callee.name !== 'merge') return;
  const arg = (name, index) => call.args.find((a, i) => a.name ? a.name === name : i === index)?.value;
  const size = arg('size', 0), axis = arg('axis', 1);
  if (size?.kind !== 'number' || size.unit !== 'm' || !validSize(Number(size.value)) ||
      axis && (axis.kind !== 'string' || !axes.includes(axis.value))) return;
  const { line, column } = size.loc;
  return { axis: axis?.value ?? 'height', offset: starts[line - 1] + column - 1, before: size.value + 'm' };
}

// Uniform positive scale commutes with a centered, zero-gap placement.
// Project the whole moving branch on the fitted axis in saved metres.
// A relation-only draft could exceed the scale limits before correction.
function adjustFit(root, physical, source, starts, proposal, getSavedPlan) {
  const token = fitToken(root.value, starts);
  if (!token || root.loc.file !== proposal.path) {
    return { reason: 'Use a literal fitSize in metres and a literal or default axis in the same module as the child.' };
  }
  const { axis, offset, before } = token;
  if (source.slice(offset, offset + before.length) !== before) stale();
  const plan = typeof getSavedPlan === 'function' && getSavedPlan();
  const mesh = plan?.value;
  const mismatch = { reason: 'Use the current fitted mesh and its complete set of named parts.' };
  if (!Array.isArray(mesh) || mesh.length !== physical.size ||
      mesh.some(p => !physical.has(p?.key)) || new Set(mesh.map(p => p.key)).size !== mesh.length ||
      core.triangleCount(mesh) > 65_536) return mismatch;
  const index = axes.indexOf(axis);
  const { ends, original } = projected(mesh, index, proposal);
  const eps = Math.max(1e-14, 64 * Number.EPSILON * Math.max(...original.map(Math.abs), ...ends.map(Math.abs)));
  const size = Number(before.slice(0, -1)), extent = span(ends);
  if (!Number.isFinite(extent) || Math.abs(span(original) - size) > eps) return mismatch;
  if (Math.abs(extent - size) <= eps) return {};

  // At an inclusive scale limit, rounding the edited dimension to a short
  // decimal can push the compiled quotient just outside the legal range.
  // Inspect the saved evaluator's cached, unscaled parts and choose an
  // interior representable size only when the short literal would fail.
  const members = argument(root.value.target, 0).items;
  const raw = members.flatMap(ref => plan.evaluator.evaluate(ref.binding));
  const length = span(projected(raw, index, proposal).ends);
  let after = Number(extent.toPrecision(15));
  if (!validSize(after)) return { reason: 'Keeping part sizes would put the fitted size outside 0.001m to 1000m.' };
  if (!validSize(after / length)) {
    const inward = after / length < 0.001 ? 1 : -1;
    const adjusted = extent * (1 + inward * 2 * Number.EPSILON);
    if (!validSize(adjusted) || !validSize(adjusted / length)) {
      return { reason: 'No fitted size preserves the current pieces within the scale limits.' };
    }
    after = adjusted;
  }
  return { fit: { axis, before: size, after, declaration: root.name }, edit: { offset, before, after: after + 'm' } };
}

const span = values => Math.max(...values) - Math.min(...values);

function projected(mesh, index, proposal) {
  const face = faces.indexOf(proposal.side);
  const bounds = new Map(mesh.map(p => [p.key, graphics.bounds([p])[index]]));
  const [a, b] = bounds.get(proposal.child), [c, d] = bounds.get(proposal.support);
  const shift = index !== (face >> 1) ? ((c - a) + (d - b)) / 2 : face % 2 ? d - a : c - b;
  const moving = new Set([proposal.child, ...proposal.followers]);
  const ends = [...bounds].flatMap(([key, pair]) => moving.has(key) ? pair.map(v => v + shift) : pair);
  const original = [...bounds.values()].flat();
  return { ends, original };
}

// For use with a freshly resolved proposal. The save path must regenerate
// the edits from the reviewed request, never accept patches from the caller.
export function applyPlacementPatch(source, { target, path, declaration, expectedSha256, edits, side, fit, keepPartSizes }) {
  if (typeof source !== 'string' || !source.isWellFormed() || hash(source) !== expectedSha256 ||
      !Array.isArray(edits) || !(fit === undefined ? [1, 2] : [2, 3]).includes(edits.length)) stale();
  const scope = declarations(path, source).find(d => d.kind === 'const' && d.name === declaration);
  if (!scope) stale();
  let token;
  if (fit !== undefined) {
    if (keepPartSizes !== true || !fit || !validSize(fit.after) || fit.after === fit.before ||
        fit.declaration !== target || fit.declaration === declaration) stale();
    const model = parse(path, source).find(d => d.kind === 'const' && d.name === fit.declaration);
    token = fitToken(model?.value, offsets(source));
    if (!token || token.axis !== fit.axis || Number(token.before.slice(0, -1)) !== fit.before) stale();
  }
  let cursor = 0, text = '';
  for (const { offset, before, after } of edits) {
    if (typeof before !== 'string' || !before || before === after || !Number.isSafeInteger(offset) ||
        offset < cursor || source.slice(offset, offset + before.length) !== before) stale();
    if (offset === token?.offset) {
      if (before !== token.before || after !== fit.after + 'm') stale();
      token = undefined;
    } else {
      if (offset < scope.start || offset + before.length > scope.end) stale();
      if (before.startsWith('"') ? !faces.includes(side) || after !== JSON.stringify(side) :
        !identifier(before) || !identifier(after)) stale();
    }
    text += source.slice(cursor, offset) + after;
    cursor = offset + before.length;
  }
  if (token) stale();
  return text + source.slice(cursor);
}

export function proposePlacement(project, sources, target, request, getSavedPlan) {
  const preserve = validateRequest(request);
  const { child, support, side, sheetRevision } = request;
  if (sheetHash(project, sources, target) !== sheetRevision) stale();
  const decline = reason => ({ status: 'declined', target, reason });
  const { parts, physical, root, reason } = placements(project, target);
  if (reason) return decline(reason);
  const part = parts.get(child), base = parts.get(support);
  if (!part?.anchor || part.row || !base || base.row) return decline('Choose a placed child and a single support from the sheet.');
  if (!faces.includes(side)) return decline('Choose left, right, below, above, back or front.');
  if (part.support === support && part.face.value === side) return decline('The relation is already set.');
  if (reachable(project.program, base.decl.id).has(part.decl.id)) return decline('That support would create a cycle.');
  const branch = new Set([child]);
  for (const key of branch) for (const other of parts.values()) {
    if (other.support !== key) continue;
    if (other.row) return decline('Moving this part would also move a passive row.');
    branch.add(other.key);
  }
  const affected = affectedTargets(project.program, part.decl.id);
  if (preserve.some(name => !project.program.exports.has(name) || affected.includes(name))) {
    return decline('An export marked for preservation is unknown or depends on this part.');
  }

  const path = part.decl.loc.file, source = sources.get(path);
  if (typeof source !== 'string') stale();
  const starts = offsets(source), edits = [];
  // Argument locations address the actual tokens even for reordered labels,
  // comments and redundant parentheses. Keep an unchanged escaped face verbatim.
  for (const [arg, after] of [[part.anchor, base.decl.name], [part.face, JSON.stringify(side)]]) {
    const { line, column, length, file } = arg.loc;
    const offset = starts[line - 1] + column - 1;
    const before = source.slice(offset, offset + length);
    if (file !== path) stale();
    if (arg === part.anchor) {
      if (before !== arg.name) stale();
      if (before === after) continue;
    } else {
      let value;
      try { value = JSON.parse(before); } catch { stale(); }
      if (value !== arg.value) stale();
      if (value === side) continue;
    }
    edits.push({ offset, before, after });
  }
  const proposal = { status: 'proposed', target, sheetRevision, child, support, side, previous: { support: part.support, side: part.face.value },
    followers: [...branch].slice(1), affectedTargets: affected, path, declaration: part.decl.name, expectedSha256: hash(source),
    revision: placementRevision(project, sources, target, request), edits };
  if (Object.hasOwn(request, 'keepPartSizes')) {
    proposal.keepPartSizes = true;
    if (root.value.kind === 'method') {
      const { fit, edit, reason } = adjustFit(root, physical, source, starts, proposal, getSavedPlan);
      if (reason) return decline(reason);
      if (fit) {
        proposal.fit = fit;
        edits.push(edit);
      }
    }
  }
  edits.sort((a, b) => a.offset - b.offset);
  if (Buffer.byteLength(applyPlacementPatch(source, proposal)) > 256_000) return decline('The edited module would exceed 256,000 bytes.');
  return proposal;
}
