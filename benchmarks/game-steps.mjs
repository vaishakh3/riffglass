// Compare the measured checkout with a trusted archive of another revision.
// No renderer, file capture or browser is involved in a trial.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { getHeapStatistics } from 'node:v8';

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, game: { type: 'string', default: 'Tidelands' },
  warmup: { type: 'string', default: '3' }, pairs: { type: 'string', default: '4' },
  reverse: { type: 'boolean' }, study: { type: 'string' },
} });
const game = values.game;
const scripts = { Tidelands: 'route.json', Rimepost: 'route.json', Aphelion: 'route.json', Pelagic: 'call.json',
  Carillon: 'melody.json', Tidemark: 'trial.json' };
assert.ok(Object.hasOwn(scripts, game), 'Use --game ' + Object.keys(scripts).join(' | '));
const warmup = Number(values.warmup), count = Number(values.pairs);
assert.ok(Number.isInteger(warmup) && warmup >= 1 && warmup <= 20, 'Use --warmup 1–20');
assert.ok(Number.isInteger(count) && count >= 2 && count <= 40 && count % 2 === 0, 'Use --pairs 2, 4, …, 40');
assert.ok(global.gc, 'Run with node --expose-gc');
const study = values.study === undefined ? null : (await import('./game-steps-2/plan.mjs')).prepare(values);
const root = study?.paths.A ?? resolve(import.meta.dirname, '..');
const sha256 = input => createHash('sha256').update(input).digest('hex');
const round = x => Number(x.toFixed(4));
const mean = list => round(list.reduce((sum, x) => sum + x, 0) / list.length);
const percentile = (list, q) => round(list.slice().sort((a, b) => a - b)[Math.ceil(list.length * q) - 1]);
const cpu = process.threadCpuUsage ? () => process.threadCpuUsage() : () => process.cpuUsage();
const script = readFileSync(join(root, 'docs/examples', game.toLowerCase(), scripts[game]));
const { commands } = JSON.parse(script);

async function engine(directory) {
  const load = name => import(pathToFileURL(join(directory, 'src', name)).href);
  const { core, loadProject } = await load('project.mjs');
  const createGamePictureKey = study && (await load('authored-player.mjs')).createGamePictureKey;
  const { commandInput, recordAuthoredGame } = await load('game-recording.mjs');
  // All compilers read one project, including any imported recipes.
  const folder = join(root, 'docs/examples', game.toLowerCase());
  const { value, evaluator, sounds } = loadProject(folder).game(game);
  const inputs = commands.flatMap(command => Array(command.ticks).fill(commandInput(command)));
  return {
    core, createGamePictureKey,
    version: value.version, source: sha256(readFileSync(join(directory, 'src/core.mjs'))),
    ticks: inputs.length, tickRate: value.tickRate, inputs,
    start: () => core.makeAuthoredGame(value, evaluator),
    verify() {
      const { take, replay } = recordAuthoredGame(value, evaluator, commands, sounds);
      // The toolchain hash includes core.mjs. Check all other fields, including
      // the complete list of trajectory checkpoints, without editing a replay.
      const identity = ({ version, ...body }) => sha256(JSON.stringify(body));
      return { checkpointHash: replay.checkpointHash, final: replay.checkpoints.at(-1)[1],
        take: identity(take), replay: identity(replay) };
    },
  };
}

function run({ start, inputs }) {
  const world = start();
  const wall = new Float64Array(inputs.length);
  let index = 0, grew = 0, dips = 0, last;
  const begin = cpu(), started = performance.now();
  for (const input of inputs) {
    const heap = getHeapStatistics().used_heap_size;
    const at = performance.now();
    last = world.step(input);
    wall[index++] = performance.now() - at;
    const growth = getHeapStatistics().used_heap_size - heap;
    if (growth < 0) dips++;
    else grew += growth;
  }
  const elapsed = performance.now() - started, end = cpu();
  assert.equal(last.tick, inputs.length);
  const finalState = sha256(JSON.stringify([last.state, last.hud, last.events, last.cues, last.music, last.result],
    (_, value) => typeof value === 'bigint' ? value.toString() : value));
  return {
    samples: Array.from(wall), finalState, cpuMs: round((end.user - begin.user + end.system - begin.system) / 1000),
    elapsedMs: round(elapsed), positiveHeapBytesPerTick: round(grew / inputs.length), heapDrops: dips,
  };
}

function summarize(runs) {
  const samples = runs.flatMap(row => row.samples);
  return {
    meanCpuMsPerRun: mean(runs.map(row => row.cpuMs)), meanElapsedMsPerRun: mean(runs.map(row => row.elapsedMs)),
    meanPositiveHeapBytesPerTick: mean(runs.map(row => row.positiveHeapBytesPerTick)),
    wallMsPerTick: { p50: percentile(samples, 0.5), p95: percentile(samples, 0.95), p99: percentile(samples, 0.99) },
    trials: runs.map(({ samples, finalState, ...trial }) => trial),
  };
}

const paths = study?.paths ?? (values.baseline ? { A: resolve(values.baseline), B: root } : { B: root });
const keys = Object.keys(paths);
if (values.reverse) keys.reverse();
const engines = {}, results = {}, rows = {};
for (const key of keys) {
  engines[key] = await engine(paths[key]);
  rows[key] = [];
}
const startOrder = keys.join('');
const sequence = study?.sequence ?? (startOrder + keys.slice().reverse().join('')).repeat(count / 2);
const warm = study?.warm ?? startOrder.repeat(warmup);
let index = 0, finalState;
for (const key of warm + sequence) {
  global.gc();
  await setImmediate();
  const datum = run(engines[key]);
  finalState ??= datum.finalState;
  assert.equal(datum.finalState, finalState, 'The final snapshot changed between trials');
  if (index++ >= warm.length) {
    if (study) datum.order = index - warm.length;
    rows[key].push(datum);
  }
}
for (const key of keys) {
  global.gc();
  await setImmediate();
  const { version, source, ticks, tickRate, verify } = engines[key];
  const trials = study ? { live: study.live(engines[key]), trials: rows[key] } : summarize(rows[key]);
  results[key] = { version, source, ticks, tickRate, hashes: verify(), ...trials };
}
if (results.A && !study) assert.deepEqual(results.A.hashes, results.B.hashes, 'The take or replay changed beyond its build version');
console.log(JSON.stringify({
  ...(study ? { format: 'riffglass.game-step-study/1', sources: study.sources } : { format: 'riffglass.game-step-benchmark/1' }),
  game, inputSha256: sha256(script), finalState, warm, sequence,
  host: { node: process.version, v8: process.versions.v8, flags: process.execArgv,
    cpu: cpus()[0]?.model, platform: process.platform, arch: process.arch,
    timer: process.threadCpuUsage ? 'threadCpuUsage' : 'cpuUsage' },
  results,
}, null, 2));
