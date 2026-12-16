// The resolver limits source expressions to named primitives. Audit both
// evaluated meshes, including repeated siblings and the effect of fitSize.
import { isDeepStrictEqual } from 'node:util';
import { graphics } from './artifacts.mjs';
import { measurePartContacts, partContacts } from './part-contact.mjs';
import { core } from './project.mjs';

const sides = ['left', 'right', 'below', 'above', 'back', 'front'];
const vector = v => Array.isArray(v) && v.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
const close = (a, b, eps) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= eps);

function index(mesh) {
  if (!Array.isArray(mesh) || !mesh.length || mesh.length > 24) return;
  const parts = new Map();
  for (const part of mesh) {
    if (!core.validPartKey(part?.key) || parts.has(part.key) || !vector(part.center) || !vector(part.size)) return;
    if (part.kind === 'solid') {
      if (!Array.isArray(part.polygons) || !part.polygons.length || part.polygons.length > 4096) return;
      for (const face of part.polygons) {
        if (!Array.isArray(face) || face.length < 3 || face.length > 64) return;
        for (const point of face) if (!vector(point)) return;
      }
    } else if (part.kind === 'wheel') {
      if (!Number.isInteger(part.sides) || part.sides < 6 || part.sides > 64) return;
    } else if (part.kind !== 'box') return;
    parts.set(part.key, part);
  }
  if (core.triangleCount(mesh) <= 65_536) return parts;
}

// Scaling a placed solid rebuilds its local vertices. Allow coordinate
// roundoff while keeping face topology, UVs, normals and finishes exact.
function rigid(a, b, eps) {
  const { center, size, polygons = [], ...attributes } = a;
  const { center: ignored, size: nextSize, polygons: next = [], ...other } = b;
  return close(size, nextSize, eps) && polygons.length === next.length &&
    polygons.every((face, i) => face.length === next[i].length &&
      face.every((point, j) => close(point, next[i][j], eps))) &&
    isDeepStrictEqual(attributes, other);
}

// Surface sampling tolerances scale with the object's span and can
// exceed a thin part's entire thickness. Only allow floating-point
// roundoff in a separating axis, both before and after a move.
function external(a, b, state) {
  const eps = Math.max(a.eps, b.eps);
  return a[state].some(([lo, hi], i) => hi <= b[state][i][0] + eps || b[state][i][1] <= lo + eps);
}

// The contact tolerance admits small positive gaps. Penetration on the
// requested face can be no larger than coordinate roundoff.
function touchesFace(hit, subject, anchor, face) {
  const axis = face >> 1, positive = face % 2;
  const gap = (positive ? 1 : -1) * (subject.after[axis][1 - positive] - anchor.after[axis][positive]);
  return hit.kind === 'touch' && hit.touchAxes?.length === 1 && hit.touchAxes[0] === 'xyz'[axis] &&
    gap >= -Math.max(subject.eps, anchor.eps) && gap <= hit.tolerance;
}

// An internal tangency also has zero surface distance. Require opposite
// world bounds to meet for every draft touch. For contacts across the
// moving boundary, verify that each secondary pair already touched.
function secondary(contacts, rows, moving, child, support) {
  let budget = 120_000;
  for (const { parts, kind, touchAxes } of contacts) {
    if (kind !== 'touch') continue;
    const [a, b] = parts;
    const left = rows.get(a), right = rows.get(b);
    if (!touchAxes?.length || !external(left, right, 'after')) return { parts, kind: 'unverified-touch' };
    if (moving.has(a) === moving.has(b) || (parts.includes(child) && parts.includes(support))) continue;
    if (budget <= 0) return { parts, kind: 'unchecked' };
    const prior = partContacts(parts.map(key => rows.get(key).saved), parts);
    budget -= prior.tests;
    const hit = prior.shown[0];
    if (prior.unchecked) return { parts, kind: 'unchecked' };
    if (hit?.kind !== 'touch') return { parts, kind: 'new-touch' };
    if (!hit.touchAxes?.length || !external(left, right, 'before')) return { parts, kind: 'unverified-touch' };
  }
}

