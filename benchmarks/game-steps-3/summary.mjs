import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { design, flags, games, harness, names, revision, sha, sources } from './plan.mjs';

const hash = value => assert.match(value, /^[0-9a-f]{64}$/);
const positive = x => assert.ok(Number.isFinite(x) && x > 0);
const columns = (row, keys) => assert.deepEqual(Object.keys(row).sort(), keys.split(' ').sort());
const geometric = list => Math.exp(list.reduce((sum, x) => sum + Math.log(x), 0) / list.length);
const round = n => +n.toFixed(5);

function measure(trial, ticks, finalState, order) {
  columns(trial, 'order cpuMs elapsedMs positiveHeapBytesPerTick heapDrops finalState samples');
  assert.equal(trial.order, order, 'Missing or reordered trial');
  assert.equal(trial.finalState, finalState);
  const { cpuMs, positiveHeapBytesPerTick, elapsedMs, samples, heapDrops } = trial;
  for (const value of [cpuMs, positiveHeapBytesPerTick, elapsedMs]) positive(value);
  assert.ok(Number.isInteger(heapDrops) && heapDrops >= 0 && heapDrops <= ticks);
  assert.ok(Array.isArray(samples) && samples.length === ticks, 'Missing wall ticks');
  for (const value of samples) positive(value);
  assert.ok(samples.reduce((sum, x) => sum + x, 0) <= elapsedMs + 0.0001, 'Elapsed time excludes ticks');
  return { cpuMs, positiveHeapBytesPerTick, elapsedMs,
    p95Ms: samples.toSorted((a, b) => a - b)[Math.ceil(ticks * 0.95) - 1] };
}

function compare(rows, key, baseline = 'A') {
  const summary = {};
  for (const field of Object.keys(rows.A[0])) {
    const data = rows[key].map(row => row[field]);
    const ratios = data.map((x, i) => x / rows[baseline][i][field]);
    const ratio = geometric(ratios), lower = ratios.filter(x => x < 1).length, higher = ratios.filter(x => x > 1).length;
    summary[field] = key === 'A' ? round(geometric(data)) :
      { value: round(geometric(data)), ratio: round(ratio), lower, higher,
        trend: ratio < 0.95 && lower >= 6 ? 'lower' : ratio > 1.05 && higher >= 6 ? 'higher' : 'mixed' };
  }
  return summary;
}

function check(run, game) {
  columns(run, 'format game inputSha256 finalState warm sequence host results sources harness');
  assert.equal(run.format, 'riffglass.game-step-study/2');
  assert.equal(run.game, game);
  const [ticks, tickRate, digest] = games[game], { sequence, warm } = design(game);
  assert.equal(run.inputSha256, digest);
  assert.equal(run.harness, harness());
  assert.equal(run.sequence, sequence);
  assert.equal(run.warm, warm);
  assert.deepEqual(run.sources, sources);
  columns(run.host, 'node v8 flags cpu platform arch timer');
  assert.deepEqual(run.host.flags, flags);
  assert.equal(run.host.timer, 'threadCpuUsage');
  for (const value of Object.values(run.host)) if (value !== run.host.flags) assert.ok(typeof value === 'string' && value);
  hash(run.finalState);
  columns(run.results, 'A B C D');
  const rows = {}, plans = {}, versions = new Set(), { hashes, live } = run.results.A;
  columns(hashes, 'take replay checkpointHash final');
  assert.match(hashes.checkpointHash, /^trajectory\/[123]$/);
  for (const value of [hashes.take, hashes.replay, hashes.final, live.digest]) hash(value);
  columns(live, 'digest frames objects');
  assert.equal(live.frames, ticks + 1);
  assert.ok(Number.isSafeInteger(live.objects) && live.objects >= live.frames && live.objects <= live.frames * 256);
  for (const key of Object.keys(names)) {
    const result = run.results[key];
    columns(result, 'source version ticks tickRate live hashes program trials');
    const { digest, bytes, compact, interaction } = result.program;
    columns(result.program, 'digest bytes compact interaction');
    hash(digest);
    assert.ok(Number.isSafeInteger(bytes) && bytes > 0);
    for (const value of [compact, interaction]) assert.ok(Number.isSafeInteger(value) && value >= 0);
    plans[key] = result.program;
    assert.equal(digest, plans.A.digest, 'Executable declarations changed beyond hints');
    if (key === 'A' || key === 'B') assert.equal(compact, 0);
    else if (key === 'C') assert.ok(compact > 0);
    else assert.equal(compact, plans.C.compact);
    if (key !== 'D') assert.equal(interaction, 0);
    assert.equal(bytes, plans.A.bytes + Buffer.byteLength(',"dispatch":1') * (compact + interaction));
    assert.equal(result.source, sources[key].core);
    hash(result.version);
    versions.add(result.version);
    assert.equal(result.ticks, ticks);
    assert.equal(result.tickRate, tickRate);
    assert.deepEqual(result.hashes, hashes, 'Take or replay mismatch for ' + key);
    assert.deepEqual(result.live, live, 'Pose or detail mismatch for ' + key);
    assert.ok(Array.isArray(result.trials) && result.trials.length === 8, 'Missing trial for ' + key);
    const order = [...sequence].flatMap((label, i) => label === key ? [i + 1] : []);
    rows[key] = result.trials.map((trial, i) => measure(trial, ticks, run.finalState, order[i]));
  }
  assert.equal(versions.size, 4, 'Expected four different game versions');
  const results = {};
  for (const [key, name] of Object.entries(names)) results[name] = compare(rows, key);
  return { ticks, tickRate, sequence, live, plans, ...results,
    classifiedVsDispatch: compare(rows, 'C', 'B'), interactionVsClassified: compare(rows, 'D', 'C') };
}

export function summarize(directory) {
  const files = Object.keys(games).map(game => game + '.json.gz');
  assert.deepEqual(readdirSync(directory).filter(f => f !== 'summary.json').sort(), files.sort(),
    'Expected six complete results with no errors');
  const report = { format: 'riffglass.game-step-summary/2', revision, harness: harness(), sources, games: {} };
  for (const game of Object.keys(games)) {
    const buffer = readFileSync(join(directory, game + '.json.gz'));
    const raw = JSON.parse(gunzipSync(buffer, { maxOutputLength: 4 * 1024 * 1024 }));
    columns(raw, 'sha256 run');
    assert.equal(raw.sha256, sha(JSON.stringify(raw.run)), 'Damaged data for ' + game);
    report.host ??= raw.run.host;
    assert.deepEqual(raw.run.host, report.host, 'Host changed');
    report.games[game] = { sha256: sha(buffer), ...check(raw.run, game) };
  }
  report.screen = {};
  for (const variant of ['dispatch', 'classified', 'interaction']) {
    const lowerCPU = [], higherCPU = [], higherP95 = [];
    for (const [game, row] of Object.entries(report.games)) {
      if (row[variant].cpuMs.trend === 'lower') lowerCPU.push(game);
      if (row[variant].cpuMs.trend === 'higher') higherCPU.push(game);
      if (row[variant].p95Ms.trend === 'higher') higherP95.push(game);
    }
    const passes = lowerCPU.length >= 2 && !higherCPU.length && !higherP95.length;
    report.screen[variant] = { lowerCPU, higherCPU, higherP95, passes };
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  assert.equal(process.argv.length, 3, 'Use summary.mjs DIRECTORY');
  console.log(JSON.stringify(summarize(process.argv[2]), null, 2));
}
