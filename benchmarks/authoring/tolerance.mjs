// Retrospective sensitivity check for archived, completed pilot reports.
// Data only. No calls to the judge, inference, compiler or renderers.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sha = data => createHash('sha256').update(data).digest('hex');
const briefBytes = readFileSync(new URL('./briefs.json', import.meta.url));
const { simple, trials } = JSON.parse(briefBytes);
const eps = 1e-7, direction = 0.001;
const requireValue = (ok, reason) => { if (!ok) throw new Error(reason); };
const vector = (v, n) => Array.isArray(v) && v.length === n && Array.from(v).every(Number.isFinite);

// Compare two rules on identical, full precision measurements. Only
// report tiny *positive* margins which would change an individual claim.
export function geometryMargins(task, geometry) {
  const brief = simple.find(t => t.id === task);
  requireValue(brief, 'Unknown pilot task');
  const { bounds, parts, triangles } = geometry ?? {};
  requireValue(Array.isArray(parts) && parts.length && Number.isSafeInteger(triangles) && triangles > 0, 'Invalid part or triangle data');
  for (const p of parts) {
    requireValue(typeof p?.shape === 'string' && p.shape && typeof p.color === 'string' && /^#[a-f0-9]{6}$/.test(p.color) &&
      vector(p.at, 3) && vector(p.size, 3) && p.size.every(s => s > 0), 'Invalid shape, color, center or size');
  }
  requireValue(Array.isArray(bounds) && bounds.length === 3, 'Expected three bounds');
  const extent = [];
  for (const [i, limits] of bounds.entries()) {
    requireValue(vector(limits, 2) && limits[1] > limits[0], 'Invalid bounds');
    let low = Infinity, high = -Infinity;
    for (const p of parts) {
      low = Math.min(low, p.at[i] - p.size[i] / 2);
      high = Math.max(high, p.at[i] + p.size[i] / 2);
    }
    requireValue(Math.abs(low - limits[0]) <= eps && Math.abs(high - limits[1]) <= eps, 'Part extents disagree with bounds');
    const span = limits[1] - limits[0];
    requireValue(Number.isFinite(span), 'Nonfinite extent');
    extent.push(span);
  }
  const [width, height] = extent;
  const used = new Set();
  // As in the frozen contract, each role consumes its first unused match.
  const roles = brief.parts.map(([shape, color]) => {
    const i = parts.findIndex((p, i) => p.shape === shape && p.color === color && !used.has(i));
    if (i !== -1) used.add(i);
    return parts[i];
  });
  const complete = roles.every(Boolean);
  let strict = complete && parts.length >= 3 && parts.length <= trials.maxParts && triangles <= trials.triangles &&
    height >= brief.height[0] - eps && height <= brief.height[1] + eps;
  const sensitive = [];
  function compare(claim, higher, lower, dimension = false, originalMin = 0) {
    const deltaM = higher - lower;
    requireValue(Number.isFinite(deltaM), 'Nonfinite comparison');
    if (deltaM <= originalMin) strict = false;
    else if (dimension ? deltaM <= eps : deltaM + eps < direction) {
      sensitive.push({ claim, higher, lower, deltaM });
    }
  }
  const size = (claim, a, b) => compare(claim, a, b, true);
  if (complete) {
    const [a, b, c, tab] = roles;
    if (task === 'buoy') {
      compare('upper above base', b.at[1], a.at[1]);
      compare('sphere above upper', c.at[1], b.at[1]);
      size('base wider than upper', a.size[0], b.size[0]);
      const offset = Math.max(Math.abs(tab.at[0] - a.at[0]), Math.abs(tab.at[2] - a.at[2]));
      compare('tab offset in X or Z', offset, 0, false, eps);
    } else if (task === 'signal') {
      compare('post above base', b.at[1], a.at[1]);
      compare('board above post', c.at[1], b.at[1]);
      compare('board right of post', c.at[0], b.at[0]);
      size('base wider than post', a.size[0], b.size[0]);
      size('post taller than wide', b.size[1], b.size[0]);
      size('board wider than post', c.size[0], b.size[0]);
    } else if (task === 'stool') {
      const [l, r] = b.at[0] < c.at[0] ? [b, c] : [c, b];
      size('bench wider than tall', width, height);
      compare('left of origin', 0, l.at[0]);
      compare('right of origin', r.at[0], 0);
      compare('support clearance', r.at[0] - r.size[0] / 2, l.at[0] + l.size[0] / 2);
      compare('seat above left', a.at[1], l.at[1]);
      compare('seat above right', a.at[1], r.at[1]);
    } else throw new Error('No numerical checks for this task');
  }
  return { strict, meetsMargins: strict && !sensitive.length, sensitive };
}

