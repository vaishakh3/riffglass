// Publish measured counters and decisions, never arbitrary model text,
// native diagnostics, local paths, process IDs or the private journals.
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hash, revised, tools, validate } from './asset.mjs';
import { bytes, catalog, here, manifest } from './records.mjs';
import { collect, summarize } from './summary.mjs';

export const revision = '8f8c091d8bc818d05ec4b931ac7f264da477cc5e';
// hash(JSON.stringify(snapshot(revision).files)) from the pinned tree.
const filesDigest = 'c7f1511deaafda9008cf11160c137111923f44c5c7a5542f76607dab79c09bc9';
const requestsDigest = '2c490ae08d30031ccba315110bc557046e590ebed966f985d090ecdda7023791';
const modelSettings = { quantization: 'Q4_K_M', engine: 'node-llama-cpp', binding: '3.22.4', threads: 2,
  gpuLayers: 0, freshContext: true, parallelRequests: 1, billedCost: null, cachedTokens: null };
const models = new Map([
  ['cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046', 'Qwen2.5-Coder-1.5B-Instruct'],
  ['509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c', 'Qwen2.5-Coder-7B-Instruct'],
]);
const sha = /^[a-f0-9]{64}$/;
const take = (obj, keys) => obj && Object.fromEntries(keys.split(' ').filter(k => Object.hasOwn(obj, k)).map(k => [k, obj[k]]));

function pinned(freeze, book) {
  assert.equal(freeze.revision, revision);
  assert.equal(hash(JSON.stringify(freeze.files)), filesDigest);
  assert.equal(book.sha256, requestsDigest);
  for (const name of ['asset.mjs', 'protocol.mjs', 'records.mjs', 'summary.mjs']) {
    assert.equal(hash(bytes(join(here, name))), freeze.files[name], 'Scoring source changed.');
  }
}

// The importer is only for an explicitly trusted checkout with npm ci.
// Never take an executable path from any result, artifact or model answer.
export async function auditor(root, freeze) {
  const base = join(resolve(root), 'benchmarks/authoring/literal');
  pinned(freeze, catalog());
  assert.equal(freeze.node, process.version);
  for (const [name, digest] of Object.entries(freeze.files)) {
    assert.equal(hash(bytes(join(base, name))), digest, 'Frozen file changed: ' + name);
  }
  assert.equal(hash(bytes(join(base, 'requests.json'))), requestsDigest);
  return (await import(pathToFileURL(join(base, 'verify.mjs')))).verify;
}

function receipt(trial) {
  const row = take(trial, 'tool edit name exported verified passed');
  row.ms = take(trial.ms, 'build glb preview encode decode total');
  if (trial.failure) row.failure = take(trial.failure, 'stage');
  if (trial.source) row.source = take(trial.source, 'bytes sha256');
  for (const key of ['rest', 'turn']) {
    if (!trial[key]) continue;
    row[key] = take(trial[key], 'bytes sha256 triangles errors warnings warningCodes geometry surface');
    if (trial[key].motion) row[key].motion = take(trial[key].motion, 'samples sha256 maxMatrixError maxVertexErrorMetres');
  }
  if (trial.framing) row.framing = take(trial.framing, 'minMargin minCoverage rgb');
  if (trial.mp4) row.mp4 = take(trial.mp4, 'bytes sha256 decoded frames rate seconds width height samples minSSIM meanSSIM');
  if (trial.readback) {
    row.readback = {};
    for (const field of ['model', 'turn']) row.readback[field] = take(trial.readback[field],
      'triangles parts maxBoundsErrorMetres maxVertexErrorMetres worstFrame frames passed');
  }
  return row;
}

function session(s) {
  return { ...take(s, 'from to started preflightMs startupMs firstTurnMs wallMs'),
    machine: take(s.machine, 'platform arch cpu available'), runtime: take(s.runtime, 'buildType runtime loadMs') };
}

function turn({ index, answer, decision, evidence }) {
  const meters = take(answer, 'stop calls input output wrapper promptTokens responseTokens contextMs firstTextMs ' +
    'inferenceMs inferenceCpuMs maxRssKiB wallMs incomplete');
  if (answer.runtime) meters.runtime = take(answer.runtime, 'usedInputTokens usedOutputTokens');
  return { index, answer: meters, decision: take(decision, 'status value reason'),
    evidence: take(evidence, 'input started stream generation') };
}

function readReport(root) {
  const raw = bytes(join(root, 'results.json'));
  return { digest: hash(raw), report: JSON.parse(raw) };
}

export async function publish(options) {
  assert.equal(options.revision, revision);
  assert.equal(options.results.length, 2, 'Supply both model directories in delivery order.');
  const paths = [options.parents, ...options.results, options.edits];
  const reports = paths.map(readReport);
  const [{ report: parent }, , , { report: edits }] = reports;
  const verify = await auditor(options.engine, parent.freeze);
  await verify(options);
  assert.deepEqual(paths.map(path => readReport(path).digest), reports.map(r => r.digest), 'Evidence changed during audit.');
  const { model, ...identity } = reports[1].report.identity;
  const data = compact(identity, reports);
  // The public projection must regenerate the entire registered scorecard,
  // including missing requests and counters from unsuccessful generations.
  assert.deepEqual(replay(data), edits.summary);
  return data;
}

