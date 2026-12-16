// Measure the software renderer separately from the paired MCP replay.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { cpus, release } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { prepareRender, renderPrepared } from '../../src/jobs.mjs';
import { pngPixels } from '../../src/png-input.mjs';
import { atomic, core, engineDigest, hash, json, loadProject, maximumTake, readProjectFile, version } from '../../src/project.mjs';
import { verifyFilm } from '../../src/verify-film.mjs';
import { edits, path, replacement, shots, target } from './script.mjs';

const example = '../../docs/examples/tidelands/';
const takePath = 'takes/evening.take';
const local = file => readFileSync(new URL(file, import.meta.url));
const framePath = (sequence, i) => sequence + '/frame-' + String(i).padStart(6, '0') + '.png';
const settings = { size: '320x180', spatial: 1, temporal: 1, pngOnly: true };
const scripts = ['README.md', 'run.mjs', 'script.mjs', 'evidence.mjs', example + 'create-cut.mjs', example + 'second-bell.rg'];
const inputs = ['riffglass.json', 'riffglass.lock.json', 'route.json', 'main.rg', 'ferry.rg',
  'headland.rg', 'inlet.rg', 'score.rg', 'signals.rg', 'wharf.rg'];

// Trust the supplied paired report for the MCP observations. Bind the
// inputs and every intermediate edit to both scripts and the local example.
export function readReplay(root) {
  const bytes = readProjectFile(root, 'report.json', 4 * 1024 * 1024);
  const report = JSON.parse(bytes);
  assert.deepEqual(report.scripts, Object.fromEntries(scripts.map(key => [key, hash(local(key))])));
  assert.deepEqual(report.edits, edits);
  assert.deepEqual(report.runs.map(r => r.mode), ['english', 'file']);
  const [english, file] = report.runs;
  assert.deepEqual(english.states, file.states);
  assert.equal(english.states.length, 4);
  assert.equal(new Set(english.states.map(s => s.fingerprint)).size, 4);
  const base = {};
  for (const name of inputs) {
    let expected = local(example + name);
    if (name === path) expected = Buffer.concat([expected, Buffer.from('\n'), local(example + 'second-bell.rg')]);
    base[name] = readProjectFile(root, 'base/' + name, 256000);
    assert.ok(expected.equals(base[name]), name + ' differs from the example');
  }
  assert.deepEqual(report.inputs, Object.fromEntries(inputs.map(name => [name, hash(base[name])])));
  const constants = report.unchanged;
  const take = readProjectFile(root, 'base/' + takePath, maximumTake);
  assert.equal(hash(take), constants.take);
  assert.equal(constants.samplePairs, 192000);
  for (const key of ['game', 'eveningService', 'soundtrack']) assert.match(constants[key], /^[0-9a-f]{64}$/);
  assert.deepEqual(constants.cues.map(c => [c.frame, c.samplePair]),
    [[12, 24000], [36, 72000], [60, 120000], [84, 168000]]);
  let source = base[path].toString();
  const states = english.states.map((state, i) => {
    const edit = edits[i - 1];
    if (edit) source = replacement(source, edit).text;
    const first = edit && 24 * shots.indexOf(edit.shot);
    const range = edit ? [first, first + 24] : null;
    assert.equal(state.revision, hash(source));
    assert.match(state.fingerprint, /^[a-f0-9]{64}$/);
    assert.equal(state.constantsSha256, hash(JSON.stringify(constants)));
    assert.deepEqual(state.changed, edit ? [edit.shot] : []);
    assert.deepEqual(state.cameraAndLight.changedRange, range);
    return { source, revision: state.revision, fingerprint: state.fingerprint, range };
  });
  for (const mode of ['english', 'file']) {
    assert.equal(hash(readProjectFile(root, mode + '/' + path, 256000)), states.at(-1).revision);
  }
  return { reportSha256: hash(bytes), base, take, constants, states };
}

export function newDestination(replay, output) {
  const file = resolve(output);
  const directory = join(realpathSync(dirname(file)), basename(file));
  const delta = relative(realpathSync(replay), directory);
  assert.ok(isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep), 'Choose a directory outside the replay');
  mkdirSync(directory);
  return directory;
}

function copyProject(root, replay, source) {
  mkdirSync(root);
  for (const [name, bytes] of Object.entries(replay.base)) writeFileSync(join(root, name), name === path ? source : bytes);
  mkdirSync(join(root, 'takes'));
  writeFileSync(join(root, takePath), replay.take);
}

function pictures(project, { sequence, width, height }, first, last) {
  return Array.from({ length: last - first }, (_, i) => {
    const name = framePath(sequence, first + i);
    const bytes = project.read(name, 4 * 1024 * 1024);
    const png = hash(bytes);
    assert.equal(project.read(name + '.sha256', 128).toString(), png, name);
    const pixels = pngPixels(bytes, width, height);
    assert.ok(pixels, name);
    return { png, rgba: hash(pixels) };
  });
}

