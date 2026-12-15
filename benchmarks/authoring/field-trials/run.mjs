// The model never writes a file, supplies a module path or executes code.
// Reuse the literal trial's durable single-call receipts. Ignore its legacy
// edit classifier. The field scorer consumes the raw generation only.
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
import { bytes, elapsed, json, limits, read, save } from '../literal/records.mjs';
import { filesAt, turn, verifyTurn } from '../literal/run.mjs';
import { bindingFor, inference } from '../run-study.mjs';
import { sdkDigest } from '../transfer.mjs';
import { cards, grammar, prepare, rules, score, seed, system } from './protocol.mjs';
import { summarize } from './summary.mjs';

const here = fileURLToPath(import.meta.url), root = resolve(dirname(here), '../../..');
const components = [
  ...['assets.mjs', 'protocol.mjs', 'run.mjs', 'summary.mjs', 'Freight.rg', 'Wayfinder.rg', 'PROTOCOL.md']
    .map(name => 'field-trials/' + name),
  'literal/run.mjs', 'literal/records.mjs', 'literal/asset.mjs', 'literal/protocol.mjs',
  'call-trials/run.mjs', 'call-trials/protocol.mjs', 'call-trials/cases.mjs', 'call-trials/journal.mjs',
  'chooser/journal.mjs', 'chooser/protocol.mjs', 'layout-trials/cards.mjs', 'layout-trials/cases.mjs',
  'run-study.mjs', 'judge.mjs', 'briefs.json', 'layout.mjs', 'transfer.mjs', 'directions.mjs',
].map(name => 'benchmarks/authoring/' + name).concat([
  'package-lock.json', 'templates/asset/riffglass.lock.json', 'test/field-trials.test.mjs',
  'docs/examples/breeze/create.mjs', 'docs/examples/solstice-campaign/create.mjs',
]);

export function freeze(revision) {
  assert.match(revision, /^[\da-f]{40}$/, 'Supply the frozen Git SHA');
  const { context, inputTokensPerAttempt, outputTokensPerAttempt, secondsPerAttempt, temperature, topK, topP } = limits;
  return { schema: 'riffglass.fieldTrials/1', revision, version, node: process.version, sdk: sdkDigest(root),
    three: REVISION, validator: validator.version(), system, rules, cards, grammar,
    limits: { attempts: 1, seed, context, inputTokensPerAttempt, outputTokensPerAttempt, secondsPerAttempt, temperature, topK, topP },
    components: Object.fromEntries(components.map(file => [file, hash(bytes(join(root, file)))])) };
}

export function manifest(protocol, book) {
  const assets = Object.values(book.projects).map(p => [p.target, {
    source: p.sha256, sheets: hash(json(p.sheets)), glbs: p.glbs,
  }]);
  return { protocol, protocolSha256: hash(json(protocol)), requestsSha256: book.sha256,
    assets: Object.fromEntries(assets), schedule: book.schedule };
}

async function replay(out, book, index) {
  const input = book.inputs[index], f = filesAt(out, index);
  assert.ok(lstatSync(f.folder).isDirectory());
  const record = verifyTurn(out, index, input);
  assert.deepEqual(read(f.turn), record);
  const { answer, evidence } = record;
  if (answer.incomplete) {
    const events = existsSync(f.stream) ? bytes(f.stream).toString().split('\n').slice(0, -1).map(s => JSON.parse(s)) : [];
    const last = events.findLast(e => e.runtime);
    assert.ok(['interrupted', 'error'].includes(answer.stop) && answer.wallMs === null);
    assert.equal(answer.text, events.map(e => e.text ?? '').join(''));
    assert.deepEqual(answer.runtime, last?.runtime);
    assert.equal(answer.calls, last ? 1 : null);
    if (!last) assert.ok(answer.input === null && answer.output === null);
  } else {
    assert.equal(answer.promptSha256, hash(input.prompt));
    assert.ok(existsSync(f.stream) && typeof answer.text === 'string' && typeof answer.stop === 'string');
    for (const k of ['inferenceMs', 'inferenceCpuMs', 'contextMs', 'maxRssKiB', 'responseTokens']) {
      assert.ok(Number.isSafeInteger(answer[k]) && answer[k] >= 0, k);
    }
  }
  return { ...book.schedule[index], answer, evidence, score: await score(book, index, answer) };
}