export function compact(identity, reports) {
  const [{ report: parent }, , , { digest, report: edits }] = reports;
  const batch = ({ trials, elapsedMs, readbackMs }) => ({ trials: trials.map(receipt), elapsedMs, readbackMs });
  return {
    schema: 'riffglass.literal.public/1', identity,
    versions: take(parent.versions, 'blender ffmpeg ffprobe three validator playwright'),
    viewer: take(parent.viewer, 'name samples chromium'),
    parents: batch(parent), edits: { digest, ...batch(edits) },
    models: reports.slice(1, 3).map(({ report, digest }) => ({
      model: take(report.identity.model, 'name quantization sha256 engine binding threads gpuLayers freshContext ' +
        'parallelRequests billedCost cachedTokens'),
      digest, complete: report.complete, sessions: report.sessions.map(session), turns: report.turns.map(turn),
    })),
  };
}

function verifyCounters(run) {
  assert.ok(run.turns.length <= 32 && (!run.complete || run.turns.length === 32));
  assert.ok(run.sessions.length);
  let next = 0;
  for (const s of run.sessions) {
    assert.equal(s.from, next);
    assert.ok(s.to >= next && Number.isSafeInteger(s.wallMs) && s.wallMs >= 0);
    next = s.to;
  }
  assert.equal(next, run.turns.length);
  for (const [i, { index, answer, decision, evidence }] of run.turns.entries()) {
    assert.equal(index, i);
    for (const key of ['input', 'started', 'generation']) assert.match(evidence[key], sha);
    if (evidence.stream) assert.match(evidence.stream, sha);
    if (answer.runtime) {
      const { usedInputTokens, usedOutputTokens } = answer.runtime;
      assert.equal(answer.input, usedInputTokens + Number(usedOutputTokens > 0));
      assert.equal(answer.output, usedOutputTokens);
    }
    if (!answer.incomplete) {
      for (const key of ['calls', 'input', 'output', 'wallMs']) {
        assert.ok(Number.isSafeInteger(answer[key]) && answer[key] >= 0);
      }
      assert.ok(answer.calls <= 1 && (answer.runtime || answer.stop === 'input_limit'));
    }
    assert.ok(['patch', 'abstained', 'invalid', 'budget', 'interrupted', 'error'].includes(decision.status));
    if (decision.status === 'patch' || decision.status === 'abstained') {
      assert.ok(!answer.incomplete && answer.calls === 1 && ['eogToken', 'stopGenerationTrigger'].includes(answer.stop));
      if (decision.status === 'patch') validate(decision.value);
      else assert.deepEqual(decision.value, ['?', null]);
    } else assert.equal(decision.value, undefined);
  }
}

function verifyBatch(batch, jobs) {
  assert.equal(batch.trials.length, jobs.length);
  for (const [i, trial] of batch.trials.entries()) {
    const { name, tool, edit } = trial;
    assert.deepEqual({ name, tool, edit }, jobs[i]);
    if (!edit) assert.ok(trial.passed);
    if (!trial.passed) assert.ok(trial.failure?.stage);
    if (!trial.verified) {
      assert.equal(trial.passed, false);
      continue;
    }
    assert.ok(trial.exported);
    const { source } = revised(tool, edit);
    assert.deepEqual(trial.source, { bytes: Buffer.byteLength(source), sha256: hash(source) });
    for (const file of [trial.rest, trial.turn, trial.mp4]) {
      assert.match(file.sha256, sha);
      assert.ok(file.bytes > 0);
    }
    for (const file of [trial.rest, trial.turn]) assert.deepEqual([file.errors, file.triangles], [0, 324]);
    const { frames, width, height, rate, seconds, samples, minSSIM, meanSSIM } = trial.mp4;
    assert.deepEqual([frames, width, height, rate, seconds, trial.turn.motion.samples], [48, 320, 180, 24, 2, 48]);
    assert.ok(samples >= 96000 && samples <= 97024 && minSSIM >= 0.94 && meanSSIM >= 0.97);
    assert.equal(trial.passed, Boolean(trial.readback.model.passed && trial.readback.turn.passed));
  }
}

// Public replay checks the retained receipts and arithmetic. Only publish()
// has the underlying artifacts and journals for the full frozen audit.
export function replay(data) {
  const book = catalog();
  pinned(data.identity.freeze, book);
  return score(data, book);
}

export function score(data, book) {
  assert.equal(data.schema, 'riffglass.literal.public/1');
  const { identity, parents, edits } = data;
  assert.match(identity.parentDigest, sha);
  assert.match(edits.digest, sha);
  assert.equal(data.models.length, 2);
  assert.equal(new Set(data.models.map(r => r.model.sha256)).size, 2);
  const reports = data.models.map(run => {
    const { sha256 } = run.model;
    assert.ok(models.has(sha256));
    assert.deepEqual(run.model, { ...modelSettings, name: models.get(sha256), sha256 });
    assert.match(run.digest, sha);
    verifyCounters(run);
    const full = manifest(run.model, identity.parentDigest, identity.freeze, book);
    assert.deepEqual({ ...identity, model: run.model }, full);
    return { ...run, identity: full };
  });
  verifyBatch(parents, tools.map(tool => ({ name: tool, tool, edit: null })));
  verifyBatch(edits, collect(book.requests, reports));
  return reports.map(report => summarize(report, book.requests, edits.trials));
}
