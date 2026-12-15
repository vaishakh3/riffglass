import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeModel, openProject, verifyFilm } from 'riffglass';
import { graphics } from '../../src/artifacts.mjs';
import { projectService } from '../../src/mcp/project-service.mjs';
import { core, hash, json, loadProject } from '../../src/project.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = file => readFileSync(join(root, file));
const radioFile = 'docs/examples/radio.json';
const projectFiles = ['riffglass.json', 'riffglass.lock.json'];
const width = 160, height = 90, size = '160x90', fps = 8;
const steps = ['first', 'repeat', 'angle', 'duration', 'coldAngle', 'coldDuration'];
const shot = (id, start, yaw, other) => ({ id, duration: 1, start, yaw, ...other });

function plan() {
  const { parts, background } = JSON.parse(read(radioFile));
  return { parts, background, fps, shots: [
    shot('wide', -36, 40), shot('tune-in', -18, 36, { part: 'dial', elevation: 8 }), shot('back', 155, 35),
  ] };
}

const changes = [
  { field: 'elevation', value: -19, before: '8deg', after: '-19deg' },
  { field: 'duration', value: 1.5, before: '1s', after: '1.5s' },
];
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const range = (n, start = 0) => Array.from({ length: n }, (_, i) => start + i);
const at = (row, indices) => indices.map(i => row[i]);
const cameraKey = ({ mode, eye, target, size }) => hash(JSON.stringify([mode, eye, target, size]));

// Each PNG was either drawn once in this call or supplied by a cache.
// A retained picture is only credible if its bytes and camera are present
// in a previous delivery. Check against the independent cold CLI below too.
function checkReuse(old, now, shift) {
  const last = now.png.length;
  const outside = [...range(8), ...range(8, last - 8)];
  const frontBack = [...range(8), ...range(8, 16)];
  for (const key of ['png', 'camera']) {
    assert.deepEqual(at(now[key], outside), at(old[key], frontBack), 'Unrelated cut changed: ' + key);
    const shared = now[key].flatMap((value, frame) => old[key].includes(value) ? [frame] : []);
    const aligned = shift ? [8, 11, 14, 17] : [];
    assert.deepEqual(shared, [...range(8), ...aligned, ...range(8, last - 8)], 'Unexpected overlap: ' + key);
    if (shift) assert.deepEqual(at(now[key], aligned), at(old[key], [8, 10, 12, 14]));
  }
  const hits = range(last).filter(i => !now.draws.includes(i));
  assert.equal(now.reusedFrames, hits.length, 'Draw count disagrees with renderer');
  for (const i of hits) {
    const previous = old.camera.indexOf(now.camera[i]);
    assert.ok(previous >= 0 && old.png[previous] === now.png[i], 'Claimed hit without a matching source frame');
  }
  const protectedHits = outside.filter(i => hits.includes(i)).length;
  return {
    hits, protectedHits, frames: last, pngMatches: now.png.filter(p => old.png.includes(p)).length,
    sameIndexMatches: now.png.filter((p, i) => old.png[i] === p).length,
    decodedOuterMatches: outside.filter((frame, i) => now.decoded[frame] === old.decoded[frontBack[i]]).length,
    passed: protectedHits === 16,
  };
}

function checkRow(row, count, cold) {
  assert.equal(row.frames, count);
  for (const key of ['camera', 'png', 'decoded']) {
    assert.equal(row[key].length, count);
    assert.ok(row[key].every(digest));
    assert.equal(new Set(row[key]).size, count, 'Expected motion on every frame: ' + key);
  }
  assert.equal(row.frameDigest, hash(row.png.join('')));
  assert.ok([row.fingerprint, row.movie, row.wav, row.source, ...row.glbs].every(digest));
  assert.equal(row.glbs.length, 2);
  assert.notEqual(row.glbs[0], row.glbs[1]);
  assert.deepEqual(row.samples, [count * 6000, count * 6000]);
  assert.ok(Number.isFinite(row.meanSSIM) && row.meanSSIM >= 0.95 && row.meanSSIM <= 1);
  assert.ok(Number.isFinite(row.minSSIM) && row.minSSIM >= 0.90 && row.minSSIM <= row.meanSSIM + 1e-6);
  if (cold) {
    assert.equal(row.draws, null);
    assert.equal(row.reusedFrames, 0);
  } else {
    assert.ok(row.draws.every(i => Number.isInteger(i) && i >= 0 && i < count));
    assert.equal(new Set(row.draws).size, row.draws.length);
    assert.equal(row.draws.length + row.reusedFrames, count);
  }
}

