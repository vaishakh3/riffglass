// No project, model or renderer calls. Only the English request reaches
// the reader. The answer key is consulted afterwards on the host.
import { createHash } from 'node:crypto';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
const sides = ['left', 'right', 'below', 'above', 'back', 'front'];
const axes = 'xyz';
const shapes = ['box', 'cylinder', 'sphere', 'cone', 'torus'];
const name = s => typeof s === 'string' && s.length <= 128 && /[a-z0-9]/i.test(s);
const record = (row, fields) => row && typeof row === 'object' && !Array.isArray(row) &&
  Object.keys(row).every(key => fields.includes(key));
const count = part => part.row?.count ?? part.radial?.count ?? 1;
const middle = ([lo, hi]) => (lo + hi) / 2;

export function validate(cases) {
  if (!Array.isArray(cases) || cases.length < 1 || cases.length > 1024) throw Error('Expected 1–1024 cases.');
  const ids = new Set();
  for (const [i, row] of cases.entries()) {
    const bad = () => { throw Error('Invalid case at index ' + i + '.'); };
    if (!record(row, ['id', 'text', 'expected']) || (!name(row.id) && !Number.isSafeInteger(row.id)) ||
        ids.has(String(row.id)) || typeof row.text !== 'string' || !row.text.trim() ||
        !row.text.isWellFormed() || row.text.includes('\0') || Buffer.byteLength(row.text) > 8192) bad();
    ids.add(String(row.id));
    const e = row.expected;
    if (e === null) continue;
    if (!record(e, ['anchor', 'parts']) || !name(e.anchor) || !Array.isArray(e.parts) ||
        e.parts.length < 1 || e.parts.length > 2) bad();
    let total = 1;
    for (const p of e.parts) {
      if (!record(p, ['name', 'shape', 'count', 'side', 'axis', 'bias']) || !name(p.name) ||
          !shapes.includes(p.shape) || !Number.isSafeInteger(p.count) || p.count < 1 ||
          (total += p.count) > 24 || !sides.includes(p.side) ||
          ![null, 'x', 'y', 'z'].includes(p.axis) || ![null, 'left', 'right'].includes(p.bias)) bad();
    }
  }
  return cases;
}

const words = s => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const plural = word => /[^aeiou]y$/.test(word) ? word.slice(0, -1) + 'ies' :
  /[sxz]$|ch$|sh$/.test(word) ? word + 'es' : word + 's';
const same = (a, b) => a === b || plural(a) === b || plural(b) === a;
const contains = (hay, needle) => hay.some((_, i) => i + needle.length <= hay.length &&
  needle.every((word, j) => same(hay[i + j], word)));