function totals(records) {
  const count = fn => records.filter(fn).length;
  const unknown = records.filter(r => r.unavailable);
  const unavailable = Object.create(null);
  for (const r of unknown) unavailable[r.unavailable] = (unavailable[r.unavailable] ?? 0) + 1;
  return {
    n: records.length, measured: count(r => r.result), unavailable: { ...unavailable }, errors: count(r => r.error),
    recordedAsset: count(r => r.asset), recordedDelivery: count(r => r.passed),
    replayAsset: count(r => r.result?.strict), meetsMargins: count(r => r.result?.meetsMargins),
    deliveriesMeetingMargins: count(r => r.passed && r.result?.meetsMargins),
  };
}

export function auditPilot(report) {
  const study = report?.schema === 'riffglass.study/1';
  requireValue((study && report.suite === 'pilot') || report?.schema === 'riffglass.pilot/1', 'Expected a pilot report');
  requireValue(report.complete === true && Array.isArray(report.cases) && report.cases.length, 'Expected a complete report with cases');
  const prefix = study ? 'benchmarks/authoring/' : '';
  requireValue(report.files?.[prefix + 'briefs.json'] === sha(briefBytes) &&
    report.limits?.maxParts === trials.maxParts && report.limits.triangles === trials.triangles, 'Different pilot contract');
  const modes = new Map(), seen = new Set();
  const key = ({ task, mode, seed }) => JSON.stringify([task, mode, seed]);
  const scheduled = study ? report.schedule : Object.keys(report.prompts ?? {}).flatMap(mode =>
    trials.pilot.flatMap(task => trials.seeds.map(seed => ({ task, mode, seed }))));
  requireValue(Array.isArray(scheduled) && scheduled.length === report.cases.length, 'Incomplete pilot schedule');
  const expected = new Set(scheduled.map(key));
  for (const { task, mode, seed, attempts } of report.cases) {
    const id = key({ task, mode, seed });
    requireValue(trials.pilot.includes(task) && typeof mode === 'string' && mode && Number.isInteger(seed) &&
      expected.has(id) && !seen.has(id) && Array.isArray(attempts) && attempts.length &&
      attempts.length <= (study && report.reference ? 1 : trials.attempts), 'Invalid or duplicate pilot case');
    seen.add(id);
    if (!modes.has(mode)) modes.set(mode, []);
    for (const [i, attempt] of attempts.entries()) {
      const check = attempt?.check;
      const row = { task, seed, attempt: i + 1, final: i === attempts.length - 1,
        asset: check?.asset === true, passed: check?.passed === true };
      modes.get(mode).push(row);
      try {
        requireValue(typeof check?.passed === 'boolean' && (!check.passed || row.final), 'Invalid delivery result');
        requireValue(check.asset === undefined || typeof check.asset === 'boolean', 'Invalid recorded asset result');
        if (check.geometry == null && !row.asset && !row.passed) {
          requireValue(!check.evaluated, 'Expected geometry for an evaluated attempt');
          row.unavailable = typeof check.failure?.stage === 'string' ? check.failure.stage : 'unreported';
          continue;
        }
        const result = geometryMargins(task, check.geometry);
        requireValue(result.strict === check.asset, 'Recorded asset result disagrees with strict replay');
        requireValue(!row.passed || row.asset, 'Delivery without accepted geometry');
        row.result = result;
      } catch (e) {
        row.error = e.message;
      }
    }
  }
  return [...modes].map(([mode, rows]) => ({
    mode, attempts: totals(rows), first: totals(rows.filter(r => r.attempt === 1)), final: totals(rows.filter(r => r.final)),
    findings: rows.filter(r => r.error || r.result?.sensitive.length).map(({ result, ...r }) =>
      result ? { ...r, sensitive: result.sensitive } : r),
  }));
}

const archive = fileURLToPath(new URL('../../docs/release/agent-proof/', import.meta.url));
const sources = ['pilot-1.json', 'placement.json', 'layout-15.json', 'layout-7/results.json', 'fixed/pilot.json'];
export function auditFiles(files = []) {
  const reports = (files.length ? files : sources).map(name => {
    const path = files.length ? name : join(archive, name);
    const report = { file: files.length ? join(basename(dirname(name)), basename(name)) : name };
    try {
      const bytes = readFileSync(path);
      report.sha256 = sha(bytes);
      const input = JSON.parse(bytes);
      report.modes = auditPilot(input);
      report.judgeSha256 = input.files['judge.mjs'] ?? input.files['benchmarks/authoring/judge.mjs'];
    } catch (error) {
      report.error = error.message;
    }
    return report;
  });
  return { schema: 'riffglass.pilot-margins/1', directionM: direction, epsilonM: eps, briefSha256: sha(briefBytes), reports };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = auditFiles(process.argv.slice(2));
  console.log(JSON.stringify(data, null, 2));
  if (data.reports.some(r => r.error || r.modes.some(m => m.attempts.errors))) process.exitCode = 1;
}
