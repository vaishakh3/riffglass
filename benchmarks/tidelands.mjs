// Run the same crossing through the game, recorder, film cameras and mixer.
// --recording reads the input download produced by tidemark-play --tidelands.
// --movie adds a 480 × 270 WebGL encode, PNG comparison and decoded AAC check.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import validator from 'gltf-validator';
import { Box3, REVISION } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mixWav } from '../src/artifacts.mjs';
import { framing } from '../src/framing.mjs';
import { build, capture, prepareRender, renderPreparedBrowser, replay } from '../src/jobs.mjs';
import { core, loadProject } from '../src/project.mjs';
import { verifyFilm } from '../src/verify-film.mjs';

const { values: args } = parseArgs({ options: {
  movie: { type: 'boolean' }, keep: { type: 'boolean' }, recording: { type: 'string' },
} });
const folder = mkdtempSync(join(tmpdir(), 'riffglass-tidelands-'));
const ms = start => +(performance.now() - start).toFixed(2);
const sha = data => createHash('sha256').update(data).digest('hex');

async function models(project) {
  const results = {}, reader = new GLTFLoader();
  for (const item of project.program.exports.values()) {
    if (item.type !== 'Mesh') continue;
    const { output, manifest } = build(project, item);
    const bytes = readFileSync(join(folder, output));
    const { asset } = JSON.parse(readFileSync(join(folder, manifest)));
    const { info, issues } = await validator.validateBytes(bytes);
    assert.equal(issues.numWarnings + issues.numErrors, 0, item.name);
    assert.equal(asset.triangles, info.totalTriangleCount);
    const { scene } = await reader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
    const labels = new Set();
    let meshes = 0, triangles = 0, painted = 0, emissive = 0, coated = 0;
    scene.traverse(part => {
      if (!part.isMesh) return;
      meshes++;
      const { material } = part;
      labels.add(material.userData.riffglassPart);
      if (material.clearcoat) {
        assert.equal(material.clearcoat, 0.48);
        assert.equal(material.clearcoatRoughness, 0.23);
        coated++;
      }
      triangles += (part.geometry.index?.count ?? part.geometry.attributes.position.count) / 3;
      if (part.geometry.attributes.color) painted++;
      if (material.emissive?.getHex()) emissive++;
    });
    assert.equal(triangles, asset.triangles, item.name);
    assert.deepEqual(labels, new Set(asset.parts.map(p => p.key)), item.name);
    if (item.name === 'Packet') assert.ok(coated > 0);
    if (['Tree', 'Basalt', 'Grass', 'Summit'].includes(item.name)) assert.ok(painted > 0, item.name);
    if (['Packet', 'Workshop', 'Loft', 'Tower'].includes(item.name)) assert.ok(emissive > 0, item.name);
    const box = new Box3().setFromObject(scene, true);
    const delta = asset.bounds.flatMap(([low, high], i) =>
      [Math.abs(low - box.min.getComponent(i)), Math.abs(high - box.max.getComponent(i))]);
    assert.ok(Math.max(...delta) < 0.00001, item.name);
    results[item.name] = { bytes: bytes.length, triangles, pieces: asset.pieces, namedParts: asset.parts.length,
      importedMeshes: meshes, withVertexColor: painted, withEmission: emissive };
  }
  return results;
}

function crossing(project) {
  const { value, evaluator } = project.game('Tidelands');
  const game = core.makeAuthoredGame(value, evaluator);
  const { commands } = JSON.parse(project.read('route.json'));
  const events = [], times = [];
  let count = 0, full = 0, selected = 0, peak = 0, triangles = 0, end;
  for (const { keys, ticks } of commands) {
    const input = Object.fromEntries(keys.map(k => [k, true]));
    for (let i = 0; i < ticks; ++i) {
      const start = performance.now();
      const frame = game.step(input);
      times.push(performance.now() - start);
      events.push(...frame.events);
      end = frame.result;
      let active = 0;
      // Measure all selected stage geometry before the renderer's frustum cull.
      // A rigid spin doesn't change triangle counts. Avoid CPU vertex baking.
      for (const object of frame.scene.objects) {
        const mesh = object.instance?.mesh ?? object.mesh;
        active += core.triangleCount(mesh);
        full += core.triangleCount(object.full ?? mesh);
      }
      count = Math.max(count, frame.scene.objects.length);
      triangles = Math.max(triangles, active);
      selected += active;
      peak = Math.max(peak, frame.state.trail.length);
    }
  }
  assert.equal(end.title, 'Evening express');
  assert.ok(selected < full * 0.85);
  times.sort((a, b) => a - b);
  const quantile = p => +times[Math.ceil(p * times.length) - 1].toFixed(4);
  return {
    ticks: times.length, events: events.map(({ id, tick }) => [id, tick]),
    peakObjects: count, peakWakeSamples: peak, peakTriangles: triangles,
    summedTriangles: selected, summedFullDetailTriangles: full,
    reductionPercent: +((1 - selected / full) * 100).toFixed(2),
    stepWithLayoutMs: { p50: quantile(0.5), p95: quantile(0.95) },
  };
}

