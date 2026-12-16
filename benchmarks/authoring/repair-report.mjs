// Private replay needs four externally sealed journals and a trusted engine.
// Public verification recomputes the paired decision without loading a parser,
// any weights or private material. See REPAIR-REPORT.md for the two modes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkModel } from './call-trials/run.mjs';
import { complete } from './repair-trials/feedback.mjs';
import { spend, summarize } from './repair-trials/grade.mjs';
import { layoutGrammar } from './typed-layout.mjs';

const schema = 'riffglass.repairReport/1';
const names = ['Qwen2.5-Coder-1.5B-Instruct', 'Qwen2.5-Coder-7B-Instruct'];
const arms = ['draft', 'generic', 'feedback'];
const sha = data => createHash('sha256').update(data).digest('hex');
export const json = value => JSON.stringify(value, null, 2) + '\n';
export const digest = value => sha(json(value));
const hex = s => assert.match(s, /^[a-f0-9]{64}$/);
const bool = b => assert.equal(typeof b, 'boolean');
const count = x => assert.ok(Number.isSafeInteger(x) && x >= 0);
const list = (a, n) => assert.ok(Array.isArray(a) && a.length === n);
const keys = (o, fields) => assert.deepEqual(Object.keys(o).sort(), fields.split(' ').sort());

function read(path, limit) {
  const file = lstatSync(path);
  assert.ok(file.isFile() && file.size > 0 && file.size <= limit);
  return readFileSync(path);
}

function checkPins(pins) {
  keys(pins, 'revision protocolSha256 requestsSha256 deckSha256 planSha256 reports');
  assert.match(pins.revision, /^[0-9a-f]{40}$/);
  [pins.protocolSha256, pins.requestsSha256, pins.deckSha256, pins.planSha256].forEach(hex);
  list(pins.reports, 2);
  const seals = pins.reports.flatMap(pair => {
    keys(pair, 'draftSha256 repairSha256');
    return [pair.draftSha256, pair.repairSha256];
  });
  seals.forEach(hex);
  assert.equal(new Set(seals).size, 4);
}

// Keep the observed stream meters on failed turns. No message, wrapper name,
// model output, group name or answer fingerprint belongs in the public record.
const readings = ['input', 'output', 'promptTokens', 'responseTokens', 'wallMs', 'contextMs', 'inferenceMs', 'inferenceCpuMs'];
function meter(a) {
  return { stop: a.stop, incomplete: Boolean(a.incomplete), error: Boolean(a.error), calls: a.calls,
    ...Object.fromEntries(readings.map(k => [k, a[k] ?? null])),
    runtime: a.runtime ? { usedInputTokens: a.runtime.usedInputTokens, usedOutputTokens: a.runtime.usedOutputTokens } : null };
}

function checkMeter(a) {
  keys(a, 'stop incomplete error calls runtime ' + readings.join(' '));
  bool(a.incomplete);
  bool(a.error);
  assert.ok(['eogToken', 'stopGenerationTrigger', 'maxTokens', 'abort', 'input_limit', 'error',
    'interrupted', 'customStopTrigger', 'functionCalls'].includes(a.stop));
  assert.ok([0, 1, null].includes(a.calls));
  for (const k of readings) if (a[k] !== null || (!a.incomplete && !(k === 'promptTokens' && a.stop === 'error'))) count(a[k]);
  if (a.incomplete) {
    assert.ok(['interrupted', 'error'].includes(a.stop) && a.wallMs === null);
    assert.equal(a.calls, a.runtime ? 1 : null);
    if (!a.runtime) assert.ok(a.input === null && a.output === null);
  } else {
    assert.ok(a.runtime && a.stop !== 'interrupted' && a.calls !== null);
    if (a.stop !== 'error') assert.equal(a.calls, a.stop === 'input_limit' ? 0 : 1);
  }
  if (a.runtime) {
    keys(a.runtime, 'usedInputTokens usedOutputTokens');
    const { usedInputTokens, usedOutputTokens } = a.runtime;
    count(usedInputTokens);
    count(usedOutputTokens);
    assert.equal(a.input, usedInputTokens + Number(usedOutputTokens > 0));
    assert.equal(a.output, usedOutputTokens);
  }
}

