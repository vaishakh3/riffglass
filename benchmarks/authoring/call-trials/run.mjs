// Offline verification and planning never open a GGUF. Live inference uses
// only the pinned local binding in run-study.mjs, one fresh context per slot.
import assert from 'node:assert/strict';
import { existsSync, lstatSync, realpathSync, readdirSync } from 'node:fs';
import { arch, availableParallelism, cpus, platform, release } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { hash, version } from '../../../src/project.mjs';
import { bindingFor, inference } from '../run-study.mjs';
import { acquire } from '../chooser/journal.mjs';
import { bytes, clean, elapsed, json, limits, read, save } from '../literal/records.mjs';
import { sdkDigest } from '../transfer.mjs';
import { grammar, seed, system } from './cases.mjs';
import { count, turn, verifyRows } from './journal.mjs';
import { baseline, prepare } from './protocol.mjs';

const source = fileURLToPath(import.meta.url);
const root = resolve(dirname(source), '../../..');
const components = [
  ...['cases.mjs', 'protocol.mjs', 'journal.mjs', 'run.mjs', 'PROTOCOL.md'].map(s => 'benchmarks/authoring/call-trials/' + s),
  ...['chooser/journal.mjs', 'chooser/protocol.mjs', 'transfer.mjs', 'directions.mjs', 'run-study.mjs',
    'briefs.json', 'judge.mjs', 'layout.mjs', 'literal/records.mjs', 'literal/protocol.mjs', 'literal/asset.mjs']
    .map(s => 'benchmarks/authoring/' + s),
  'docs/examples/solstice-campaign/create.mjs', 'docs/examples/breeze/create.mjs', 'package-lock.json',
  'templates/asset/riffglass.json', 'templates/asset/riffglass.lock.json', 'test/call-trials.test.mjs',
];

export function freeze(book, revision) {
  assert.match(revision, /^[a-f0-9]{40}$/, 'Use --revision with the full pinned Git SHA.');
  const { context, inputTokensPerAttempt, outputTokensPerAttempt, temperature, topK, topP, secondsPerAttempt } = limits;
  return { schema: 'riffglass.callTrials/1', revision, baseline, version, node: process.version, sdk: sdkDigest(root),
    components: Object.fromEntries(components.map(path => [path, hash(bytes(join(root, path)))])),
    limits: { attempts: 1, seed, context, inputTokensPerAttempt, outputTokensPerAttempt, temperature, topK, topP, secondsPerAttempt },
    grammar, system, schedule: book.schedule, references: book.references };
}

// Match the profiles accepted by bindingFor even in an offline replay.
export function checkModel(model) {
  const names = new Map([
    ['cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046', 'Qwen2.5-Coder-1.5B-Instruct'],
    ['509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c', 'Qwen2.5-Coder-7B-Instruct'],
  ]);
  assert.ok(names.has(model.sha256), 'Unregistered profile.');
  assert.deepEqual(model, { name: names.get(model.sha256), quantization: 'Q4_K_M', sha256: model.sha256,
    engine: 'node-llama-cpp', binding: '3.22.4', threads: 2, gpuLayers: 0, freshContext: true, parallelRequests: 1,
    billedCost: null, cachedTokens: null });
}

function totals(rows, scheduled) {
  const statuses = {};
  for (const row of rows) statuses[row.score.status] = (statuses[row.score.status] ?? 0) + 1;
  // Include all metered work, including failures. Keep unknown counts visible.
  const sum = key => rows.reduce((n, r) => n + (r.answer[key] ?? 0), 0);
  const unknown = rows.filter(r => r.answer.calls === null).length;
  return { scheduled, recorded: rows.length, compiled: rows.filter(r => r.score.compiled).length,
    passed: statuses.pass ?? 0, statuses, observedCalls: sum('calls'), unknownCalls: unknown,
    observedInput: sum('input'), observedOutput: sum('output'),
    lowerBound: rows.some(r => r.answer.incomplete === true) };
}

export function summarize(book, rows) {
  const arms = {};
  for (const arm of ['generic', 'guided']) {
    arms[arm] = totals(rows.filter(row => row.arm === arm), book.schedule.filter(row => row.arm === arm).length);
  }
  const pairs = { both: [], genericOnly: [], guidedOnly: [], neither: [], pending: [] };
  for (const id of new Set(book.schedule.map(r => r.id))) {
    const pair = rows.filter(row => row.id === id);
    if (pair.length !== 2) pairs.pending.push(id);
    else {
      const passed = pair.filter(row => row.score.status === 'pass');
      pairs[passed.length === 2 ? 'both' : passed.length ? passed[0].arm + 'Only' : 'neither'].push(id);
    }
  }
  return { all: totals(rows, book.schedule.length), ...arms, pairs };
}

