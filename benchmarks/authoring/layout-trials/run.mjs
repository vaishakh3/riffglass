// No model files are opened in freeze, plan or verify modes. The live CLI
// uses only the registered local binding, serially, in fresh contexts.
import assert from 'node:assert/strict';
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { arch, availableParallelism, cpus, platform } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import validator from 'gltf-validator';
import { REVISION } from 'three';
import { hash, version } from '../../../src/project.mjs';
import { checkModel } from '../call-trials/run.mjs';
import { acquire } from '../chooser/journal.mjs';
import { bytes, clean, elapsed, json, limits, read, save } from '../literal/records.mjs';
import { filesAt, turn, verifyTurn } from '../literal/run.mjs';
import { bindingFor, inference } from '../run-study.mjs';
import { sdkDigest } from '../transfer.mjs';
import { cards, grammar, rules, seed, system } from './cards.mjs';
import { prepare, score } from './judge.mjs';
import { summarize } from './summary.mjs';

const source = fileURLToPath(import.meta.url), root = resolve(dirname(source), '../../..');
const components = [
  ...['PROTOCOL.md', 'cards.mjs', 'cases.mjs', 'judge.mjs', 'summary.mjs', 'run.mjs'].map(s => 'layout-trials/' + s),
  'literal/run.mjs', 'literal/records.mjs', 'literal/asset.mjs', 'literal/protocol.mjs',
  'call-trials/run.mjs', 'call-trials/cases.mjs', 'call-trials/protocol.mjs', 'call-trials/journal.mjs',
  'chooser/journal.mjs', 'chooser/protocol.mjs', 'directions.mjs', 'transfer.mjs',
  'run-study.mjs', 'judge.mjs', 'layout.mjs', 'briefs.json', 'layout/cases.json',
].map(s => 'benchmarks/authoring/' + s).concat([
  'package-lock.json', 'test/layout-trials.test.mjs',
  'docs/examples/breeze/create.mjs', 'docs/examples/solstice-campaign/create.mjs',
]);

export function freeze(revision) {
  assert.match(revision, /^[a-f0-9]{40}$/, 'Supply the full pinned Git SHA.');
  const { context, inputTokensPerAttempt, outputTokensPerAttempt, temperature, topK, topP, secondsPerAttempt } = limits;
  return { schema: 'riffglass.layoutTrials/1', revision, version, sdk: sdkDigest(root),
    node: process.version, three: REVISION, validator: validator.version(),
    components: Object.fromEntries(components.map(path => [path, hash(bytes(join(root, path)))])),
    limits: { attempts: 1, seed, context, inputTokensPerAttempt, outputTokensPerAttempt, temperature, topK, topP, secondsPerAttempt },
    system, grammar, rules, cards };
}

export function manifest(protocol, book) {
  return { protocol, protocolSha256: hash(json(protocol)), requestsSha256: book.requestsSha256,
    schedule: book.schedule, references: Object.fromEntries(book.references) };
}

const count = n => Number.isSafeInteger(n) && n >= 0;
const pathToReport = out => join(out, 'results.json');
const seal = body => ({ ...body, reportSha256: hash(json(body)) });

// Reuse the original immutable input, reservation, stream and generation
// journal. Its literal-edit classifier is unrelated. Only raw answers enter
// this study's scorer. Check partial meters against complete stream lines.
function receipt(out, index, input) {
  const f = filesAt(out, index);
  assert.ok(lstatSync(f.folder).isDirectory() && count(read(f.started).time));
  const record = verifyTurn(out, index, input);
  assert.deepEqual(read(f.turn), record);
  const { answer, evidence } = record;
  assert.equal(typeof answer.text, 'string');
  assert.equal(typeof answer.stop, 'string');
  if (answer.incomplete) {
    assert.ok(['interrupted', 'error'].includes(answer.stop) && answer.wallMs === null);
    const events = existsSync(f.stream) ? bytes(f.stream).toString().split('\n').slice(0, -1).map(s => JSON.parse(s)) : [];
    assert.equal(answer.text, events.map(e => e.text ?? '').join(''));
    const last = events.findLast(e => e.runtime);
    assert.deepEqual(answer.runtime, last?.runtime);
    assert.equal(answer.calls, last ? 1 : null);
    if (!last) assert.ok(answer.input === null && answer.output === null);
  } else {
    assert.ok(existsSync(f.stream));
    assert.equal(answer.promptSha256, hash(input.prompt));
    for (const k of ['inferenceMs', 'inferenceCpuMs', 'contextMs', 'maxRssKiB', 'responseTokens']) assert.ok(count(answer[k]), k);
    if (answer.stop !== 'error') assert.ok(count(answer.promptTokens));
  }
  if (answer.runtime) assert.ok(count(answer.runtime.usedInputTokens) && count(answer.runtime.usedOutputTokens));
  return { answer, evidence };
}

async function replay(out, i, book) {
  const { id, arm, kind } = book.schedule[i];
  const record = receipt(out, i, book.inputs[i]);
  return { index: i, id, kind, arm, ...record, score: await (book.score ?? score)(book, i, record.answer) };
}

// Only the statically imported study prepares a book. No callbacks come
// from the request file, the journal or a command-line module name.
const summary = (book, rows) => (book.summarize ?? summarize)(book.schedule, rows);

