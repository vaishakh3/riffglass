// Publish only ordinal outcomes and meters. Native replay parses the saved
// answers. It never samples a model and cannot attest to their origin.
//
// Run from a locked checkout with the original operator's recorded digests.
// Use --engine only with a trusted checkout of the pinned revision.
//
// printf '{"revision":"%s","protocolSha256":"%s","requestsSha256":"%s","planSha256":"%s","reports":["%s","%s"]}\n' \
//   "$REV" "$FREEZE_SHA" "$BUNDLE_SHA" "$PLAN_SHA" "$SMALL_REPORT" "$LARGE_REPORT" > pins.json
// adapter=benchmarks/authoring/space-report.mjs
// review_space() {
//   node "$adapter" --pins pins.json --engine "$ENGINE" --requests "$BUNDLE" \
//     --journal "$SMALL_DIR" --journal "$LARGE_DIR" --tools "$TOOLS" "$@"
// }
// review_space > public.json
// sha256sum public.json
// review_space --verify public.json --sha256 "$PUBLIC_SHA"
//
// A public check needs no bundle, journals or native binding.
// node "$adapter" --verify public.json --sha256 "$PUBLIC_SHA" [--pins pins.json]
// Add --pins, --engine and --requests to recheck the private plan alone.
// Full review can also compare all three original native files byte for byte
// by adding --native PRE --native SMALL_POST --native LARGE_POST.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkModel } from './call-trials/run.mjs';
import { summarize } from './space-trials/summary.mjs';

const schema = 'riffglass.spaceReport/1';
const names = ['Qwen2.5-Coder-1.5B-Instruct', 'Qwen2.5-Coder-7B-Instruct'];
const arms = ['source', 'spatial'];
const sha = data => createHash('sha256').update(data).digest('hex');
export const json = value => JSON.stringify(value, null, 2) + '\n';
export const digest = value => sha(json(value));
const hex = x => assert.match(x, /^[a-f0-9]{64}$/);
const count = n => assert.ok(Number.isSafeInteger(n) && n >= 0);
const flag = b => assert.equal(typeof b, 'boolean');
const keys = (obj, fields) => assert.deepEqual(Object.keys(obj).sort(), fields.split(' ').sort());
const list = (a, n) => assert.ok(Array.isArray(a) && a.length === n);
const nullable = n => { if (n !== null) count(n); };
const stamp = value => ({ bytes: Buffer.byteLength(value), sha256: sha(value) });

function read(path, limit) {
  const file = lstatSync(path);
  assert.ok(file.isFile() && file.size > 0 && file.size <= limit, 'Expected a bounded regular file');
  return readFileSync(path);
}

function pinsOf(value) {
  keys(value, 'revision protocolSha256 requestsSha256 planSha256 reports');
  assert.match(value.revision, /^[a-f0-9]{40}$/);
  list(value.reports, 2);
  assert.notEqual(value.reports[0], value.reports[1]);
  [value.protocolSha256, value.requestsSha256, value.planSha256, ...value.reports].forEach(hex);
  return value;
}

function checkStamp(value) {
  keys(value, 'bytes sha256');
  count(value.bytes);
  assert.ok(value.bytes > 0);
  hex(value.sha256);
}

function checkManifest(manifest) {
  keys(manifest, 'inputsSha256 grammars schedule');
  hex(manifest.inputsSha256);
  list(manifest.grammars, 2);
  manifest.grammars.forEach(checkStamp);
  list(manifest.schedule, 24);
  const seen = new Map();
  for (let i = 0; i < 24; i += 2) {
    const pair = manifest.schedule.slice(i, i + 2);
    const { id, target, kind, arm, locked } = pair[0];
    assert.equal(id, i / 2 + 1);
    assert.ok([1, 2].includes(target) && ['edit', 'refusal'].includes(kind));
    flag(locked);
    const group = target + '/' + kind;
    const stats = seen.get(group) ?? { n: 0, locks: 0 };
    assert.equal(arm, arms[stats.n % 2]);
    stats.n++;
    stats.locks += Number(locked);
    seen.set(group, stats);
    for (const [j, slot] of pair.entries()) {
      assert.deepEqual(slot, { id, target, kind, arm: j ? arms[1 - arms.indexOf(arm)] : arm, locked });
    }
  }
  for (const target of [1, 2]) for (const kind of ['edit', 'refusal']) {
    assert.deepEqual(seen.get(target + '/' + kind), { n: kind === 'edit' ? 4 : 2, locks: 1 });
  }
}

