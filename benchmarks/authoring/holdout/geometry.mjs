// The only model input here is the evaluated mesh. Never take a plan, a role
// label, source order or a model-supplied part key as evidence of placement.
import { readFileSync } from 'node:fs';
import { briefs as pilot, family } from '../judge.mjs';
import { core } from '../../../src/project.mjs';
import { graphics } from '../../../src/artifacts.mjs';

export const briefs = JSON.parse(readFileSync(new URL('./briefs.json', import.meta.url)));
const tasks = new Map();
for (const track of ['simple', 'revisions', 'open']) {
  for (const brief of briefs[track]) tasks.set(brief.id, { ...brief, track });
}

export function taskFor(id) {
  const entry = tasks.get(id);
  if (!entry) throw Error('Unknown holdout task.');
  const base = tasks.get(entry.parent) ?? entry;
  return { ...entry, design: base.design ?? base.id };
}

const heights = {
  h1: [0.2, 0.4], h2: [0.8, 1.2], h3: [0.3, 0.6], h4: [1.5, 2.5],
  x1: [1.8, 2.6], x2: [0.3, 0.7],
};

// Look for analytic axes in the actual surfaces. An odd-sided upright
// cylinder's bounding-box midpoint can be offset from its circular axis.
function partInfo(part) {
  const shape = family(part), bounds = graphics.bounds([part]);
  const at = bounds.map(([a, b]) => (a + b) / 2);
  const size = bounds.map(([a, b]) => b - a);
  if (shape === 'sphere' || shape === 'cylinder') {
    const points = graphics.faces(part).flatMap(face => face.points);
    const bottom = points.filter(p => Math.abs(p[1] - bounds[1][0]) <= 1e-7);
    for (const i of [0, 2]) at[i] = bottom.reduce((sum, p) => sum + p[i], 0) / bottom.length;
    size[0] = size[2] = shape === 'sphere' ? size[1] : 2 * Math.max(...bottom.map(p =>
      Math.hypot(p[0] - at[0], p[2] - at[2])));
  }
  return { shape, color: part.color.toLowerCase(), at, size };
}

const equal = (a, b) => Math.abs(a - b) <= 0.001 + 1e-9;
const greater = (a, b) => a > b + 1e-7;
const dimensions = (a, b) => a.size.every((n, i) => equal(n, b.size[i]));
function contact(base, attached, axis, sign = 1) {
  return greater(sign * (attached.at[axis] - base.at[axis]), 0) &&
    base.at.every((x, i) => equal(attached.at[i] - x,
      i === axis ? sign * (base.size[i] + attached.size[i]) / 2 : 0));
}

