// Run one process per arm. Pass the same trusted local presenter project and frame list.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { openProject } from '../../src/api.mjs';

if (!global.gc || process.argv.length < 4) throw Error('Usage: node --expose-gc benchmarks/presenter/frame-cost.mjs PROJECT FRAME...');
const started = performance.now();
const film = openProject(resolve(process.argv[2])).film('Mira');
const mem = () => Object.fromEntries(Object.entries(process.memoryUsage()).map(([k, v]) => [k, Math.round(v / 1048576)]));
const rss = () => Math.round(process.resourceUsage().maxRSS / 1024);
console.log(JSON.stringify({ stage: 'load', time: Date.now(), wall: Math.round(performance.now() - started), rss: rss(), mem: mem() }));
for (const i of process.argv.slice(3).map(Number)) {
  if (!Number.isInteger(i) || i < 0 || i >= film.frames) throw RangeError('Frame outside the take');
  global.gc();
  const start = performance.now(), cpu = process.cpuUsage();
  const image = film.framePng(i, 432, 768, { spatial: 2 });
  const now = performance.now(), elapsed = process.cpuUsage(cpu);
  console.log(JSON.stringify({
    frame: i, time: Date.now(), wall: Math.round(now - start), cpu: Math.round((elapsed.user + elapsed.system) / 1000),
    bytes: image.length, sha: createHash('sha256').update(image).digest('hex'), rss: rss(), mem: mem(),
  }));
  if (rss() > 1740) throw Error('RSS guard');
}
