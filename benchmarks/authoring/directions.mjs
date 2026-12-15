// Frozen single-control protocol. Run FILE OUT --revision <full SHA> or FILE OUT --verify.
// The resolver receives only target and request. Verification never calls the resolver.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal, parseArgs } from 'node:util';
import { createBreeze } from '../../docs/examples/breeze/create.mjs';
import { openProject } from '../../src/api.mjs';
import { compile, reachable } from '../../src/compiler.mjs';
import { parse, tokenize } from '../../src/parser.mjs';
import { hash, json, loadProject } from '../../src/project.mjs';

const digest = '4249136a901197ee3db9ad139ce357b0b85ad3bb56a106155b1188def13ef7ef';
const target = 'Breeze', brief = 'brief.rg';
const fixture = 'docs/examples/breeze';
const root = fileURLToPath(new URL('../../', import.meta.url));
const controls = ['casing', 'speed', 'tilt', 'rise', 'glaze', 'surface', 'logo', 'time', 'cast', 'fill'];
const colors = ['casing', 'glaze', 'surface'];
const affected = Object.fromEntries(controls.map((name, i) => [name, [
  target, ...(i < 4 ? ['Fan'] : []), ...(name === 'glaze' ? ['Planter'] : []), ...(name === 'time' ? [] : ['Still']),
]]));
const offset = (source, { line, column }) => source.split('\n', line - 1).reduce((at, row) => at + row.length + 1, column - 1);
const id = name => brief + '#' + name;
const fileHashes = files => Object.fromEntries([...files].map(([name, source]) => [name, hash(source)]));

// Use parser argument locations, not text matches in strings or comments.
// Each metadata argument is preceded by a comma and ends with a list.
export function ablate(source) {
  const tokens = tokenize(brief, source);
  const spans = [];
  for (const { value } of parse(brief, source)) {
    if (value?.callee?.name !== 'control') continue;
    for (const arg of value.args) {
      if (!['aliases', 'choices'].includes(arg.name)) continue;
      const start = tokens.findIndex(({ loc }) => loc.line === arg.nameLoc.line && loc.column === arg.nameLoc.column);
      const end = tokens.findIndex(({ kind }, i) => i > start && kind === ']');
      assert.ok(tokens[start - 1]?.kind === ',' && arg.value.kind === 'list' && end > start);
      spans.push([offset(source, tokens[start - 1].loc), offset(source, tokens[end].loc) + 1]);
    }
  }
  for (const [start, end] of spans.reverse()) source = source.slice(0, start) + source.slice(end);
  return source;
}

export function readDirections(bytes) {
  assert.equal(hash(bytes), digest, 'Only the exact preregistered 60-request file may be scored');
  const cases = JSON.parse(bytes);
  assert.equal(cases.length, 60);
  assert.deepEqual(cases.map(c => c.id).sort(), Array.from({ length: 60 }, (_, i) => 'D' + String(i + 1).padStart(2, '0')));
  assert.equal(cases.filter(c => c.expect === null).length, 20);
  for (const name of controls) assert.equal(cases.filter(c => c.expect?.name === name).length, 4);
  for (const c of cases) assert.ok(typeof c.request === 'string' && c.request.trim() && typeof c.category === 'string');
  return cases;
}

// Reconstruct reachability for every export. Include frame-rate settings
// and use module-qualified IDs even when two labels have the same spelling.
function graph(program) {
  const values = {}, targets = {};
  for (const item of program.exports.values()) {
    for (const [key, decl] of reachable(program, item.id, item.settings)) {
      if (!decl.control) continue;
      values[key] = decl.control.value;
      (targets[key] ??= []).push(item.name);
    }
  }
  for (const names of Object.values(targets)) names.sort();
  return { values, targets };
}

export function prepare(sources, entry = 'main.rg') {
  const source = sources.get(brief);
  const build = text => compile(entry, file => file === brief ? text : sources.get(file));
  const program = build(source);
  return { source, build, program, sha256: hash(source), ...graph(program) };
}

function agrees({ name, value }, expected) {
  if (!expected || name !== expected.name) return false;
  if (colors.includes(name)) return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value) &&
    value.toLowerCase() === expected.value.toLowerCase();
  if (typeof expected.value === 'number') return Number.isFinite(value) && Math.abs(value - expected.value) <= 1e-9;
  return expected.value === value;
}

const problem = error => ({ code: String(error?.code ?? error?.name ?? 'Error'), message: String(error?.message ?? error).slice(0, 500) });

