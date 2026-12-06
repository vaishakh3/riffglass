// Times each stage of the work on every template: compiling, working out each target, building it, drawing film
// frames with the software renderer and stepping games. With --check, a stage slower than its budget in
// budgets.json fails the run. Needs no GPU, browser or FFmpeg.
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
const rounds = Number(values.rounds ?? 5);
const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const budgets = JSON.parse(readFileSync(new URL('budgets.json', import.meta.url), 'utf8'));
const median = samples => [...samples].sort((a, b) => a - b)[samples.length >> 1];
const timed = run => { const began = performance.now(); run(); return performance.now() - began; };
// Each round does the work from nothing: a stage is the median over the rounds of the time its work took.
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

const report = {
  what: 'node benchmarks/stages.mjs: median milliseconds over the rounds for each stage of each template, in one Node.js process, beside the budget it is held to',
  host: cpus()[0].model, threads: cpus().length, node: process.version, rounds,
  stages: Object.fromEntries(Object.entries(stages).map(([name, samples]) => [name, { ms: Number(median(samples).toFixed(3)), budgetMs: budgets[name] ?? null }])),
};
const over = Object.entries(report.stages).filter(([, { ms, budgetMs }]) => budgetMs === null || ms > budgetMs);
const unused = Object.keys(budgets).filter(name => !(name in report.stages));
for (const [name, { ms, budgetMs }] of Object.entries(report.stages)) {
  console.log(`${budgetMs !== null && ms <= budgetMs ? 'ok  ' : 'OVER'} ${name}: ${ms} ms${budgetMs === null ? ', no budget' : ` of ${budgetMs} ms`}`);
}
for (const name of unused) console.log(`A budget names a stage that was not measured: ${name}`);
if (values.output) writeFileSync(values.output, JSON.stringify(report, null, 2) + '\n');
if (values.check && (over.length || unused.length)) process.exit(1);
