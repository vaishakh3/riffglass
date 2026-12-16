import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { fileMetadata } from '../../src/file-metadata.mjs';
import { incomplete, launchBlender, openBlender } from './blender.mjs';
import { checksums, freeze, json, probe, readers, sha256, study, totals, versions } from './plan.mjs';
import { buildSource, openRiffglass, readMesh } from './riffglass.mjs';
import { createScorer } from './scores.mjs';

const write = (path, value) => writeFileSync(path, json(value), { flag: 'wx' });
const missing = ['ENOENT', 'EACCES', 'ERR_MODULE_NOT_FOUND', 'ENOSPC', 'ETIMEDOUT'];
function problem(error) {
  return { message: error.message ?? String(error), incomplete: !!error.incomplete || missing.includes(error.code) };
}

function record(row, issue) {
  (issue.incomplete ? row.missing : row.errors).push(issue.message);
}

async function inspect(bytes, expected, path, native) {
  const file = { path, bytes: bytes.length, sha256: sha256(bytes) };
  try {
    const { inspectGlb } = await import('./metadata.mjs');
    file.inspection = await inspectGlb(bytes, expected, native?.inspection);
  } catch (error) {
    file.problem = problem(error);
  }
  return file;
}

function checkFile(row, file, clip) {
  if (file.problem) return record(row, file.problem);
  const { validator, fileErrors, clips } = file.inspection;
  if (validator !== versions.validator) row.missing.push('Expected validator ' + versions.validator + ', got ' + validator);
  const result = clips.find(c => c.name === clip.name);
  for (const error of [...fileErrors, ...result.errors]) row.errors.push(file.path + ' — ' + error);
}

// Validate what each application actually saw as well as the file itself.
// Keep scoring even when the metadata alone fails a reading.
function checkReader(row, metadata, expected, clip, label) {
  const error = text => row.errors.push(label + ' — ' + text);
  const joints = Array.isArray(metadata.joints) ? metadata.joints :
    Object.entries(metadata.joints ?? {}).map(([name, parent]) => ({ name, parent }));
  if (joints.length !== expected.joints || expected.rig.some(joint =>
    !joints.some(j => j.name === joint.name && j.parent === joint.parent))) error('Joint names or parents differ');
  if (metadata.triangles !== expected.triangles) error('Wrong triangle count');
  if (metadata.clips) {
    const selected = metadata.clips.filter(c => c.name === clip.name);
    if (selected.length !== 1 || !(Math.abs(selected[0].durationMs - clip.period) <= 0.01)) {
      error('Missing or duplicate clip, or wrong duration');
    }
    if (metadata.clips.some(c => !expected.clips.some(e => e.name === c.name))) error('Unexpected clip');
  }
  if (expected.shapes.includes('open')) {
    const amount = metadata.morphWeights?.open;
    if (!Number.isFinite(amount) || Math.abs(amount - 0.8) > 0.001) error('Expected open = 0.8 ± 0.001 at 500 ms');
    if (label === 'blender' && !metadata.morphAction) error('Missing morph action');
  }
}

function compare(row, expected, clip, source, reader) {
  row.metadata = reader.metadata;
  const reference = openRiffglass(source, clip);
  row.reference = reference.metadata;
  const scorer = createScorer({ referenceBind: reference.bind, bind: reader.bind, times: clip.times, clip });
  // Include the bind first, as in the Blender file. These hashes expose
  // any change in the source when it is evaluated for a different reader.
  const sourceHash = createHash('sha256').update(reference.bind);
  const readerHash = createHash('sha256').update(reader.bind);
  for (const t of clip.times) {
    const a = reference.pose(t), b = reader.pose(t);
    scorer.sample(t, a, b);
    sourceHash.update(a);
    readerHash.update(b);
    row.times++;
    row.corners += clip.triangles * 3;
  }
  row.referenceSha256 = sourceHash.digest('hex');
  row.readerSha256 = readerHash.digest('hex');
  row.score = scorer.finish();
  row.errors.push(...row.score.errors);
  checkReader(row, reference.metadata, expected, clip, 'source');
  checkReader(row, reader.metadata, expected, clip, row.reader);
}

