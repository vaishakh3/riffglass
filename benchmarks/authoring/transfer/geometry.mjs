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
  t1: [0.5, 0.8], t2: [0.3, 0.5], t3: [0.4, 0.7], t4: [0.6, 1],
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

const edits = { t1e: { 2: '#73dbea' }, t2e: { 1: '#f65a54', 2: '#f65a54' } };

const designs = {
  t1: {
    roles: [['cylinder', '#f09732'], ['box', '#283457'], ['sphere', '#39ba95']],
    check([shade, cap, pendant], require) {
      require(greater(shade.size[1], shade.size[0]), 'Make the shade taller than its diameter.');
      require(contact(shade, cap, 1), 'Center the cap on the shade top.');
      require(contact(shade, pendant, 1, -1), 'Center the pendant against the bottom of the shade.');
    },
  },
  t2: {
    roles: [['box', '#9851cb'], ['box', '#f6bb32'], ['box', '#f6bb32'], ['sphere', '#fcf8ee']],
    check([body, a, b, eye], require) {
      const [x, y, z] = body.at;
      require(greater(body.size[0], body.size[1]), 'Make the body wider than tall.');
      require(contact(body, eye, 2), 'Center the eye against the front face.');
      require(dimensions(a, b), 'Match both feet in all dimensions.');
      require(equal((a.at[0] + b.at[0]) / 2, x) && greater(b.at[0] - a.at[0], (a.size[0] + b.size[0]) / 2),
        'Leave a clear gap in a row centered along X.');
      require([a, b].every(foot =>
        Math.abs(foot.at[0] - x) <= body.size[0] / 2 + 0.001 + 1e-9 &&
        equal(foot.at[2], z) && greater(y, foot.at[1]) &&
        equal(foot.at[1] + foot.size[1] / 2, y - body.size[1] / 2)),
      'Touch both feet to the underside with centers beneath the body.');
    },
  },
  t3: {
    roles: [['box', '#3b5167'], ['box', '#cd704c'], ['cylinder', '#ffecaf']],
    check([tank, spout, nozzle], require) {
      require(contact(tank, spout, 0), 'Center the spout against the right face of the tank.');
      require(contact(spout, nozzle, 1, -1), 'Center the upright nozzle on the underside of the spout.');
      require(greater(spout.size[0], nozzle.size[0]), 'The spout width must exceed the nozzle diameter.');
    },
  },
  t4: {
    roles: [['box', '#c83553'], ['box', '#3472bd'], ['cylinder', '#252838'], ['sphere', '#ff982d']],
    check([engine, wagon, stack, lamp], require) {
      require(contact(engine, wagon, 2, -1), 'Center the wagon against the back of the engine.');
      require(contact(engine, stack, 1), 'Center the upright stack on the engine top.');
      require(contact(wagon, lamp, 2, -1), 'Center the lamp against the back of the wagon.');
    },
  },
};

// Try all shape/color-compatible bijections (at most 2! in this suite).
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
  errors.push(...match(task, parts));
  return { errors, geometry: { bounds, triangles, parts } };
}