const designs = {
  h1: {
    roles: [['box', '#34bf98'], ['sphere', '#d73662'], ['sphere', '#ffd24b']],
    check([body, left, right], require) {
      require(greater(body.size[0], body.size[1]), 'The mint box must be wider than tall.');
      require(dimensions(left, right), 'Use two equal-size spheres.');
      require([left, right].every(p => greater(body.size[1], p.size[1])), 'Both spheres must be shorter than the mint box.');
      require(contact(body, left, 0, -1), 'Center the raspberry sphere against the left face.');
      require(contact(body, right, 0), 'Center the lemon sphere against the right face.');
    },
  },
  h2: {
    roles: [['box', '#582f74'], ['sphere', '#ff7555'], ['sphere', '#ff7555'], ['box', '#ffeac7']],
    check([body, front, rear, grip], require) {
      require(dimensions(front, rear), 'Both lenses must have equal diameters.');
      require(contact(body, front, 2), 'Center the front lens against the +Z face of the plum box.');
      require(contact(body, rear, 2, -1), 'Center the rear lens against the -Z face of the plum box.');
      require(contact(body, grip, 0), 'Center the grip against the right face of the plum box.');
    },
  },
  h3: {
    roles: [['box', '#2259a3'], ...Array(3).fill(['cylinder', '#fff0c5'])],
    check([base, a, b, c], require) {
      const [w, h, d] = base.size;
      require(greater(w, h) && greater(d, h), 'The deck must be wider and deeper than tall.');
      require(dimensions(a, b) && dimensions(b, c) && dimensions(a, c), 'Use three matching button sizes.');
      require(contact(base, b, 1), 'Center the middle button directly on the deck.');
      require([a, b, c].every(p => equal(p.at[1] - p.size[1] / 2, base.at[1] + h / 2) &&
        equal(p.at[2], base.at[2]) && Math.abs(p.at[0] - base.at[0]) <= w / 2 + 0.001 + 1e-9),
      'Keep the button axes in a row along X over the deck, with bottoms touching the top face.');
      const gap = (p, q) => q.at[0] - p.at[0] - (q.size[0] + p.size[0]) / 2;
      require(greater(gap(a, b), 0) && greater(gap(b, c), 0) && equal(gap(a, b), gap(b, c)),
        'Use equal positive gaps between consecutive buttons.');
    },
  },
  h4: {
    roles: [['box', '#19284d'], ['box', '#a6b9d4'], ['box', '#a6b9d4'], ['cylinder', '#15adab'], ['sphere', '#ff872d']],
    check([hub, left, right, top, cap], require) {
      require(dimensions(left, right), 'Use two equal-size panels.');
      require([left, right].every(p => greater(p.size[0], p.size[1])), 'Make both panels wider than tall.');
      require(contact(hub, left, 0, -1) && contact(hub, right, 0), 'Center one panel against each X face of the hub.');
      require(contact(hub, top, 1), 'Center the upright cylinder on the hub.');
      require(contact(top, cap, 1), 'Center the orange sphere on the cylinder.');
    },
  },
};

const edits = {
  h2e: { 1: '#4ebcff' },
  h3e: { 1: '#a165e8', 2: '#a165e8', 3: '#a165e8' },
};

// Try all shape/color-compatible bijections (at most 3! in this suite).
// Every predicate must hold for a SINGLE assignment. Diagnostics reflect one
// minimum-error assignment, with a deterministic tie break for repair turns.
function match(task, parts) {
  const { roles, check } = designs[task.design];
  if (parts.length !== roles.length) return [`Use exactly ${roles.length} solid parts.`];
  const type = ({ shape, color }) => shape + ' ' + color;
  const requested = roles.map(([shape, color], i) => type({ shape, color: edits[task.id]?.[i] ?? color }));
  const actual = parts.map(type);
  if (actual.slice().sort().join() !== requested.slice().sort().join()) {
    return ['Required solid parts including repetitions are ' + requested.join(', ') + '.'];
  }
  const used = new Set(), selection = [];
  let best;
  function visit() {
    if (selection.length === requested.length) {
      const errors = [];
      check(selection, (valid, message) => { if (!valid) errors.push(message); });
      if (!best || errors.length < best.length ||
          (errors.length === best.length && errors.join() < best.join())) best = errors;
      return;
    }
    for (const [i, part] of parts.entries()) {
      if (used.has(i) || actual[i] !== requested[selection.length]) continue;
      used.add(i);
      selection.push(part);
      visit();
      selection.pop();
      used.delete(i);
    }
  }
  visit();
  return best;
}

export function inspectGeometry(mesh, task) {
  const errors = [], triangles = core.triangleCount(mesh);
  const bounds = graphics.bounds(mesh), height = bounds[1][1] - bounds[1][0];
  const [min, max] = heights[task.design];
  const parts = mesh.map(partInfo);
  if (mesh.length < 3 || mesh.length > pilot.trials.maxParts || triangles > pilot.trials.triangles) {
    errors.push('Use 3 to 24 solid parts and at most 20000 triangles.');
  }
  if (!(height >= min - 1e-7 && height <= max + 1e-7)) {
    errors.push(`Height ${Number(height.toFixed(6))} m must be in [${min},${max}] m.`);
  }
  if (task.track !== 'open') errors.push(...match(task, parts));
  return { errors, geometry: { bounds, triangles, parts } };
}
