// One local model per command. Never load code, files or commands from an answer.
import assert from 'node:assert/strict';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { arch, availableParallelism, cpus, platform, release } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { hash, version } from '../../../src/project.mjs';
import { bindingFor, inference } from '../run-study.mjs';
import { bytes, clean, elapsed, json, limits, read, save } from '../literal/records.mjs';
import { sdkDigest } from '../transfer.mjs';
import { prepare } from './protocol.mjs';
import { acquire, turn, verifyRows } from './journal.mjs';
import { projection, summarize } from './summary.mjs';

const source = fileURLToPath(import.meta.url);
const root = resolve(dirname(source), '../../..');
const components = [
  'benchmarks/authoring/chooser/PROTOCOL.md', 'benchmarks/authoring/chooser/protocol.mjs',
  'benchmarks/authoring/chooser/journal.mjs', 'benchmarks/authoring/chooser/summary.mjs',
  'benchmarks/authoring/chooser/run.mjs', 'test/control-chooser.test.mjs',
  'benchmarks/authoring/transfer.mjs', 'benchmarks/authoring/directions.mjs', 'benchmarks/authoring/run-study.mjs',
  'benchmarks/authoring/briefs.json', 'benchmarks/authoring/judge.mjs', 'benchmarks/authoring/layout.mjs',
  'benchmarks/authoring/literal/records.mjs', 'benchmarks/authoring/literal/protocol.mjs',
  'benchmarks/authoring/literal/asset.mjs', 'docs/examples/solstice-campaign/create.mjs', 'package-lock.json',
];

export function freeze(book, revision) {
  assert.match(revision, /^[a-f0-9]{40}$/, 'Supply the frozen Git SHA with --revision.');
  const { context, inputTokensPerAttempt, outputTokensPerAttempt, temperature, topK, topP, secondsPerAttempt } = limits;
  return { schema: 'riffglass.controlChooser/1', revision, version, sdk: sdkDigest(root),
    components: Object.fromEntries(components.map(path => [path, hash(bytes(join(root, path)))])),
    limits: { attempts: 1, context, inputTokensPerAttempt, outputTokensPerAttempt, temperature, topK, topP, secondsPerAttempt },
    ...book.dataset };
}

// Replay checks the same published profile identities without opening a GGUF.
// Actual inference always goes through bindingFor, which hashes the model file.
function checkModel(model) {
  const profiles = new Map([
    ['cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046', 'Qwen2.5-Coder-1.5B-Instruct'],
    ['509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c', 'Qwen2.5-Coder-7B-Instruct'],
  ]);
  assert.ok(profiles.has(model.sha256), 'Unregistered model profile.');
  assert.deepEqual(model, { name: profiles.get(model.sha256), quantization: 'Q4_K_M', sha256: model.sha256,
    engine: 'node-llama-cpp', binding: '3.22.4', threads: 2, gpuLayers: 0, freshContext: true, parallelRequests: 1,
    billedCost: null, cachedTokens: null });
}

const reportPath = out => join(out, 'results.json');
const withSeal = body => ({ ...body, reportSha256: hash(json(body)) });

export function verify(out, book, identity, resume = false) {
  assert.ok(lstatSync(out).isDirectory());
  assert.deepEqual(read(join(out, 'manifest.json')), identity);
  const saved = read(reportPath(out));
  const { reportSha256, ...body } = saved;
  assert.deepEqual(withSeal(body), saved, 'Report hash mismatch.');
  assert.deepEqual(saved.identity, identity, 'Frozen identity changed.');
  const { rows, sessions, complete } = saved;
  assert.ok(typeof complete === 'boolean' && rows.length <= book.schedule.length);
  if (complete) assert.equal(rows.length, book.schedule.length);
  else assert.ok(resume, 'Incomplete study. Inspect the journal or resume.');
  verifyRows(out, rows, book);
  assert.deepEqual(saved.summary, summarize(book.schedule, rows));
  let cursor = 0;
  for (const s of sessions) {
    assert.equal(s.from, cursor);
    assert.ok(Number.isSafeInteger(s.to) && s.to >= s.from && s.to <= rows.length);
    assert.ok(Number.isSafeInteger(s.wallMs) && s.wallMs >= 0);
    cursor = s.to;
  }
  assert.equal(cursor, rows.length);
  assert.deepEqual(saved.pilotProjection, complete ? projection(identity, rows, sessions) : null);
  return saved;
}

