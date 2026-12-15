// Preregistered Waymark transfer. The SDK receives only (target, request).
// Replay rechecks the original responses, never invoking proposeControl.
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal, parseArgs } from 'node:util';
import { openProject } from '../../src/api.mjs';
import { compile, reachable } from '../../src/compiler.mjs';
import { controlPatch, isHex6 } from '../../src/control-value.mjs';
import { hash, json } from '../../src/project.mjs';
import { summarize } from './directions.mjs';
import { scoreTransfer, sdkDigest, writeTransfer } from './transfer.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baseline = { revision: '0ad626bbf547fcdb494f896a56546b530f9d00b6',
  sdk: 'f91fa126aacada5b53070474b9eb3b2fe21b8853a3ca6fd51d3f9fdb7265cd7b' };
const files = ['main.rg', 'flip.rg', 'riffglass.json', 'riffglass.lock.json'];
const targets = ['Daybreak', 'LastTrain', 'Waymark'];
const arms = ['baseline', 'candidate'];
const colors = new Set(['finish', 'paper', 'backdrop']);
const graph = {
  finish: targets, paper: targets, caseWidth: targets, lean: targets, minute: targets, showFeet: targets,
  duration: targets.slice(0, 2), backdrop: targets.slice(0, 2),
  tagline: ['Daybreak'], arc: ['Daybreak'], station: ['LastTrain'], lastLine: ['LastTrain'],
};
const id = name => 'main.rg#' + name;
const utf8 = bytes => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
const digest = file => hash(readFileSync(file));

export function inspectWaymark(sources) {
  const path = 'main.rg', source = sources[path];
  assert.deepEqual(Object.keys(sources).sort(), files.slice().sort());
  assert.equal(JSON.parse(sources['riffglass.json']).entry, path);
  const build = replacement => compile(path, file => {
    assert.ok(file === path || file === 'flip.rg');
    return file === path ? replacement : sources[file];
  });
  const program = build(source), values = {}, affected = {};
  assert.deepEqual([...program.exports.keys()].sort(), targets);
  for (const target of targets) {
    const item = program.exports.get(target);
    assert.equal(item.type, target === 'Waymark' ? 'Mesh' : 'Video');
    for (const [key, decl] of reachable(program, item.id, item.settings)) {
      if (!decl.control) continue;
      values[key] = decl.control.value;
      (affected[key] ??= []).push(target);
    }
  }
  const controls = [...program.declarations].filter(([, d]) => d.control).map(([key]) => key);
  assert.deepEqual(controls.sort(), Object.keys(graph).map(id).sort());
  for (const [name, list] of Object.entries(graph)) assert.deepEqual(affected[id(name)], list, name);
  return { path, source, sha256: hash(source), program, build, values, targets: affected };
}

export function readWaymark(bytes, sha256, project) {
  assert.equal(hash(bytes), sha256, 'Changed independent request file');
  const rows = JSON.parse(utf8(bytes));
  assert.ok(Array.isArray(rows) && rows.length === 60);
  for (const [i, row] of rows.entries()) {
    assert.deepEqual(Object.keys(row).sort(), ['expect', 'id', 'request', 'style', 'target']);
    assert.equal(row.id, 'W' + String(i + 1).padStart(2, '0'));
    assert.ok(targets.includes(row.target) && ['direct', 'casual', 'context'].includes(row.style));
    assert.ok(typeof row.request === 'string' && row.request.trim() && row.request.length <= 300 &&
      !/[\r\n\u2028\u2029]/.test(row.request));
    if (row.expect === null) continue;
    assert.deepEqual(Object.keys(row.expect).sort(), ['name', 'value']);
    const { name, value } = row.expect;
    assert.ok(typeof name === 'string' && project.targets[id(name)]?.includes(row.target), row.id);
    const decl = project.program.declarations.get(id(name));
    const patch = controlPatch(project.source, decl, value);
    assert.notEqual(patch.before, patch.after, 'Unchanged gold value at ' + row.id);
    if (colors.has(name)) assert.ok(isHex6(value) && value.toLowerCase() !== decl.control.value.toLowerCase());
  }
  for (const target of targets) {
    const subset = rows.filter(row => row.target === target);
    assert.equal(subset.length, 20);
    assert.equal(subset.filter(row => row.expect === null).length, 6);
  }
  return rows;
}