export async function verify(out, book, identity, resume = false) {
  assert.ok(lstatSync(out).isDirectory());
  assert.deepEqual(read(join(out, 'manifest.json')), identity);
  const report = read(pathToReport(out));
  const { reportSha256, ...body } = report;
  assert.equal(reportSha256, seal(body).reportSha256, 'Report hash mismatch');
  assert.deepEqual(report.identity, identity);
  const { rows, sessions, complete } = body;
  assert.ok(typeof complete === 'boolean' && rows.length <= book.schedule.length);
  if (complete) assert.equal(rows.length, book.schedule.length);
  else assert.ok(resume, 'Study incomplete');
  const allowed = new Set(book.schedule.map((_, i) => 'turn-' + String(i + 1).padStart(2, '0')));
  assert.ok(readdirSync(out).every(name => !name.startsWith('turn-') || allowed.has(name)), 'Unexpected turn');
  for (const [i, row] of rows.entries()) assert.deepEqual(row, await replay(out, i, book));
  assert.deepEqual(report.summary, summary(book, rows));
  let cursor = 0;
  for (const visit of sessions) {
    assert.equal(visit.from, cursor);
    assert.ok(count(visit.to) && visit.to >= cursor && visit.to <= rows.length && count(visit.wallMs));
    cursor = visit.to;
  }
  assert.equal(cursor, rows.length);
  return report;
}

// The injectable load function is used by offline unit tests only.
export async function run(out, book, identity, load, { resume = false, start = performance.now(), privatePaths = [] } = {}) {
  const unlock = acquire(out, resume);
  let session;
  try {
    const file = join(out, 'manifest.json');
    if (!resume) save(file, identity);
    assert.deepEqual(read(file), identity);
    const previous = existsSync(pathToReport(out)) ? await verify(out, book, identity, true) : null;
    if (previous?.complete) return previous;
    const rows = previous?.rows ?? [], sessions = previous?.sessions ?? [];
    const machine = { platform: platform(), arch: arch(), cpu: cpus()[0]?.model ?? null, available: availableParallelism() };
    const visit = { machine, from: rows.length, started: Date.now(), preflightMs: elapsed(start) };
    sessions.push(visit);
    const publish = (complete = false) => {
      visit.to = rows.length;
      visit.wallMs = elapsed(start);
      save(pathToReport(out), seal({ identity, complete, sessions, summary: summary(book, rows), rows }), true);
    };
    publish();
    try {
      while (rows.length < book.schedule.length) {
        const i = rows.length, f = filesAt(out, i);
        if (!session && !existsSync(f.started) && !existsSync(f.generation)) {
          const before = performance.now();
          session = await load();
          visit.runtime = session.info;
          visit.startupMs = elapsed(before);
          publish();
        }
        await turn(out, i, structuredClone(book.inputs[i]), session);
        const row = await replay(out, i, book);
        rows.push(row);
        visit.firstRecordedMs ??= elapsed(start);
        publish();
        console.error(i + 1, row.id, row.arm, row.score.status);
      }
      const closing = session;
      session = null;
      await closing?.close();
      publish(true);
    } catch (error) {
      visit.error = clean(error, privatePaths);
      publish();
      throw error;
    }
    return await verify(out, book, identity);
  } finally {
    try { await session?.close(); } finally { unlock(); }
  }
}

export async function main(study = { freeze, prepare }) {
  const string = { type: 'string' }, flag = { type: 'boolean' };
  const { values: v } = parseArgs({ options: { revision: string, requests: string, sha256: string,
    'protocol-sha256': string, out: string, tools: string, weights: string,
    freeze: flag, plan: flag, resume: flag, verify: flag } });
  const start = performance.now(), protocol = study.freeze(v.revision);
  if (v.freeze) {
    assert.equal(Object.keys(v).length, 2, 'Use --freeze --revision SHA before collecting requests');
    return protocol;
  }
  assert.equal(hash(json(protocol)), v['protocol-sha256'], 'Protocol changed');
  assert.ok(v.requests && lstatSync(v.requests).size <= 65536 && /^[0-9a-f]{64}$/.test(v.sha256), 'Supply --requests FILE --sha256 DIGEST');
  const book = await study.prepare(bytes(v.requests), v.sha256), identity = manifest(protocol, book);
  if (v.plan || v.verify) assert.ok(!v.tools && !v.weights && !v.resume);
  if (v.plan) {
    assert.ok(!v.verify && !v.out);
    return identity;
  }
  assert.ok(v.out, 'Supply --out DIRECTORY');
  const out = resolve(v.out), repo = realpathSync(root);
  const folder = realpathSync(existsSync(out) ? out : dirname(out));
  assert.ok(folder !== repo && !folder.startsWith(repo + sep), 'Output must be outside the checkout');
  let report;
  if (v.verify) {
    identity.model = read(join(out, 'manifest.json')).model;
    checkModel(identity.model);
    report = await verify(out, book, identity);
  } else {
    const binding = await bindingFor(v);
    identity.model = binding.model;
    checkModel(identity.model);
    report = await run(out, book, identity, () => inference(binding, v.weights),
      { start, resume: v.resume, privatePaths: [v.tools, v.weights] });
  }
  return { model: identity.model.name, summary: report.summary, reportSha256: report.reportSha256 };
}

if (resolve(process.argv[1] ?? '') === source) process.stdout.write(json(await main()));