// The proposal never chooses the splice location. Use the declaration's
// compiled literal span and check the returned patch against it separately.
function inspect(project, proposal, expect) {
  const { source, program, build, sha256 } = project;
  const { name, after, value, affectedTargets } = proposal;
  const key = id(name);
  const decl = program.declarations.get(key);
  const errors = [];
  const check = (ok, field) => { if (!ok) errors.push(field); };
  if (!decl?.control || !project.targets[key]?.includes(target)) return { errors: ['unreachable'] };
  const { location } = decl.control;
  const at = offset(source, location);
  check(proposal.target === target && proposal.path === brief && proposal.id === key && proposal.type === decl.type, 'identity');
  check(proposal.expectedSha256 === sha256, 'revision');
  check(proposal.offset === at && proposal.before === source.slice(at, at + location.length), 'span');
  check(Array.isArray(affectedTargets) && equal([...affectedTargets].sort(), project.targets[key]), 'reported targets');
  if (typeof after !== 'string') return { errors: [...errors, 'missing replacement'] };
  const overlay = source.slice(0, at) + after + source.slice(at + location.length);
  const result = { errors, overlaySha256: hash(overlay) };
  try {
    const next = build(overlay);
    const edit = next.declarations.get(key);
    const { values, targets } = graph(next);
    const span = edit?.control?.location;
    check(span && offset(overlay, span) === at && span.length === after.length, 'one literal');
    check(edit?.type === decl.type && values[key] === value && value !== project.values[key], 'compiled value');
    check(equal(targets, project.targets) && equal(targets[key], affected[name]), 'reachable targets');
    result.changed = [...new Set([...Object.keys(project.values), ...Object.keys(values)])]
      .filter(k => project.values[k] !== values[k]);
    result.collateral = result.changed.filter(k => !expect || k !== id(expect.name));
    check(equal(result.changed, [key]), 'other control values');
    result.affected = targets[key] ?? [];
    result.unrequestedTargets = result.affected.filter(t => !affected[expect?.name]?.includes(t));
  } catch (error) {
    errors.push('compile');
    result.diagnostic = problem(error);
  }
  return result;
}

export function score(project, expect, response) {
  if (response?.status === 'proposed') {
    const literal = agrees(response, expect);
    const checks = inspect(project, response, expect);
    return { literal, strict: literal && !checks.errors.length, checks };
  }
  const refusal = response?.status === 'declined' && response.target === target && typeof response.reason === 'string' &&
    Array.isArray(response.candidates) && response.candidates.every(name => typeof name === 'string');
  return { literal: refusal && expect === null, strict: refusal && expect === null };
}

export function summarize(rows) {
  const count = fn => rows.filter(fn).length;
  const calls = rows.length;
  const proposals = rows.filter(row => row.response?.status === 'proposed');
  const changes = count(row => row.expect !== null);
  const literal = count(row => row.literal);
  const strict = count(row => row.strict);
  const refusals = count(row => row.expect === null && row.literal);
  return {
    calls, changes, negatives: calls - changes, proposals: proposals.length,
    literalChanges: literal - refusals, strictChanges: strict - refusals, correctRefusals: refusals,
    literal, strict, wrongProposals: proposals.filter(row => !row.literal).length,
    unsolicited: proposals.filter(row => row.expect === null).length,
    wrongOrUnsafe: proposals.filter(row => !row.strict).length,
    failedChecks: count(row => row.checks?.errors.length),
    collateral: count(row => row.checks?.collateral?.length),
    errors: count(row => row.response?.status === 'error'),
    firstNs: rows[0].elapsedNs, totalNs: rows.reduce((sum, row) => sum + row.elapsedNs, 0),
  };
}

function resolveOne(resolve, request) {
  const start = process.hrtime.bigint();
  let response;
  try { response = resolve(target, request); } catch (error) {
    const elapsedNs = Number(process.hrtime.bigint() - start);
    return { response: { status: 'error', ...problem(error) }, elapsedNs };
  }
  const elapsedNs = Number(process.hrtime.bigint() - start);
  if (!['declined', 'proposed'].includes(response?.status)) {
    response = { status: 'error', code: 'InvalidResponse', message: 'No proposal or refusal.' };
  }
  return { response, elapsedNs };
}