export function auditPlacement(savedMesh, draftMesh, { child, support, side, followers = [] }) {
  const moved = [], changed = [], unexpected = [], reasons = [];
  const audit = { eligible: false, units: 'm', moved, changed, unexpected, reasons };
  const saved = index(savedMesh), draft = index(draftMesh);
  if (!saved || !draft) {
    reasons.push('Use up to 24 uniquely named pieces and 65,536 triangles per mesh.');
    return audit;
  }
  for (const key of saved.keys()) if (!draft.has(key)) unexpected.push(key);
  for (const key of draft.keys()) if (!saved.has(key)) unexpected.push(key);
  const face = sides.indexOf(side);
  if (unexpected.length || face < 0 || !draft.has(support) || !Array.isArray(followers) || followers.length > 22 ||
      new Set([child, support, ...followers]).size !== followers.length + 2 ||
      ![child, ...followers].every(key => draft.has(key))) {
    reasons.push('The requested relation and part keys must match both meshes.');
    return audit;
  }

  const moving = new Set([child, ...followers]);
  const rows = new Map();
  for (const [key, a] of saved) {
    const b = draft.get(key);
    const before = graphics.bounds([a]), after = graphics.bounds([b]);
    const scale = Math.max(...before.flat().map(Math.abs), ...after.flat().map(Math.abs));
    const eps = Math.max(1e-14, 64 * Number.EPSILON * scale);
    const delta = b.center.map((v, i) => v - a.center[i]);
    const translated = delta.some(v => Math.abs(v) > eps);
    const same = rigid(a, b, eps);
    if (translated) moved.push({ key, before, after, delta });
    if (!same) changed.push(key);
    if (!moving.has(key) && (translated || !same)) unexpected.push(key);
    rows.set(key, { saved: a, before, after, delta, eps, translated });
  }
  const subject = rows.get(child);
  if (!subject.translated) reasons.push('The child did not move.');
  for (const key of followers) {
    const row = rows.get(key);
    if (!row.translated || !close(row.delta, subject.delta, Math.max(row.eps, subject.eps))) unexpected.push(key);
  }
  if (changed.length) reasons.push('A piece changed shape, size or attributes.');
  if (unexpected.length) reasons.push('A follower shifted differently or another piece changed.');

  const pair = [child, support];
  const focused = partContacts(draftMesh, pair);
  const hit = focused.shown[0] ?? { parts: pair, kind: focused.separatedByBounds ? 'separated' : 'unchecked' };
  audit.contact = hit;
  if (!touchesFace(hit, subject, rows.get(support), face)) {
    reasons.push('Could not verify a touch on the requested support face.');
  }

  const { report, rows: contacts } = measurePartContacts(draftMesh, true);
  const { total, checked, separatedByBounds, unchecked, counts, shown } = report;
  audit.contacts = { total, checked, separatedByBounds, unchecked, counts };
  if (unchecked) reasons.push('Some draft contacts could not be checked.');
  if (counts.crossing || counts.coincident || counts.inside || counts.clearance) {
    // The report orders these risks ahead of ordinary gaps and touches.
    const { parts, kind } = shown[0];
    audit.risk = { parts, kind };
    reasons.push('The draft contains an overlap or inconclusive clearance.');
  }
  if (!reasons.length) {
    const risk = secondary(contacts, rows, moving, child, support);
    if (risk) {
      audit.risk = risk;
      reasons.push(risk.kind === 'new-touch' ? 'Another pair began touching.' :
        risk.kind === 'unverified-touch' ? 'Could not verify an external touch.' : 'Could not verify a secondary contact.');
    }
  }
  audit.eligible = reasons.length === 0;
  return audit;
}