function edit(prepared) {
  const { timeline, details } = prepared;
  const take = timeline.segments[0].clip.take;
  const arrival = take.events.find(e => e.id === 'main.rg#Arrived');
  const landing = take.audio.cues.find(c => c.id === 'score.rg#Landing');
  assert.equal(arrival.tick, landing.tick);
  const sound = timeline.audio.find(item => item.media.id === landing.id);
  assert.deepEqual(sound.start, core.tickTime(arrival.tick, take.tickRate));
  const frame = Math.ceil(core.asNumber(sound.start) * core.asNumber(prepared.fps));
  const prior = timeline.sample(core.frameTime(frame - 1, prepared.fps));
  assert.ok(prior.objects.find(o => o.id === 'ferry').position[2] > -24.06);
  const stamped = timeline.sample(core.frameTime(frame, prepared.fps));
  assert.equal(stamped.objects.find(o => o.id === 'ferry').position[2], -24.06);
  const whole = core.timeline([{ kind: 'take', take, start: core.zero,
    end: timeline.duration, duration: timeline.duration }]);
  const wav = mixWav(timeline);
  assert.equal(wav.compare(mixWav(whole)), 0, 'The edit changed the recorded mix.');
  const samples = (wav.length - 44) / 4;
  const report = framing(prepared, { subject: 'ferry', margin: 0.05 });
  assert.equal(samples, 576_000);
  assert.equal(timeline.shots.length, 6);
  assert.equal(report.flagged, 0);
  assert.equal(report.samples.length, 288);
  return {
    frames: details.frames, duration: details.duration, rate: details.rate,
    shots: timeline.shots.map(s => [s.name, core.show(s.start), core.show(s.end)]),
    arrivalTick: arrival.tick, firstDockedFrame: frame, landingSample: 48_000 * landing.tick / take.tickRate,
    stereoPairs: samples, wavSHA256: sha(wav), exactUncutMix: true,
    sightlines: { grid: report.grid, margin: report.margin, flags: report.flagged,
      minimumVisibility: Math.min(...report.samples.map(s => s.subject.visibility)) },
  };
}

// Cross-correlate the actual landing in the uncompressed mix with decoded
// AAC. The 160 ms excerpt includes the short fender transient at the quay.
// Search two frames on either side so a one-frame error cannot pass silently.
function audioLag(file, reference, at) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-threads', '1',
    '-i', file, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', '48000', '-f', 's16le', '-'],
    { maxBuffer: 4 * 1024 * 1024 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, String(result.stderr));
  const samples = data => Float32Array.from({ length: data.byteLength / 4 },
    (_, i) => (data.readInt16LE(i * 4) + data.readInt16LE(i * 4 + 2)) / 65536);
  const wav = samples(reference.subarray(44)), aac = samples(result.stdout);
  let lag = 0, correlation = -1;
  for (let offset = -4000; offset <= 4000; offset++) {
    let dot = 0, xx = 0, yy = 0;
    for (let i = at; i < at + 7680; ++i) {
      const x = wav[i], y = aac[i + offset];
      dot += x * y;
      xx += x * x;
      yy += y * y;
    }
    const value = dot / Math.sqrt(xx * yy);
    if (value > correlation) { lag = offset; correlation = value; }
  }
  assert.ok(correlation > 0.95 && Math.abs(lag) <= 2000, `landing offset ${lag}, correlation ${correlation}`);
  return { samples: lag, frames: lag / 2000, correlation: +correlation.toFixed(6) };
}

async function report() {
  cpSync(new URL('../docs/examples/tidelands/', import.meta.url), folder, {
    recursive: true,
    filter: path => !['takes', 'build'].includes(basename(path)) &&
      (statSync(path).isDirectory() || path.endsWith('.rg') ||
        ['riffglass.json', 'riffglass.lock.json', 'route.json'].includes(basename(path))),
  });
  const project = loadProject(folder);
  let inputs = 'route.json';
  if (args.recording) {
    const downloaded = readFileSync(args.recording);
    const script = JSON.parse(downloaded);
    assert.equal(script.format, 'riffglass.input/1');
    assert.deepEqual(script.commands, JSON.parse(project.read(inputs)).commands, 'Expected the Tidelands benchmark route.');
    inputs = 'session.inputs.json';
    project.write(inputs, downloaded);
  }
  const summary = {
    node: process.version, host: process.platform, cpu: cpus()[0].model,
    threeRevision: REVISION, models: await models(project),
    gameBytes: statSync(join(folder, build(project, project.target('Tidelands')).output)).size,
    crossing: crossing(project),
  };
  const start = performance.now();
  const take = capture(project, 'Tidelands', 'takes/evening.take', undefined, inputs, { compact: true });
  const elapsedMs = ms(start);
  const proof = replay(project, 'Tidelands', take.replay);
  assert.equal(proof.ticks, summary.crossing.ticks);
  const film = loadProject(folder);
  const options = { preset: 'proxy', renderer: 'webgl', chrome: process.env.RIFFGLASS_CHROME, loudness: -16 };
  const prepared = prepareRender(film, film.target('EveningService'), options);
  const cut = edit(prepared);
  const captureDetails = {
    inputs, elapsedMs, bytes: statSync(join(folder, take.output)).size, sha256: take.content, replayDigest: proof.digest,
    sounds: take.sounds, cues: take.audioCues, events: take.events,
  };
  const results = { ...summary, capture: captureDetails, cut };
  if (args.movie) {
    const began = performance.now();
    const built = await renderPreparedBrowser(film, prepared, options);
    const elapsedMs = ms(began);
    const verification = await verifyFilm(folder, built.manifest, { compare: true });
    assert.equal(verification.audio.comparedSamples, cut.stereoPairs);
    assert.equal(verification.video.frames, cut.frames);
    const lag = audioLag(join(folder, built.output), readFileSync(join(folder, built.audio)), cut.landingSample);
    results.movie = { elapsedMs, renderer: built.renderer, landingLag: lag, verification };
  }
  return results;
}

try {
  const result = await report();
  if (args.keep) result.folder = folder;
  console.log(JSON.stringify(result, null, 2));
} finally {
  if (!args.keep) rmSync(folder, { recursive: true, force: true });
}
