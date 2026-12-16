import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { getHeapStatistics } from 'node:v8';
import { prove } from './proof.mjs';
import { program } from '../game-steps-3/plan.mjs';
import { flags, harness, input, names, readings, routes, schedule, sha as sha256, verify, warmups } from './plan.mjs';

const [root, slot, expected] = process.argv.slice(2);
const job = schedule()[Number(slot) - 1];
assert.ok(job && String(job.index) === slot && expected === harness());
assert.deepEqual(process.execArgv, flags);
assert.ok(!process.env.NODE_OPTIONS && global.gc && process.threadCpuUsage);
const affinity = readFileSync('/proc/self/status', 'utf8').match(/^Cpus_allowed_list:\s*(.+)$/m)?.[1];
assert.match(affinity, /^\d+$/, 'Pin each child to one Linux CPU');
const host = { node: process.version, v8: process.versions.v8, cpu: cpus()[0].model,
  platform: process.platform, arch: process.arch, affinity, flags: process.execArgv, timer: 'threadCpuUsage' };
const route = routes.find(item => item.id === job.id);
const common = resolve(root, names.A), directory = resolve(root, names[job.key]);
verify(common, 'A');
verify(resolve(root, names.D), 'D');

const load = file => import(pathToFileURL(join(directory, 'src', file + '.mjs')).href);
const { core, loadProject } = await load('project');
const { commandInput, validateCommands } = await load('game-recording');
const commands = input(common, route);
const plan = loadProject(join(common, route.project)).game(route.game);
const { value, evaluator, language } = plan;
assert.equal(value.tickRate, route.hz);
assert.equal(validateCommands(commands), route.ticks);
const inputs = commands.flatMap(command => Array(command.ticks).fill(commandInput(command)));
const start = () => core.makeAuthoredGame(value, evaluator);
const round = x => Number(x.toFixed(4));
const cpu = () => process.threadCpuUsage();

// Copied verbatim from game-steps-3/loop.mjs, whose CLI runs on import.
// A test checks the two function bodies for drift.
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

const trials = [];
for (let n = 0; n < warmups + readings; n++) {
  global.gc();
  await setImmediate();
  const current = run({ start, inputs });
  if (n) assert.equal(current.finalState, trials[0].finalState);
  trials.push(current);
}

const record = {
  format: 'riffglass.game-confirmation/1', harness: expected, job, pid: process.pid, host, route,
  source: sha256(readFileSync(join(directory, 'src/core.mjs'))),
  compiler: sha256(readFileSync(join(directory, 'src/compiler.mjs'))),
  version: value.version, full: program(language), player: program((plan.player ?? plan).language),
  warm: trials.slice(0, warmups), measured: trials.slice(warmups),
};
if (job.pass === 1) {
  global.gc();
  await setImmediate();
  record.proof = await prove(load, plan, commands, inputs);
}
process.stdout.write(JSON.stringify(record));
