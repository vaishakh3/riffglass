// Same scenes, sampler, materials and photon pass. Only the intersection
// function changes. A fresh process warms both paths before each ABBA block.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { core, loadProject } from '../src/project.mjs';
import { graphics } from '../src/artifacts.mjs';
import { pathBuffer, pathSampler } from '../src/path-tracer.mjs';
import { rayScene } from '../src/ray-scene.mjs';
import { initializeProject } from '../src/templates.mjs';
import { paired } from './paired-samples.mjs';

const { values } = parseArgs({ options: {
  blocks: { type: 'string', default: '6' }, out: { type: 'string', default: 'build/rays' },
  smoke: { type: 'boolean' }, block: { type: 'boolean' },
} });
const count = values.smoke ? 1 : Number(values.blocks);
assert.ok(Number.isInteger(count) && count > 0 && count <= 100);
const width = values.smoke ? 64 : 160, height = width * 9 / 16;
const settings = { samples: values.smoke ? 2 : 4, photons: values.smoke ? 4096 : 16384 };
const source = readFileSync(new URL('../docs/examples/solstice.rg', import.meta.url));
const hash = data => createHash('sha256').update(data).digest('hex');
const order = ['wasm', 'javascript', 'javascript', 'wasm'];
const times = [0, 2.75];

function measure(scenes, engine) {
  const cpu = process.cpuUsage(), start = performance.now();
  const buffers = scenes.map(scene => {
    const target = pathBuffer(scene, width * height);
    const tools = { ...graphics.rayTools(scene), accelerate: engine === 'wasm' };
    pathSampler(scene, width, height, tools, target)(0, width * height);
    return target;
  });
  const elapsed = performance.now() - start;
  const used = process.cpuUsage(cpu);
  const digest = createHash('sha256');
  for (const { rgb, coverage, guides } of buffers) {
    digest.update(rgb).update(coverage);
    for (const guide of Object.values(guides)) digest.update(guide);
  }
  return { engine, elapsed, cpu: (used.user + used.system) / 1000, sha256: digest.digest('hex') };
}

function oneBlock() {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-rays-'));
  try {
    initializeProject(dir, 'stage');
    writeFileSync(join(dir, 'main.rg'), source);
    const project = loadProject(dir);
    const edit = core.timeline(project.plan(project.target('Solstice')).value);
    const scenes = times.map(time => {
      const scene = edit.sample(core.decimal(time));
      return { ...scene, tracing: { ...scene.tracing, ...settings } };
    });
    assert.ok(rayScene(scenes[0].objects, graphics.faces).accelerated, 'WebAssembly unavailable');
    for (const name of ['javascript', 'wasm']) measure(scenes, name);
    return order.map(engine => measure(scenes, engine));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (values.block) {
  console.log(JSON.stringify(oneBlock()));
} else {
  const blocks = [];
  for (let i = 0; i < count; i++) {
    const bytes = execFileSync(process.execPath, [import.meta.filename, '--block', ...(values.smoke ? ['--smoke'] : [])]);
    const block = JSON.parse(bytes);
    assert.deepEqual(block.map(row => row.engine), order);
    blocks.push(block);
    assert.equal(new Set(blocks.flat().map(row => row.sha256)).size, 1, 'Raw light or guides changed');
    console.log('Block', i + 1, block.map(row => Math.round(row.cpu)));
  }
  function timing(key) {
    const { riffglass, three, ...stats } = paired(blocks, row => row[key]);
    return { wasm: riffglass, javascript: three, ...stats };
  }
  const summary = { cpu: timing('cpu'), elapsed: timing('elapsed') };
  const report = {
    host: { cpu: cpus()[0].model, platform: platform(), node: process.version },
    source: hash(source), width, height, times, ...settings, order, unit: 'ms per two pictures',
    includes: 'Allocation, warm geometry, per-pose index, photons, raw camera paths and denoiser guides',
    excludes: 'Compilation, denoising, developing pixels, hashing, encoding and file access',
    blocks, summary,
  };
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'rays.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(summary);
}
