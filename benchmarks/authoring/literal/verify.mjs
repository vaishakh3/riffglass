// Offline audit. No browser, native script, model or encoder is invoked.
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { inspect } from '../portable/inspect.mjs';
import { hash, revised, scene, sourceNames, tools } from './asset.mjs';
import { loadResults, reference } from './deliver.mjs';
import { delta, signatures } from './native.mjs';
import { bytes, catalog, parents, read, snapshot } from './records.mjs';
import { collect, summarize } from './summary.mjs';

async function checkDelivery(root, report, jobs, parent) {
  assert.equal(report.complete, true);
  assert.deepEqual(report.jobs, jobs);
  assert.equal(report.trials.length, jobs.length);
  const verified = report.trials.filter(t => t.verified);
  if (verified.length) {
    assert.deepEqual(read(join(root, 'readback.json')).trials, verified.map(t => t.readback));
  }
  for (const [index, trial] of report.trials.entries()) {
    const { tool, edit, name } = jobs[index];
    assert.deepEqual({ tool: trial.tool, edit: trial.edit, name: trial.name }, jobs[index]);
    if (!trial.verified) {
      assert.ok(!trial.passed && trial.failure?.stage);
      continue;
    }
    const expected = revised(tool, edit), dir = join(root, name);
    assert.deepEqual(read(join(dir, 'override.json')), expected.override);
    assert.equal(bytes(join(dir, sourceNames[tool])).toString(), expected.source);
    assert.equal(hash(expected.source), trial.source.sha256);
    assert.equal(Buffer.byteLength(expected.source), trial.source.bytes);
    assert.deepEqual(trial.source.patch, expected.patch);
    const input = scene(edit);
    for (const [file, field] of [['model.glb', 'rest'], ['turn.glb', 'turn']]) {
      const glb = bytes(join(dir, file));
      assert.deepEqual(await inspect(glb, input, field === 'turn'), trial[field]);
      assert.deepEqual(await signatures(glb), trial.parts);
    }
    const movie = bytes(join(dir, 'film.mp4'));
    assert.equal(hash(movie), trial.mp4.sha256);
    assert.equal(movie.length, trial.mp4.bytes);
    const { frames, width, height, rate, seconds, samples, minSSIM, meanSSIM } = trial.mp4;
    assert.deepEqual([frames, width, height, rate, seconds], [48, 320, 180, 24, 2]);
    assert.ok(samples >= 96000 && samples <= 97024 && minSSIM >= 0.94 && meanSSIM >= 0.97);
    assert.equal(trial.passed, Boolean(trial.readback.model.passed && trial.readback.turn.passed));
    if (parent) delta(parent.trials.find(t => t.tool === tool), trial);
  }
}

export async function verify(options) {
  const root = resolve(options.parents);
  // Use the original revision from the report, even in a source-only copy.
  const freeze = snapshot(read(join(root, 'results.json')).freeze.revision);
  const original = parents(root, freeze);
  await checkDelivery(root, original.report, tools.map(tool => ({ name: tool, tool, edit: null })));
  if (!options.edits && !options.results?.length) return { parents: tools };
  const book = catalog();
  const sources = (options.results ?? []).map(dir => loadResults(resolve(dir), original, freeze, book));
  const reports = sources.map(s => s.report);
  if (!options.edits) return { parents: tools, turns: reports.map(r => r.turns.length) };
  const folder = resolve(options.edits), report = read(join(folder, 'results.json'));
  assert.equal(report.schema, 'riffglass.literal.delivery/1');
  assert.deepEqual(report.freeze, freeze);
  assert.equal(report.parentDigest, original.digest);
  assert.deepEqual(report.sessions, sources.map(s => s.digest));
  assert.equal(report.requests, book.sha256);
  assert.deepEqual(report.versions, original.report.versions);
  assert.deepEqual(report.viewer, original.report.viewer);
  await checkDelivery(folder, report, collect(book.requests, reports), original.report);
  assert.deepEqual(reference(book.requests, report.trials), report.reference);
  for (const row of reports) {
    const actual = report.summary.find(s => s.model.sha256 === row.identity.model.sha256);
    assert.deepEqual(summarize(row, book.requests, report.trials), actual);
  }
  assert.equal(report.summary.length, reports.length);
  return { parents: tools, jobs: report.jobs.length, failures: report.trials.filter(t => !t.passed).map(t => t.name),
    models: report.summary.map(s => ({ model: s.model.name, scores: s.scores })) };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: { parents: string, edits: string, results: { type: 'string', multiple: true } } });
  console.log(JSON.stringify(await verify(values), null, 2));
}
