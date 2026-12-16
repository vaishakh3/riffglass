// Reduce a complete compare-portraits.mjs default run to public comparisons.
// The output excludes paths, process IDs, timestamps and individual event rows.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

function digest(x) {
  assert.equal(typeof x, 'string');
  assert.match(x, /^[a-f0-9]{64}$/);
  return x;
}
function n(value) {
  assert.ok(Number.isFinite(value) && value >= 0);
  return value;
}
const add = (items, key) => items.reduce((sum, item) => sum + n(item[key]), 0);
const rounded = value => +value.toFixed(3);

export function summarize(raw) {
  const lines = raw.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  const next = (type, job) => {
    const event = lines.shift();
    assert.equal(event?.type, type);
    for (const [key, value] of Object.entries(job ?? {})) assert.deepEqual(event[key], value, key);
    return event;
  };
  const actors = ['mira', 'ines'], frames = [19, 52, 104], arms = ['baseline', 'patch'];
  const spec = { backend: 'software', actors, blocks: 2, heapMiB: 1680, width: 432, height: 768,
    spatial: 2, temporal: 1, warmup: 0 };
  const plan = next('plan', spec);
  assert.match(plan.node, /^v\d+\.\d+\.\d+$/);
  const sources = {};
  for (const arm of arms) {
    const { src, graphics, panels } = plan.engines[arm];
    sources[arm] = { src: digest(src), graphics: digest(graphics), panels: digest(panels) };
  }
  assert.notEqual(sources.baseline.src, sources.patch.src);
  const projects = {}, audio = {}, images = {};
  for (const actor of actors) {
    projects[actor] = digest(plan.scenes[actor].digest);
    assert.deepEqual(plan.scenes[actor].frames, frames);
  }
  const results = [];
  for (const block of [1, 2]) {
    const order = list => block === 1 ? list : list.toReversed();
    for (const actor of order(actors)) {
      const rows = {};
      for (const arm of order(arms)) {
        const job = { actor, arm, block };
        next('start', { ...job, frames, width: spec.width, height: spec.height });
        const setup = next('setup', job);
        const mix = digest(setup.wavSha256);
        if (block === 1 && arm === 'baseline') audio[actor] = mix;
        assert.equal(mix, audio[actor]);
        const measured = [];
        let drawCpuMs = 0;
        for (const index of [0, ...frames]) {
          const reference = block === 1 && arm === 'baseline';
          const frame = next('frame', { ...job, index, warmup: index === 0, reference });
          const id = actor + '/' + index;
          const hashes = [digest(frame.sha256), digest(frame.pngSha256)];
          if (reference) images[id] = hashes;
          assert.deepEqual(hashes, images[id], id + ' contents');
          if (index) {
            measured.push(frame.render);
            drawCpuMs += n(frame.stages.draw.cpuMs);
          }
        }
        const run = next('process', { ...job, measuredFrames: frames.length, setup: setup.setup });
        const cpuMs = add(measured, 'cpuMs'), wallMs = add(measured, 'wallMs');
        assert.deepEqual(run.renderSum, { cpuMs, wallMs });
        rows[arm] = { cpuMs, wallMs, drawCpuMs, setupCpuMs: n(run.setup.cpuMs),
          totalCpuMs: n(run.all.cpuMs), peakMiB: n(run.all.peakMiB) };
      }
      const pair = next('pair', { block, actor, order: order(arms) });
      for (const arm of arms) {
        for (const key of ['cpuMs', 'wallMs']) assert.equal(pair[arm][key], rows[arm][key]);
        const row = rows[arm];
        row.launchToExitMs = n(pair[arm].launchToExitMs);
        for (const key of Object.keys(row)) row[key] = rounded(row[key]);
      }
      results.push({ block, actor, first: order(arms)[0], ...rows });
    }
  }
  const totals = { children: 8, measured: 24, warmups: 8, exact: true };
  next('complete', totals);
  assert.equal(lines.length, 0);
  return { format: 'presenter-raster/1', journalSha256: createHash('sha256').update(raw).digest('hex'),
    node: plan.node, driver: digest(plan.driver), movie: digest(plan.movie),
    ...spec, frames, ...totals, sources, projects, audio, images, results };
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw Error('Pass one complete full-size comparison journal.');
  console.log(JSON.stringify(summarize(readFileSync(process.argv[2])), null, 2));
}