export function score(rows) {
  assert.deepEqual(Object.keys(rows), steps);
  const { first, repeat, angle, duration, coldAngle, coldDuration } = rows;
  const matches = (a, b) => {
    for (const key of ['camera', 'png', 'frameDigest', 'decoded', 'wav', 'glbs', 'source', 'fingerprint']) {
      assert.deepEqual(a[key], b[key], 'Same source differs: ' + key);
    }
  };
  for (const row of Object.values(rows)) {
    checkRow(row, row === duration || row === coldDuration ? 28 : 24, row === coldAngle || row === coldDuration);
    assert.equal(row.reusedDelivery, row === repeat);
    assert.deepEqual(row.glbs, first.glbs);
  }
  assert.equal(first.reusedFrames, 0);
  assert.equal(repeat.reusedFrames, 24);
  matches(first, repeat);
  assert.equal(first.movie, repeat.movie);
  matches(angle, coldAngle);
  matches(duration, coldDuration);
  assert.equal(first.wav, angle.wav);
  assert.notEqual(angle.wav, duration.wav);
  for (const key of ['source', 'fingerprint', 'frameDigest']) {
    assert.equal(new Set([first[key], angle[key], duration[key]]).size, 3);
  }
  const a = checkReuse(first, angle, false);
  const b = checkReuse(angle, duration, true);
  return { angle: a, duration: b, reuseGoal: a.passed && b.passed,
    coldMovieBytesMatch: [angle.movie === coldAngle.movie, duration.movie === coldDuration.movie] };
}

// Reference bearings are computed from local frame numbers, independently
// of timeline segment placement. In particular 'back' starts four frames
// later after the duration edit, at its original bearing.
function inspectCameras(dir, p) {
  const project = loadProject(dir);
  const item = project.plan(project.target('Film'));
  const timeline = core.timeline(item.value);
  const end = 8 + p.shots[1].duration * fps, count = end + 8;
  const boundary = t => Number(core.ceil(core.mul(t, item.fps)));
  assert.deepEqual(timeline.shots.map(s => [s.name, boundary(s.start), boundary(s.end)]),
    [['wide', 0, 8], ['tune-in', 8, end], ['back', end, count]]);
  const camera = range(count).map(index => {
    const [spec, start] = index < 8 ? [p.shots[0], 0] : index < end ? [p.shots[1], 8] : [p.shots[2], end];
    const view = timeline.cameraAt(core.frameTime(index, item.fps));
    const [x, y, z] = view.eye.map((value, i) => value - view.target[i]);
    const angle = (spec.start + spec.yaw * (index - start) / (fps * spec.duration)) * Math.PI / 180;
    assert.ok(Math.abs(Math.sin(angle) - x / Math.hypot(x, z)) < 1e-8);
    assert.ok(Math.abs(Math.cos(angle) - z / Math.hypot(x, z)) < 1e-8);
    assert.ok(Math.abs(Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI - (spec.elevation ?? 12)) < 1e-8);
    if (spec.part) {
      assert.ok(view.target.every((v, i) => Math.abs(v - [0.2, 0.22, 0.13][i]) < 1e-8));
    }
    return cameraKey(view);
  });
  return { camera, fingerprint: item.fingerprint };
}

