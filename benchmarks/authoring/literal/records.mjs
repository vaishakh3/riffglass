import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash, revised, sourceNames, tools } from './asset.mjs';
import { cards, construction, grammar, prompt, questions, schedule, seed, system } from './protocol.mjs';

export const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, '../../..');
export const elapsed = start => Math.round(performance.now() - start);
export const json = value => JSON.stringify(value, null, 2) + '\n';
export function bytes(path) {
  assert.ok(lstatSync(path).isFile(), 'Expected a regular evidence file.');
  return readFileSync(path);
}
export const read = path => JSON.parse(bytes(path));
export const limits = JSON.parse(readFileSync(join(here, '../briefs.json'))).trials;

export function save(path, value, replace = false) {
  assert.ok(replace || !existsSync(path), 'Evidence already exists.');
  const tmp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, json(value), { flag: 'wx', flush: true, mode: 0o600 });
  renameSync(tmp, path);
}

const coreFiles = [
  'asset.mjs', 'protocol.mjs', 'records.mjs', 'run.mjs', 'deliver.mjs', 'summary.mjs', 'PROTOCOL.md',
  'native.mjs', 'verify.mjs', '../../../test/literal-authoring.test.mjs',
  'riffglass.mjs', ...Object.values(sourceNames), '../briefs.json', '../run-study.mjs', '../judge.mjs',
  '../portable/input.mjs', '../portable/inspect.mjs', '../portable/movie.mjs',
  '../portable/viewer.mjs', '../portable/readback.py', '../../../package-lock.json', '../../../package.json',
  '../../../src/api.mjs', '../../../src/artifacts.mjs', '../../../src/scene-glb.mjs',
  '../../../src/templates.mjs', '../../../src/jobs.mjs', '../../../src/project.mjs',
];

export function clean(error, paths = []) {
  let message = String(error.message ?? error);
  for (const path of [...paths, project, process.env.TMPDIR, process.env.HOME]) {
    if (path) message = message.replaceAll(path, '<local>');
  }
  return message.replace(/(?:^|\s)\/[\w./-]+/g, ' <local>').slice(-800);
}

export function snapshot(revision) {
  revision ??= execFileSync('git', ['rev-parse', 'HEAD'], { cwd: project, encoding: 'utf8' }).trim();
  assert.match(revision, /^[\da-f]{40}$/);
  const files = Object.fromEntries(coreFiles.map(name => [name, hash(readFileSync(join(here, name)))]));
  return { revision, files, node: process.version };
}

export function catalog() {
  const file = bytes(join(here, 'requests.json'));
  return { requests: questions(JSON.parse(file)), sha256: hash(file) };
}

export function inputFor(row, requests) {
  const { brief } = requests.find(q => q.id === row.task);
  return { system, grammar, prompt: prompt(row.arm, brief), seed: row.seed };
}

export function manifest(model, parentDigest, freeze, book) {
  const size = text => ({ bytes: Buffer.byteLength(text), sha256: hash(text) });
  return {
    schema: 'riffglass.literal/1', freeze, parentDigest, model,
    requests: book.sha256, grammar: size(grammar), system: size(system),
    launcher: size(readFileSync(join(here, 'riffglass.mjs'), 'utf8')),
    limits: { context: limits.context, topK: limits.topK, topP: limits.topP, temperature: limits.temperature,
      inputTokensPerAttempt: limits.inputTokensPerAttempt, outputTokensPerAttempt: limits.outputTokensPerAttempt,
      secondsPerAttempt: limits.secondsPerAttempt, attempts: 1, seeds: [seed] },
    source: Object.fromEntries(tools.map(tool => [tool, {
      file: size(revised(tool).source), shown: size(construction(tool)), documentation: size(cards[tool]),
    }])),
    schedule: schedule().map(row => ({
      ...row, prompt: size(inputFor(row, book.requests).prompt),
    })),
  };
}

// Require a complete, hashed native parent for each arm before a single
// generation. Keep scripts, actual output bytes and camera pipeline fixed.
export function parents(folder, freeze) {
  const raw = bytes(join(folder, 'results.json'));
  const report = JSON.parse(raw);
  assert.equal(report.schema, 'riffglass.literal.parents/1');
  assert.equal(report.complete, true);
  assert.deepEqual(report.freeze, freeze);
  assert.deepEqual(report.trials.map(t => t.name), tools);
  for (const row of report.trials) {
    const tool = row.name;
    assert.equal(row.tool, tool);
    assert.ok(row.verified && row.exported && row.passed && row.readback.model.passed && row.readback.turn.passed);
    assert.deepEqual(row.edit, null);
    assert.equal(row.source.sha256, hash(revised(tool).source));
    assert.equal(row.mp4.frames, 48);
    assert.equal(row.rest.triangles, 324);
    assert.equal(row.turn.triangles, 324);
    assert.equal(row.turn.motion.samples, 48);
    for (const [file, result] of [
      [sourceNames[tool], row.source], ['model.glb', row.rest], ['turn.glb', row.turn], ['film.mp4', row.mp4],
    ]) {
      const fileBytes = bytes(join(folder, tool, file));
      assert.equal(fileBytes.length, result.bytes);
      assert.equal(hash(fileBytes), result.sha256);
    }
  }
  return { report, digest: hash(raw) };
}