// With one worker at 1x/1x, softwareFrame samples the timeline exactly
// once per drawn picture. Check the observed slots against native counters.
export function measure(project, prepared, onDrawn) {
  const { first, last, fps, timeline, options, plan, details } = prepared;
  assert.equal(process.env.RIFFGLASS_RENDER_WORKERS, '1');
  assert.deepEqual([details.quality.spatial, details.quality.temporal], [1, 1]);
  const drawn = new Set();
  function sample(at) {
    const frame = core.mul(at, fps);
    const i = Number(frame.n);
    assert.ok(frame.d === 1n && i >= first && i < last && !drawn.has(i));
    drawn.add(i);
    return timeline.sample(at);
  }
  const begin = performance.now();
  const result = renderPrepared(project, { ...prepared, timeline: { ...timeline, sample } }, options);
  const renderMs = performance.now() - begin;
  const { sequence, manifest, frameDigest, reusedFrames, reusedDelivery, reusedFromRevision = 0 } = result;
  onDrawn?.(drawn);
  assert.equal(result.renderer.backend, 'software');
  assert.equal(drawn.size + reusedFrames, last - first);
  assert.ok(reusedFromRevision >= 0 && reusedFromRevision <= reusedFrames);
  const receipt = project.read(manifest, 64000);
  const { profile, outputs, fingerprint, inputs } = JSON.parse(receipt);
  assert.equal(fingerprint, plan.fingerprint);
  assert.deepEqual(inputs, plan.inputs);
  assert.equal(profile.sequence, sequence);
  assert.equal(profile.cacheKey, result.cacheKey);
  const frames = pictures(project, result, first, last);
  assert.equal(frameDigest, hash(frames.map(f => f.png).join('')));
  assert.equal(profile.frameDigest, frameDigest);
  const wav = project.read(result.audio, 4 * 1024 * 1024);
  const sound = hash(wav);
  assert.deepEqual(outputs[result.audio.slice(6)], { size: wav.length, sha256: sound });
  return { fingerprint, range: [first, last], sequence, frameDigest, frames, sound, manifest, manifestSha256: hash(receipt),
    renderMs, drawn: [...drawn], redrawn: drawn.size, reusedFrames, reusedFromRevision,
    sameRevision: reusedFrames - reusedFromRevision, reusedDelivery };
}

export function differences(before, after, range = null) {
  assert.deepEqual(before.range, after.range);
  assert.equal(before.frames.length, after.frames.length);
  const drawn = new Set(after.drawn);
  const missed = [], spill = [], failedHits = [];
  let changed = 0, unchangedRedraws = 0;
  for (const [index, frame] of after.frames.entries()) {
    const i = after.range[0] + index;
    const expected = range && i >= range[0] && i < range[1];
    const visible = frame.rgba !== before.frames[index].rgba;
    const different = frame.png !== before.frames[index].png;
    if (visible) changed++;
    if (expected && !visible) missed.push(i);
    if (!expected && different) spill.push(i);
    if (!expected && drawn.has(i)) unchangedRedraws++;
    if (!drawn.has(i) && (expected ? !visible : different)) failedHits.push(i);
  }
  return { range, changed, missed, spill, failedHits, unchangedRedraws };
}

// Replace only a PNG in the disposable output, leaving its checksum intact.
export function repair(project, prepared, before, frame, donor, evidence = {}) {
  const { sequence, frames, range: [first] } = before;
  const source = project.read(framePath(sequence, donor), 4 * 1024 * 1024);
  assert.equal(hash(source), frames[donor - first].png);
  assert.notEqual(hash(source), frames[frame - first].png);
  project.write(framePath(sequence, frame), source);
  Object.assign(evidence, { frame, donor });
  evidence.pass = measure(project, prepared, drawn => { evidence.staleHit = !drawn.has(frame); });
  return evidence;
}

function plan(project, expected, options = settings, name = target) {
  const prepared = prepareRender(project, project.target(name), options);
  assert.equal(prepared.plan.fingerprint, expected.fingerprint);
  assert.equal(prepared.plan.inputs[takePath], expected.take);
  if (name === target) {
    const take = prepared.timeline.segments[0].clip.take;
    assert.equal(take.game, 'main.rg#Tidelands');
    assert.equal(take.version, expected.game);
    assert.deepEqual([prepared.details.rate, prepared.first, prepared.last], ['24', 0, 96]);
    assert.deepEqual(prepared.timeline.shots.map(s => s.name), shots);
  }
  return prepared;
}

