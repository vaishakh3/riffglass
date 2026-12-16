// Keep the timed loop from ../game-steps.mjs. Only run the frozen four-way study here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { getHeapStatistics } from 'node:v8';
import { prepare, live, program, sha as sha256 } from './plan.mjs';

const { values } = parseArgs({ options: { game: { type: 'string' }, study: { type: 'string' } } });
const game = values.game;
const scripts = { Tidelands: 'route.json', Rimepost: 'route.json', Aphelion: 'route.json', Pelagic: 'call.json',
  Carillon: 'melody.json', Tidemark: 'trial.json' };
assert.ok(Object.hasOwn(scripts, game), 'Use --game ' + Object.keys(scripts).join(' | '));
assert.ok(global.gc, 'Run with node --expose-gc');
const { paths, keys, warm, sequence, sources } = prepare(values);
const root = paths.A;
const round = x => Number(x.toFixed(4));
const cpu = () => process.threadCpuUsage();
const script = readFileSync(join(root, 'docs/examples', game.toLowerCase(), scripts[game]));
const { commands } = JSON.parse(script);

async function engine(directory) {
  const load = name => import(pathToFileURL(join(directory, 'src', name)).href);
  const { core, loadProject } = await load('project.mjs');
  const createGamePictureKey = (await load('authored-player.mjs')).createGamePictureKey;
  const { commandInput, recordAuthoredGame } = await load('game-recording.mjs');
  // All compilers read one project, including any imported recipes.
  const folder = join(root, 'docs/examples', game.toLowerCase());
  const { value, evaluator, sounds, language } = loadProject(folder).game(game);
  const inputs = commands.flatMap(command => Array(command.ticks).fill(commandInput(command)));
  return {
    core, createGamePictureKey, plan: () => program(language),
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

const engines = {}, results = {}, rows = {};
for (const key of keys) {
  engines[key] = await engine(paths[key]);
  rows[key] = [];
}
let index = 0, finalState;
for (const key of warm + sequence) {
  global.gc();
  await setImmediate();
  const datum = run(engines[key]);
  finalState ??= datum.finalState;
  assert.equal(datum.finalState, finalState, 'The final snapshot changed between trials');
  if (index++ >= warm.length) {
    datum.order = index - warm.length;
    rows[key].push(datum);
  }
}
for (const key of keys) {
  global.gc();
  await setImmediate();
  const { version, source, ticks, tickRate, verify, plan } = engines[key];
  results[key] = { version, source, ticks, tickRate, hashes: verify(), live: live(engines[key]), program: plan(), trials: rows[key] };
}
console.log(JSON.stringify({
  format: 'riffglass.game-step-study/2', sources,
  game, inputSha256: sha256(script), finalState, warm, sequence,
  host: { node: process.version, v8: process.versions.v8, flags: process.execArgv,
    cpu: cpus()[0]?.model, platform: process.platform, arch: process.arch,
    timer: 'threadCpuUsage' },
  results,
}, null, 2));