// Preserve literal case for captions. Only color controls compare as sRGB.
// scoreTransfer independently locates the old span and compiles the overlay.
export function scoreWaymark(project, { target, expect }, response) {
  if (colors.has(expect?.name) && isHex6(response?.value) &&
      response.value.toLowerCase() === expect.value.toLowerCase()) {
    expect = { ...expect, value: response.value };
  }
  if (response?.status === 'declined' && (typeof response.reason !== 'string' || !response.reason.trim() ||
      Object.hasOwn(response, 'after'))) {
    return { literal: false, strict: false };
  }
  return scoreTransfer({ ...project, target }, expect, response);
}

function resolver(sources, project, sdk) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-waymark-'));
  try {
    for (const name of files) writeFileSync(join(dir, name), sources[name], { flag: 'wx' });
    const instance = sdk(dir);
    assert.equal(typeof instance.proposeControl, 'function');
    assert.deepEqual(instance.targets().map(t => t.name).sort(), targets);
    for (const target of targets) {
      const expected = Object.keys(project.targets).filter(key => project.targets[key].includes(target));
      const controls = instance.controls(target);
      assert.deepEqual(controls.map(c => c.id).sort(), expected.sort());
      for (const c of controls) {
        assert.equal(c.value, project.values[c.id]);
        assert.equal(c.sha256, project.sha256);
      }
    }
    return (target, request) => instance.proposeControl(target, request);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function observe(resolve, target, request) {
  let response, elapsedNs;
  const start = process.hrtime.bigint();
  try {
    const raw = resolve(target, request);
    elapsedNs = Number(process.hrtime.bigint() - start);
    response = JSON.parse(JSON.stringify(raw));
    if (!['declined', 'proposed'].includes(response?.status)) throw Error('Invalid SDK response');
  } catch (error) {
    elapsedNs ??= Number(process.hrtime.bigint() - start);
    response = { status: 'error', code: String(error?.code ?? error?.name ?? 'Error'),
      message: String(error?.message ?? error).replaceAll(root, '<project>/').replaceAll(tmpdir(), '<tmp>').slice(0, 500) };
  }
  return { response, elapsedNs };
}

function movement(left, right) {
  const gains = [], losses = [];
  let both = 0, neither = 0;
  for (const [i, a] of left.entries()) {
    const b = right[i];
    assert.equal(a.id, b.id);
    if (a.strict && b.strict) both++;
    else if (!a.strict && !b.strict) neither++;
    else (a.strict ? losses : gains).push(a.id);
  }
  return { n: left.length, both, neither, gains, losses, net: gains.length - losses.length };
}

const split = (fn, ...rows) => ({ combined: fn(...rows), ...Object.fromEntries(targets.map(target =>
  [target, fn(...rows.map(list => list.filter(r => r.target === target)))])) });

export function compareWaymark(project, cases, resolvers, saved, append = () => {}) {
  const rows = arms.map(() => []), events = [];
  function record(value) {
    const line = JSON.stringify(value) + '\n';
    append(line);
    events.push(line);
  }
  // Alternate the first arm. Every request starts from the immutable parent.
  for (const [i, item] of cases.entries()) {
    const { id, request, target, style, expect } = item, requestSha256 = hash(request);
    for (const j of i % 2 ? [1, 0] : [0, 1]) {
      const arm = arms[j];
      record({ event: 'reserved', arm, id, target, requestSha256 });
      const { response, elapsedNs } = saved ? saved.arms[j].rows[i] : observe(resolvers[arm], target, request);
      assert.ok(['declined', 'proposed', 'error'].includes(response?.status));
      assert.ok(Number.isSafeInteger(elapsedNs) && elapsedNs >= 0);
      record({ event: 'observed', arm, id, response, elapsedNs });
      rows[j].push({ id, target, style, requestSha256, expect, response, elapsedNs, ...scoreWaymark(project, item, response) });
    }
  }
  const results = rows.map((list, i) => ({ arm: arms[i], summary: split(summarize, list),
    rowsSha256: hash(json(list)), rows: list }));
  const paired = split((left, right) => ({
    changes: movement(left.filter(r => r.expect), right.filter(r => r.expect)),
    refusals: movement(left.filter(r => !r.expect), right.filter(r => !r.expect)),
    disagreements: left.filter((r, i) => !equal(r.response, right[i].response)).map(r => r.id),
  }), ...rows);
  const { changes, refusals } = paired.combined, current = results[1].summary.combined;
  const goals = { gainSix: changes.net >= 6, allRefusals: current.correctRefusals === 18,
    noLosses: changes.losses.length + refusals.losses.length === 0, noWrongProposals: current.wrongOrUnsafe === 0 };
  return { arms: results, paired, goals, met: Object.values(goals).every(Boolean), journalSha256: hash(events.join('')) };
}

function header(revision, requestsSha256, sources) {
  assert.match(revision, /^[a-f0-9]{40}$/);
  const scored = ['benchmarks/authoring/waymark.mjs', 'benchmarks/authoring/transfer.mjs',
    'benchmarks/authoring/directions.mjs', 'test/waymark-direction.test.mjs', 'package-lock.json',
    'docs/benchmarks/authoring/directions/waymark/README.md'];
  return {
    format: 'riffglass.waymarkDirections/1', baseline, revision, candidateSdk: sdkDigest(root),
    requestsSha256, sources: Object.fromEntries(files.map(f => [f, hash(sources[f])])),
    evaluator: Object.fromEntries(scored.map(f => [f, digest(join(root, f))])),
  };
}

export async function runWaymark(options) {
  const { baseline: directory, revision, requests, out, verify, 'request-sha256': sha256 } = options;
  assert.ok(requests && out && sha256 && (verify || (directory && revision)),
    'Use --requests FILE --request-sha256 SHA256 --out FILE (--baseline ROOT --revision SHA | --verify)');
  const base = directory && realpathSync(directory);
  if (base) assert.equal(sdkDigest(base), baseline.sdk, 'Wrong frozen SDK');
  const sources = Object.fromEntries(files.map(name => {
    const path = join(root, 'docs/examples/waymark', name);
    assert.ok(lstatSync(path).isFile());
    return [name, utf8(readFileSync(path))];
  }));
  const project = inspectWaymark(sources);
  const cases = readWaymark(readFileSync(requests), sha256, project);
  if (verify) {
    const saved = JSON.parse(readFileSync(out));
    assert.equal(digest(out + '.attempts.jsonl'), saved.journalSha256, 'Changed attempts journal');
    const provenance = header(revision ?? saved.revision, sha256, sources);
    const result = compareWaymark(project, cases, null, saved);
    const body = { ...provenance, node: saved.node, ...result };
    assert.deepEqual({ ...body, reportSha256: hash(json(body)) }, saved, 'Changed Waymark evidence');
    return saved;
  }
  assert.ok(!existsSync(out) && !existsSync(out + '.attempts.jsonl'), 'Use fresh output and journal paths');
  const provenance = header(revision, sha256, sources);
  const old = await import(pathToFileURL(join(base, 'src/api.mjs')));
  const resolvers = { baseline: resolver(sources, project, old.openProject),
    candidate: resolver(sources, project, openProject) };
  return writeTransfer(out, append => ({
    ...provenance, node: process.version, ...compareWaymark(project, cases, resolvers, null, append),
  }));
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: { baseline: string, revision: string, requests: string,
    'request-sha256': string, out: string, verify: { type: 'boolean' } } });
  const { arms, paired, goals, met, reportSha256 } = await runWaymark(values);
  console.log(json({ arms: arms.map(({ arm, summary }) => ({ arm, summary: summary.combined })),
    paired: paired.combined, goals, met, reportSha256 }));
}
