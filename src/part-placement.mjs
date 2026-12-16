// Discover existing relations in checked source. No plan reconstruction or
// evaluation here. The preview host checks the actual saved and draft meshes.
import { types } from 'node:util';
import { reachable } from './compiler.mjs';
import { Diagnostic } from './diagnostic.mjs';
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
  return { parts, passive };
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
    ['sheetRevision', 'child', 'support', 'side', 'preserveTargets', 'move'].includes(key)) &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

function validateRequest(request, direction = false) {
  const invalid = () => { throw new Diagnostic('RG429', 'Give sheetRevision, child, support, side and optional preserveTargets.'); };
  if (!plain(request, false) || !Object.hasOwn(request, 'sheetRevision') ||
      typeof request.sheetRevision !== 'string' || !/^[0-9a-f]{64}$/.test(request.sheetRevision)) invalid();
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
  return { request };
}

export function placementRevision(project, sources, target, request) {
  const preserve = validateRequest(request);
  const { sheetRevision, child, support, side } = request;
  return controlRevision(project, sources, target, 'riffglass.placement/1',
    [sheetRevision, child, support, side, preserve]);
}

function stale() {
  throw new Diagnostic('RG411', 'The placement source changed. Review the current sheet and preview again.');
}

// For use with a freshly resolved proposal. The save path must regenerate
// the edits from the reviewed request, never accept patches from the caller.
export function applyPlacementPatch(source, { path, declaration, expectedSha256, edits, side }) {
  if (typeof source !== 'string' || !source.isWellFormed() || hash(source) !== expectedSha256 ||
      !Array.isArray(edits) || ![1, 2].includes(edits.length)) stale();
  const scope = declarations(path, source).find(d => d.kind === 'const' && d.name === declaration);
  if (!scope) stale();
  let cursor = 0, text = '';
  for (const { offset, before, after } of edits) {
    if (typeof before !== 'string' || !before || before === after || !Number.isSafeInteger(offset) ||
        offset < scope.start || offset < cursor || offset + before.length > scope.end ||
        source.slice(offset, offset + before.length) !== before) stale();
    if (before.startsWith('"') ? !faces.includes(side) || after !== JSON.stringify(side) :
      !identifier(before) || !identifier(after)) stale();
    text += source.slice(cursor, offset) + after;
    cursor = offset + before.length;
  }
  return text + source.slice(cursor);
}

export function proposePlacement(project, sources, target, request) {
  const preserve = validateRequest(request);
  const { child, support, side, sheetRevision } = request;
  if (sheetHash(project, sources, target) !== sheetRevision) stale();
  const decline = reason => ({ status: 'declined', target, reason });
  const { parts, reason } = placements(project, target);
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
  edits.sort((a, b) => a.offset - b.offset);
  const proposal = { status: 'proposed', target, sheetRevision, child, support, side, previous: { support: part.support, side: part.face.value },
    followers: [...branch].slice(1), affectedTargets: affected, path, declaration: part.decl.name, expectedSha256: hash(source),
    revision: placementRevision(project, sources, target, request), edits };
  if (Buffer.byteLength(applyPlacementPatch(source, proposal)) > 256_000) return decline('The edited module would exceed 256,000 bytes.');
  return proposal;
}