// Load only fixed modules under an explicitly chosen trusted engine.
// A public report never supplies an import path or executable source.
export async function engineAt(directory) {
  const load = file => import(pathToFileURL(join(directory, 'benchmarks/authoring', file)));
  const { freeze, manifest, verify } = await load('space-trials/run.mjs');
  const { prepare } = await load('space-trials/judge.mjs');
  const { audit } = await load('space-trials/native.mjs');
  const { withParsers } = await load('field-choice-trials/native.mjs');
  return { freeze, manifest, prepare, verify, audit, withParsers };
}

export async function study(engine, requests, pins) {
  pinsOf(pins);
  const protocol = engine.freeze(pins.revision);
  assert.equal(protocol.schema, 'riffglass.spaceTrials/1');
  assert.equal(digest(protocol), pins.protocolSha256, 'Frozen engine or Node version differs');
  assert.equal(sha(requests), pins.requestsSha256);
  const book = await engine.prepare(requests, pins.requestsSha256);
  const plan = engine.manifest(protocol, book);
  assert.equal(digest(plan), pins.planSha256, 'Plan differs');
  const targets = [...book.references.keys()];
  list(targets, 2);
  const grammars = targets.map(key => stamp(book.references.get(key).shapeGrammar));
  const schedule = book.schedule.map((s, i) => {
    const input = book.inputs[i], target = targets.indexOf(s.target) + 1;
    const other = book.schedule[i ^ 1];
    assert.deepEqual([s.id, s.target, s.kind, s.locks, s.control], [other.id, other.target, other.kind, other.locks, other.control]);
    assert.equal(input.seed, 17);
    assert.deepEqual(s.prompt, stamp(input.prompt));
    assert.deepEqual(s.grammar, grammars[target - 1]);
    assert.deepEqual(s.grammar, stamp(input.grammar));
    return { id: (i >> 1) + 1, target, kind: s.kind, arm: s.arm, locked: s.locks.length > 0 };
  });
  const manifest = { inputsSha256: digest(book.inputs), grammars, schedule };
  checkManifest(manifest);
  return { engine, book, plan, manifest, targets, pins };
}

function projectTurn(slot, row, index) {
  const { answer: a, score: s } = row;
  // Select an explicit allowlist. In particular, omit all diagnostics, case
  // identifiers, prompts, answer text, chosen IDs, values and export names.
  const answer = {
    stop: a.stop, incomplete: Boolean(a.incomplete), error: Boolean(a.error),
    calls: a.calls, input: a.input, output: a.output, promptTokens: a.promptTokens ?? null,
    responseTokens: a.responseTokens ?? null, wallMs: a.wallMs, contextMs: a.contextMs ?? null,
    inferenceMs: a.inferenceMs ?? null, inferenceCpuMs: a.inferenceCpuMs ?? null,
    runtime: a.runtime ? { usedInputTokens: a.runtime.usedInputTokens, usedOutputTokens: a.runtime.usedOutputTokens } : null,
  };
  const score = { status: s.status, completed: s.completed, valid: s.valid, decision: s.decision ?? null,
    fieldMatch: Boolean(s.fieldMatch), blockedByLock: Boolean(s.blockedByLock), checked: Boolean(s.checked),
    proposal: s.proposal ? { status: s.proposal.status } : null };
  return { index, ...slot, answer, score };
}

