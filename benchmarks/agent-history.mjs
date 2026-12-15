// Recompute the baseline from the archived reports. Do not require credentials
// or estimate turns, prompts, repairs or time stamps that weren't recorded.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const archive = new URL('../docs/release/agent-proof/', import.meta.url);
const digest = text => createHash('sha256').update(text).digest('hex');
const sorted = pairs => Object.fromEntries([...pairs].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
const counts = items => sorted(Object.entries(Object.groupBy(items, x => x)).map(([key, values]) => [key, values.length]));
const sum = (runs, field) => runs.reduce((n, run) => n + run[field], 0);
const tools = records => sorted(Object.entries(Object.groupBy(records, c => c.tool)).map(([key, calls]) =>
  [key, { calls: calls.length, failed: calls.filter(c => c.failed).length }]));

function summary(runs) {
  const calls = runs.flatMap(run => run.calls);
  const failures = calls.filter(c => c.failed);
  const passes = runs.filter(run => run.passed);
  return {
    trials: runs.length, passes: passes.length,
    doneWithFailedChecks: runs.filter(run => run.checks[0].pass && !run.passed).length,
    failedChecksByNumber: counts(runs.flatMap(run => run.checks.flatMap(({ pass }, i) => pass ? [] : [i + 1]))),
    steps: sum(runs, 'steps'), calls: calls.length, failedCalls: failures.length,
    references: calls.filter(c => c.tool === 'riffglass_reference').length,
    editCallsAfterFirstFailure: runs.reduce((total, run) => {
      const edit = c => /^riffglass_edit_(apply|preview)$/.test(c.tool);
      const i = run.calls.findIndex(c => edit(c) && c.failed);
      return i < 0 ? total : total + run.calls.slice(i + 1).filter(edit).length;
    }, 0),
    inputTokens: sum(runs.map(r => r.usage), 'prompt_tokens'), outputTokens: sum(runs.map(r => r.usage), 'completion_tokens'),
    successTokens: passes.map(r => r.usage.prompt_tokens + r.usage.completion_tokens),
    seconds: sum(runs, 'seconds'), failures: counts(failures.map(c => c.failed)),
  };
}

export function history() {
  const files = readdirSync(archive).filter(s => /^[1-5]-/.test(s)).sort().flatMap(round =>
    readdirSync(new URL(round + '/', archive)).filter(s => s.endsWith('.json')).sort().map(file => round + '/' + file));
  const hash = createHash('sha256');
  const runs = files.map(path => {
    const bytes = readFileSync(new URL(path, archive));
    hash.update(path + '\0').update(bytes);
    const run = JSON.parse(bytes);
    assert.equal(run.toolCalls, run.calls.length, path);
    assert.equal(run.failedCalls, run.calls.filter(c => c.failed).length, path);
    assert.equal(run.passed, run.checks.every(c => c.pass), path);
    assert.ok(run.calls.every(c => c.step > 0 && c.step <= run.steps), path);
    return { ...run, path, round: path.split('/')[0] };
  });
  assert.equal(new Set(runs.map(r => r.task)).size, 1);
  assert.equal(new Set(runs.map(r => JSON.stringify(r.checks.map(c => c.name)))).size, 1);
  assert.equal(new Set(runs.map(r => r.toolchain)).size, 1);
  const group = (items, field, fn) => sorted(Object.entries(Object.groupBy(items, r => r[field])).map(([key, values]) => [key, fn(values)]));
  return {
    schema: 'riffglass.agent-history/1', reports: files.length, digest: hash.digest('hex'),
    taskSha256: digest(runs[0].task), toolchain: runs[0].toolchain,
    commit: null, hardware: null, os: null, browser: null, inferenceCost: null, cachedTokens: null,
    firstValidSceneMs: null, firstAttemptPasses: null, repairs: null, secondsIncludeVerification: true,
    checks: runs[0].checks.map(c => c.name), total: summary(runs), tools: tools(runs.flatMap(r => r.calls)),
    rounds: group(runs, 'round', items => group(items, 'model', summary)),
    trials: runs.map(r => ({
      path: r.path, pass: r.passed, steps: r.steps, seconds: r.seconds,
      input: r.usage.prompt_tokens, output: r.usage.completion_tokens,
      calls: r.toolCalls, failed: r.failedCalls, finalMainBytes: r.source === null ? null : Buffer.byteLength(r.source),
    })),
  };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const json = JSON.stringify(history(), null, 2) + '\n';
  if (process.argv.includes('--check')) assert.equal(readFileSync(new URL('baseline.json', archive), 'utf8'), json);
  else process.stdout.write(json);
}
