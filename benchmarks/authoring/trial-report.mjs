// Run with Node 24.22.3 and a trusted, locked checkout at the registered revision.
// --engine DIR --requests FILE --journal SMALL --journal LARGE > report.json
// --engine DIR --requests FILE --verify report.json [--journal SMALL --journal LARGE]
// Public replay checks the inputs, answers, scores and totals. Only full replay
// checks the original stream, reservation, session coverage and journal seals.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const models = ['Qwen2.5-Coder-1.5B-Instruct', 'Qwen2.5-Coder-7B-Instruct'];
const digest = /^[0-9a-f]{64}$/;

// Load code only from the operator's checkout, never from the report.
async function loadEngine(dir, trial) {
  const load = path => import(pathToFileURL(join(dir, 'benchmarks/authoring', path)));
  const { freeze, manifest, verify } = await load(trial + '/run.mjs');
  const { prepare, score } = await load(trial + (trial === 'field-trials' ? '/protocol.mjs' : '/judge.mjs'));
  const { summarize } = await load(trial + '/summary.mjs');
  const { checkModel } = await load('call-trials/run.mjs');
  const { json, read } = await load('literal/records.mjs');
  const { hash } = await load('../../src/project.mjs');
  return { freeze, manifest, verify, prepare, score, summarize, checkModel, read, hash, sha: value => hash(json(value)) };
}

async function prepareStudy(engine, requests, pins) {
  const protocol = engine.freeze(pins.revision);
  assert.equal(engine.sha(protocol), pins.protocolSha256, 'Frozen engine or Node version differs');
  const book = await engine.prepare(readFileSync(requests), pins.requestsSha256);
  const plan = engine.manifest(protocol, book);
  assert.equal(engine.sha(plan), pins.planSha256, 'Plan differs');
  return { ...engine, book, plan };
}

// The field runner reports paired IDs across both assets. Reuse its own
// comparisons on each asset separately. Missing timings contribute no time.
function fieldDetails(ctx, rows) {
  if (!ctx.plan.assets) return;
  return Object.fromEntries(Object.keys(ctx.plan.assets).map(target => {
    const schedule = ctx.book.schedule.filter(r => r.target === target);
    const subset = rows.filter(r => r.target === target);
    const { edits, refusals } = ctx.summarize(schedule, subset);
    const split = (kind, { annotatedVsTyped, partVsTyped, partVsAnnotated }) => {
      const observedWallMs = { typed: 0, annotated: 0, part: 0 };
      for (const r of subset) if (r.kind === kind) observedWallMs[r.arm] += r.answer.wallMs ?? 0;
      return { observedWallMs, annotatedVsTyped, partVsTyped, partVsAnnotated };
    };
    return [target, { edits: split('edit', edits), refusals: split('refusal', refusals) }];
  }));
}

async function fromJournal(ctx, dir) {
  const { model } = ctx.read(join(dir, 'manifest.json'));
  ctx.checkModel(model);
  const report = await ctx.verify(dir, ctx.book, { ...ctx.plan, model });
  const { reportSha256, summary, rows } = report;
  // Omit host metadata and timestamps. Keep timed work, including failed turns.
  const sessions = report.sessions.map(({ from, to, preflightMs, startupMs, firstRecordedMs, wallMs, runtime }) =>
    ({ from, to, preflightMs, startupMs, loadMs: runtime?.loadMs, firstRecordedMs, wallMs }));
  // An error message can contain a path. Its private generation receipt can
  // only be checked by the full runner. Keep the stop, partial text and meters.
  for (const { answer } of rows) if (answer.error) answer.error = true;
  const body = { model, reportSha256, sessions, summary, byTarget: fieldDetails(ctx, rows), rows };
  return { ...body, publicSha256: ctx.sha(body) };
}