// Named layouts are single-support trees, up to 24 physical pieces. A
// repeated group has one editable ID and a different key for every copy.
export function auditLayout(mesh, plan) {
  const pieces = new Map();
  for (const { id, place, row } of plan.parts) {
    for (let i = 1; i <= (row?.count ?? 1); i++) {
      const key = row ? 'copy' + i + '/' + id : id;
      pieces.set(key, { id, key, ...(place && { on: place.part, side: place.side }),
        ...(row && { axis: row.axis ?? 'x' }) });
    }
  }
  // Keep the measurement budget and finding order independent of input order.
  const [root, ...others] = pieces.keys();
  const keys = [root, ...others.sort()];
  const parts = new Map(mesh.map(part => [part.key, part]));
  const ordered = keys.map(key => parts.get(key));
  const bounds = ordered.map(part => {
    const box = graphics.bounds([part]);
    return { after: box, center: box.map(([lo, hi]) => (lo + hi) / 2),
      eps: Math.max(1e-14, 64 * Number.EPSILON * Math.max(...box.flat().map(Math.abs))) };
  });
  const { report, rows, pending } = measurePartContacts(ordered, true, { includePending: true });
  const { total, checked, separatedByBounds, unchecked, tests } = report;
  const pair = ([a, b]) => a + ':' + b; // Layout IDs cannot contain a colon.
  const measured = new Map(rows.map(row => [pair(row.parts), row]));
  const unknown = new Set(pending.map(pair));
  const issues = [];
  let verified = 0, otherTouches = 0, incomplete = false;
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = pieces.get(keys[i]), b = pieces.get(keys[j]);
    const id = pair([a.key, b.key]);
    const hit = measured.get(id);
    const contact = hit?.kind ?? (unknown.has(id) ? 'unchecked' : 'separated');
    const same = close(bounds[i].center, bounds[j].center, Math.max(bounds[i].eps, bounds[j].eps));
    const child = a.on === b.key ? a : b.on === a.key ? b : null;
    const face = child && sides.indexOf(child.side);
    const axes = hit?.touchAxes ?? [];
    const outside = axes.length && external(bounds[i], bounds[j], 'after');
    let kind;
    if (contact === 'unchecked' || contact === 'clearance' || (contact === 'touch' && !outside)) {
      incomplete = true;
      kind = 'unverified';
    } else if (['coincident', 'crossing', 'inside'].includes(contact)) kind = 'overlap';
    else if (child) {
      if (contact !== 'touch') kind = 'support-gap';
      else if (!touchesFace(hit, bounds[child === a ? i : j], bounds[child === a ? j : i], face)) {
        incomplete = true;
        kind = 'support-axis';
      } else verified++;
    } else if (contact === 'touch') otherTouches++; // A neighboring edge may legally meet.
    if (same) kind = 'shared-center'; // A shared center alone does not establish overlap.
    if (kind) issues.push({ kind, parts: [a, b], contact,
      ...(same && { center: bounds[i].center.map(n => Number(n.toPrecision(12))) }),
      ...(child && { expectedAxis: 'xyz'[face >> 1] }),
      ...(axes.length && { touchAxes: axes }),
      ...(hit?.distance > 0 && { distance: hit.distance }) });
  }
  const hints = {
    'shared-center': 'Check on and side for both IDs. If stacked, attach the outer piece to the nearer one.',
    overlap: 'Check both supports, faces and proportions. Check the axis of any row.',
    'support-gap': 'The surfaces miss. Check the support shape and the face named by side.',
    'support-axis': 'Compare the measured axes with the requested support face.',
    unverified: 'Inspect the two exact mesh keys together with a focused contact query.',
  };
  const priority = Object.keys(hints);
  issues.sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind));
  return {
    status: incomplete ? 'incomplete' : issues.length ? 'review' : 'clear',
    units: 'm', attachments: { total: keys.length - 1, verified }, otherTouches,
    contacts: { total, checked, separatedByBounds, unchecked, tests },
    totalIssues: issues.length, issues: issues.slice(0, 6),
    ...(issues.length && { hint: hints[issues[0].kind] }),
  };
}