async function measureCase(directory, expected) {
  mkdirSync(directory);
  const asset = { name: expected.name, readings: [] };
  let source;
  try {
    source = buildSource(join(directory, 'source'), expected);
    asset.build = source.artifact;
    asset.native = await inspect(source.bytes, expected, 'source/' + source.artifact.output);
    write(join(directory, 'native.json'), asset.native);
  } catch (error) {
    asset.sourceProblem = problem(error);
  }
  const returnedPath = 'blender/returned.glb';
  // One reader at a time bounds the distance arrays at one clip. The two
  // Hero clips share one standard export, import and return file.
  for (const name of readers) {
    let mesh, setup = asset.sourceProblem;
    if (!setup) {
      try {
        if (name === 'blender') {
          asset.blender = launchBlender(directory, source.input, expected.clips);
        } else if (name === 'meshFile') {
          mesh = readMesh(join(directory, name), source.bytes);
        } else if (name === 'blenderMeshFile') {
          if (asset.blenderProblem) setup = asset.blenderProblem;
          else {
            const { returned } = asset.blender;
            if (!returned.pass) throw Error(returned.errors.join(' ') || 'Blender export failed');
            const bytes = readFileSync(join(directory, returnedPath));
            asset.returned = await inspect(bytes, expected, returnedPath, asset.native);
            write(join(directory, 'returned.json'), asset.returned);
            mesh = readMesh(join(directory, name), bytes);
          }
        }
      } catch (error) {
        setup = problem(error);
        if (name === 'blender') asset.blenderProblem = setup;
      }
    }
    for (const clip of expected.clips) {
      const row = { target: expected.name, clip: clip.name, reader: name, errors: [], missing: [], times: 0, corners: 0 };
      const binary = join(directory, 'blender', clip.name + '.bin');
      let reader;
      try {
        if (asset.native) checkFile(row, asset.native, clip);
        if (name === 'blenderMeshFile' && asset.returned) checkFile(row, asset.returned, clip);
        if (setup) record(row, setup);
        else {
          if ((name === 'blender' || name === 'blenderMeshFile') && asset.blender.version !== versions.blender) {
            row.missing.push('Expected Blender ' + versions.blender + ', got ' + asset.blender.version);
          }
          if (name === 'three') {
            const { openThree } = await import('./three.mjs');
            reader = await openThree(source.bytes, clip);
            if (reader.metadata.version !== versions.three) row.missing.push('Unexpected Three.js ' + reader.metadata.version);
          } else if (name === 'blender') {
            const report = asset.blender.clips[clip.name];
            if (!report) throw incomplete('Missing Blender clip report');
            if (!report.pass) row.errors.push(...(report.errors.length ? report.errors : ['Blender evaluation failed']));
            if (report.samples !== clip.times.length) {
              if (!report.pass) throw Error('Blender stopped after ' + (report.samples ?? 0) + ' samples');
              throw incomplete('Missing Blender samples');
            }
            reader = openBlender(binary, clip, { ...report });
          } else {
            reader = openRiffglass(mesh, clip);
          }
          compare(row, expected, clip, source.mesh, reader);
        }
      } catch (error) {
        record(row, problem(error));
      } finally {
        reader?.close?.();
      }
      row.status = row.missing.length ? 'incomplete' : row.errors.length ? 'fail' : 'pass';
      row.pass = row.status === 'pass';
      asset.readings.push(row);
      write(join(directory, name + '-' + clip.name + '.json'), row);
      // A completed stream now has a permanent digest. Never erase partial
      // output or anything from an earlier attempt.
      if (name === 'blender' && row.metadata?.stream && row.score) unlinkSync(binary);
      console.error([row.target, name, clip.name, row.status, row.times, row.score?.all.maxMm ?? '-'].join(' '));
    }
  }
  return asset;
}