const cli = (dir, args, input) => execFileSync(process.execPath, [
  ...process.execArgv.filter(a => /^--max-(old|semi)-space-size=/.test(a)), join(root, 'bin/riffglass.mjs'), ...args],
  { cwd: dir, input, encoding: 'utf8', maxBuffer: 1 << 20 });

function establish(dir, p) {
  mkdirSync(dir);
  for (const file of projectFiles) writeFileSync(join(dir, file), read('templates/asset/' + file), { flag: 'wx' });
  const text = JSON.stringify(p), source = cli(dir, ['compose', '-'], text);
  assert.equal(source, composeModel(p));
  writeFileSync(join(dir, 'main.rg'), source, { flag: 'wx' });
}

function change(dir, p, { field, value, before, after }) {
  const project = openProject(dir);
  const path = join(dir, 'main.rg'), source = readFileSync(path, 'utf8');
  const id = 'main.rg#' + field + '_tune_in';
  const request = { sheetRevision: project.controlSheet('Film').sheetRevision,
    selection: [id, value], preserveTargets: ['Model'] };
  const result = project.previewControl('Film', request, { frames: [0, 10, 23], size, compare: true });
  assert.equal(result.status, 'proposed');
  assert.equal(result.id, id);
  assert.deepEqual(result.affectedTargets, ['Film']);
  assert.deepEqual([result.expectedSha256, result.before, result.after], [hash(source), before, after]);
  assert.equal(readFileSync(path, 'utf8'), source);
  const { offset, revision, expectedSha256 } = result;
  assert.equal(source.slice(offset, offset + before.length), before);
  const literal = source.slice(0, offset) + after + source.slice(offset + before.length);
  p.shots[1][field] = value;
  assert.equal(literal, composeModel(p));
  const patch = { target: 'Film', id, value, expectedSha256, revision,
    previewFingerprint: result.inspection.report.fingerprint, apply: true };
  const service = projectService(dir);
  assert.equal(service.editControl(patch).details.applied, true);
  assert.throws(() => service.editControl(patch), { code: 'RG411' });
  assert.equal(readFileSync(path, 'utf8'), literal);
  return { id, offset, before, after, previous: hash(source), next: hash(literal), request, patch,
    bytes: { previous: Buffer.byteLength(source), next: Buffer.byteLength(literal),
      removed: Buffer.byteLength(before), inserted: Buffer.byteLength(after),
      request: Buffer.byteLength(JSON.stringify(request)), apply: Buffer.byteLength(JSON.stringify(patch)),
      plan: Buffer.byteLength(JSON.stringify(p)) } };
}

function deliver(dir, sdk, camera, cold) {
  if (cold) {
    const delivery = JSON.parse(cli(dir, ['render', 'Film', '--size', size, '--renderer', 'software', '--json']));
    return { delivery, draws: null };
  }
  const draws = [], original = graphics.draw;
  const film = sdk.film('Film');
  assert.deepEqual([film.frames, film.fps], [camera.length, fps]);
  graphics.draw = function (surface, scene, ...options) {
    draws.push(camera.indexOf(cameraKey(scene.view)));
    return original.call(this, surface, scene, ...options);
  };
  try {
    return { delivery: film.deliver({ size }), draws };
  } finally {
    graphics.draw = original;
  }
}

// Hash native decoded Y, Cb and Cr planes. Avoid a second colorspace conversion.
function decode(movie, count) {
  const stride = width * height * 3 / 2;
  const raw = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-threads', '1',
    '-protocol_whitelist', 'file', '-f', 'mov', '-i', movie, '-map', '0:v:0',
    '-pix_fmt', 'yuv420p', '-threads', '1', '-f', 'rawvideo', '-'], { maxBuffer: 2 << 20 });
  assert.equal(raw.length, count * stride);
  return range(count).map(i => hash(raw.subarray(i * stride, (i + 1) * stride)));
}