const reportFile = out => join(out, 'results.json');
export async function verify(out, book, identity, resume = false) {
  assert.ok(lstatSync(out).isDirectory());
  assert.deepEqual(read(join(out, 'manifest.json')), identity);
  const report = read(reportFile(out));
  const { reportSha256, ...body } = report;
  assert.equal(reportSha256, hash(json(body)), 'Report hash mismatch');
  assert.deepEqual(body.identity, identity);
  assert.ok(typeof body.complete === 'boolean' && body.rows.length <= book.schedule.length);
  if (body.complete) assert.equal(body.rows.length, book.schedule.length);
  else assert.ok(resume, 'Study incomplete');
  const allowed = new Set(book.schedule.map((_, i) => 'turn-' + String(i + 1).padStart(2, '0')));
  assert.ok(readdirSync(out).every(n => !n.startsWith('turn-') || allowed.has(n)), 'Unexpected turn');
  for (const [i, row] of body.rows.entries()) assert.deepEqual(row, await replay(out, book, i));
  let cursor = 0;
  for (const visit of body.sessions) {
    assert.equal(visit.from, cursor);
    assert.ok(Number.isSafeInteger(visit.to) && visit.to >= cursor && visit.to <= body.rows.length);
    assert.ok(Number.isSafeInteger(visit.wallMs) && visit.wallMs >= 0);
    cursor = visit.to;
  }
  assert.equal(cursor, body.rows.length);
  assert.deepEqual(body.summary, summarize(book.schedule, body.rows));
  return report;
}

export async function run(out, book, identity, load, resume = false, progress = () => {}) {
  const unlock = acquire(out, resume);
  let session;
  try {
    const file = join(out, 'manifest.json');
    if (!resume) save(file, identity);
    assert.deepEqual(read(file), identity);
    const past = existsSync(reportFile(out)) ? await verify(out, book, identity, true) : null;
    if (past?.complete) return past;
    const rows = past?.rows ?? [], sessions = past?.sessions ?? [], start = performance.now();
    const visit = { started: Date.now(), from: rows.length, cpu: cpus()[0]?.model ?? null,
      available: availableParallelism(), arch: arch(), platform: platform() };
    sessions.push(visit);
    function publish(complete = false) {
      Object.assign(visit, { to: rows.length, wallMs: elapsed(start) });
      const body = { identity, complete, sessions, summary: summarize(book.schedule, rows), rows };
      save(reportFile(out), { ...body, reportSha256: hash(json(body)) }, true);
    }
    publish();
    while (rows.length < book.schedule.length) {
      const i = rows.length, f = filesAt(out, i);
      if (!session && !existsSync(f.started) && !existsSync(f.generation)) {
        session = await load();
        visit.runtime = session.info;
        publish();
      }
      await turn(out, i, structuredClone(book.inputs[i]), session);
      const row = await replay(out, book, i);
      rows.push(row);
      publish();
      progress(i + 1, row.id, row.arm, row.score.status);
    }
    const closing = session;
    session = null;
    await closing?.close();
    publish(true);
    return read(reportFile(out));
  } finally {
    try { await session?.close(); } finally { unlock(); }
  }
}

async function main() {
  const string = { type: 'string' }, flag = { type: 'boolean' };
  const { values: v } = parseArgs({ options: { revision: string, 'protocol-sha256': string, requests: string,
    sha256: string, out: string, tools: string, weights: string, freeze: flag, plan: flag, verify: flag, resume: flag } });
  const protocol = freeze(v.revision);
  if (v.freeze) {
    assert.equal(Object.keys(v).length, 2, 'Use --freeze --revision SHA before collecting requests');
    return protocol;
  }
  assert.equal(hash(json(protocol)), v['protocol-sha256'], 'Protocol changed');
  assert.ok(v.requests && lstatSync(v.requests).size <= 65536 && /^[a-f0-9]{64}$/.test(v.sha256), 'Use --requests FILE --sha256 DIGEST');
  const book = await prepare(bytes(v.requests), v.sha256), identity = manifest(protocol, book);
  if (v.plan || v.verify) assert.ok(!v.resume && !v.tools && !v.weights);
  if (v.plan) {
    assert.ok(!v.verify && !v.out);
    return identity;
  }
  assert.ok(v.out, 'Use --out DIRECTORY');
  const out = resolve(v.out), repo = realpathSync(root);
  const folder = realpathSync(existsSync(out) ? out : dirname(out));
  assert.ok(folder !== repo && !folder.startsWith(repo + sep), 'Use output outside the checkout');
  let report;
  if (v.verify) {
    identity.model = read(join(out, 'manifest.json')).model;
    checkModel(identity.model);
    report = await verify(out, book, identity);
  } else {
    const binding = await bindingFor(v);
    identity.model = binding.model;
    checkModel(identity.model);
    report = await run(out, book, identity, () => inference(binding, v.weights), v.resume, console.error);
  }
  return { model: identity.model.name, reportSha256: report.reportSha256, summary: report.summary };
}

if (resolve(process.argv[1] ?? '') === here) process.stdout.write(json(await main()));
