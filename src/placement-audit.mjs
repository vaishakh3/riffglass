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
  const axis = face >> 1, positive = face % 2, anchor = rows.get(support);
  // The contact tolerance admits small positive gaps. Penetration on
  // the requested face can be no larger than coordinate roundoff.
  const gap = (positive ? 1 : -1) * (subject.after[axis][1 - positive] - anchor.after[axis][positive]);
  if (hit.kind !== 'touch' || hit.touchAxes?.length !== 1 || hit.touchAxes[0] !== 'xyz'[axis] ||
      gap < -Math.max(subject.eps, anchor.eps) || gap > hit.tolerance) {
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