function projectCase(c, i, drafts, repairs) {
  const ordered = repairs.rows.slice(i * 2, i * 2 + 2);
  const row = Object.fromEntries([drafts.rows[i], ...ordered].map(r => [r.arm, r.answer]));
  const labels = new Map();
  function field(key) {
    if (key === 'height') return key;
    const [name, type] = key.split('.');
    if (!labels.has(name)) labels.set(name, labels.size + 1);
    return labels.get(name) + '.' + type;
  }
  const out = { id: i + 1, kind: c.kind, samePrompt: c.samePrompt,
    sameReply: row.generic.text === row.feedback.text, sameWrapper: row.generic.wrapper === row.feedback.wrapper };
  for (const arm of arms) {
    const s = c[arm];
    out[arm] = { answer: meter(row[arm]), status: s.status, submission: s.submission,
      sdk: s.preflight?.status ?? null, flag: s.feedback.flag, errors: s.errors?.map(field) ?? null };
  }
  return out;
}

// Retain which individual fields were repaired, introduced or left wrong.
// Replacing a group by an omission cannot count as a fix.
function changes(before, after) {
  if (!before || !after) return null;
  const missing = (errors, key) => errors.includes(key.split('.')[0] + '.missing');
  return {
    fixed: before.filter(key => !after.includes(key) && !missing(after, key)),
    introduced: after.filter(key => !before.includes(key) && !missing(before, key)),
    retained: before.filter(key => after.includes(key)),
  };
}

function verdict(c, arm) {
  const t = c[arm];
  keys(t, 'answer status submission sdk flag errors');
  const { answer: a, status, submission, sdk, flag, errors } = t;
  checkMeter(a);
  const completed = complete(a), supported = c.kind === 'supported', model = submission === 'submitted';
  const schemaValid = model || submission === 'decline';
  if (!completed) {
    const budget = ['abort', 'maxTokens', 'input_limit'].includes(a.stop) || a.input > 6000 ||
      a.promptTokens > 6000 || a.output > 1200 || a.contextMs + a.inferenceMs > 900000;
    assert.equal(status, a.stop === 'interrupted' ? 'interrupted' : budget ? 'budget' : 'error');
    assert.equal(submission, 'unavailable');
  } else if (submission === 'decline') assert.equal(status, supported ? 'declined' : 'pass');
  else if (!model) {
    assert.ok(submission === 'malformed' || submission === 'unavailable');
    assert.ok(status === 'json' || (submission === 'malformed' && status === 'schema'));
  } else {
    assert.ok(Array.isArray(errors) && new Set(errors).size === errors.length);
    for (const field of errors) assert.match(field, /^(height|[1-9]\d?\.(missing|extra|duplicate|shape|color|proportion|on|side|count|axis))$/);
    assert.ok(['invalid', 'review', 'incomplete', 'clear'].includes(sdk));
    const flags = sdk === 'invalid' ? ['duplicate', 'support', 'cycle', 'count', 'invalid'] :
      sdk === 'clear' ? ['clear', 'extra'] : ['center', 'overlap', 'gap', 'review'];
    assert.ok(flags.includes(flag));
    if (!supported) assert.equal(status, 'attempted');
    else {
      assert.ok(['api', 'compile', 'semantics', 'geometry', 'contacts', 'repaint', 'glb', 'intent', 'pass'].includes(status));
      if (status === 'pass') assert.equal(errors.length, 0);
      if (status === 'intent') assert.ok(errors.length);
      if (sdk === 'invalid') assert.equal(status, 'api');
    }
  }
  if (!model) assert.ok(errors === null && flag === null && sdk === null);
  const compiled = supported && model && !['api', 'compile'].includes(status);
  return { status, submission, errors, feedback: { flag }, verification: { completed, schemaValid, compiled },
    acceptedWrong: model && sdk !== 'invalid' && status !== 'pass', clearWrong: sdk === 'clear' && status !== 'pass',
    changes: arm === 'draft' ? null : changes(c.draft.errors, errors),
    // The frozen summary uses answer digests solely for this equality check.
    answerSha256: arm === 'feedback' && !c.sameReply ? 1 : 0 };
}