function totals(passes) {
  const sum = fn => passes.reduce((acc, p) => acc + fn(p), 0);
  return { frames: sum(p => p.frames.length), redrawn: sum(p => p.redrawn), reusedFrames: sum(p => p.reusedFrames),
    reusedFromRevision: sum(p => p.reusedFromRevision), sameRevision: sum(p => p.sameRevision),
    reusedDeliveries: sum(p => Number(p.reusedDelivery)) };
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true,
    options: { clean: { type: 'boolean', default: false }, movie: { type: 'boolean', default: false } } });
  if (positionals.length !== 2) throw new Error('Pass REPLAY NEW_DIRECTORY [--clean] [--movie].');
  const home = realpathSync(positionals[0]);
  const replay = readReplay(home);
  const { constants, states, reportSha256 } = replay;
  const out = newDestination(home, positionals[1]);
  const output = join(out, 'report.json');
  const root = join(out, 'project');
  process.env.RIFFGLASS_RENDER_WORKERS = '1';
  const environment = { node: process.version, zlib: process.versions.zlib, platform: process.platform,
    arch: process.arch, release: release(), cpu: cpus()[0]?.model, workers: 1, version, engine: engineDigest('Video') };
  const failures = { missed: 0, spill: 0, failedHits: 0, staleProbe: 0 };
  const report = { status: 'running', reportSha256, scriptSha256: hash(local('deliver.mjs')),
    protocolSha256: hash(local('DELIVERY.md')), environment,
    settings, options: values, renderer: 'software', frames: 96, rate: 24, samplePairs: constants.samplePairs,
    take: constants.take, soundtrack: constants.soundtrack,
    revisions: [], evening: [], failures };
  function save() {
    failures.staleProbe = Number(report.probe?.staleHit === true);
    atomic(output, json(report));
  }
  function compare(a, b, range) {
    const diff = differences(a, b, range);
    for (const key of ['missed', 'spill', 'failedHits']) failures[key] += diff[key].length;
    assert.equal(a.sound, b.sound);
    return diff;
  }
  const expected = (state = states.at(-1)) => ({ fingerprint: state.fingerprint, take: constants.take, game: constants.game });

  function bridge() {
    const project = loadProject(root);
    const control = plan(project, { take: constants.take, fingerprint: constants.eveningService },
      { ...settings, shot: 'bridge' }, 'EveningService');
    const pass = measure(project, control);
    if (report.evening.length) pass.check = compare(report.evening[0], pass);
    report.evening.push(pass);
    save();
  }
  function revision(state, i) {
    const project = loadProject(root);
    assert.equal(hash(project.read(path)), state.revision);
    const prepared = plan(project, expected(state));
    const first = measure(project, prepared);
    assert.equal(first.sound, constants.soundtrack);
    const entry = { revision: state.revision, request: edits[i - 1]?.request ?? null, first };
    if (i) entry.check = compare(report.revisions.at(-1).first, first, state.range);
    report.revisions.push(entry);
    // A new delivery replaces the previous manifest at the same path.
    writeFileSync(join(out, i + '.manifest.json'), project.read(first.manifest));
    save();
    entry.repeat = measure(project, prepared);
    entry.repeat.check = compare(first, entry.repeat);
    save();
    if (i === states.length - 1) {
      report.probe = {};
      repair(project, prepared, first, 84, 36, report.probe);
      report.probe.check = compare(first, report.probe.pass);
      save();
    }
  }

  try {
    save();
    copyProject(root, replay, states[0].source);
    bridge();
    for (const [i, state] of states.entries()) {
      if (i) writeFileSync(join(root, path), state.source);
      revision(state, i);
    }
    bridge();
    const final = report.revisions.at(-1).first;
    const edited = report.revisions.slice(1);
    report.edits = { ...totals(edited.map(r => r.first)),
      changed: edited.reduce((n, r) => n + r.check.changed, 0),
      unchangedRedraws: edited.reduce((n, r) => n + r.check.unchangedRedraws, 0) };
    report.repeats = totals(report.revisions.map(r => r.repeat));
    save();
    if (values.clean) {
      const cold = join(out, 'clean');
      copyProject(cold, replay, states.at(-1).source);
      const project = loadProject(cold);
      report.clean = measure(project, plan(project, expected()));
      assert.equal(report.clean.reusedFrames, 0);
      report.finalAgainstClean = compare(report.clean, final);
      save();
    }
    if (values.movie) {
      for (const tool of ['ffmpeg', 'ffprobe']) {
        environment[tool] = execFileSync(tool, ['-version'], { encoding: 'utf8' }).split('\n')[0];
      }
      const project = loadProject(root);
      const movie = measure(project, plan(project, expected(), { ...settings, pngOnly: false }));
      report.movie = movie;
      movie.check = compare(final, movie);
      save();
      const verification = await verifyFilm(root, movie.manifest, { compare: true });
      report.verification = verification;
      assert.equal(verification.comparison.frameDigest, final.frameDigest);
      assert.equal(verification.comparison.digestInManifest, true);
      assert.equal(verification.video.frames, 96);
      assert.equal(verification.audio.samples, constants.samplePairs);
    }
    assert.equal(hash(readProjectFile(home, 'report.json', 4 * 1024 * 1024)), reportSha256);
    assert.equal(hash(readProjectFile(home, 'base/' + takePath, maximumTake)), constants.take);
    assert.ok(Object.values(failures).every(count => count === 0), 'Picture checks failed. See ' + output);
    report.status = 'complete';
    save();
    console.log(output);
  } catch (error) {
    report.status = 'failed';
    report.error = error.stack;
    save();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
