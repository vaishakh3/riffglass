// Recompute pilot counts and check completeness without inference or a model.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const sum = xs => xs.reduce((a, b) => a + b, 0);
const digest = text => createHash('sha256').update(text).digest('hex');
const statuses = ['compiled', 'evaluated', 'asset', 'motion', 'passed'];
const rounded = n => Math.round(100 * n) / 100;
function distribution(numbers) {
  const ordered = [...numbers].sort((a, b) => a - b);
  const n = ordered.length, middle = Math.floor(n / 2);
  if (!n) return null;
  return { n, sum: rounded(sum(numbers)), median: rounded((ordered[middle] + ordered[n - 1 - middle]) / 2),
    p95: rounded(ordered[Math.ceil(0.95 * n) - 1]) };
}
const counts = attempts => Object.fromEntries(statuses.map(status =>
  [status, attempts.filter(a => a.check[status] === true).length]));
const val = (list, field) => list.map(x => x[field]).filter(Number.isFinite);

function summarize(cases) {
  const attempts = cases.flatMap(c => c.attempts);
  const first = cases.map(c => c.attempts[0]), last = cases.map(c => c.attempts.at(-1));
  const checks = attempts.map(a => a.check);
  const timings = checks.map(c => c.ms ?? {});
  const stages = ['compile', 'geometry', 'scene', 'toSceneWithStartup', 'preview', 'build', 'glbCheck', 'renderAndEncode', 'ffmpeg', 'decode'];
  const failures = {};
  for (const check of checks) {
    if (check.passed) continue;
    const label = check.failure?.code ?? check.failure?.stage ??
      (!check.asset && !check.motion ? 'asset+motion' : !check.asset ? 'asset' : !check.motion ? 'motion' : 'other');
    failures[label] = (failures[label] ?? 0) + 1;
  }
  const input = sum(val(attempts, 'input')), output = sum(val(attempts, 'output'));
  return {
    trials: cases.length, first: counts(first), last: counts(last), calls: attempts.length,
    repairs: attempts.length - cases.length, identicalRetries: cases.filter(c => c.attempts.length > 1 &&
      c.attempts[0].text === c.attempts[1].text).length,
    checkerCalls: checks.filter(c => c.checkMs !== undefined).length, failures,
    input, output, tokens: input + output,
    trialTokens: distribution(cases.map(c => sum(c.attempts.map(a => a.input + a.output)))),
    trialMs: distribution(val(last, 'elapsedMs')), firstSceneMs: distribution(val(cases, 'firstSceneMs')),
    sourceBytes: distribution(checks.flatMap(c => c.source ? [c.source.bytes] : [])),
    ms: { inference: distribution(val(attempts, 'inferenceMs')), inferenceCpu: distribution(val(attempts, 'inferenceCpuMs')),
      checker: distribution(val(checks, 'checkMs')), checkerNodeCpu: distribution(val(checks, 'nodeCpuMs')),
      ...Object.fromEntries(stages.map(k => [k, distribution(val(timings, k))])) },
  };
}

export function pilotSummary(data) {
  assert.equal(data.schema, 'riffglass.pilot/1');
  assert.equal(data.complete, true);
  const { limits, cases, prompts } = data;
  if (data.recovery) {
    // Reconstruct the exact checkpoint without shipping another copy of the log.
    const { recovery: r, complete, elapsedMs, ...before } = data;
    assert.ok(Number.isSafeInteger(r.completedBeforeInterruption) &&
      r.completedBeforeInterruption > 0 && r.completedBeforeInterruption < cases.length);
    before.cases = cases.slice(0, r.completedBeforeInterruption);
    before.machine = { ...data.machine, load: r.originalLoad };
    before.model = { ...data.model, loadMs: r.firstRunModelLoadMs };
    assert.equal(before.cases.flatMap(c => c.attempts).length, r.completedAttempts);
    assert.equal(digest(JSON.stringify(before, null, 2) + '\n'), r.interruptedResultsSha256,
      'The interrupted trial checkpoint has changed.');
  }
  const modes = Object.keys(prompts);
  assert.equal(modes.length, 2);
  assert.equal(cases.length, modes.length * limits.pilot.length * limits.seeds.length);
  for (const task of limits.pilot) for (const seed of limits.seeds) for (const mode of modes) {
    const matching = cases.filter(c => c.task === task && c.mode === mode && c.seed === seed);
    assert.equal(matching.length, 1, `Missing or duplicated ${task}/${seed}/${mode}`);
    const { attempts } = matching[0];
    assert.ok(attempts.length >= 1 && attempts.length <= limits.attempts);
    let elapsed = 0;
    for (const [index, a] of attempts.entries()) {
      assert.equal(a.seed, seed);
      assert.ok(a.elapsedMs >= elapsed);
      elapsed = a.elapsedMs;
      assert.equal(a.input, a.runtime.usedInputTokens + Number(a.runtime.usedOutputTokens > 0));
      assert.equal(a.output, a.runtime.usedOutputTokens);
      assert.ok(Number.isSafeInteger(a.input) && a.input >= 0 && Number.isSafeInteger(a.output) && a.output >= 0);
      if (a.check.failure?.stage !== 'budget') {
        assert.equal(a.input, a.promptTokens);
        assert.ok(a.input <= limits.inputTokensPerAttempt && a.output <= limits.outputTokensPerAttempt);
      }
      if (a.check.passed) {
        const c = a.check;
        assert.equal(index + 1, attempts.length);
        assert.ok(c.compiled && c.evaluated && c.asset && c.motion);
        assert.deepEqual(c.errors, []);
        assert.equal(c.glb.errors, 0);
        assert.ok(c.glb.bytes > 0 && c.mp4.bytes > 0);
        assert.equal(c.mp4.frames, 48);
        assert.equal(c.mp4.rate, '24');
        assert.equal(c.mp4.comparedSamples, 96000);
        for (const key of [c.source.sha256, c.glb.sha256, c.mp4.sha256, c.mp4.frameDigest]) assert.match(key, /^[a-f0-9]{64}$/);
      } else {
        assert.ok(a.check.errors.length > 0);
        assert.ok(index + 1 < attempts.length || attempts.length === limits.attempts || a.check.failure?.stage === 'budget');
      }
    }
  }
  return { schema: 'riffglass.pilot-summary/1', revision: data.revision, cases: cases.length, elapsedMs: data.elapsedMs,
    ...(data.recovery && { recovery: data.recovery }),
    model: data.model.name, weights: data.model.sha256,
    modes: Object.fromEntries(modes.map(mode => [mode, summarize(cases.filter(c => c.mode === mode))])),
    trials: cases.map(({ task, seed, mode, attempts }) => ({
      task, seed, mode, scores: attempts.map(a => statuses.map(key => Number(Boolean(a.check[key]))).join('')),
      tokens: sum(attempts.map(a => a.input + a.output)), responseHashes: attempts.map(a => digest(a.text)),
    })) };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const report = pilotSummary(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}