export function summarize(assets, expected) {
  const rows = assets.flatMap(asset => asset.readings);
  const count = status => rows.filter(row => row.status === status).length;
  const byReader = {};
  for (const reader of readers) {
    const own = rows.filter(row => row.reader === reader);
    byReader[reader] = { passing: own.filter(row => row.pass).length,
      times: own.reduce((sum, row) => sum + row.times, 0), corners: own.reduce((sum, row) => sum + row.corners, 0) };
  }
  const unique = new Set(rows.map(row => [row.target, row.clip, row.reader].join('/')));
  const pass = count('pass') === expected.readings && rows.length === expected.readings && unique.size === rows.length &&
    Object.values(byReader).every(r => r.times === expected.timesPerReader && r.corners === expected.cornersPerReader);
  const complete = !count('incomplete') && rows.length === expected.readings && unique.size === rows.length;
  const status = pass ? 'pass' : complete && count('fail') ? 'fail' : 'incomplete';
  return { status, pass, passing: count('pass'), failed: count('fail'), incomplete: count('incomplete'), expected, byReader };
}

function seal(directory) {
  const entries = {};
  for (const name of readdirSync(directory, { recursive: true })) {
    const path = join(directory, name);
    if (lstatSync(path).isFile()) entries[name] = fileMetadata(path).sha256;
  }
  writeFileSync(join(directory, 'SHA256SUMS'), checksums(entries), { flag: 'wx' });
  return entries['report.json'];
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    freeze: { type: 'boolean' }, smoke: { type: 'boolean' }, revision: { type: 'string' }, sha256: { type: 'string' },
  } });
  const { smoke, revision } = values;
  if (values.freeze) {
    assert.ok(!smoke && !values.sha256 && !positionals.length, 'Use --freeze --revision FULL_SHA');
    process.stdout.write(freeze(revision));
    return;
  }
  assert.ok(positionals.length === 1 && (!smoke || !revision && !values.sha256),
    'Use --smoke NEW_DIRECTORY or --revision FULL_SHA --sha256 FREEZE_SHA256 NEW_DIRECTORY');
  const targets = smoke ? [probe] : study;
  const manifest = smoke ? undefined : freeze(revision);
  const host = { platform: process.platform, arch: process.arch, node: process.versions.node, release: release(),
    cpu: cpus()[0]?.model, availableParallelism: availableParallelism(), memoryBytes: totalmem() };
  if (!smoke) {
    assert.equal(sha256(manifest), values.sha256, 'Runner or inputs differ from the frozen manifest');
    for (const key of ['platform', 'arch', 'node']) assert.equal(host[key], versions[key], 'Unexpected ' + key);
  }
  const directory = resolve(positionals[0]);
  mkdirSync(directory);
  if (manifest) writeFileSync(join(directory, 'freeze.json'), manifest, { flag: 'wx' });
  const run = { mode: smoke ? 'smoke' : 'study', revision, freezeSha256: values.sha256, host, requiredVersions: versions,
    started: new Date().toISOString(), settings: { blender: process.env.RIFFGLASS_BLENDER ? 'wrapper' : 'blender',
      fps: 25, fpsBase: 1, metresPerUnit: 1, firstFrame: 0, exportExtras: true, stepMs: 20, loop: false, editable: false } };
  write(join(directory, 'run.json'), run);
  const assets = [];
  for (const target of targets) assets.push(await measureCase(join(directory, target.name), target));
  const summary = summarize(assets, totals(targets));
  write(join(directory, 'report.json'), { ...run, finished: new Date().toISOString(), summary, assets });
  const reportSha256 = seal(directory);
  console.log(json({ ...summary, reportSha256 }).trim());
  process.exitCode = summary.pass ? 0 : summary.status === 'incomplete' ? 2 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