// Repair meters and native audit indices follow the actual alternating order.
function totals(cases, native) {
  list(cases, 12);
  const draft = [], repair = [], generic = [], feedback = [];
  const scores = cases.map((c, i) => {
    keys(c, 'id kind samePrompt sameReply sameWrapper draft generic feedback');
    assert.equal(c.id, i + 1);
    assert.ok(['supported', 'refusal'].includes(c.kind));
    [c.samePrompt, c.sameReply, c.sameWrapper].forEach(bool);
    assert.equal(c.samePrompt, c.draft.flag === null);
    draft.push(c.draft);
    generic.push(c.generic);
    feedback.push(c.feedback);
    repair.push(...(i % 2 ? [c.feedback, c.generic] : [c.generic, c.feedback]));
    const a = c.generic.answer, b = c.feedback.answer;
    const result = { id: c.id, kind: c.kind, samePrompt: c.samePrompt };
    for (const arm of arms) result[arm] = verdict(c, arm);
    result.inputMatched = spend([c.generic, c.feedback]).metered === 2 && a.promptTokens === b.promptTokens &&
      a.input === b.input && a.runtime.usedInputTokens === b.runtime.usedInputTokens && c.sameWrapper;
    return result;
  });
  assert.equal(cases.filter(c => c.kind === 'refusal' && c.id % 2).length, 2);
  const all = [...draft, ...repair];
  const skipped = all.flatMap((r, i) => complete(r.answer) ? [] : [i]);
  const mismatches = all.flatMap((r, i) => complete(r.answer) && native.mismatches.includes(i) ? [i] : []);
  assert.deepEqual(native, { binding: '3.22.4', grammar: sha(layoutGrammar), controls: 12,
    checked: 36 - skipped.length, skipped, mismatches });
  const costs = { all: spend(all), draft: spend(draft), generic: spend(generic), feedback: spend(feedback),
    withDraft: { generic: spend([...draft, ...generic]), feedback: spend([...draft, ...feedback]) } };
  const summary = summarize(scores, costs, native);
  const altered = scores.map(c => ({ id: c.id, generic: c.generic.changes, feedback: c.feedback.changes }));
  return { summary, costs: { ...costs, repair: spend(repair) }, altered };
}

function sessionsOf(sessions) {
  return sessions.map(s => ({ from: s.from, to: s.to, wallMs: s.wallMs, preflightMs: s.preflightMs,
    startupMs: s.startupMs ?? null, loadMs: s.runtime?.loadMs ?? null, firstRecordedMs: s.firstRecordedMs ?? null,
    failed: Boolean(s.error) }));
}

function checkSessions(sessions, total) {
  assert.ok(Array.isArray(sessions) && sessions.length > 0);
  let cursor = 0;
  for (const s of sessions) {
    keys(s, 'from to wallMs preflightMs startupMs loadMs firstRecordedMs failed');
    [s.from, s.to, s.wallMs, s.preflightMs].forEach(count);
    for (const n of [s.startupMs, s.loadMs, s.firstRecordedMs]) if (n !== null) count(n);
    bool(s.failed);
    assert.equal(s.from, cursor);
    assert.ok(s.to >= cursor && s.to <= total);
    cursor = s.to;
  }
  assert.equal(cursor, total);
}

export function checkPublic(report, pins) {
  keys(report, 'schema pins profiles publicSha256');
  const { publicSha256, ...body } = report;
  assert.equal(body.schema, schema);
  assert.equal(publicSha256, digest(body), 'Public digest mismatch');
  checkPins(body.pins);
  if (pins) assert.deepEqual(body.pins, pins);
  list(body.profiles, 2);
  for (const [i, p] of body.profiles.entries()) {
    const { model, sessions, native, cases, reports } = p;
    checkModel(model);
    assert.equal(model.name, names[i]);
    assert.deepEqual(reports, body.pins.reports[i]);
    keys(sessions, 'draft repair');
    checkSessions(sessions.draft, 12);
    checkSessions(sessions.repair, 24);
    assert.deepEqual(p, { model, reports, native, sessions, cases, ...totals(cases, native) });
  }
  const [small, large] = body.profiles.map(p => p.cases.map(c => c.kind));
  assert.deepEqual(small, large);
  return report;
}

export function parsePublic(data, expected, pins) {
  hex(expected);
  assert.equal(sha(data), expected, 'Published bytes differ');
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  assert.ok(data.equals(Buffer.from(json(report))), 'Use the exact published JSON bytes');
  return checkPublic(report, pins);
}

// Rebuild the original grammar locally. No model is loaded and no answer
// or grammar source is taken from a public report.
async function withParser(tools, grammar, visit) {
  const dir = join(tools, 'node_modules/node-llama-cpp');
  const pkg = JSON.parse(read(join(dir, 'package.json'), 262144));
  assert.equal(pkg.name, 'node-llama-cpp');
  assert.equal(pkg.version, '3.22.4');
  const { getLlama } = await import(pathToFileURL(join(dir, 'dist/index.js')));
  const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 1 });
  try {
    const parser = await llama.createGrammar({ grammar });
    return await visit(text => !/[^\t\r\n\x20-\x7e]/.test(text) && parser._testText(text));
  } finally { await llama.dispose(); }
}

