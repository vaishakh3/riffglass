// Stage 1: build all immutable parents without touching the question file.
// Stage 2: after inference, verify the authored edits and each unique legal
// native answer. All results, including earlier failed jobs, remain visible.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { viewer } from '../portable/viewer.mjs';
import { hash, tools } from './asset.mjs';
import { deliver, readback, versions } from './native.mjs';
import { bytes, catalog, clean, elapsed, manifest, parents, read, save, snapshot } from './records.mjs';
import { checkedResults } from './run.mjs';
import { collect, summarize } from './summary.mjs';

const digests = new Map([
  ['cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046', 'Qwen2.5-Coder-1.5B-Instruct'],
  ['509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c', 'Qwen2.5-Coder-7B-Instruct'],
]);
export function loadResults(root, parent, freeze, book) {
  const { model } = read(join(root, 'manifest.json'));
  assert.ok(digests.has(model.sha256));
  assert.equal(model.name, digests.get(model.sha256));
  assert.equal(model.engine, 'node-llama-cpp');
  assert.equal(model.binding, '3.22.4');
  assert.deepEqual([model.threads, model.parallelRequests, model.gpuLayers, model.freshContext, model.quantization],
    [2, 1, 0, true, 'Q4_K_M']);
  const report = checkedResults(root, manifest(model, parent.digest, freeze, book), book);
  return { report, digest: hash(bytes(join(root, 'results.json'))) };
}

export function reference(requests, trials) {
  return requests.map(q => ({
    task: q.id, expected: q.expected, trial: q.expected[0] === '?' ? null :
      trials.filter(t => JSON.stringify(t.edit) === JSON.stringify(q.expected)).map(t => t.name),
  }));
}

export async function runDelivery(options) {
  assert.ok(options.chrome && options.out, 'Provide --chrome and --out.');
  const start = performance.now(), root = resolve(options.out);
  const freeze = snapshot(options.revision);
  const parent = options.parents ? parents(resolve(options.parents), freeze) : null;
  const book = parent ? catalog() : null;
  const folders = options.results ?? [];
  assert.ok(parent || !folders.length, 'Need verified parents before collecting answers.');
  const sources = folders.map(dir => loadResults(resolve(dir), parent, freeze, book));
  const reports = sources.map(s => s.report);
  assert.equal(new Set(reports.map(r => r.identity.model.sha256)).size, reports.length, 'Duplicate model.');
  const jobs = parent ? collect(book.requests, reports) : tools.map(tool => ({ name: tool, tool, edit: null }));
  const schema = parent ? 'riffglass.literal.delivery/1' : 'riffglass.literal.parents/1';
  const report = { schema, freeze, versions: versions(), jobs, trials: [], complete: false };
  if (parent) {
    assert.deepEqual(parent.report.versions, report.versions, 'Parent dependencies changed.');
    report.parentDigest = parent.digest;
    report.requests = book.sha256;
    report.sessions = sources.map(s => s.digest);
  }
  mkdirSync(root, { mode: 0o700 });
  const publish = () => {
    report.elapsedMs = elapsed(start);
    save(join(root, 'results.json'), report, true);
  };
  publish();
  let browser;
  try {
    browser = await viewer(resolve(options.chrome));
    report.viewer = browser.profile;
    if (parent) assert.deepEqual(report.viewer, parent.report.viewer, 'Parent viewer changed.');
    for (const item of jobs) {
      const original = parent?.report.trials.find(t => t.tool === item.tool);
      const trial = await deliver(root, browser, item, original);
      report.trials.push(trial);
      console.log(item.name, trial.verified ? 'verified in viewer' : trial.failure.stage);
      publish();
    }
    await browser.close();
    browser = null;
    const t = performance.now();
    readback(root, report.trials);
    report.readbackMs = elapsed(t);
    if (parent) {
      report.summary = reports.map(r => summarize(r, book.requests, report.trials));
      report.reference = reference(book.requests, report.trials);
    }
    report.complete = true;
  } catch (error) {
    report.failure = clean(error, [root]);
    throw error;
  } finally {
    publish();
    await browser?.close();
  }
  return report;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: { out: string, chrome: string, parents: string,
    results: { type: 'string', multiple: true }, revision: string } });
  const report = await runDelivery(values);
  if (report.trials.some(t => !t.passed)) process.exitCode = 1;
}