export async function run(out, book, identity, load, { resume = false, start = performance.now(), privatePaths = [] } = {}) {
  const unlock = acquire(out, resume);
  let session;
  try {
    if (!resume) save(join(out, 'manifest.json'), identity);
    assert.deepEqual(read(join(out, 'manifest.json')), identity);
    const previous = existsSync(reportPath(out)) ? verify(out, book, identity, true) : null;
    if (previous?.complete) return previous;
    const rows = previous?.rows ?? [], sessions = previous?.sessions ?? [];
    const machine = { node: process.version, platform: platform(), release: release(), arch: arch(),
      cpu: cpus()[0]?.model ?? null, available: availableParallelism() };
    const current = { machine, from: rows.length, started: Date.now(), preflightMs: elapsed(start) };
    sessions.push(current);
    function publish(complete = false) {
      current.to = rows.length;
      current.wallMs = elapsed(start);
      const report = withSeal({ identity, complete, sessions, summary: summarize(book.schedule, rows),
        pilotProjection: complete ? projection(identity, rows, sessions) : null, rows });
      save(reportPath(out), report, true);
      return report;
    }
    publish();
    try {
      if (rows.length < book.schedule.length) {
        const beforeLoad = performance.now();
        session = await load();
        current.runtime = session.info;
        current.startupMs = elapsed(beforeLoad);
        publish();
        for (let i = rows.length; i < book.schedule.length; i++) {
          const item = await turn(out, i, book, session);
          rows.push(item);
          current.firstCompletedMs ??= elapsed(start);
          publish();
          console.error(i + 1, item.target, item.id, item.choice.status);
        }
        const closing = session;
        session = null;
        await closing.close();
      }
      return publish(true);
    } catch (error) {
      current.error = clean(error, privatePaths);
      publish();
      throw error;
    }
  } finally {
    try { await session?.close(); } finally { unlock(); }
  }
}

function outside(out) {
  const target = resolve(out);
  const parent = realpathSync(dirname(target)), sourceRoot = realpathSync(root);
  assert.ok(parent !== sourceRoot && !parent.startsWith(sourceRoot + sep), 'Output must be outside the source checkout.');
  return target;
}

if (process.argv[1] && resolve(process.argv[1]) === source) {
  const string = { type: 'string' }, flag = { type: 'boolean' };
  const { values } = parseArgs({ options: { requests: string, revision: string, out: string, tools: string, weights: string,
    starters: flag, pilot: string, offset: string, plan: flag, verify: flag, resume: flag } });
  assert.ok(values.requests && values.revision, 'Use --requests FILE --revision SHA.');
  assert.ok(!(values.verify && values.plan));
  assert.ok(!values.starters || !values.pilot, 'Starter requests cannot be sampled.');
  assert.ok(!values.offset || values.pilot, 'Only D2 pilots can specify an offset.');
  for (const name of ['pilot', 'offset']) {
    if (values[name] !== undefined) assert.match(values[name], /^(0|[1-9][0-9]?)$/);
  }
  const start = performance.now();
  const book = prepare(bytes(values.requests), {
    starters: values.starters, pilot: values.pilot === undefined ? undefined : Number(values.pilot),
    offset: Number(values.offset ?? 0),
  });
  const identity = freeze(book, values.revision);
  if (values.plan || values.verify) assert.ok(!values.tools && !values.weights && !values.resume);
  if (values.plan) {
    assert.ok(!values.out);
    process.stdout.write(json(identity));
  } else {
    assert.ok(values.out, 'Use --out DIRECTORY.');
    const out = outside(values.out);
    let results;
    if (values.verify) {
      identity.model = read(join(out, 'manifest.json')).model;
      checkModel(identity.model);
      results = verify(out, book, identity);
    } else {
      const binding = await bindingFor(values);
      identity.model = binding.model;
      checkModel(identity.model);
      results = await run(out, book, identity, () => inference(binding, values.weights),
        { start, resume: values.resume, privatePaths: [values.tools, values.weights] });
    }
    process.stdout.write(json({ complete: results.complete, reportSha256: results.reportSha256,
      model: identity.model.name, study: identity.study, pilot: identity.pilot,
      pilotProjection: results.pilotProjection, summary: results.summary }));
  }
}
