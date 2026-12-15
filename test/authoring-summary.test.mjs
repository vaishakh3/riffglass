import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { summarizeStudies, summarizeStudy } from '../benchmarks/authoring/study-summary.mjs';

// Mock evidence only. No model, process, planner, geometry evaluation or media.
const sha = value => createHash('sha256').update(value).digest('hex');
const content = path => readFileSync(new URL('../benchmarks/authoring/' + path, import.meta.url));
const pilot = JSON.parse(content('briefs.json'));
const held = JSON.parse(content('holdout/briefs.json'));
const sum = sha('mock');
const model = { engine: 'node-llama-cpp', quantization: 'Q4_K_M', threads: 2, gpuLayers: 0, parallelRequests: 1,
  freshContext: true, name: 'Qwen2.5-Coder-1.5B-Instruct', binding: '3.22.4',
  sha256: 'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046' };
const arms = ['a', 'b'].map(id => ({ id, system: 'system', lowerSha256: sum }));
const asset = { bytes: 4, sha256: sum };
const files = ['project/main.rg', 'project/build/model.glb', 'project/build/film.mp4'];
const input = { prompt: 'mock', system: 'system' };
const seed = pilot.trials.seeds[0];
function attempt(reference, passed = true) {
  return {
    seed, elapsedMs: 50, text: 'mock',
    ...(reference ? { calls: 0, stop: 'reference', input: 0, output: 0 } :
      { calls: 1, stop: 'eogToken', promptSha256: sum, grammarSha256: null,
        input: 10, output: 4, promptTokens: 10, runtime: { usedInputTokens: 9, usedOutputTokens: 4 } }),
    evidence: {
      'response.txt': sum, 'generation.json': sum, 'proposal.json': sum, ...(!reference && { 'input.json': sha(JSON.stringify(input)) }),
      ...(passed && Object.fromEntries(files.map(f => [f, sum]))),
    },
    check: passed ? {
      passed, source: asset, compiled: true, evaluated: true, asset: true, motion: true, errors: [],
      glb: { ...asset, triangles: 12, errors: 0 },
      mp4: { ...asset, frames: 48, rate: '24', width: 320, height: 180, samples: 96000, comparedSamples: 96000 },
    } : { passed, failure: { stage: 'lower' }, errors: ['unavailable'] },
  };
}
function report(reference = false, suite = 'pilot') {
  const holdout = suite === 'holdout', path = holdout ? 'holdout/briefs.json' : 'briefs.json';
  const catalog = holdout ? held : pilot;
  const cases = [], schedule = [], modes = reference ? ['reference'] : arms.map(a => a.id);
  let block = 0;
  for (const track of ['simple', 'revisions', 'open']) {
    for (const { id: task, variant, parent } of catalog[track] ?? []) {
      if (!holdout && task !== pilot.trials.pilot[0]) continue;
      for (const mode of (block++ % 2 ? modes.toReversed() : modes)) {
        const slot = { task, track, mode, seed };
        schedule.push(slot);
        const a = attempt(reference);
        if (holdout) Object.assign(a.check, { task, track, holdout: {
          needsReview: track === 'open', ...(parent && { parent: { source: sum }, preserved: true }),
        } });
        a.evidence['check.json'] = sha(JSON.stringify(a.check));
        cases.push({ ...slot, parent, variant, status: 'passed', attempts: [a] });
      }
    }
  }
  return JSON.parse(JSON.stringify({
    schema: 'riffglass.study/1', reference, revision: '1'.repeat(40), suite, complete: true,
    limits: pilot.trials, versions: { lockSha256: sum }, files: {
      'benchmarks/authoring/briefs.json': sha(content('briefs.json')), ['benchmarks/authoring/' + path]: sha(content(path)) },
    model: reference ? null : model, protocol: { id: 'mock', arms: reference ? [] : arms, functionSha256: sum },
    schedule, cases,
  }));
}

test('first pass, repair and different first user prompts stay separate from the reference', () => {
  const trial = report();
  trial.cases[1].attempts.unshift(attempt(false, false));
  trial.cases[1].attempts[0].promptSha256 = sha('other');
  const result = summarizeStudies([report(true), trial]);
  assert.ok(result.sameBudgets && result.sameTaskSeeds);
  assert.equal(result.references[0].totals.calls, 0);
  const r = result.trials[0];
  assert.equal(r.firstUserPromptPairs.different, 1);
  assert.equal(r.artifacts.count, 2);
  assert.equal(r.artifacts.verified, false);
  assert.equal(r.totals.firstPass, 1);
  assert.equal(r.totals.repaired, 1);
  assert.equal(r.totals.passed, 2);
  assert.deepEqual([r.totals.calls, r.totals.input, r.totals.output], [3, 30, 12]);
});

test('an interrupted stream, a paused case and omitted cases have distinct counts', () => {
  const partial = report(false, 'holdout');
  partial.complete = false;
  partial.cases.splice(2);
  const [one, two] = partial.cases;
  one.status = 'failed';
  one.attempts = [{ ...attempt(false, false), calls: null, input: null, output: null,
    stop: 'interrupted', incompleteMeter: true, runtime: undefined, check: { passed: false, failure: { stage: 'interrupted' } } }];
  two.attempts = [attempt(false, false)];
  two.status = 'paused';
  const { totals } = summarizeStudy(partial);
  assert.equal(totals.interrupted, 1);
  assert.equal(totals.pending, 1);
  assert.equal(totals.incompleteMeters, 1);
  assert.equal(totals.unattempted, partial.schedule.length - 2);
  assert.deepEqual([totals.calls, totals.input, totals.output], [1, 10, 4]);
  assert.equal(summarizeStudies([report(), partial]).sameTaskSeeds, false);
});