async function checkProfile(ctx, profile, verified = false) {
  const { publicSha256, ...body } = profile;
  const { rows, model, reportSha256, summary } = body;
  const { schedule, inputs } = ctx.book;
  ctx.checkModel(model);
  assert.match(reportSha256, digest);
  assert.equal(rows.length, schedule.length, 'Missing or extra turn');
  for (const [index, slot] of schedule.entries()) {
    const { id, kind, arm } = slot;
    const { answer, evidence } = rows[index];
    // Reject unexpected diagnostic fields before writing any public bytes.
    const { seed: actual, text, stop, incomplete, error, runtime, wrapper, promptSha256, ...meters } = answer;
    assert.equal(actual, inputs[index].seed);
    assert.equal(typeof text, 'string');
    assert.match(stop, /^[a-zA-Z_]+$/);
    if (wrapper !== undefined) assert.equal(wrapper, 'Qwen');
    for (const n of Object.values(meters)) assert.ok(n === null || (Number.isSafeInteger(n) && n >= 0));
    if (incomplete !== undefined) assert.equal(incomplete, true);
    if (!incomplete || promptSha256 !== undefined) assert.equal(promptSha256, ctx.hash(inputs[index].prompt));
    assert.equal(evidence.input, ctx.sha(inputs[index]), 'Input receipt mismatch');
    assert.match(evidence.started, digest);
    assert.match(evidence.generation, digest);
    if (!incomplete || evidence.stream) assert.match(evidence.stream, digest);
    if (error !== undefined) assert.equal(error, true);
    else assert.equal(evidence.generation, ctx.sha(answer), 'Generation receipt mismatch');
    if (runtime) {
      const { usedInputTokens, usedOutputTokens } = runtime;
      assert.deepEqual(runtime, { usedInputTokens, usedOutputTokens });
      assert.equal(answer.input, usedInputTokens + (usedOutputTokens > 0 ? 1 : 0));
      assert.equal(answer.output, usedOutputTokens);
    }
    // Full verification already reran the frozen scorer, including all previews.
    const score = verified ? rows[index].score : await ctx.score(ctx.book, index, answer);
    // Only the original field runner journals whole slots. Field choice
    // also schedules a target but uses the layout runner's indexed rows.
    const fields = ctx.plan.assets ? slot : { index, id, kind, arm };
    assert.deepEqual(rows[index], { ...fields, answer, evidence, score });
  }
  assert.deepEqual(summary, ctx.summarize(schedule, rows));
  assert.deepEqual(body.byTarget, fieldDetails(ctx, rows));
  assert.equal(publicSha256, ctx.sha(body), 'Public profile digest differs');
}

// One line per turn keeps the JSON compact and individual replies diffable.
function encode(pins, profiles, assets) {
  const lines = profiles.map(({ rows, ...head }) => JSON.stringify(head).slice(0, -1) +
    ',"rows":[\n' + rows.map(row => JSON.stringify(row)).join(',\n') + '\n]}');
  return JSON.stringify({ ...pins, assets }).slice(0, -1) + ',"profiles":[\n' + lines.join(',\n') + '\n]}\n';
}

async function replay(pins, ctx, journal, verify) {
  const profiles = [];
  if (journal.length) {
    assert.equal(journal.length, models.length, 'Supply both journals, small first');
    for (const dir of journal) profiles.push(await fromJournal(ctx, dir));
  } else profiles.push(...ctx.read(verify).profiles);
  assert.deepEqual(profiles.map(p => p.model.name), models);
  for (const profile of profiles) await checkProfile(ctx, profile, journal.length > 0);
  const output = encode(pins, profiles, ctx.plan.assets);
  if (verify) assert.ok(readFileSync(verify).equals(Buffer.from(output)), 'Report bytes differ');
  return output;
}

async function cli({ study, engineAt, report }) {
  const string = { type: 'string' };
  const { values: { engine, requests, journal, verify } } = parseArgs({ options: {
    engine: string, requests: string, verify: string, journal: { ...string, multiple: true, default: [] },
  } });
  assert.ok(engine && requests && (verify || journal.length), 'Supply --engine, --requests and --verify or two --journal paths');
  const ctx = await study(await engineAt(engine), requests);
  const output = await report(ctx, journal, verify);
  if (verify) console.log(journal.length ? 'Both journals and report verified' : 'Public replay verified');
  else process.stdout.write(output);
}

// The studies share the literal journal, with their own pinned source, plan,
// schedule and scorer. Never take a module name from the data being checked.
export function publication(trial, pins) {
  const api = {
    engineAt: dir => loadEngine(dir, trial),
    study: (engine, requests) => prepareStudy(engine, requests, pins),
    fromJournal, checkProfile: (ctx, profile) => checkProfile(ctx, profile),
    format: (profiles, assets) => encode(pins, profiles, assets),
    report: (ctx, journal, verify) => replay(pins, ctx, journal, verify),
    main: () => cli(api),
  };
  return api;
}