const reportPath = out => join(out, 'results.json');
const seal = body => ({ ...body, reportSha256: hash(json(body)) });

export function verify(out, book, identity, resume = false) {
  assert.ok(lstatSync(out).isDirectory());
  assert.deepEqual(read(join(out, 'manifest.json')), identity);
  const saved = read(reportPath(out));
  const { reportSha256, ...body } = saved;
  assert.equal(reportSha256, seal(body).reportSha256, 'Report hash mismatch.');
  assert.deepEqual(saved.identity, identity);
  const { rows, complete, sessions } = saved;
  assert.ok(typeof complete === 'boolean' && Array.isArray(rows) && rows.length <= book.schedule.length);
  if (complete) assert.equal(rows.length, book.schedule.length);
  else assert.ok(resume, 'Incomplete study. Resume before verification.');
  const allowed = new Set(book.schedule.map((_, i) => 'turn-' + String(i + 1).padStart(2, '0')));
  assert.ok(readdirSync(out).every(name => !name.startsWith('turn-') || allowed.has(name)), 'Unexpected turn directory.');
  verifyRows(out, rows, book);
  assert.deepEqual(saved.summary, summarize(book, rows));
  let cursor = 0;
  for (const session of sessions) {
    assert.equal(session.from, cursor);
    assert.ok(count(session.wallMs) && count(session.to) && session.to >= cursor && session.to <= rows.length);
    cursor = session.to;
  }
  assert.equal(cursor, rows.length);
  return saved;
}

// The session factory is injectable for tests only. The CLI never imports
// user supplied study code or evaluates an answer as JavaScript.
export async function run(out, book, identity, load, { resume = false, start = performance.now(), privatePaths = [] } = {}) {
  const unlock = acquire(out, resume);
  let session;
  try {
    const manifest = join(out, 'manifest.json');
    if (!resume) save(manifest, identity);
    assert.deepEqual(read(manifest), identity);
    const previous = existsSync(reportPath(out)) ? verify(out, book, identity, true) : null;
    if (previous?.complete) return previous;
    const rows = previous?.rows ?? [], sessions = previous?.sessions ?? [];
    const machine = { node: process.version, platform: platform(), release: release(), arch: arch(),
      cpu: cpus()[0]?.model ?? null, available: availableParallelism() };
    const current = { machine, started: Date.now(), from: rows.length, preflightMs: elapsed(start) };
    sessions.push(current);
    const publish = (complete = false) => {
      current.to = rows.length;
      current.wallMs = elapsed(start);
      const report = seal({ identity, complete, sessions, summary: summarize(book, rows), rows });
      save(reportPath(out), report, true);
      return report;
    };
    publish();
    try {
      if (rows.length < book.schedule.length) {
        const beforeLoad = performance.now();
        session = await load();
        current.runtime = session.info;
        current.startupMs = elapsed(beforeLoad);
        publish();
        while (rows.length < book.schedule.length) {
          const row = await turn(out, rows.length, book, session);
          rows.push(row);
          current.firstCompletedMs ??= elapsed(start);
          publish();
          console.error(rows.length, row.id, row.arm, row.score.status);
        }
        const closing = session;
        session = null;
        await closing.close();
      }
      publish(true);
      return verify(out, book, identity);
    } catch (error) {
      current.error = clean(error, privatePaths);
      publish();
      throw error;
    }
  } finally {
    try { await session?.close(); } finally { unlock(); }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === source) {
  const string = { type: 'string' }, flag = { type: 'boolean' };
  const { values } = parseArgs({ options: { revision: string, out: string, tools: string, weights: string,
    plan: flag, verify: flag, resume: flag } });
  const start = performance.now(), book = prepare(), identity = freeze(book, values.revision);
  if (values.plan || values.verify) assert.ok(!values.tools && !values.weights && !values.resume);
  if (values.plan) {
    assert.ok(!values.verify && !values.out);
    process.stdout.write(json(identity));
  } else {
    assert.ok(values.out, 'Use --out DIRECTORY.');
    const out = resolve(values.out), repo = realpathSync(root);
    const target = existsSync(out) ? realpathSync(out) : realpathSync(dirname(out));
    assert.ok(target !== repo && !target.startsWith(repo + sep), 'Use a directory outside the checkout.');
    let report;
    if (values.verify) {
      identity.model = read(join(out, 'manifest.json')).model;
      checkModel(identity.model);
      report = verify(out, book, identity);
    } else {
      const binding = await bindingFor(values);
      identity.model = binding.model;
      checkModel(identity.model);
      report = await run(out, book, identity, () => inference(binding, values.weights),
        { start, resume: values.resume, privatePaths: [values.tools, values.weights] });
    }
    process.stdout.write(json({ model: identity.model.name, summary: report.summary, reportSha256: report.reportSha256 }));
  }
}