export function measure(cases, project, resolve, recorded) {
  if (recorded) {
    assert.equal(recorded.rows?.length, cases.length);
    assert.equal(hash(json(recorded.rows)), recorded.rowsSha256, 'Saved rows changed');
  }
  const rows = cases.map(({ id, category, request, expect }, i) => {
    const { response, elapsedNs } = recorded ? recorded.rows[i] : resolveOne(resolve, request);
    assert.ok(['error', 'declined', 'proposed'].includes(response?.status), 'Missing observation');
    assert.ok(Number.isSafeInteger(elapsedNs) && elapsedNs >= 0);
    return { id, category, requestSha256: hash(request), expect, response, elapsedNs, ...score(project, expect, response) };
  });
  return { summary: summarize(rows), rowsSha256: hash(json(rows)), rows };
}

function resolver(files) {
  const folder = mkdtempSync(join(tmpdir(), 'riffglass-directions-'));
  try {
    for (const [file, source] of files) {
      const path = join(folder, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source, { flag: 'wx' });
    }
    const project = openProject(folder);
    assert.equal(typeof project.proposeControl, 'function', 'SDK lacks proposeControl');
    return (target, request) => project.proposeControl(target, request);
  } finally {
    // The SDK must have loaded its source by now. There is no backing file
    // that could carry a write or other state from one request to the next.
    rmSync(folder, { recursive: true, force: true });
  }
}

const implementation = [
  'src/control-direction.mjs', 'src/control-value.mjs', 'src/project-controls.mjs', 'src/api.mjs',
  fixture + '/create.mjs', 'src/compiler.mjs', 'src/parser.mjs', 'src/project.mjs', 'benchmarks/authoring/directions.mjs',
];
export function fixtureFiles() {
  const folder = mkdtempSync(join(tmpdir(), 'riffglass-exhibit-'));
  try {
    const path = createBreeze(join(folder, 'Breeze'));
    const files = new Map();
    const { manifest: { entry } } = loadProject(path, files);
    assert.ok(![...files.keys()].some(file => file.startsWith('@')), 'Breeze must be a local project');
    for (const file of ['riffglass.json', 'riffglass.lock.json']) files.set(file, readFileSync(join(path, file), 'utf8'));
    return { files, entry };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

function study(cases, revision, saved) {
  assert.match(revision, /^[0-9a-f]{40}$/);
  const header = {
    format: 'riffglass.directions/1', revision, fixture, target, requestsSha256: digest,
    implementation: Object.fromEntries(implementation.map(file => [file, hash(readFileSync(join(root, file)))])),
    host: saved?.host ?? { node: process.version, platform: process.platform, release: release(), cpu: cpus()[0].model },
  };
  const { files, entry } = fixtureFiles();
  const arms = compareArms(cases, files, entry, resolver, saved?.arms);
  return { ...header, arms };
}

export function compareArms(cases, sources, entry, createResolver = resolver, recorded) {
  const files = new Map(sources);
  let original;
  if (recorded) assert.deepEqual(recorded.map(item => item.arm), ['authored', 'stripped']);
  return ['authored', 'stripped'].map((arm, index) => {
    if (index) files.set(brief, ablate(files.get(brief)));
    const project = prepare(files, entry);
    assert.deepEqual(project.targets, Object.fromEntries(controls.map(name => [id(name), affected[name]])));
    const metadata = controls.map(name => {
      const { type, control } = project.program.declarations.get(id(name));
      const { location, aliases, choices, ...rest } = control;
      if (index) assert.ok(!aliases && !choices);
      else assert.ok(aliases?.length, 'Missing authored vocabulary for ' + name);
      if (colors.includes(name)) assert.equal(rest.format, 'hex6');
      return { type, ...rest };
    });
    if (!index) original = metadata;
    else assert.deepEqual(metadata, original, 'Only aliases and choices may differ');
    const measured = measure(cases, project, recorded ? null : createResolver(files), recorded?.[index]);
    return { arm, files: fileHashes(files), ...measured };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positionals, values: { revision, verify } } = parseArgs({ allowPositionals: true, options: {
    revision: { type: 'string' }, verify: { type: 'boolean' },
  } });
  assert.ok(positionals.length === 2 && Boolean(revision) !== Boolean(verify), 'Use FILE OUT (--revision SHA | --verify)');
  const [file, out] = positionals;
  const cases = readDirections(readFileSync(file));
  if (!verify) assert.ok(!existsSync(out), 'Choose a new report path');
  const saved = verify ? JSON.parse(readFileSync(out)) : undefined;
  if (verify) assert.ok(Array.isArray(saved?.arms), 'Expected both saved arms');
  const report = study(cases, verify ? saved.revision : revision, saved);
  if (verify) assert.deepEqual(report, saved);
  else writeFileSync(out, json(report), { flag: 'wx' });
  console.log(json(report.arms.map(({ arm, summary }) => ({ arm, ...summary }))));
}
