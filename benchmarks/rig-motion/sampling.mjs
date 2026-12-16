import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  realpathSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, release } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from '../../src/jobs.mjs';
import { loadProject } from '../../src/project.mjs';
import { initializeProject } from '../../src/templates.mjs';
import { inspectGlb } from './metadata.mjs';
import { checksums, json, probe, root, sha256, study, versions } from './plan.mjs';
import { readMesh } from './riffglass.mjs';
import { channels, clock, coverage } from './sampling-keys.mjs';
import { compare, openPose } from './sampling-score.mjs';

const bench = 'benchmarks/rig-motion';
const prior = { revision: '0f21ed6cb3413ef3cae266a305509f1af120ff3a',
  report: '23590dd48b8588842aed5f57dc144f98400f8524aff659688087623efdd84b87',
  freeze: '69f6c43ac7cbf8ae71c70a044928af0d5d61859e69fcad73f04a2423bffd54f0' };
const routes = {
  bake25: { fps: 25, forceSampling: true, optimize: true },
  actions: { fps: 25, forceSampling: false, optimize: false },
  bake50: { fps: 50, forceSampling: true, optimize: true },
  bake100: { fps: 100, forceSampling: true, optimize: true },
};
const write = (path, text) => writeFileSync(path, text, { flag: 'wx' });
function hashes(directory, paths) {
  function list(path) {
    const info = lstatSync(join(directory, path));
    if (info.isDirectory()) return readdirSync(join(directory, path)).flatMap(name => list(join(path, name)));
    assert.ok(info.isFile(), 'Expected regular file ' + path);
    return [path];
  }
  return Object.fromEntries(paths.flatMap(list).sort().map(path => [path, sha256(readFileSync(join(directory, path)))]));
}

export function freezeSampling(revision) {
  assert.match(revision, /^[0-9a-f]{40}$/, 'Use the full follow-up commit');
  const files = ['plan.mjs', 'metadata.mjs', 'riffglass.mjs', 'SAMPLING.md', 'sampling.mjs',
    'sampling-score.mjs', 'sampling-keys.mjs', 'sampling-export.py', 'sampling-probe.rg', 'sampling.test.mjs'];
  const inputs = hashes(root, ['src', 'templates/asset', 'package.json', 'package-lock.json',
    ...files.map(name => join(bench, name))]);
  return json({ format: 'riffglass.rig-sampling/1', revision, prior, versions, inputs, study, routes });
}

function readPrior(dir) {
  const report = readFileSync(join(dir, 'report.json'));
  assert.equal(sha256(report), prior.report, 'Original report digest mismatch');
  assert.equal(sha256(readFileSync(join(dir, 'freeze.json'))), prior.freeze, 'Original freeze digest mismatch');
  const archive = JSON.parse(report);
  assert.equal(archive.revision, prior.revision);
  assert.equal(archive.summary.status, 'fail');
  return study.map(target => {
    const asset = archive.assets.find(a => a.name === target.name);
    const get = file => {
      const bytes = readFileSync(join(dir, target.name, file.path));
      assert.equal(sha256(bytes), file.sha256, 'Original GLB digest mismatch for ' + target.name + '/' + file.path);
      return bytes;
    };
    return { target, native: get(asset.native), bake25: get(asset.returned) };
  });
}

export function makeProbe(directory) {
  initializeProject(directory, 'asset');
  copyFileSync(join(root, bench, 'sampling-probe.rg'), join(directory, 'main.rg'));
  const project = loadProject(directory);
  return readFileSync(join(directory, build(project, project.target('Probe')).output));
}