function checkTurn(row, slot, index) {
  const { answer: a, score: s } = row;
  assert.deepEqual(row, { index, ...slot, answer: a, score: s });
  keys(a, 'stop incomplete error calls input output promptTokens responseTokens wallMs contextMs inferenceMs inferenceCpuMs runtime');
  assert.ok(['interrupted', 'error', 'abort', 'input_limit', 'maxTokens', 'eogToken', 'stopGenerationTrigger',
    'customStopTrigger', 'functionCalls'].includes(a.stop));
  [a.incomplete, a.error].forEach(flag);
  assert.ok([null, 0, 1].includes(a.calls));
  for (const key of ['input', 'output', 'wallMs', 'contextMs', 'inferenceMs', 'inferenceCpuMs', 'promptTokens', 'responseTokens']) {
    nullable(a[key]);
  }
  if (a.incomplete) {
    assert.ok(['interrupted', 'error'].includes(a.stop) && a.wallMs === null);
    assert.equal(a.calls, a.runtime ? 1 : null);
    if (!a.runtime) assert.ok(a.input === null && a.output === null);
  } else {
    assert.notEqual(a.stop, 'interrupted');
    for (const n of [a.calls, a.input, a.output, a.wallMs, a.contextMs, a.inferenceMs, a.inferenceCpuMs, a.responseTokens]) count(n);
    if (a.stop !== 'error') count(a.promptTokens);
    assert.ok(a.runtime);
    if (a.stop === 'input_limit') assert.equal(a.calls, 0);
    else if (a.stop !== 'error') assert.equal(a.calls, 1);
  }
  if (a.runtime) {
    keys(a.runtime, 'usedInputTokens usedOutputTokens');
    const { usedInputTokens, usedOutputTokens } = a.runtime;
    count(usedInputTokens);
    count(usedOutputTokens);
    assert.equal(a.input, usedInputTokens + Number(usedOutputTokens > 0));
    assert.equal(a.output, usedOutputTokens);
  }

  keys(s, 'status completed valid decision fieldMatch blockedByLock checked proposal');
  [s.completed, s.valid, s.fieldMatch, s.blockedByLock, s.checked].forEach(flag);
  const budget = ['abort', 'maxTokens', 'input_limit'].includes(a.stop) || a.input > 6000 ||
    a.output > 1200 || a.promptTokens > 6000 || a.contextMs + a.inferenceMs > 900000;
  const early = a.stop === 'interrupted' ? 'interrupted' : budget ? 'budget' :
    a.incomplete || a.error || a.calls !== 1 || !['eogToken', 'stopGenerationTrigger'].includes(a.stop) ? 'error' : null;
  assert.equal(s.completed, !early);
  if (early) assert.equal(s.status, early);
  else assert.ok(['pass', 'declined', 'attempted', 'field', 'unit', 'blocked', 'value', 'invalid', 'check'].includes(s.status));
  assert.ok([null, 'attempt', 'decline'].includes(s.decision));
  if (s.proposal !== null) {
    keys(s.proposal, 'status');
    assert.ok(['declined', 'proposed'].includes(s.proposal.status) && s.valid);
  }
  const attempt = s.decision === 'attempt', edit = slot.kind === 'edit';
  const proposed = s.proposal?.status === 'proposed', declined = s.proposal?.status === 'declined';
  if (s.fieldMatch) assert.ok(edit && attempt);
  if (s.blockedByLock) assert.ok(slot.locked && attempt && declined);
  assert.equal(s.checked, edit && s.status === 'pass');
  if (early || s.decision === null) {
    assert.ok(!s.valid && !s.fieldMatch && !s.proposal && !s.decision);
    assert.ok(early || s.status === 'invalid');
  } else if (!s.valid) {
    assert.ok(attempt && ['invalid', 'unit'].includes(s.status));
  } else if (s.status !== 'check') {
    assert.ok(s.proposal);
    if (!attempt) assert.ok(declined && s.status === (edit ? 'declined' : 'pass'));
    else if (!edit) assert.equal(s.status, 'attempted');
    else if (!s.fieldMatch) assert.equal(s.status, 'field');
    else if (s.status !== 'unit') assert.ok(proposed ? ['pass', 'value'].includes(s.status) : s.status === 'blocked');
  }
}

function sessionsOf(sessions) {
  return sessions.map(s => ({ from: s.from, to: s.to, wallMs: s.wallMs, preflightMs: s.preflightMs,
    startupMs: s.startupMs ?? null, loadMs: s.runtime?.loadMs ?? null, firstRecordedMs: s.firstRecordedMs ?? null,
    failed: Boolean(s.error) }));
}

