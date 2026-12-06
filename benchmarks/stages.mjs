// Times each stage of the work on every template: compiling, working out each target, building it, drawing film
// frames with the software renderer and stepping games. With --check, a stage slower than its budget in
// budgets.json fails the run. Needs no GPU, browser or FFmpeg.
//
// A budget is not in milliseconds, which would hold only on one machine. It is in units of a fixed piece of plain
// JavaScript work timed in the same process (`yardstick` below), so a machine twice as fast has twice as fast a unit.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openProject } from '../src/api.mjs';
import { loadProject } from '../src/project.mjs';
import { templateNames, initializeProject } from '../src/templates.mjs';
import { trace } from '../src/trace.mjs';

const { values } = parseArgs({ options: { check: { type: 'boolean' }, output: { type: 'string' }, rounds: { type: 'string' } } });
const rounds = Number(values.rounds ?? 15);
const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const budgets = JSON.parse(readFileSync(new URL('budgets.json', import.meta.url), 'utf8'));
// Objects made, keyed, looked up and sorted: the kind of work the compiler and evaluator do. Changing this changes
// every budget.
function yardstick() {
  let seed = 1;
  const items = Array.from({ length: 40_000 }, (_, index) => ({ index, key: `k${(seed = seed * 48271 % 2147483647) % 9973}`, value: seed / 2147483647 }));
  const groups = new Map();
  for (const item of items) groups.set(item.key, [...(groups.get(item.key) ?? []), item]);
  let sum = 0;
  for (const group of groups.values()) sum += group.sort((a, b) => a.value - b.value).reduce((total, { value, index }) => total + Math.sqrt(value) * index, 0);
  return sum;
}
const timed = run => { const began = performance.now(); run(); return performance.now() - began; };
// Each round does the work from nothing. A stage's time is the fastest round, the figure other work on the machine
// disturbs least.
const stages = {};
const note = (name, milliseconds) => (stages[name] ??= []).push(milliseconds);

for (const template of templateNames) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-stages-'));
  try {
    initializeProject(root, template);
    // A template's films cut a recorded run of its game, which is captured once and is not part of any stage.
    const played = { game: ['Switchyard', 'solve.json'], stage: ['DockingBay', 'solve.json'], 'rover-rally': ['TimeTrial3D', 'drive.json'] }[template];
    if (played) execFileSync(process.execPath, [cli, '--project', root, 'capture', played[0], '--input', played[1]], { stdio: 'ignore' });
    for (let round = 0; round < rounds; round++) {
      note('yardstick', timed(yardstick));
      rmSync(join(root, 'build'), { recursive: true, force: true });
      note(`${template}: compile`, timed(() => loadProject(root)));
      const project = openProject(root);
      const sum = { model: 0, game: 0, film: 0, frames: 0, build: 0 };
      for (const { name, kind } of project.targets()) {
        if (kind === 'model') sum.model += timed(() => project.mesh(name));
        if (kind === 'film') {
          const film = project.film(name);
          // Three frames spread over the film, at a quarter of 720p.
          for (const part of [0.1, 0.5, 0.9]) sum.frames += timed(() => film.framePng(Math.floor(film.frames * part), 320, 180)) / 3;
          continue;
        }
        sum.build += timed(() => project.build(name));
      }
      if (project.targets().some(({ kind }) => kind === 'model')) note(`${template}: models worked out`, sum.model);
      if (project.targets().some(({ kind }) => kind === 'film')) note(`${template}: one film frame at 320x180, software`, sum.frames);
      if (project.targets().some(({ kind }) => kind !== 'film')) note(`${template}: models and games built`, sum.build);
    }
    if (played) for (let round = 0; round < rounds; round++) note(`${template}: one game tick`, trace(loadProject(root), ...played).timing.median);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const fastest = Object.fromEntries(Object.entries(stages).map(([name, samples]) => [name, Math.min(...samples)]));
const { yardstick: unitMs, ...times } = fastest;
const report = {
  what: 'node benchmarks/stages.mjs: the fastest round of each stage of each template, in one Node.js process, in milliseconds and in units of the yardstick timed beside it, with the budget in units it is held to',
  host: cpus()[0].model, threads: cpus().length, node: process.version, rounds, unitMs: Number(unitMs.toFixed(3)),
  stages: Object.fromEntries(Object.entries(times).map(([name, ms]) => [name, { ms: Number(ms.toFixed(3)), units: Number((ms / unitMs).toFixed(4)), budgetUnits: budgets[name] ?? null }])),
};
const over = Object.entries(report.stages).filter(([, { units, budgetUnits }]) => budgetUnits === null || units > budgetUnits);
const unused = Object.keys(budgets).filter(name => !(name in report.stages));
console.log(`One unit is ${report.unitMs} ms here.`);
for (const [name, { ms, units, budgetUnits }] of Object.entries(report.stages)) {
  console.log(`${budgetUnits !== null && units <= budgetUnits ? 'ok  ' : 'OVER'} ${name}: ${units} units${budgetUnits === null ? ', no budget' : ` of ${budgetUnits}`} (${ms} ms)`);
}
for (const name of unused) console.log(`A budget names a stage that was not measured: ${name}`);
if (values.output) writeFileSync(values.output, JSON.stringify(report, null, 2) + '\n');
if (values.check && (over.length || unused.length)) process.exit(1);
