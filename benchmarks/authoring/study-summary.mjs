// node benchmarks/authoring/study-summary.mjs [--verify] run/results.json ...
// Offline only. --verify also needs the original sibling manifest, all attempt
// journals and the successful source/GLB/MP4 files. No inference or decoding.
// Counts are descriptive. Wording variants and seeds share underlying designs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const pilotBytes = readFileSync(new URL('./briefs.json', import.meta.url));
const limits = JSON.parse(pilotBytes).trials;
const weights = new Map([
  ['cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046', 'Qwen2.5-Coder-1.5B-Instruct'],
  ['509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c', 'Qwen2.5-Coder-7B-Instruct'],
]);
const digest = value => assert.match(value, /^[a-f0-9]{64}$/, 'Invalid SHA-256 evidence.');
const count = value => assert.ok(Number.isSafeInteger(value) && value >= 0, 'Invalid counter.');
const key = row => [row.task, row.seed, row.mode].join('/');
const products = { source: 'project/main.rg', glb: 'project/build/model.glb', mp4: 'project/build/film.mp4' };

function validate(report) {
  assert.equal(report.schema, 'riffglass.study/1');
  assert.ok(['pilot', 'holdout', 'transfer'].includes(report.suite) && typeof report.reference === 'boolean');
  assert.equal(typeof report.complete, 'boolean');
  assert.deepEqual(report.limits, limits, 'Study budgets differ from the pilot.');
  assert.equal(report.files['benchmarks/authoring/briefs.json'], sha(pilotBytes), 'Contract digest mismatch.');
  assert.match(report.revision, /^[a-f0-9]{40}$/);
  digest(report.versions.lockSha256);
  digest(report.protocol.functionSha256);
  Object.values(report.files).forEach(digest);
  const arms = report.protocol.arms;
  if (report.reference) {
    assert.equal(report.model, null);
    assert.equal(arms.length, 0);
  } else {
    const model = report.model;
    digest(model.sha256);
    assert.ok(weights.has(model.sha256) && weights.get(model.sha256) === model.name, 'Unexpected model digest.');
    assert.equal(model.binding, '3.22.4');
    assert.deepEqual([model.engine, model.quantization, model.threads, model.gpuLayers, model.parallelRequests, model.freshContext],
      ['node-llama-cpp', 'Q4_K_M', 2, 0, 1, true]);
    assert.equal(arms.length, 2);
    assert.equal(new Set(arms.map(a => a.id)).size, 2);
    for (const arm of arms) {
      assert.match(arm.id, /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
      assert.notEqual(arm.id, 'reference');
      assert.equal(typeof arm.system, 'string');
      digest(arm.lowerSha256);
      if (arm.grammar && typeof arm.grammar !== 'string') digest(arm.grammar.functionSha256);
    }
  }

  // Reconstruct the canonical selected block order without trusting cases.
  const file = report.suite === 'pilot' ? 'briefs.json' : report.suite + '/briefs.json';
  if (report.suite === 'transfer') {
    // Check the immutable host sources too, including shared v1 evidence.
    for (const name of ['judge.mjs', 'transfer/judge.mjs', 'transfer/geometry.mjs', 'transfer/evidence.mjs',
      'holdout/geometry.mjs', 'holdout/evidence.mjs']) {
      assert.equal(report.files['benchmarks/authoring/' + name], sha(readFileSync(new URL(name, import.meta.url))),
        'Transfer checker digest mismatch.');
    }
  }
  const bytes = readFileSync(new URL(file, import.meta.url));
  assert.equal(report.files['benchmarks/authoring/' + file], sha(bytes), 'Brief digest mismatch.');
  const catalog = JSON.parse(bytes), tasks = new Map(), expected = [];
  const modes = report.reference ? ['reference'] : arms.map(a => a.id);
  const seeds = limits.seeds.filter(seed => report.schedule.some(r => r.seed === seed));
  let block = 0;
  for (const track of ['simple', 'revisions', 'open']) {
    for (const { id: task, parent, variant } of catalog[track] ?? []) {
      if (!report.schedule.some(r => r.task === task)) continue;
      assert.ok(!parent || tasks.has(parent), 'Missing parent task.');
      tasks.set(task, { parent, variant });
      for (const seed of seeds) {
        for (const mode of (block++ % 2 ? modes.toReversed() : modes)) expected.push({ task, track, mode, seed });
      }
    }
  }
  assert.deepEqual(report.schedule, expected, 'Invalid task, seed or mode schedule.');
  assert.ok(expected.length && report.cases.length <= expected.length);
  if (report.complete) assert.equal(report.cases.length, expected.length, 'Missing completed cases.');
  return tasks;
}

function verifyFiles(root, dir, a, arm) {
  const local = name => {
    const path = join(root, dir, name);
    assert.ok(lstatSync(path).isFile() && realpathSync(path).startsWith(realpathSync(root) + sep), 'Invalid evidence path.');
    return readFileSync(path);
  };
  assert.deepEqual(JSON.parse(local('attempt.json')), a, 'Attempt differs from summary.');
  for (const [name, expected] of Object.entries(a.evidence)) {
    assert.ok(/^(?:(?:input|generation|proposal|reserved|checking|check)\.json|(?:timing|stream)\.jsonl|response\.txt)$/.test(name) ||
      Object.values(products).includes(name), 'Unexpected evidence path.');
    const bytes = local(name);
    assert.equal(sha(bytes), expected, 'Retained file has changed.');
    const asset = Object.keys(products).find(k => products[k] === name);
    if (asset) assert.equal(bytes.length, a.check[asset].bytes);
    if (name === 'check.json') assert.deepEqual(JSON.parse(bytes), a.check, 'Saved checker outcome differs.');
  }
  if (a.promptSha256) {
    const input = JSON.parse(local('input.json'));
    assert.equal(input.system, arm.system);
    assert.equal(sha(input.prompt), a.promptSha256, 'Prompt digest mismatch.');
    assert.equal(input.grammar ? sha(input.grammar) : null, a.grammarSha256);
    if (typeof arm.grammar === 'string') assert.equal(input.grammar, arm.grammar);
  }
}

function validateAttempt(a, row, reference) {
  assert.equal(a.seed, row.seed);
  count(a.elapsedMs);
  assert.equal(typeof a.check.passed, 'boolean');
  assert.equal(typeof a.text, 'string');
  assert.equal(sha(a.text), a.evidence['response.txt']);
  digest(a.evidence['generation.json']);
  digest(a.evidence['proposal.json']);
  Object.values(a.evidence).forEach(digest);
  if (reference) {
    assert.deepEqual([a.stop, a.calls, a.input, a.output], ['reference', 0, 0, 0]);
  } else if (a.incompleteMeter) {
    assert.ok(!a.check.passed && ['interrupted', 'error'].includes(a.stop));
    for (const val of [a.calls, a.input, a.output]) if (val !== null) count(val);
  } else {
    for (const val of [a.calls, a.input, a.output]) count(val);
    if (a.stop === 'error') assert.ok(a.calls <= 1 && a.check.failure?.stage === 'generation');
    else assert.equal(a.calls, ['input_limit', 'setup'].includes(a.stop) ? 0 : 1);
    if (a.stop === 'setup') assert.equal(a.check.failure?.stage, 'setup');
    else {
      digest(a.promptSha256);
      digest(a.evidence['input.json']);
      if (a.grammarSha256 !== null) digest(a.grammarSha256);
      if (!['error', 'abort'].includes(a.stop)) count(a.promptTokens);
      if (a.promptTokens > limits.inputTokensPerAttempt) assert.equal(a.stop, 'input_limit');
    }
    if (a.stop !== 'error' && (['abort', 'input_limit'].includes(a.stop) || a.input > limits.inputTokensPerAttempt ||
        a.output > limits.outputTokensPerAttempt)) {
      assert.equal(a.check.failure?.stage, 'budget', 'Missing budget failure.');
      assert.equal(a.check.passed, false);
    }
  }
  if (!reference && a.stop !== 'setup' && (!a.incompleteMeter || a.runtime)) {
    const { usedInputTokens: input, usedOutputTokens: output } = a.runtime;
    count(input);
    count(output);
    assert.deepEqual([a.input, a.output], [input + Number(output > 0), output], 'Runtime counters disagree.');
  }
  if (!a.check.passed) return;
  assert.ok(!['error', 'abort', 'setup', 'input_limit', 'interrupted'].includes(a.stop));
  const { source, glb, mp4, compiled, evaluated, asset, motion, errors } = a.check;
  assert.ok(compiled && evaluated && asset && motion && !errors.length && !a.check.failure);
  assert.ok(reference || a.calls === 1);
  assert.ok(source.bytes <= limits.sourceBytes && glb.errors === 0 && glb.triangles > 0 && glb.triangles <= limits.triangles);
  digest(a.evidence['check.json']);
  assert.deepEqual([mp4.frames, mp4.rate, mp4.width, mp4.height, mp4.samples, mp4.comparedSamples],
    [48, '24', 320, 180, 96000, 96000]);
  for (const [type, path] of Object.entries(products)) {
    assert.ok(a.check[type].bytes > 0);
    digest(a.check[type].sha256);
    assert.equal(a.check[type].sha256, a.evidence[path], 'Delivered file digest mismatch.');
  }
}

const counters = () => ({
  scheduled: 0, unattempted: 0, pending: 0, blocked: 0, interrupted: 0,
  attempted: 0, finished: 0, firstPass: 0, repairs: 0, repaired: 0, passed: 0,
  attempts: 0, calls: 0, input: 0, output: 0, incompleteMeters: 0,
});
function tally(group, item) {
  group.scheduled++;
  if (!item) { group.unattempted++; return; }
  if (item.status === 'blocked') { group.blocked++; return; }
  const a = item.attempts;
  if (a.length) group.attempted++;
  if (!['passed', 'failed'].includes(item.status)) group.pending++;
  else group.finished++;
  if (a[0]?.check.passed) group.firstPass++;
  if (a.length === 2) group.repairs++;
  if (a[1]?.check.passed) group.repaired++;
  if (item.status === 'passed') group.passed++;
  for (const answer of a) {
    group.attempts++;
    if (answer.check.failure?.stage === 'interrupted') group.interrupted++;
    if (answer.incompleteMeter) group.incompleteMeters++;
    for (const k of ['calls', 'input', 'output']) group[k] += answer[k] ?? 0;
  }
}

export function summarizeStudy(report, { root } = {}) {
  const tasks = validate(report);
  if (root) {
    const manifest = read(join(root, 'manifest.json'));
    for (const [field, value] of Object.entries(manifest)) {
      if (field === 'model' && value) {
        for (const [name, expected] of Object.entries(value)) assert.deepEqual(report.model[name], expected);
      } else assert.deepEqual(report[field], value, 'Study manifest mismatch for ' + field);
    }
    for (const field of ['schema', 'suite', 'reference', 'schedule', 'protocol', 'versions', 'limits', 'files', 'model']) {
      assert.ok(Object.hasOwn(manifest, field), 'Incomplete study manifest.');
    }
  }
  const groups = new Map(), accepted = new Map(), prompts = new Map();
  const files = [], totals = counters();
  const pairs = { identical: 0, different: 0, unavailable: 0 };
  const { reference, suite, model, complete, revision, protocol } = report;
  for (const [i, row] of report.schedule.entries()) {
    const { task, track, seed, mode } = row, { parent, variant } = tasks.get(task);
    const item = report.cases[i];
    if (item) {
      for (const [name, value] of Object.entries({ ...row, variant, parent })) assert.equal(item[name], value, 'Case differs from schedule.');
      const attempts = item.attempts;
      const base = parent && accepted.get(key({ ...row, task: parent }));
      assert.equal(item.status === 'blocked', Boolean(parent && !base), 'Incorrect blocked status.');
      assert.ok(attempts.length <= (reference ? 1 : limits.attempts));
      if (item.status === 'blocked') assert.equal(attempts.length, 0);
      else if (complete || ['passed', 'failed'].includes(item.status)) {
        assert.ok(attempts.length);
        assert.equal(item.status, attempts.at(-1).check.passed ? 'passed' : 'failed');
        if (!reference && item.status === 'failed' && attempts.length < limits.attempts) {
          assert.ok(['budget', 'setup', 'generation', 'interrupted'].includes(attempts[0].check.failure?.stage));
        }
      } else assert.ok(i === report.cases.length - 1 && (item.status === undefined || item.status === 'paused') &&
        attempts.length < (reference ? 1 : limits.attempts) && !attempts.some(a => a.check.passed));
      for (const [index, answer] of attempts.entries()) {
        const dir = [task, mode, seed, index + 1].join('-');
        if (index) {
          const prior = attempts[index - 1].check;
          assert.ok(!prior.passed && !['budget', 'setup', 'generation', 'interrupted'].includes(prior.failure?.stage));
        }
        validateAttempt(answer, row, reference);
        if (suite !== 'pilot' && answer.check.passed) {
          assert.equal(answer.check.task, task);
          assert.equal(answer.check.track, track);
          assert.equal(answer.check.holdout.needsReview, track === 'open');
        }
        if (root) verifyFiles(root, dir, answer, protocol.arms.find(a => a.id === mode));
        if (answer.check.passed) {
          if (parent) {
            assert.equal(answer.check.holdout.parent.source, base);
            assert.equal(answer.check.holdout.preserved, true);
          }
          accepted.set(key(row), answer.check.source.sha256);
          files.push({ ...row, attempt: index + 1, path: dir + '/project/' });
        }
      }
    }
    if (!reference) {
      const pair = task + '/' + seed, digest = item?.attempts[0]?.promptSha256;
      if (prompts.has(pair)) {
        const first = prompts.get(pair);
        pairs[!first || !digest ? 'unavailable' : first === digest ? 'identical' : 'different']++;
      } else prompts.set(pair, digest);
    }
    const id = [mode, track, variant].join('/');
    if (!groups.has(id)) groups.set(id, { mode, track, variant, ...counters() });
    tally(groups.get(id), item);
    tally(totals, item);
  }
  return {
    suite, revision, protocol: protocol.id, reference, complete,
    model: model?.name ?? null, sha256: model?.sha256 ?? null,
    firstUserPromptPairs: reference ? null : pairs,
    groups: [...groups.values()], totals,
    artifacts: { verified: Boolean(root), count: files.length, files, layout: ['main.rg', 'build/model.glb', 'build/film.mp4'] },
  };
}

// Inputs remain separate, even when two models used the same slots.
export function summarizeStudies(reports, { roots = [] } = {}) {
  assert.ok(reports.length, 'Pass at least one results.json.');
  const outputs = reports.map((report, index) => summarizeStudy(report, { root: roots[index] }));
  const slots = reports.map(r => [...new Set(r.schedule.map(x => [x.task, x.track, x.seed].join('/')))].join(','));
  const runs = reports.filter(r => !r.reference);
  const same = select => runs.length < 2 ? null : runs.every(r => JSON.stringify(select(r)) === JSON.stringify(select(runs[0])));
  return {
    schema: 'riffglass.studySummary/1',
    sameTaskSeeds: reports.every((r, i) => r.suite === reports[0].suite && slots[i] === slots[0]),
    sameBudgets: true,
    sameTrialSchedule: same(r => r.schedule),
    sameSystemPrompts: same(r => r.protocol.arms.map(a => [a.id, a.system])),
    samePromptFunction: same(r => r.protocol.functionSha256),
    references: outputs.filter(r => r.reference), trials: outputs.filter(r => !r.reference),
    notes: [
      'First pass and cumulative passes are counts. Open passes measure technical delivery only.',
      'Totals describe workload across tracks. Compare pass counts within groups only.',
      'Blocked revisions count toward scheduled work, never as attempted edits. Pending turns have no final score.',
      'Token and call totals are lower bounds for partial runs or incomplete meters. Resume interrupted runs before final reporting.',
      'Repeated designs and seeds are paired observations.',
    ],
  };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const verify = args[0] === '--verify';
  const files = verify ? args.slice(1) : args;
  const result = summarizeStudies(files.map(read), { roots: verify ? files.map(dirname) : [] });
  console.log(JSON.stringify(result, null, 2));
}