async function measure(dir, p, cold, key, out) {
  const source = readFileSync(join(dir, 'main.rg'), 'utf8');
  assert.equal(source, composeModel(p));
  const sdk = openProject(dir);
  const glbs = [];
  for (const editable of [false, true]) {
    const glb = sdk.modelGlb('Model', { editable });
    if (key === 'first') {
      const { default: validator } = await import('gltf-validator');
      const { issues } = await validator.validateBytes(new Uint8Array(glb));
      assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages.slice(0, 2)));
      writeFileSync(join(out, editable ? 'editable.glb' : 'model.glb'), glb, { flag: 'wx' });
    }
    glbs.push(hash(glb));
  }
  const { camera, fingerprint } = inspectCameras(dir, p);
  const { delivery, draws } = deliver(dir, sdk, camera, cold);
  const { manifest, frameDigest, reusedFrames, reusedDelivery, renderer, sequence, output } = delivery;
  assert.equal(renderer.backend, 'software');
  assert.equal(JSON.parse(readFileSync(join(dir, manifest))).fingerprint, fingerprint);
  const check = await verifyFilm(dir, manifest, { compare: true });
  const { video, comparison, audio, warnings } = check;
  const { frames } = video;
  assert.deepEqual([video.width, video.height, Number(video.rate), frames], [width, height, fps, camera.length]);
  assert.equal(check.output, output);
  assert.deepEqual(warnings, []);
  assert.equal(comparison.digestInManifest, true);
  assert.equal(comparison.frameDigest, frameDigest);
  const png = range(frames).map(i => hash(readFileSync(join(dir, sequence, 'frame-' + String(i).padStart(6, '0') + '.png'))));
  const wav = readFileSync(join(dir, delivery.audio));
  assert.ok(!wav.subarray(44, 44 + audio.samples * 4).some(Boolean));
  assert.deepEqual(audio.decoded.samplePeak, [0, 0]);
  // A later source edit updates build/film.mp4 in place. Retain both
  // earlier encodes, manifests and source while their PNG directories stay put.
  if (key === 'first' || key === 'angle') {
    const save = join(out, key);
    for (const file of [...projectFiles, 'main.rg', output, delivery.audio, manifest]) {
      mkdirSync(dirname(join(save, file)), { recursive: true });
      copyFileSync(join(dir, file), join(save, file));
    }
    cpSync(join(dir, sequence), join(save, sequence), { recursive: true });
  }
  return { source: hash(source), fingerprint, glbs, frames, reusedFrames, reusedDelivery, draws, camera, png,
    frameDigest, movie: check.sha256, decoded: decode(join(dir, output), frames), wav: hash(wav),
    samples: [audio.samples, audio.comparedSamples], meanSSIM: comparison.meanSSIM, minSSIM: comparison.minSSIM };
}

function inputs() {
  const entries = [radioFile, ...projectFiles.map(name => 'templates/asset/' + name), 'package-lock.json'];
  const pins = [
    '0c9119db6e4da53e6b477e0f7e1d8d3d18016919c071d0523660693cc62bc888',
    'e27c20bd720fad7c322f71879164dcc4454c32851ee14f80a52d554ad20590e1',
    'e13239512020e06fc338d0de7b243ff470114b5828c8bc94557568197ede710b',
    '65278c08fecdeab341d855b27e863527d7947cfda1d956b444f25f3f6bc8625a',
  ];
  const result = Object.fromEntries(entries.map(path => [path, hash(read(path))]));
  assert.deepEqual(Object.values(result), pins);
  for (const path of ['run.mjs', 'PROTOCOL.md']) result[path] = hash(readFileSync(new URL(path, import.meta.url)));
  return result;
}

