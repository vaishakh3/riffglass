// Delivers the Rover Rally trailer at 1080p, or the size --preset names, with the software renderer, or WebGL with --renderer webgl, and reports the most memory the command and
// every process it started held together, sampled ten times a second from /proc. With --check, more than the budget
// in memory-budget.json, in MiB by CPU thread count, fails the run; so does taking longer than the seconds
// delivery-time-budget.json gives the film, where it gives any. Linux only; needs FFmpeg.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, tmpdir, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { initializeProject } from '../src/templates.mjs';

const { values } = parseArgs({ options: { check: { type: 'boolean' }, output: { type: 'string' }, preset: { type: 'string' }, renderer: { type: 'string' } } });
const preset = values.preset ?? '1080p';
// 'software' or 'webgl'; WebGL needs Chrome, named by RIFFGLASS_CHROME, and its memory includes the browser's.
const renderer = values.renderer ?? 'software';
const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
// The renderer draws on every CPU thread it may use and holds frames for each, so the budget is by thread count. A
// count with no budget of its own is held to that of the nearest count above it, or the largest.
const threads = availableParallelism();
function budgeted(file) {
  const byThreads = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))[`trailer ${preset} ${renderer}`] ?? {};
  const counts = Object.keys(byThreads).map(Number).sort((a, b) => a - b);
  return byThreads[counts.find(count => count >= threads) ?? counts.at(-1)];
}
const budget = budgeted('memory-budget.json');
// Seconds from starting the command to its film being written, drawing and encoding together. A film with no entry
// is not held to a time.
const secondsBudget = budgeted('delivery-time-budget.json');

// Resident memory in bytes of a process and everything under it.
function held(root) {
  const parents = new Map(), resident = new Map();
  for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    try {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      parents.set(Number(pid), Number(/^PPid:\s+(\d+)/m.exec(status)[1]));
      resident.set(Number(pid), Number(/^VmRSS:\s+(\d+) kB/m.exec(status)?.[1] ?? 0) * 1024);
    } catch { /* The process ended between the listing and the read. */ }
  }
  let sum = 0;
  for (const pid of parents.keys()) {
    for (let at = pid; at; at = parents.get(at)) if (at === root) { sum += resident.get(pid); break; }
  }
  return sum;
}

const webgl = renderer === 'webgl' ? ['--renderer', 'webgl', ...(process.env.RIFFGLASS_CHROME ? ['--chrome', process.env.RIFFGLASS_CHROME] : [])] : [];
const root = mkdtempSync(join(tmpdir(), 'riffglass-memory-'));
try {
  initializeProject(root, 'rover-rally');
  execFileSync(process.execPath, [cli, '--project', root, 'capture', 'TimeTrial3D', '--input', 'drive.json'], { stdio: 'ignore' });
  const began = performance.now();
  const child = spawn(process.execPath, [cli, '--project', root, 'render', 'Trailer', '--preset', preset, ...webgl], { stdio: ['ignore', 'ignore', 'inherit'] });
  let peak = 0;
  const watch = setInterval(() => { peak = Math.max(peak, held(child.pid)); }, 100);
  const code = await new Promise(done => child.on('close', done));
  clearInterval(watch);
  if (code !== 0) throw new Error(`riffglass render ended with status ${code}.`);
  const film = readdirSync(join(root, 'build'), { recursive: true }).find(name => String(name).endsWith('.mp4'));
  const mib = Math.round(peak / 2 ** 20);
  const report = {
    what: `node benchmarks/delivery-memory.mjs: riffglass render Trailer --preset ${preset} on the Rover Rally template, ${renderer} renderer; peakMiB is the most resident memory the command and its child processes held together, sampled every 100 ms`,
    host: cpus()[0].model, threads, memoryGiB: Number((totalmem() / 2 ** 30).toFixed(1)), node: process.version,
    seconds: Number(((performance.now() - began) / 1000).toFixed(1)), budgetSeconds: secondsBudget ?? null, peakMiB: mib, budgetMiB: budget ?? null,
    filmBytes: statSync(join(root, 'build', String(film))).size,
  };
  const slow = secondsBudget !== undefined && report.seconds > secondsBudget;
  console.log(`${budget !== undefined && mib <= budget && !slow ? 'ok  ' : 'OVER'} trailer ${preset} ${renderer}: ${mib} MiB${budget === undefined ? ', no budget' : ` of ${budget} MiB`}, ${report.seconds} s${secondsBudget === undefined ? '' : ` of ${secondsBudget} s`} on ${report.threads} threads`);
  if (values.output) writeFileSync(values.output, JSON.stringify(report, null, 2) + '\n');
  if (values.check && (!(mib <= budget) || slow)) process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