function coverage(sessions, rows) {
  assert.ok(Array.isArray(sessions) && sessions.length > 0);
  let cursor = 0, observedSessionWallMs = 0;
  for (const s of sessions) {
    keys(s, 'from to wallMs preflightMs startupMs loadMs firstRecordedMs failed');
    [s.from, s.to, s.wallMs, s.preflightMs].forEach(count);
    [s.startupMs, s.loadMs, s.firstRecordedMs].forEach(nullable);
    flag(s.failed);
    assert.ok(s.from === cursor && s.to >= cursor && s.to <= rows.length);
    cursor = s.to;
    observedSessionWallMs += s.wallMs;
  }
  assert.equal(cursor, rows.length);
  return { observedSessionWallMs, resumedSessions: sessions.length - 1, reservations: rows.length,
    interrupted: rows.filter(r => r.answer.stop === 'interrupted').length,
    incomplete: rows.filter(r => r.answer.incomplete).length, retries: 0 };
}

function profileCheck(profile, manifest, pins, index) {
  keys(profile, 'model reportSha256 sessions coverage summary rows native supportsImprovement');
  checkModel(profile.model);
  assert.equal(profile.model.name, names[index]);
  assert.equal(profile.reportSha256, pins.reports[index]);
  list(profile.rows, 24);
  profile.rows.forEach((row, i) => checkTurn(row, manifest.schedule[i], i));
  assert.deepEqual(profile.coverage, coverage(profile.sessions, profile.rows));
  const summary = summarize(manifest.schedule, profile.rows);
  assert.deepEqual(profile.summary, summary);
  const { native } = profile;
  keys(native, 'checked skipped mismatches sha256');
  hex(native.sha256);
  const skipped = profile.rows.filter(r => !r.score.completed).map(r => r.index);
  assert.deepEqual(native.skipped, skipped);
  assert.equal(native.checked, 24 - skipped.length);
  assert.ok(Array.isArray(native.mismatches));
  assert.deepEqual(native.mismatches, profile.rows.filter(r => r.score.completed &&
    native.mismatches.includes(r.index)).map(r => r.index));
  assert.equal(profile.supportsImprovement, eligible(profile));
}

// Preserve the frozen summary as scored. A successful native audit cannot
// rescue a missed edit or count a truncated prompt as an input saving.
function eligible({ summary, rows, native }) {
  return summary.improvement && native.checked === 24 && native.mismatches.length === 0 &&
    rows.every(({ answer }) => answer.input > 0 && answer.input === answer.promptTokens);
}

export function checkPublic(report, expectedPins, expectedManifest) {
  keys(report, 'schema pins manifest preflight profiles publicSha256');
  const { publicSha256, ...body } = report;
  assert.equal(report.schema, schema);
  assert.equal(digest(body), publicSha256, 'Public digest mismatch');
  const { pins, manifest, preflight, profiles } = report;
  pinsOf(pins);
  if (expectedPins) assert.deepEqual(pins, expectedPins);
  checkManifest(manifest);
  if (expectedManifest) assert.deepEqual(manifest, expectedManifest);
  keys(preflight, 'version json sheets sha256');
  assert.equal(preflight.version, '3.22.4');
  checkStamp(preflight.json);
  hex(preflight.sha256);
  list(preflight.sheets, 2);
  // Two twin boxes, two lengths and one color apiece. The frozen exercise
  // makes 128 probes per target, including invalid fields and units.
  preflight.sheets.forEach((sheet, i) => assert.deepEqual(sheet,
    { grammar: manifest.grammars[i], fields: 6, accepted: 35, excluded: 93 }));
  list(profiles, 2);
  profiles.forEach((profile, i) => profileCheck(profile, manifest, pins, i));
  return report;
}

export function parsePublic(data, expectedSha, expectedPins, expectedManifest) {
  if (expectedSha !== undefined) {
    hex(expectedSha);
    assert.equal(sha(data), expectedSha, 'Published bytes differ');
  }
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  assert.ok(Buffer.from(json(report)).equals(data), 'Expected exact public JSON bytes');
  return checkPublic(report, expectedPins, expectedManifest);
}

async function fromJournal(ctx, path, index) {
  const { model } = JSON.parse(read(join(path, 'manifest.json'), 4194304));
  checkModel(model);
  assert.equal(model.name, names[index], 'Supply the small journal first');
  const report = await ctx.engine.verify(path, ctx.book, { ...ctx.plan, model });
  const { reportSha256, ...body } = report;
  assert.equal(reportSha256, ctx.pins.reports[index], 'Original report digest mismatch');
  assert.equal(digest(body), reportSha256);
  assert.equal(report.complete, true);
  list(report.rows, 24);
  return report;
}