async function engineAt(dir) {
  const load = file => import(pathToFileURL(join(dir, 'benchmarks/authoring/repair-trials', file + '.mjs')));
  const { frozen, sealed } = await load('run');
  const { prepare, audit } = await load('review');
  const { sequence } = await load('feedback');
  const { gradeAll } = await load('grade');
  return { frozen, sealed, prepare, audit, sequence, gradeAll, withParser };
}

export async function publication(engine, pins, requests, journals, tools) {
  checkPins(pins);
  list(journals, 2);
  assert.ok(tools);
  const protocol = engine.frozen({ revision: pins.revision, 'protocol-sha256': pins.protocolSha256 });
  assert.equal(protocol.schema, 'riffglass.repairTrials/1');
  assert.equal(protocol.grammar, layoutGrammar);
  assert.equal(digest(protocol), pins.protocolSha256);
  assert.equal(sha(requests), pins.requestsSha256);
  const { plan, items, proofs, briefs } = await engine.prepare(requests, pins.requestsSha256, pins.protocolSha256);
  assert.equal(digest(plan), pins.planSha256);
  assert.equal(plan.deckSha256, pins.deckSha256);
  assert.equal(digest(briefs), pins.deckSha256);

  // No audit of model outputs and no grading until all four journals verify.
  const ready = [];
  for (const [i, dir] of journals.entries()) {
    const reports = pins.reports[i];
    const first = engine.sequence(briefs, pins.deckSha256);
    const drafts = await engine.sealed(protocol, first, join(dir, 'draft'), reports.draftSha256);
    const model = drafts.identity.model;
    checkModel(model);
    assert.equal(model.name, names[i], 'Supply the smaller model first');
    const second = engine.sequence(briefs, pins.deckSha256, drafts);
    const repairs = await engine.sealed(protocol, second, join(dir, 'repair'), reports.repairSha256, model);
    for (const [r, expected, n] of [[drafts, reports.draftSha256, 12], [repairs, reports.repairSha256, 24]]) {
      assert.equal(r.complete, true);
      list(r.rows, n);
      assert.equal(r.reportSha256, expected);
      assert.deepEqual(r.identity.model, model);
    }
    ready.push({ drafts, repairs, model, reports });
  }
  const audits = await engine.withParser(tools, protocol.grammar, accepts => ready.map(({ drafts, repairs }) =>
    engine.audit(accepts, proofs, [...drafts.rows, ...repairs.rows])));
  const profiles = [];
  for (const [i, { drafts, repairs, model, reports }] of ready.entries()) {
    const native = audits[i];
    const result = await engine.gradeAll(items, proofs, drafts, repairs, native);
    const cases = result.cases.map((c, j) => projectCase(c, j, drafts, repairs));
    const sessions = { draft: sessionsOf(drafts.sessions), repair: sessionsOf(repairs.sessions) };
    const table = totals(cases, native);
    assert.deepEqual(table.costs, { ...result.costs, repair: spend(repairs.rows) });
    // Every list in the frozen summary contains case IDs. Compare the complete
    // ordinal projection, including safety regressions and the exact decision.
    const ids = new Map(result.cases.map((c, j) => [c.id, j + 1]));
    const projected = JSON.parse(JSON.stringify(result.summary, (_, value) =>
      Array.isArray(value) ? value.map(id => ids.get(id)) : value));
    assert.deepEqual(table.summary, projected);
    profiles.push({ model, reports, native, sessions, cases, ...table });
  }
  const body = { schema, pins, profiles };
  return checkPublic({ ...body, publicSha256: digest(body) }, pins);
}