function summary(report) {
  assert.deepEqual(report.inputs, inputs());
  assert.match(report.candidate, /^[0-9a-f]{40}$/);
  const { rows, edits } = report;
  assert.equal(edits.length, 2);
  const p = plan();
  let source = composeModel(p);
  for (const [i, { field, value, before, after }] of changes.entries()) {
    const edit = edits[i];
    assert.deepEqual([edit.id, edit.before, edit.after], ['main.rg#' + field + '_tune_in', before, after]);
    assert.deepEqual(edit.request.selection, [edit.id, value]);
    assert.deepEqual([edit.previous, edit.next], [rows[steps[i + 1]].source, rows[steps[i + 2]].source]);
    assert.equal(edit.bytes.next - edit.bytes.previous, edit.bytes.inserted - edit.bytes.removed);
    assert.equal(edit.bytes.removed, Buffer.byteLength(before));
    assert.equal(edit.bytes.inserted, Buffer.byteLength(after));
    assert.equal(edit.bytes.request, Buffer.byteLength(JSON.stringify(edit.request)));
    assert.equal(edit.bytes.apply, Buffer.byteLength(JSON.stringify(edit.patch)));
    assert.deepEqual(edit.request.preserveTargets, ['Model']);
    assert.ok(digest(edit.request.sheetRevision) && digest(edit.patch.revision));
    const next = rows[steps[i + 2]];
    assert.deepEqual(edit.patch, { target: 'Film', id: edit.id, value, expectedSha256: edit.previous,
      revision: edit.patch.revision, previewFingerprint: next.fingerprint, apply: true });
    assert.equal(hash(source), edit.previous);
    assert.equal(edit.bytes.previous, Buffer.byteLength(source));
    assert.equal(source.slice(edit.offset, edit.offset + before.length), before);
    source = source.slice(0, edit.offset) + after + source.slice(edit.offset + before.length);
    p.shots[1][field] = value;
    assert.equal(edit.bytes.plan, Buffer.byteLength(JSON.stringify(p)));
    assert.equal(source, composeModel(p));
    assert.equal(hash(source), edit.next);
  }
  return score(rows);
}

async function run(out) {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' }).trim();
  const candidate = git('rev-parse', 'HEAD');
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '', 'Use a clean checkout');
  const version = tool => execFileSync(tool, ['-version'], { encoding: 'utf8' }).split('\n')[0];
  const report = { candidate, node: process.version, ffmpeg: version('ffmpeg'), ffprobe: version('ffprobe'),
    inputs: inputs(), rows: {}, edits: [] };
  mkdirSync(out);
  process.env.RIFFGLASS_RENDER_WORKERS = '1';
  const shared = join(out, 'shared'), p = plan();
  const log = (step, data) => writeFileSync(join(out, step + '.json'), json(data), { flag: 'wx' });
  const record = async (key, cold) => {
    const dir = cold ? join(out, key) : shared;
    if (cold || key === 'first') establish(dir, p);
    const row = await measure(dir, p, cold, key, out);
    log(key, row);
    report.rows[key] = row;
    console.log(key, row.reusedFrames, '/', row.frames, 'frames reused');
  };
  let error;
  try {
    log('start', report);
    await record('first', false);
    await record('repeat', false);
    for (const [i, edit] of changes.entries()) {
      const result = change(shared, p, edit);
      report.edits.push(result);
      log('edit-' + edit.field, result);
      await record(steps[i + 2], false);
    }
    // Render both cold controls only after the complete edit chain.
    p.shots[1].duration = 1;
    await record('coldAngle', true);
    p.shots[1].duration = 1.5;
    await record('coldDuration', true);
    assert.equal(git('rev-parse', 'HEAD'), candidate);
    assert.equal(git('status', '--porcelain', '--untracked-files=all'), '');
    report.summary = summary(report);
  } catch (e) {
    error = e;
    report.error = { code: e.code, message: e.message };
  }
  log('results', report);
  if (error) throw error;
  console.log(json(report.summary));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--verify') {
    const report = JSON.parse(readFileSync(args[1]));
    assert.ok(!report.error);
    assert.deepEqual(summary(report), report.summary);
    console.log(json(report.summary));
  } else {
    assert.equal(args.length, 1, 'Supply a fresh output directory or --verify results.json');
    await run(resolve(args[0]));
  }
}