function blender(input, folder, settings) {
  const output = join(folder, 'export'), request = join(folder, 'request.json');
  mkdirSync(output);
  write(request, json({ input, output, settings }));
  const wrapper = process.env.RIFFGLASS_BLENDER;
  const args = [join(root, bench, 'sampling-export.py'), '--', request];
  const log = openSync(join(folder, 'blender.log'), 'wx');
  try {
    const child = spawnSync(wrapper ?? 'blender', wrapper ? args :
      ['--factory-startup', '--background', '--threads', '1', '--python-exit-code', '1', '--python', ...args],
    { stdio: ['ignore', log, log], env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' } });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, 'Blender stopped with ' + (child.signal ?? child.status) + ', see blender.log');
  } finally {
    closeSync(log);
  }
  const info = JSON.parse(readFileSync(join(output, 'blender.json')));
  assert.equal(info.version, versions.blender, 'Blender version mismatch');
  assert.equal(info.fps, settings.fps);
  assert.equal(info.fpsBase, 1);
  assert.equal(info.options.export_force_sampling, settings.forceSampling);
  assert.equal(info.options.export_optimize_animation_size, settings.optimize);
  const bytes = readFileSync(join(output, 'returned.glb'));
  assert.equal(bytes.length, info.bytes);
  return { bytes, info };
}

async function inspect(target, path, bytes, native) {
  const inspection = await inspectGlb(bytes, target, native?.inspection);
  assert.equal(inspection.validator, versions.validator, 'Validator version mismatch');
  const inventory = {}, problems = {};
  for (const clip of target.clips) {
    try { inventory[clip.name] = channels(bytes, clip); }
    catch (error) { problems[clip.name] = error.message; }
  }
  return { path, sha256: sha256(bytes), bytes: bytes.length, inspection, inventory, problems };
}

async function measure(dir, { target, native, bake25 }) {
  const folder = join(dir, target.name);
  mkdirSync(folder);
  const input = join(folder, 'native.glb');
  write(input, native);
  const files = { native: await inspect(target, 'native.glb', native) };
  const readings = [], timesMs = {};
  for (const [route, settings] of Object.entries(routes)) {
    const here = join(folder, route);
    mkdirSync(here);
    try {
      const archived = route === 'bake25' && bake25;
      if (archived) write(join(here, 'returned.glb'), bake25);
      const { bytes, info } = archived ? { bytes: bake25 } : blender(input, here, settings);
      const path = join(route, archived ? 'returned.glb' : 'export/returned.glb');
      files[route] = { ...await inspect(target, path, bytes, files.native), archived: !!archived, blender: info };
    } catch (error) {
      files[route] = { missing: error.message };
    }
  }
  for (const clip of target.clips) {
    const inventories = Object.values(files).flatMap(file => file.inventory?.[clip.name] ?? []);
    timesMs[clip.name] = clock(clip, inventories);
  }

  function open(label) {
    const file = files[label];
    if (file.missing) return;
    try {
      const bytes = readFileSync(join(folder, file.path));
      assert.equal(sha256(bytes), file.sha256, 'GLB changed after inspection');
      return readMesh(join(folder, label + '-reader'), bytes);
    } catch (error) {
      file.readError = error.message;
    }
  }
  const source = open('native');
  for (const [route, { fps }] of Object.entries(routes)) {
    const returned = open(route);
    for (const clip of target.clips) {
      const name = clip.name, row = { route, clip: name, errors: [], missing: [] };
      readings.push(row);
      for (const label of ['native', route]) {
        const file = files[label];
        if (file.missing) row.missing.push(label + ' — ' + file.missing);
        else {
          const check = file.inspection;
          const errors = [...check.fileErrors, ...check.clips.find(c => c.name === name).errors,
            file.problems[name], file.readError].filter(Boolean);
          row.errors.push(...errors.map(message => label + ' — ' + message));
        }
      }
      try {
        const a = files.native.inventory[name], b = files[route].inventory?.[name];
        if (a && b) row.keys = coverage(clip, a, b, fps);
        if (source && returned) {
          row.score = compare(clip, timesMs[name], openPose(source, target, clip), openPose(returned, target, clip));
          row.errors.push(...row.score.errors);
        }
      } catch (error) {
        row.errors.push(error.message);
      }
      if (!row.keys || !row.score) row.missing.push('No complete clock and geometry comparison');
      row.status = row.missing.length ? 'incomplete' : row.errors.length ? 'fail' : 'pass';
      console.error(target.name, name, route, row.status, row.score?.all.maxMm ?? '—');
    }
  }
  return { name: target.name, timesMs, files, readings };
}

export function summarize(assets, targets) {
  const clips = new Map(targets.flatMap(t => t.clips.map(c => [t.name + '/' + c.name, c])));
  const expected = [...clips.keys()];
  const results = {};
  for (const route of Object.keys(routes)) {
    const rows = assets.flatMap(a => a.readings.filter(r => r.route === route)
      .map(r => ({ ...r, id: a.name + '/' + r.clip })));
    const incomplete = rows.length !== expected.length ||
      expected.some(id => rows.filter(r => r.id === id).length !== 1) ||
      rows.some(r => {
        const clip = clips.get(r.id), all = r.score?.all;
        return !clip || !r.keys || !['pass', 'fail'].includes(r.status) ||
          !Number.isInteger(all?.times) || all.times < clip.period / 5 + 2 ||
          all.corners !== all.times * clip.triangles * 3;
      });
    const passed = rows.filter(r => r.status === 'pass').length;
    results[route] = { status: incomplete ? 'incomplete' : passed === expected.length ? 'pass' : 'fail',
      passed, expected: expected.length,
      times: rows.reduce((n, r) => n + (r.score?.all.times ?? 0), 0),
      corners: rows.reduce((n, r) => n + (r.score?.all.corners ?? 0), 0),
      failed: rows.filter(r => r.status !== 'pass').map(r => r.id) };
  }
  return results;
}

async function main() {
  const { values, positionals } = parseArgs({ options: { freeze: { type: 'boolean' }, smoke: { type: 'boolean' },
    revision: { type: 'string' }, sha256: { type: 'string' }, previous: { type: 'string' } }, allowPositionals: true });
  if (values.freeze) {
    assert.ok(!values.smoke && !values.sha256 && !values.previous && !positionals.length);
    process.stdout.write(freezeSampling(values.revision));
    return;
  }
  assert.equal(positionals.length, 1, 'Specify a fresh output directory');
  const output = resolve(positionals[0]);
  const smoke = !!values.smoke;
  const freeze = smoke ? null : freezeSampling(values.revision);
  let inputs;
  if (smoke) assert.ok(!values.previous && !values.sha256 && !values.revision, 'Smoke takes only a new directory');
  else {
    assert.equal(sha256(freeze), values.sha256, 'Follow-up freeze digest mismatch');
    const previous = realpathSync(values.previous);
    const parent = realpathSync(dirname(output));
    assert.ok(parent !== previous && !parent.startsWith(previous + sep), 'Keep results outside the prior study');
    inputs = readPrior(previous);
  }
  const host = { platform: process.platform, arch: process.arch, node: process.versions.node,
    release: release(), cpu: cpus()[0]?.model, availableParallelism: availableParallelism() };
  for (const key of ['platform', 'arch', 'node']) assert.equal(host[key], versions[key]);
  mkdirSync(output);
  if (freeze) write(join(output, 'freeze.json'), freeze);
  const run = { mode: smoke ? 'smoke' : 'study', started: new Date().toISOString(), host,
    revision: values.revision, freezeSha256: values.sha256, prior: smoke ? undefined : prior,
    wrapper: !!process.env.RIFFGLASS_BLENDER, routes };
  write(join(output, 'run.json'), json(run));
  if (smoke) inputs = [{ target: probe, native: makeProbe(join(output, 'source')) }];
  const assets = [];
  for (const input of inputs) {
    try { assets.push(await measure(output, input)); }
    catch (error) { assets.push({ name: input.target.name, missing: error.message, readings: [] }); }
  }
  const summary = summarize(assets, smoke ? [probe] : study);
  write(join(output, 'report.json'), json({ ...run, finished: new Date().toISOString(), summary, assets }));
  write(join(output, 'SHA256SUMS'), checksums(hashes(output, readdirSync(output))));
  process.stdout.write(json(summary));
  if (Object.values(summary).some(r => r.status === 'incomplete')) process.exitCode = 2;
  else if (smoke) {
    if (summary.bake25.status !== 'fail' || ['actions', 'bake50', 'bake100'].some(key => summary[key].status !== 'pass') ||
        !(assets[0].readings.find(r => r.route === 'bake25').score.selectedMaxMm[500] > 1)) process.exitCode = 1;
  } else if (Object.values(summary).some(r => r.status === 'fail')) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 2; });
}