// The numeric case labels refer to the common deck order across profiles.
export function tables(report) {
  checkPublic(report);
  const lines = [];
  for (const { model, summary: s, native, costs, sessions } of report.profiles) {
    lines.push('## ' + model.name, '', s.improvement ? '**Improvement flag met.**' : '**Inconclusive.**',
      '', '| Class | Draft | Generic | Feedback | Both retries | Generic only | Feedback only | Neither |',
      '| --- | ---: | ---: | ---: | --- | --- | --- | --- |');
    const ids = list => list.join(', ') || '—';
    for (const kind of ['supported', 'refusal']) {
      const c = s[kind];
      lines.push('| ' + [kind, ...arms.map(a => c[a].passed + '/' + c.scheduled),
        ...['both', 'genericOnly', 'feedbackOnly', 'neither'].map(k => ids(c.pairs[k]))].join(' | ') + ' |');
    }
    lines.push('', '| Class and arm | Complete | Declines | Gained from draft | Lost from draft | Accepted wrong | Clear wrong |',
      '| --- | ---: | --- | --- | --- | --- | --- |');
    for (const kind of ['supported', 'refusal']) for (const arm of arms) {
      const stats = s[kind][arm];
      lines.push('| ' + [kind + ' ' + arm, stats.completed, ids(stats.declines), ids(stats.recovered ?? []),
        ids(stats.lost ?? []), ids(stats.acceptedWrong), ids(stats.clearWrong)].join(' | ') + ' |');
    }
    lines.push('', 'Native grammar checked ' + native.checked + '/36 with ' + native.mismatches.length +
      ' mismatches. Matched inputs covered ' + (12 - s.inputMismatches.length) + '/12 pairs.',
      '', '| Case numbers | IDs |', '| --- | --- |',
      '| Supported gains with a specific finding | ' + ids(s.supported.targetedGains) + ' |',
      '| Retry input mismatches | ' + ids(s.inputMismatches) + ' |',
      '| Newly accepted wrong | ' + ids(s.newAcceptedWrong) + ' |',
      '| Newly clear and wrong | ' + ids(s.newClearWrong) + ' |',
      '| Identical prompts with different replies | ' + ids(s.unstable) + ' |',
      '', 'Turn times are in milliseconds. Each hypothetical path includes the draft. The total counts it once.',
      '', '| Stage | Complete | Calls | Unknown | Input | Output | Raw in | Raw out | Wall | Context | Inference | CPU | Lower bound |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
    for (const [k, c] of Object.entries({ draft: costs.draft, generic: costs.generic, feedback: costs.feedback,
      repairs: costs.repair, 'draft + generic': costs.withDraft.generic, 'draft + feedback': costs.withDraft.feedback,
      total: costs.all })) {
      lines.push('| ' + [k, c.completed + '/' + c.scheduled, c.observedCalls, c.unknownCalls, c.observedInput,
        c.observedOutput, c.rawInput, c.rawOutput, c.observedWallMs, c.observedContextMs, c.observedInferenceMs,
        c.observedInferenceCpuMs, c.lowerBound ? 'yes' : 'no'].join(' | ') + ' |');
    }
    lines.push('', '| Session phase | Count | Failed | Observed session wall ms |', '| --- | ---: | ---: | ---: |');
    for (const [k, visits] of Object.entries(sessions)) {
      lines.push('| ' + [k, visits.length, visits.filter(v => v.failed).length,
        visits.reduce((n, v) => n + v.wallMs, 0)].join(' | ') + ' |');
    }
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

export async function main(args = process.argv.slice(2)) {
  const text = { type: 'string' };
  const { values: v } = parseArgs({ args, options: { pins: text, engine: text, requests: text, tools: text,
    journal: { ...text, multiple: true, default: [] }, verify: text, sha256: text, tables: { type: 'boolean' } } });
  const pins = v.pins && JSON.parse(read(v.pins, 2048));
  if (v.pins !== undefined) checkPins(pins);
  assert.equal(Boolean(v.verify), Boolean(v.sha256));
  const prior = v.verify && parsePublic(read(v.verify, 4194304), v.sha256, pins);
  if (!(v.engine || v.requests || v.tools || v.journal.length)) {
    assert.ok(prior);
    return v.tables ? tables(prior) : 'Public totals and paired decisions verified without private evidence.\n';
  }
  assert.ok(pins && v.engine && v.requests && v.tools && v.journal.length === 2);
  const report = await publication(await engineAt(v.engine), pins, read(v.requests, 65536), v.journal, v.tools);
  if (prior) assert.equal(json(prior), json(report), 'Full replay differs');
  if (v.tables) return tables(report);
  return prior ? 'Both profiles, all four sealed journals, native audits and public bytes verified.\n' : json(report);
}

if (import.meta.main) {
  try { process.stdout.write(await main()); }
  catch {
    console.error('Repair report failed. Check engine, pins, journal coverage, native binding and public digest.');
    process.exitCode = 1;
  }
}