function publicProfile(ctx, report, preflight, parsers) {
  const { model } = report.identity;
  const { reportSha256 } = report;
  const audit = ctx.engine.audit(ctx.book, parsers, report, reportSha256);
  const rows = ctx.manifest.schedule.map((slot, i) => projectTurn(slot, report.rows[i], i));
  const sessions = sessionsOf(report.sessions);
  const body = { model, reportSha256, sessions, coverage: coverage(sessions, rows),
    summary: summarize(ctx.manifest.schedule, rows), rows,
    native: { checked: audit.checked, skipped: audit.skipped, mismatches: audit.mismatches,
      sha256: digest({ preflight, audit }) } };
  return { ...body, supportsImprovement: eligible(body) };
}

export async function publication(ctx, journals, tools, nativeFiles = []) {
  list(journals, 2);
  assert.ok(tools && [0, 3].includes(nativeFiles.length));
  const reports = [];
  for (const [i, path] of journals.entries()) reports.push(await fromJournal(ctx, path, i));
  return ctx.engine.withParsers(tools, (original, parsers) => {
    const preflight = { version: original.version, json: original.json,
      sheets: ctx.targets.map(name => original.sheets[name]), sha256: digest({ preflight: original }) };
    const profiles = reports.map(r => publicProfile(ctx, r, original, parsers));
    const seals = [preflight.sha256, ...profiles.map(p => p.native.sha256)];
    nativeFiles.forEach((path, i) => assert.equal(sha(read(path, 4194304)), seals[i], 'Native replay differs'));
    const body = { schema, pins: ctx.pins, manifest: ctx.manifest, preflight, profiles };
    return checkPublic({ ...body, publicSha256: digest(body) });
  }, ctx.book.projects);
}

export async function main(args = process.argv.slice(2)) {
  const text = { type: 'string' }, paths = { type: 'string', multiple: true, default: [] };
  const { values: v } = parseArgs({ args, options: { pins: text, engine: text, requests: text, verify: text, sha256: text,
    journal: paths, tools: text, native: paths } });
  const pins = v.pins ? pinsOf(JSON.parse(read(v.pins, 2048))) : undefined;
  const full = v.journal.length > 0 || v.native.length > 0 || v.tools !== undefined;
  const rebuild = full || v.engine !== undefined || v.requests !== undefined;
  assert.ok(v.verify || (full && v.sha256 === undefined));
  if (full && (!v.tools || !existsBinding(v.tools))) throw Error('NATIVE_REQUIRED');
  if (rebuild) assert.ok(pins && v.engine && v.requests);
  const data = v.verify ? read(v.verify, 4194304) : null;
  const prior = data && parsePublic(data, v.sha256, pins);
  const ctx = rebuild ? await study(await engineAt(v.engine), read(v.requests, 65536), pins) : null;
  if (prior && ctx) assert.deepEqual(prior.manifest, ctx.manifest);
  if (!full) return ctx ? 'Public evidence and original plan verified\n' : 'Public evidence verified without private journals or native replay\n';
  const output = json(await publication(ctx, v.journal, v.tools, v.native));
  if (!data) return output;
  assert.ok(data.equals(Buffer.from(output)), 'Full replay differs from public bytes');
  return 'Both original journals, native grammar audits and public bytes verified without new inference\n';
}

function existsBinding(tools) {
  try {
    const path = join(tools, 'node_modules/node-llama-cpp');
    return JSON.parse(read(join(path, 'package.json'), 262144)).version === '3.22.4' &&
      lstatSync(join(path, 'dist/index.js')).isFile();
  } catch { return false; }
}

if (import.meta.main) {
  try { process.stdout.write(await main()); }
  catch (error) {
    // Do not echo a private path, request, model choice or diagnostic.
    console.error(error.message === 'NATIVE_REQUIRED'
      ? 'Full replay requires --tools with trusted node-llama-cpp 3.22.4. Public --verify needs no native binding.'
      : 'Space report failed. Check the trusted checkout, supplied evidence, digests and options.');
    process.exitCode = 1;
  }
}