// At most six permutations. Prefer literal roles, then role words inside
// IDs, source spans, and unique clause swatches. A stronger level outweighs
// three weaker matches. Shape and count can break remaining ties. Never
// resolve an identity by side, placement graph, position or desired order.
function identify(text, draft, expected) {
  const { inventory, plan: { parts } } = draft;
  const goals = [{ name: expected.anchor, count: 1 }, ...expected.parts];
  if (parts.length !== goals.length) return { error: 'group-count' };
  const clauses = text.split(/[.;!?\r\n]/);
  const ranks = goals.map(goal => {
    const label = words(goal.name);
    const colors = new Set(clauses.filter(c => contains(words(c), label))
      .flatMap(c => c.toLowerCase().match(/#[a-f0-9]{6}\b/g) ?? []));
    return parts.map(p => {
      const id = words(p.id);
      if (contains(id, label)) return id.length === label.length ? 64 : 16;
      const entry = inventory.find(item => item.id === p.id);
      if (entry && contains(words(text.slice(entry.start, entry.end)), label)) return 4;
      return colors.size === 1 && colors.has(p.color.toLowerCase()) ? 1 : 0;
    });
  });
  const choices = [];
  function visit(path, score) {
    if (path.length === goals.length) return choices.push({ path, score });
    for (const [i, rank] of ranks[path.length].entries()) {
      if (!path.includes(i)) visit([...path, i], score + rank);
    }
  }
  visit([], 0);
  const high = Math.max(...choices.map(c => c.score));
  const matching = choices.filter(c => c.score === high && c.path.every((k, i) =>
    count(parts[k]) === goals[i].count && (!i || parts[k].shape === goals[i].shape)));
  if (!matching.length) return { error: 'shape-or-count' };
  if (matching.length > 1) return { error: 'ambiguous-identity' };
  return { groups: matching[0].path.map(k => parts[k]) };
}

// Geometry uses evaluated coordinates in metres, never nominal dimensions.
// The centre margin is proportional to the model and well above roundoff.
function inspect(mesh, groups, expected, engine, errors) {
  const bounds = mesh.map(p => engine.graphics.bounds([p]));
  const keys = mesh.map(p => p.key);
  const expectedKeys = groups.map(p => p.row ? Array.from({ length: count(p) }, (_, j) =>
    'copy' + (j + 1) + '/' + p.id) : [p.id]);
  if (new Set(keys).size !== keys.length || keys.length !== expectedKeys.flat().length ||
      expectedKeys.flat().some(key => !keys.includes(key))) {
    errors.add('mesh-count-or-keys');
    return { keys };
  }
  if (!bounds.every(box => box.length === 3 && box.every(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a))) {
    errors.add('invalid-bounds');
    return { keys };
  }
  const margin = Math.max(1e-12, ...engine.graphics.bounds(mesh).map(([a, b]) => (b - a) * 1e-7));
  const anchor = keys.indexOf(expectedKeys[0][0]), support = bounds[anchor];
  const contacts = [];
  let skippedByBounds = 0;
  function measure(i, j) {
    const pair = [keys[i], keys[j]];
    const result = engine.partContacts(mesh, pair);
    const hit = result.shown[0];
    if (result.checked !== 1 || result.unchecked !== 0 || !hit) {
      errors.add('inspection-limited');
      contacts.push({ pair, limited: result.limited ?? [] });
      return;
    }
    const { kind, distance, tolerance, touchAxes } = hit;
    contacts.push({ pair, kind, distance, tolerance, touchAxes });
    return hit;
  }
  for (const [n, goal] of expected.parts.entries()) {
    const indices = expectedKeys[n + 1].map(k => keys.indexOf(k));
    const normal = Math.floor(sides.indexOf(goal.side) / 2);
    const high = sides.indexOf(goal.side) % 2;
    for (const i of indices) {
      const hit = measure(anchor, i);
      if (!hit) continue;
      if (hit.kind !== 'touch') errors.add('support-' + hit.kind);
      // A coincident edge or corner does not establish a unique face.
      if (Math.abs(bounds[i][normal][1 - high] - support[normal][high]) > hit.tolerance ||
          (hit.kind === 'touch' && (hit.touchAxes?.length !== 1 || hit.touchAxes[0] !== axes[normal]))) {
        errors.add('measured-face');
      }
    }
    if (goal.axis && indices.length > 1) {
      const axis = axes.indexOf(goal.axis);
      for (let k = 0; k < 3; k++) {
        const centers = indices.map(i => middle(bounds[i][k])).sort((a, b) => a - b);
        if (k === axis ? centers.some((x, i) => i && x - centers[i - 1] <= margin) :
          centers.at(-1) - centers[0] > margin) errors.add('measured-axis');
      }
    }
    if (goal.bias) {
      const x = middle([Math.min(...indices.map(i => bounds[i][0][0])), Math.max(...indices.map(i => bounds[i][0][1]))]);
      if ((x - middle(support[0])) * (goal.bias === 'right' ? 1 : -1) <= margin) errors.add('measured-bias');
    }
  }
  // Include both pairs within one row and pairs crossing group boundaries.
  for (let i = 0; i < mesh.length; i++) for (let j = i + 1; j < mesh.length; j++) {
    if (i === anchor || j === anchor) continue;
    if (bounds[i].some(([lo, hi], k) => lo - bounds[j][k][1] > margin || bounds[j][k][0] - hi > margin)) {
      skippedByBounds++;
      continue;
    }
    const hit = measure(i, j);
    if (hit && hit.kind !== 'gap' && !(hit.kind === 'touch' && hit.touchAxes?.length)) errors.add('sibling-' + hit.kind);
  }
  return { keys, bounds, margin, contacts, skippedByBounds };
}

export function score({ text, expected }, reader, engine) {
  const out = { stages: [], errors: [] };
  let stage = 'draft';
  try {
    const draft = reader.draftModel(text);
    out.stages.push(stage);
    const { plan } = draft;
    out.plan = plan;
    stage = 'compose';
    const source = engine.composeModel(plan);
    out.source = sha256(source);
    out.stages.push(stage);
    stage = 'compile';
    const program = engine.compile('main.rg', () => source);
    const { id } = program.exports.get('Model');
    out.stages.push(stage);
    stage = 'evaluate';
    const mesh = engine.core.createEvaluator([...engine.reachable(program, id)]).evaluate(id);
    out.stages.push(stage);
    if (expected === null) return { ...out, pass: false, errors: ['accepted-negative'] };
    stage = 'identify';
    const { groups, error } = identify(text, draft, expected);
    if (error) return { ...out, pass: false, errors: [error] };
    out.groups = groups.map(p => p.id);
    out.stages.push(stage);
    const errors = new Set();
    for (const [i, goal] of expected.parts.entries()) {
      const p = groups[i + 1];
      if (p.place?.part !== groups[0].id || p.place.side !== goal.side) errors.add('plan-face');
      if (goal.axis && goal.count > 1 && (!p.row || (p.row.axis ?? 'x') !== goal.axis)) errors.add('plan-axis');
    }
    stage = 'inspect';
    out.inspection = inspect(mesh, groups, expected, engine, errors);
    if (!errors.has('inspection-limited') && out.inspection.contacts) out.stages.push(stage);
    out.errors = [...errors];
    return { ...out, pass: errors.size === 0 };
  } catch (error) {
    const refusal = stage === 'draft' && error instanceof reader.Diagnostic && error.code === 'RG448' &&
      error.context?.kind === 'model-brief' && !!error.message;
    out.diagnostic = { stage, code: error?.code, message: String(error?.message ?? error).slice(0, 500) };
    if (refusal) out.diagnostic.context = error.context;
    const pass = refusal && expected === null;
    return { ...out, pass, refused: refusal, errors: pass ? [] : [refusal ? 'refused-positive' : 'failed-' + stage] };
  }
}

const arms = ['before', 'after'];
function summarize(results) {
  const summary = { scheduled: results.length, completed: 0, passed: 0, refused: 0, stages: {}, errors: {} };
  function add(counts, key) { counts[key] = (counts[key] ?? 0) + 1; }
  for (const r of results) {
    if (!r.errors.some(s => s.startsWith('failed-') || s === 'inspection-limited')) summary.completed++;
    if (r.pass) summary.passed++;
    if (r.refused) summary.refused++;
    for (const stage of r.stages) add(summary.stages, stage);
    for (const error of r.errors) add(summary.errors, error);
  }
  return summary;
}

export function summary(rows) {
  function paired(selected) {
    const report = { both: [], gained: [], lost: [], neither: [] };
    for (const { id, before, after } of selected) {
      const bucket = before.pass ? (after.pass ? 'both' : 'lost') : (after.pass ? 'gained' : 'neither');
      report[bucket].push(id);
    }
    for (const arm of arms) report[arm] = summarize(selected.map(r => r[arm]));
    return { ...report, net: report.gained.length - report.lost.length };
  }
  const positive = paired(rows.filter(row => !row.negative));
  const negative = paired(rows.filter(row => row.negative));
  const complete = [positive, negative].every(track => track.before.scheduled > 0 &&
    arms.every(arm => track[arm].completed === track[arm].scheduled));
  const met = complete && positive.net >= 6 && negative.lost.length === 0;
  return { met, complete, positive, negative };
}

export function compare(cases, readers, engine) {
  const rows = validate(cases).map((row, i) => {
    const pair = { id: row.id, negative: row.expected === null };
    for (const arm of i % 2 ? ['after', 'before'] : arms) pair[arm] = score(row, readers[arm], engine);
    return pair;
  });
  return { summary: summary(rows), rows };
}