test('blocked edits count in the schedule only and transfer delivery stays in its own group', () => {
  const trial = report(true, 'holdout');
  const edit = trial.cases.find(i => i.track === 'revisions');
  edit.status = 'blocked';
  edit.attempts = [];
  assert.throws(() => summarizeStudy(trial), /blocked/);
  const parent = trial.cases.find(i => i.task === edit.parent);
  parent.status = 'failed';
  parent.attempts = [attempt(true, false)];
  const result = summarizeStudy(trial);
  assert.equal(result.totals.blocked, 1);
  assert.equal(result.totals.attempted, trial.schedule.length - 1);
  assert.equal(result.groups.filter(g => g.track === 'simple').length, 2);
  assert.equal(result.groups.find(g => g.track === 'open').passed, 2);
  assert.equal(result.groups.find(g => g.track === 'revisions').attempted, 1);
});

test('inconsistent budgets, schedules, meters, parent hashes and deliveries fail validation', () => {
  for (const edit of [
    r => { r.limits.attempts++; }, r => { r.schedule.reverse(); }, r => { r.cases.pop(); },
    r => { r.model.sha256 = sum; }, r => { r.cases[0].seed++; },
    (_, a) => { a.output++; }, (_, a) => { a.calls = 2; }, (_, a) => { a.text = 'mismatch'; },
    (_, a) => { a.promptTokens = 6001; }, (_, a) => { a.check.glb.errors = 2; },
    (_, a) => { a.check.source.sha256 = sha('other'); }, (_, a) => { a.check.mp4.samples--; },
    r => { r.cases.find(c => c.parent).attempts[0].check.holdout.parent.source = sha('other'); },
  ]) {
    const trial = report(false, 'holdout');
    edit(trial, trial.cases[0].attempts[0]);
    assert.throws(() => summarizeStudy(trial));
  }
});

test('strict verification reopens the original local manifest, prompt, journals and all three artifact bytes', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-summary-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const trial = report();
  const { complete, cases, ...manifest } = trial;
  writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest));
  for (const row of cases) {
    const dir = join(root, [row.task, row.mode, seed, 1].join('-'));
    mkdirSync(join(dir, 'project/build'), { recursive: true });
    writeFileSync(join(dir, 'attempt.json'), JSON.stringify(row.attempts[0]));
    writeFileSync(join(dir, 'input.json'), JSON.stringify(input));
    writeFileSync(join(dir, 'check.json'), JSON.stringify(row.attempts[0].check));
    for (const name of [...files, 'response.txt', 'generation.json', 'proposal.json']) writeFileSync(join(dir, name), 'mock');
  }
  const result = summarizeStudy(trial, { root });
  assert.ok(result.artifacts.verified);
  const retained = join(root, result.artifacts.files[0].path);
  writeFileSync(join(retained, 'build/film.mp4'), 'altered');
  assert.throws(() => summarizeStudy(trial, { root }), /changed/);
  writeFileSync(join(retained, 'build/film.mp4'), 'mock');
  writeFileSync(join(retained, '../input.json'), '{"prompt":"altered"}');
  assert.throws(() => summarizeStudy(trial, { root }), /changed/);
});

test('in-progress and completed runs retain their own groups and comparable registered prompts', () => {
  const first = report();
  const second = report();
  second.model.name = 'Qwen2.5-Coder-7B-Instruct';
  second.model.sha256 = '509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c';
  second.complete = false;
  second.cases.splice(1);
  second.cases[0].attempts = [];
  delete second.cases[0].status;
  second.protocol.arms[0].system = 'changed system';
  const summary = summarizeStudies([first, second]);
  assert.equal(summary.trials.length, 2);
  assert.equal(summary.sameTaskSeeds, true);
  assert.equal(summary.sameTrialSchedule, true);
  assert.equal(summary.samePromptFunction, true);
  assert.equal(summary.sameSystemPrompts, false);
  assert.equal(summary.trials[0].firstUserPromptPairs.identical, 1);
  assert.equal(summary.trials[1].firstUserPromptPairs.unavailable, 1);
  const { totals } = summary.trials[1];
  assert.deepEqual([totals.pending, totals.unattempted, totals.attempted], [1, 1, 0]);
});

test('preflight budget rejection counts a failed turn and zero model calls', () => {
  const trial = report();
  const answer = attempt(false, false);
  Object.assign(answer, { calls: 0, input: 0, output: 0, promptTokens: 6001, stop: 'input_limit',
    runtime: { usedInputTokens: 0, usedOutputTokens: 0 },
    check: { passed: false, failure: { stage: 'budget' } },
  });
  trial.cases[0].attempts = [answer];
  trial.cases[0].status = 'failed';
  const { groups: [first] } = summarizeStudy(trial);
  assert.deepEqual([first.calls, first.input, first.output, first.finished, first.passed], [0, 0, 0, 1, 0]);
});
