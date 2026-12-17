import { closeSync, lstatSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { MessageChannel, Worker, isMainThread, receiveMessageOnPort } from 'node:worker_threads';
import { fileInside, core, hash, json, maximumTake, maxVideoFrames, parseJson, replace, validateTake } from './project.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { assetFiles, createAudioMeter, describeAudioMeter, framePng, graphics, provenance, sampleBoundary, wavBlocks } from './artifacts.mjs';
import { audioRate } from './media-format.mjs';
import { frameInput, frameOrder } from './frame-input.mjs';
import { reuseShots } from './shot-cache.mjs';
import { fileMetadata } from './file-metadata.mjs';
import { webPackage } from './web.mjs';
import { copyrightLine } from './credits.mjs';
import { offlineDriver, openOfflineBrowser } from './offline-webgl.mjs';
import { compactStageFormat, maximumPoseChanges, needsIndexedStage, packStageTake } from './stage-take.mjs';
import { maxGameScriptBytes } from './game-input.mjs';
import { commandInput, recordAuthoredGame, validateCommands, verifyAuthoredReplay } from './game-recording.mjs';
import { encodeSubtitleSidecars } from './subtitles.mjs';
import { glbSamples, motionForGlb, stageForGlb } from './scene-glb.mjs';
import { exrChannels, plateExr } from './film-plate.mjs';
import { frameExposure, pictureQuality, pictureSize, sampledPng, viewsPerPose, ffmpegMinimum, ffmpegRelease, ffmpegTooOld } from './render-quality.mjs';

const sameLegal = (previous, plan) => JSON.stringify(previous?.legal) === JSON.stringify(plan.legal);

export function build(project, item, { editable = false } = {}) {
  if (typeof editable !== 'boolean') throw new Diagnostic('RG405', 'Choose true or false for editable.');
  if (editable && item.type !== 'Mesh') throw new Diagnostic('RG405', 'Editable GLB export needs a model target.');
  if (item.type === 'Video') throw new Diagnostic('RG404', 'Use render for a video target.');
  const game = item.type === 'Game';
  const profile = game ? 'standalone-web' : editable ? 'glb-editable' : 'glb-static';
  const source = game ? project.game(item.name) : project.plan(item);
  const plan = editable ? { ...source, fingerprint: hash(source.fingerprint + '/' + profile) } : source;
  const path = item.path;
  const base = path.slice(0, path.lastIndexOf('.'));
  const manifest = `build/${base}.${game ? 'web' : 'mesh'}.manifest.json`;
  const paths = game ? [path] : [path, `${base}.collision.json`, `${base}.atlas.png`, `${base}.atlas.json`];
  const result = {
    target: item.name, output: `build/${path}`, manifest, fingerprint: plan.fingerprint,
    // Messages a locale file leaves out are shown in their source wording, so a build names them.
    ...(plan.locales?.length && { locales: plan.locales.map(({ locale, missing }) => ({ locale, missing })) }),
  };
  try {
    const previous = parseJson(project.read(manifest, game ? 64_000 : 2 * 1024 * 1024), manifest);
    if (previous?.profile === profile && previous.fingerprint === plan.fingerprint &&
        previous.locales === plan.localeDigest && sameLegal(previous, plan) && paths.every(name => {
      const expected = previous.outputs?.[name];
      if (!expected || !/^[\da-f]{64}$/.test(expected.sha256)) return false;
      const bytes = project.read(`build/${name}`, 64 * 1024 * 1024);
      return bytes.length === expected.size && hash(bytes) === expected.sha256;
    })) return { ...result, cached: true };
  } catch (error) {
    if (!['RG401', 'RG402', 'RG403'].includes(error.code)) throw error;
  }

  const asset = game ? undefined : assetFiles(plan.value, item.name, copyrightLine(plan.legal), { editable });
  if (plan.surfaceBake) asset.description.surfaceBake = plan.surfaceBake;
  const contents = game ? [webPackage(plan, copyrightLine(plan.legal))] : [asset.mesh, asset.collision, asset.atlas, asset.sprites];
  const outputs = paths.map((name, index) => [name, contents[index]]);
  for (const [name, bytes] of outputs) project.write(`build/${name}`, bytes);
  const metadata = outputs.map(([name, bytes]) => [name, { size: Buffer.byteLength(bytes), sha256: hash(bytes) }]);
  project.write(manifest, provenance(plan, metadata, profile, asset?.description));
  return { ...result, cached: false };
}

export function capture(project, name, path, customTicks, inputPath, { compact = false } = {}) {
  if (!/^takes\/(?:[\w.-]+\/)*[\w.-]+\.take$/.test(path) || path.startsWith('takes/objects/')) {
    throw new Diagnostic('RG401', 'Choose a .take path inside takes/ outside the objects directory.');
  }
  const { value: game, evaluator, sounds } = project.game(name);
  if (compact && game.kind !== 'stage') {
    throw new Diagnostic('RG405', 'Compact capture requires an authored 3D game.');
  }
  if (game.kind === 'grid' || game.kind === 'stage') {
    if (!inputPath?.endsWith('.json') || customTicks !== undefined) {
      throw new Diagnostic('RG405', 'Supply a project-relative JSON input script. Tick counts come from the script.');
    }
    const script = parseJson(project.read(inputPath, maxGameScriptBytes), inputPath);
    if (script?.format !== undefined && (script.format !== 'riffglass.input/1' ||
        script.game !== game.id || script.version !== game.version)) {
      throw new Diagnostic('RG405', 'This input recording belongs to a different game or build. Use the matching source and toolchain.');
    }
    const { take, replay } = recordAuthoredGame(game, evaluator, script?.commands, sounds);
    return persistRecording(project, name, path, take, replay, compact);
  }
  if (inputPath) {
    // A rally run driven by a script of held keys; without one the rover is driven straight at full throttle.
    if (!inputPath.endsWith('.json') || customTicks !== undefined) {
      throw new Diagnostic('RG405', 'Supply a project-relative JSON input script. Tick counts come from the script.');
    }
    const script = parseJson(project.read(inputPath, maxGameScriptBytes), inputPath);
    if (validateCommands(script?.commands) > 72_000) throw new Diagnostic('RG405', 'Capture length must be 1–72000 ticks.');
    const race = core.makeRace(game, evaluator);
    for (const command of script.commands) {
      const input = commandInput(command, true);
      for (let tick = 0; tick < command.ticks; tick++) race.step(input);
    }
    return { ...persistRecording(project, name, path, race.take(), race.replay()), finishTick: race.snapshot().finishTick };
  }
  const ticks = customTicks ?? Math.min(72_000, Math.ceil(game.course.finish / 3000 * game.tickRate) + game.tickRate);
  if (!Number.isInteger(ticks) || ticks < 1 || ticks > 72_000) throw new Diagnostic('RG405', 'Capture length must be 1–72000 ticks.');
  const race = core.makeRace(game, evaluator);
  for (let tick = 0; tick < ticks; tick++) race.step([1000, 0, 0]);
  return { ...persistRecording(project, name, path, race.take(), race.replay()), finishTick: race.snapshot().finishTick };
}

function persistRecording(project, name, path, take, replay, compact = false) {
  // Automatic capture preserves the bytes of each take that fits the original profile.
  let bytes;
  if (take.format === 'riffglass.stage-take/1') {
    const poses = take.samples.reduce((sum, frame) => sum + frame[2].length, 0);
    if (!compact && poses <= maximumPoseChanges && !needsIndexedStage(take)) bytes = JSON.stringify(take) + '\n';
    if (!bytes || Buffer.byteLength(bytes) > maximumTake) {
      const original = take;
      take = packStageTake(original, { indexed: compact });
      bytes = JSON.stringify(take) + '\n';
      if (take.format === compactStageFormat && Buffer.byteLength(bytes) > maximumTake) {
        take = packStageTake(original, { indexed: true });
        bytes = JSON.stringify(take) + '\n';
      }
    }
  } else bytes = json(take);
  if (Buffer.byteLength(bytes) > maximumTake) throw new Diagnostic('RG405', 'The baked take exceeds the 32 MiB file limit. Capture a shorter session.');
  validateTake(take, path);
  const content = hash(bytes);
  const object = `takes/objects/${content}.take`;
  const replayPath = `takes/objects/${content}.replay.json`;
  project.write(object, bytes);
  project.write(replayPath, json(replay));
  project.write(path, bytes);
  return { target: name, output: path, content, object, replay: replayPath, ticks: take.endTick, events: take.events.length,
    ...(take.audio && { sounds: take.audio.sounds.length, audioCues: take.audio.cues.length }),
  };
}

export function replay(project, name, path) {
  const { value: game, evaluator } = project.game(name);
  const data = parseJson(project.read(path, 16 * 1024 * 1024), path);
  if (game.kind === 'grid' || game.kind === 'stage') return { target: name, ...verifyAuthoredReplay(game, evaluator, data) };
  const validCheckpoint = entry => Array.isArray(entry) && entry.length === 2 &&
    Number.isSafeInteger(entry[0]) && /^[a-f\d]{8}$/.test(entry[1]);
  if (data?.format !== 'riffglass.replay/1' || data.game !== game.id || data.version !== game.version ||
      data.tickRate !== game.tickRate || !Array.isArray(data.inputs) || data.inputs.length < 1 || data.inputs.length > 72_000 ||
      !Array.isArray(data.checkpoints) || data.checkpoints.length !== Math.floor(data.inputs.length / game.tickRate) ||
      !data.checkpoints.every((entry, index) => validCheckpoint(entry) && entry[0] === (index + 1) * game.tickRate) ||
      !validCheckpoint(data.final) || data.final[0] !== data.inputs.length ||
      !data.inputs.every(row => Array.isArray(row) && row.length === 3 &&
        row.slice(0, 2).every(axis => Number.isInteger(axis) && Math.abs(axis) <= 1000) && [0, 1].includes(row[2]))) {
    throw new Diagnostic('RG405', 'Replay versions or input/checkpoint channels are incompatible. Use the captured project version or render the baked take.');
  }
  const race = core.makeRace(game, evaluator);
  function compare([tick, expected]) {
    const actual = race.hashState();
    if (expected !== actual) {
      throw new Diagnostic('RG406', `Replay first diverges at checkpoint tick ${tick}.`, undefined, [
        `Expected digest ${expected}, got ${actual}. The baked take is still available for rendering.`,
      ]);
    }
  }
  for (const [index, input] of data.inputs.entries()) {
    race.step(input);
    const tick = index + 1;
    if (tick % game.tickRate === 0) compare(data.checkpoints[tick / game.tickRate - 1]);
  }
  compare(data.final);
  return { target: name, ticks: race.snapshot().tick, digest: race.hashState(), finishTick: race.snapshot().finishTick };
}

const budgetKeys = ['frames', 'durationMs', 'framePixels', 'subframes', 'samplePixels', 'primaryRays', 'causticPhotons', 'audioFrames'];
const loudnessCorrections = 4;

function renderLimits(project, request) {
  if (project === undefined && request === undefined) return;
  const limits = {};
  for (const [budget, name, code] of [[project, 'riffglass.json renderBudget', 'RG403'], [request, 'budget', 'RG405']]) {
    if (budget === undefined) continue;
    if (!budget || typeof budget !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(budget)) ||
        !Object.keys(budget).length || Object.keys(budget).some(key => !budgetKeys.includes(key) ||
          !Number.isSafeInteger(budget[key]) || budget[key] < 0)) {
      throw new Diagnostic(code, `${name} needs at least one nonnegative safe integer limit from ${budgetKeys.join(', ')}.`);
    }
    for (const [key, value] of Object.entries(budget)) limits[key] = Math.min(limits[key] ?? value, value);
  }
  return limits;
}

// Resolve cuts separately so a delivery limit never charges a contact sheet,
// edit preview or framing check for every frame of the source film.
export function prepareTimeline(project, item, options = {}, checkedPlan) {
  if (item.type !== 'Video') throw new Diagnostic('RG404', `${item.name} is not a video target.`);
  if (options.glbInstances !== undefined && (!options.glb || options.frame === undefined || options.glbInstances !== true)) {
    throw new Diagnostic('RG405', 'Use --glb-instances with --glb and a single --frame.');
  }
  if (options.glbLoop !== undefined && (!options.glb || options.frame !== undefined)) {
    throw new Diagnostic('RG405', 'Use --glb-loop with animated --glb only. Omit --frame.');
  }
  if (options.glbSubdivisions !== undefined && (!options.glb || options.frame !== undefined)) {
    throw new Diagnostic('RG405', 'Use --glb-subdivisions with animated --glb only. Omit --frame.');
  }
  if (options.glb && (options.exr || options.passes || options.pngOnly || options.audioOnly || options.stems ||
      options.loudness !== undefined || options.temporal !== undefined || options.spatial !== undefined || options.shutter !== undefined ||
      options.renderer || options.range !== undefined && options.frame !== undefined)) {
    throw new Diagnostic('RG405', 'Use --glb with an optional --frame, --shot or --range and camera size. Omit picture, sound and renderer options.');
  }
  if (options.passes && !options.exr) throw new Diagnostic('RG405', 'Use --passes with --exr.');
  if (options.exr && (options.pngOnly || options.audioOnly || options.stems || options.loudness !== undefined || ['webgl', 'webgpu'].includes(options.renderer))) {
    throw new Diagnostic('RG405', 'OpenEXR is a software picture delivery. Render the WAV or display copy separately.');
  }
  if ([options.shot, options.frame, options.range].filter(value => value !== undefined).length > 1) {
    throw new Diagnostic('RG405', 'Choose one of a shot, a single frame or a frame range.');
  }
  if (options.stems && !options.audioOnly && (options.frame !== undefined || options.range !== undefined)) {
    throw new Diagnostic('RG405', 'Stems need a full film or an audio-only delivery.');
  }
  const plan = checkedPlan ?? project.plan(item);
  const timeline = core.timeline(plan.value);
  const { fps } = plan;
  const rate = core.asNumber(fps);
  if (rate <= 0 || rate > 240) throw new Diagnostic('RG405', 'Export frame rate must be between 0 and 240 fps (exclusive of zero).');
  const count = Number(core.ceil(core.mul(timeline.duration, fps)));
  if (count > maxVideoFrames || core.compare(timeline.duration, core.fraction(3600n)) > 0) {
    throw new Diagnostic('RG405', 'Delivery is limited to 216,000 frames and 60 minutes.');
  }
  const layout = options.portrait ? 'portrait' : 'landscape';
  const size = pictureSize(options);
  const match = /^(\d{2,4})x(\d{2,4})$/.exec(size);
  const [width, height] = match?.slice(1).map(Number) ?? [];
  if (!width || !height || [width, height].some(value => value < 64 || value > 3840 || value % 2)) {
    throw new Diagnostic('RG405', 'Frame size must use two even dimensions from 64 to 3840, such as 640x360.');
  }
  const quality = pictureQuality(options, width, height);
  if (quality.temporal > 1 && timeline.hasShutter) quality.shutterTrack = true;
  let first = 0;
  let last = count;
  if (options.frame !== undefined) {
    first = Number(options.frame);
    if (!/^\d+$/.test(options.frame) || !Number.isSafeInteger(first) || first >= count) {
      throw new Diagnostic('RG405', `Frame must be between 0 and ${count - 1}.`);
    }
    last = first + 1;
  } else if (options.range !== undefined) {
    const span = /^(\d+):(\d+)$/.exec(options.range);
    [first, last] = span?.slice(1).map(Number) ?? [];
    if (first === undefined || first >= last || last > count) {
      throw new Diagnostic('RG405', `Frame range must be a non-empty half-open START:END within 0:${count}.`);
    }
  }
  let shot;
  if (options.shot !== undefined) {
    shot = timeline.shots.find(({ name }) => name === options.shot);
    if (!shot) {
      throw new Diagnostic('RG405', `${item.name} has no shot named ${options.shot}.`, undefined,
        [timeline.shots.length ? `Named shots: ${timeline.shots.map(({ name }) => name).join(', ')}.` : 'Name one with clip.shot("name").']);
    }
    // A frame belongs to the shot when its time does, so neighbouring shots never share or drop a frame.
    first = Number(core.ceil(core.mul(shot.start, fps)));
    last = Math.min(count, Number(core.ceil(core.mul(shot.end, fps))));
    if (first >= last) throw new Diagnostic('RG405', `Shot ${shot.name} is shorter than one frame at this rate.`);
  }
  const details = { target: item.name, frames: count, rate: core.show(fps), duration: core.show(timeline.duration), width, height,
    ...(options.preset && { preset: options.preset }), quality };
  if (options.frame !== undefined && quality.shutterTrack) {
    details.frameShutterDegrees = timeline.shutterAt(core.frameTime(first, fps)) ?? quality.shutterDegrees;
  }
  if (options.exr) {
    if (quality.rasterSize[0] * quality.rasterSize[1] > 9_000_000) throw new Diagnostic('RG405', 'An OpenEXR sample grid supports up to nine million raster pixels.');
    const boundary = time => Number(core.ceil(core.mul(time, fps)));
    const visible = ({ start, end }) => Math.max(first, boundary(start)) < Math.min(last, boundary(end));
    if (timeline.segments.some(part => visible(part) && !part.clip.tracing) ||
        timeline.overlays.some(part => part.opacity && visible(part))) {
      throw new Diagnostic('RG405', 'OpenEXR needs a traced 3D shot without picture layers. Select a traced frame, shot or range.');
    }
    details.plate = { channels: exrChannels(options.passes), passes: Boolean(options.passes), color: 'linear-srgb', alpha: 'associated' };
  }
  return { plan, timeline, fps, layout, first, last, width, height, details,
    ...(options.glb && options.frame === undefined && { glbSamples: glbSamples(last - first, options.glbSubdivisions, options.glbLoop) }),
    ...(shot && { shot: shot.name }), options: { ...options } };
}

export function prepareRender(project, item, options = {}, checkedPlan) {
  const limits = renderLimits(project.manifest?.renderBudget, options.budget);
  const prepared = prepareTimeline(project, item, options, checkedPlan);
  const { timeline, fps, width, height, first, last, shot } = prepared;
  if (limits) {
    // Charge the selected work before consulting caches or opening any renderer.
    // A worker preparing the same job also checks its own project snapshot.
    const estimate = estimateRender(prepared);
    const over = Object.entries(limits).filter(([key, limit]) => estimate.usage[key] > limit);
    if (over.length) {
      const excess = over.map(([key, limit]) => `${key} ${estimate.usage[key]} > ${limit}`);
      throw new Diagnostic('RG442', `${item.name} exceeds the render budget (${excess.join(', ')}).`, undefined, [
        'Choose a shorter range, a smaller picture or fewer samples.',
        ...(over.some(([key]) => key === 'audioFrames') ? ['Sound includes stems and up to six whole-film passes for loudness.'] : []),
      ]);
    }
    prepared.estimate = { ...estimate, limits };
  }
  if (options.glb) {
    prepared.stage = options.frame !== undefined ? stageForGlb(timeline.sample(core.frameTime(first, fps)), width, height, { instancing: options.glbInstances })
      : motionForGlb(timeline, fps, first, last, width, height, item.name, options.glbSubdivisions, options.glbLoop);
    if (prepared.estimate) prepared.estimate.scene = prepared.stage.description;
  } else if (!options.exr && timeline.subtitles.length && options.frame === undefined && options.range === undefined && !shot && !options.audioOnly) {
    prepared.subtitleStreams = encodeSubtitleSidecars(timeline.subtitles);
  }
  return prepared;
}

// If the entire requested range uses the CPU, even a browser request should
// work on a machine without Chrome and reuse the same verified PNGs.
function onlyTraced({ timeline, first, last, fps }) {
  return timeline.segments.every(({ clip, start, end }) => clip.tracing ||
    core.compare(end, core.frameTime(first, fps)) <= 0 ||
    core.compare(start, core.frameTime(last - 1, fps)) > 0);
}

// WAV output uses absolute sample boundaries. The last picture may extend
// past the authored end, but the audio always stops at the exact edit.
function selectedTime(timeline, fps, first, last, frames) {
  return [core.frameTime(first, fps), last === frames ? timeline.duration : core.frameTime(last, fps)];
}

function audioRange(times) {
  return times.map(time => sampleBoundary(time, audioRate));
}

export function estimateRender(prepared, options = prepared.options ?? {}) {
  if (prepared.estimate) return prepared.estimate;
  const { plan, timeline, fps, details, first, last, layout, width, height } = prepared;
  const times = selectedTime(timeline, fps, first, last, details.frames);
  const span = core.sub(times[1], times[0]);
  const count = last - first;
  const usage = { frames: count, durationMs: Number(core.ceil(core.mul(span, core.fraction(1000n)))),
    framePixels: 0, subframes: 0, samplePixels: 0, primaryRays: 0, causticPhotons: 0, audioFrames: 0 };
  const base = { target: details.target, fingerprint: plan.fingerprint, rate: details.rate, duration: details.duration,
    frames: details.frames, range: [first, last], selectedDuration: core.show(span), usage };
  if (options.glb || prepared.stage) {
    usage.subframes = prepared.glbSamples ?? 0;
    return { ...base, kind: 'glb', width, height, scene: prepared.stage?.description };
  }
  if (options.audioOnly || (!details.plate && options.frame === undefined && options.range === undefined)) {
    const [begin, end] = audioRange(times).map(Number);
    const tracks = 1 + (options.stems ? timeline.audioBuses.length : 0);
    // One peak measurement, up to four limiter corrections and a final measurement.
    const analysisFrames = options.loudness === undefined ? 0 :
      Number(sampleBoundary(timeline.duration, audioRate)) * (2 + loudnessCorrections);
    usage.audioFrames = (end - begin) * tracks + analysisFrames;
    Object.assign(base, { sampleRate: audioRate, sampleRange: [begin, end], tracks,
      pcmBytes: (end - begin) * 4 * tracks, ...(analysisFrames && { analysisFrames }) });
    if (options.audioOnly) return { ...base, kind: 'wave-pcm-s16le' };
  }
  const { quality } = details;
  const subframes = count * quality.temporal;
  // Each exposure stays inside one edit on every visible track, so counting lens
  // views is proportional to the number of edits, even for a feature-length film.
  let lensViews = 0, primaryRays = 0, causticPhotons = 0, layerPixels = 0;
  let rasterPixels = subframes * quality.rasterSize[0] * quality.rasterSize[1];
  function countSamples(track, origin, w, h) {
    const boundary = time => Math.min(last, Math.max(first, Number(core.ceil(core.mul(core.add(origin, time), fps)))));
    for (const { start, end, clip } of track.segments) {
      if (!clip.lens && !clip.tracing) continue;
      const samples = (boundary(end) - boundary(start)) * quality.temporal;
      if (clip.tracing) {
        // A single ray samples both the pixel footprint and the pupil.
        primaryRays += samples * w * h * clip.tracing.samples;
        causticPhotons += samples * (clip.tracing.photons ?? 0);
        continue;
      }
      const views = viewsPerPose(clip.lens, quality.temporal);
      lensViews += samples * views;
      rasterPixels += samples * (views - 1) * w * h;
    }
    for (const { start, end, opacity, rectangle, track: inset } of track.overlays) {
      if (!opacity) continue;
      const { width, height } = graphics.layerBounds(rectangle, w, h);
      if (width <= 0 || height <= 0) continue;
      // work.rasterPixels historically counts the base and extra lens views.
      // Budget the first raster of each visible inset too, even at a fade boundary.
      layerPixels += (boundary(end) - boundary(start)) * quality.temporal * width * height;
      countSamples(inset, core.add(origin, start), width, height);
    }
  }
  countSamples(timeline, core.zero, ...quality.rasterSize);
  Object.assign(usage, { framePixels: width * height, subframes, samplePixels: rasterPixels + layerPixels,
    primaryRays, causticPhotons });
  return { ...base, ...details, layout, renderer: onlyTraced(prepared) ? 'software' : options.renderer ?? 'software',
    kind: details.plate ? 'openexr' : options.frame !== undefined || options.range !== undefined ? 'png' : options.pngOnly ? 'png-wav' : 'mp4',
    work: { frames: count, subframes, ...(lensViews && { lensViews }), ...(primaryRays && { primaryRays }), ...(causticPhotons && { causticPhotons }), rasterPixels,
      ...(details.plate ? { channelBytes: count * width * height * details.plate.channels * 4 } : { rgbaBytes: count * width * height * 4 }) },
    ...(options.frame !== undefined && { sampleTimes: frameExposure(timeline, fps, quality)(first).map(core.show) }),
  };
}

// An OpenEXR sequence is already its own deliverable. Keep one copy of
// each frame across single-frame, range, named-shot and full requests.
function plateJob(project, prepared) {
  const { plan, timeline, fps, layout, first, last, width, height, details, shot } = prepared;
  const cacheKey = hash(JSON.stringify([plan.fingerprint, width, height, details.plate, details.quality]));
  const folder = `build/${plan.item.path.slice(0, -4)}.exr/${cacheKey.slice(0, 24)}`;
  const framePath = i => `${folder}/frame-${String(i).padStart(6, '0')}.exr`;
  const outputs = new Map();
  function cached(i) {
    const path = framePath(i);
    try {
      const expected = project.read(path + '.sha256', 128).toString('utf8');
      const descriptor = fileMetadata(fileInside(project.root, path));
      if (descriptor?.sha256 !== expected) return false;
      outputs.set(path.slice(6), descriptor);
      return true;
    } catch (error) {
      if (error.code === 'RG402' || error.code === 'RG401') return false;
      throw error;
    }
  }
  function write(i, bytes) {
    const path = framePath(i);
    const sha256 = hash(bytes);
    project.write(path, bytes);
    project.write(path + '.sha256', sha256);
    outputs.set(path.slice(6), { size: bytes.length, sha256 });
  }
  const exposure = frameExposure(timeline, fps, details.quality);
  function finish() {
    const manifest = `${folder}/${shot ? 'shot-' + shot + '-' : ''}${first}-${last}.manifest.json`;
    const profile = { ...details, renderer: { backend: 'software' }, layout, kind: 'openexr', range: [first, last],
      ...(shot && { shot }), sequence: folder, cacheKey };
    const entries = [...outputs].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    project.write(manifest, provenance(plan, entries, profile));
    const single = prepared.options.frame !== undefined;
    return { ...profile, manifest, ...(single && { output: framePath(first), frame: first,
      time: core.show(core.frameTime(first, fps)), sampleTimes: exposure(first).map(core.show) }) };
  }
  return { cached, write, finish, exposure };
}

function renderJob(project, prepared, options, renderer) {
  if (prepared.details.plate) return plateJob(project, prepared);
  const { plan, timeline, fps, layout, first, last, width, height, details } = prepared;
  const { spatial, temporal, shutterDegrees } = details.quality;
  const sampled = spatial !== 1 || temporal !== 1;
  const key = hash(JSON.stringify([plan.fingerprint, width, height, renderer, spatial, temporal, shutterDegrees]));
  const folder = `build/_frames/${key.slice(0, 24)}`;
  const framePath = index => `${folder}/frame-${String(index).padStart(6, '0')}.png`;
  const sizing = options.preset ? `.${options.preset}` : sampled && options.size ? `.${options.size}` : '';
  const sampling = sampled ? `.aa${spatial}.t${temporal}-s${shutterDegrees}` : '';
  const profile = renderer.backend === 'webgl2' ? '.webgl' : renderer.backend === 'webgpu' ? '.webgpu' : '';
  const suffix = (options.portrait ? '.portrait' : '') + sizing + sampling + profile;
  const base = prepared.outputBase ? prepared.outputBase + (profile ? '-' + hash(JSON.stringify(renderer)).slice(0, 24) : '') :
    `build/${plan.item.path.slice(0, -4)}${suffix}`;
  const info = { ...details, renderer };
  // Workers, shuffled renderers and cache hits can arrive in any order.
  // Bind an encoded movie to the ordered PNG bytes that it actually used.
  const digests = new Array(last - first);

  function verifiedFrame(index) {
    const name = framePath(index);
    try {
      const verify = project.read(`${name}.sha256`, 128).toString('utf8');
      if (hash(project.read(name, 64 * 1024 * 1024)) !== verify) return false;
      digests[index - first] = verify;
      return verify;
    } catch (error) {
      if (error.code !== 'RG402' && error.code !== 'RG401') throw error;
      return false;
    }
  }

  function write(index, bytes) {
    const name = framePath(index);
    project.write(name, bytes);
    const digest = hash(bytes);
    project.write(`${name}.sha256`, digest);
    digests[index - first] = digest;
    return digest;
  }

  function finish() {
    if (options.frame !== undefined) {
      return { ...info, frame: first, time: core.show(core.frameTime(first, fps)),
        sampleTimes: exposure(first).map(core.show), output: framePath(first) };
    }
    if (options.range !== undefined) return { ...info, range: [first, last], sequence: folder };
    const part = prepared.shot ? [prepared.shot, first, last] : [];
    const level = options.loudness === undefined ? [] : ['loudness', options.loudness];
    if (digests.includes(undefined)) throw new Diagnostic('RG407', 'The renderer did not supply every frame in the delivery.');
    info.frameDigest = hash(digests.join(''));
    const cacheKey = hash(JSON.stringify([key, ...(options.stems ? ['stems'] : []), ...part, ...level, info.frameDigest]));
    return deliver(project, timeline, plan, fps,
      { ...info, ...(prepared.shot && { shot: prepared.shot, range: [first, last] }), layout, sampleRate: audioRate, sequence: folder, cacheKey },
      prepared.shot ? `${base}.${prepared.shot}` : base, framePath(0), options, prepared.subtitleStreams,
      [first, last], digests);
  }

  const exposure = frameExposure(timeline, fps, details.quality);
  return { key, digests, cached: index => Boolean(verifiedFrame(index)), verifiedFrame, write, finish, exposure };
}

function savedRecord(project, path) {
  try {
    return parseJson(project.read(path, 64_000), path);
  } catch (error) {
    if (!['RG401', 'RG402', 'RG403'].includes(error.code)) throw error;
    return undefined;
  }
}

function verifiedDelivery(project, manifest, profile, paths, plan) {
  const previous = savedRecord(project, manifest);
  if (previous?.profile?.cacheKey !== profile.cacheKey || !sameLegal(previous, plan)) return false;
  return paths.every(path => matchesOutput(project, path, previous.outputs?.[path.slice(6)])) ? previous : undefined;
}

function matchesOutput(project, path, entry) {
  if (!Number.isSafeInteger(entry?.size) || entry.size < 0 || !/^[\da-f]{64}$/.test(entry.sha256)) return false;
  try {
    return fileMetadata(fileInside(project.root, path), entry.size)?.sha256 === entry.sha256;
  } catch (error) {
    if (!['RG401', 'RG402', 'ENOENT'].includes(error.code)) throw error;
    return false;
  }
}

// Staged outputs replace the previous delivery only after every new file has been produced,
// so an interrupted job leaves the last validated delivery intact.
function commit(staged) {
  for (const { temporary, filename } of staged) replace(temporary, filename);
  staged.length = 0;
}

function discard(staged) {
  for (const { temporary } of staged) rmSync(temporary, { force: true });
  staged.length = 0;
}

const stagedName = /\.[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.tmp(?:\.\w+)?$/;

// A killed delivery cannot remove its own staging files. The next delivery to the folder does.
function sweepStaged(filename) {
  const folder = dirname(filename);
  for (const name of readdirSync(folder)) {
    if (!stagedName.test(name)) continue;
    const path = join(folder, name);
    try {
      if (Date.now() - lstatSync(path).mtimeMs > 60_000) rmSync(path, { force: true });
    } catch { /* Another delivery already removed it. */ }
  }
}

// A RIFF LIST INFO chunk whose ICOP entry holds the credit line, placed after the samples so the sound still starts at byte 44.
function wavCredit(copyright) {
  if (!copyright) return Buffer.alloc(0);
  const text = Buffer.from(`${copyright}\0`, 'utf8');
  const padded = text.length + text.length % 2;
  const chunk = Buffer.alloc(20 + padded);
  chunk.write('LIST', 0, 'latin1');
  chunk.writeUInt32LE(12 + padded, 4);
  chunk.write('INFOICOP', 8, 'latin1');
  chunk.writeUInt32LE(text.length, 16);
  text.copy(chunk, 20);
  return chunk;
}

function writeMixedAudio(project, path, timeline, first, last, bus, staged, level = {}, copyright) {
  const filename = fileInside(project.root, path, { write: true });
  const temporary = `${filename}.${randomUUID()}.tmp${staged ? '.wav' : ''}`;
  let size = 0;
  const digest = createHash('sha256');
  const meter = createAudioMeter();
  try {
    const descriptor = openSync(temporary, 'wx');
    try {
      const credit = wavCredit(copyright);
      const blocks = (function* () {
        let header = true;
        for (const block of wavBlocks(timeline, audioRate, first, last, { bus, meter, ...level })) {
          if (header && credit.length) block.writeUInt32LE(block.readUInt32LE(4) + credit.length, 4);
          header = false;
          yield block;
        }
        if (credit.length) yield credit;
      })();
      for (const block of blocks) {
        writeFileSync(descriptor, block);
        digest.update(block);
        size += block.length;
      }
    } finally { closeSync(descriptor); }
    if (staged) staged.push({ temporary, filename });
    else replace(temporary, filename);
    return { filename: staged ? temporary : filename, metadata: { size, sha256: digest.digest('hex') }, meter: describeAudioMeter(meter) };
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  } finally {
    if (!staged) rmSync(temporary, { force: true });
  }
}

function audioProfile(base, cacheKey, timeline, first, last, includeStems, loudness) {
  const mix = { kind: 'wave-pcm-s16le', sampleRate: audioRate, channels: 2, sampleRange: [Number(first), Number(last)],
    panLaw: 'linear-stereo-balance', automation: 'linear', clipping: 'hard', buses: timeline.audioBuses,
    ...(loudness !== undefined && { loudnessTarget: loudness }) };
  const stems = includeStems && mix.buses.length ? Object.fromEntries(mix.buses.map(({ name }) =>
    [name, `${base}.stems/${cacheKey.slice(0, 24)}/${name}.wav`])) : undefined;
  return { mix, ...(stems && { stems }) };
}

// The one gain that brings the whole film to a loudness target. It is measured over the whole film, so a range or a
// shot delivered alone sounds as it does in the film. Where that gain would carry a peak, on or between samples, past -1 dBTP a limiter turns
// the peak down, by at most 6 dB; the gain is then raised to make up what the limiter took from the loudness.
function loudnessGain(timeline, target) {
  const measure = gain => {
    const meter = createAudioMeter();
    for (const _ of wavBlocks(timeline, audioRate, 0n, sampleBoundary(timeline.duration, audioRate), { meter, gain, limit: true })) {
      // The mixer fills the meter as it goes.
    }
    return describeAudioMeter(meter);
  };
  const source = wavBlocksPeak(timeline);
  if (source.loudnessLufs === null) return { measuredLufs: null, gainDb: 0, limiterDb: 0, limited: false };
  const ceiling = 10 ** (-1 / 20) / Math.max(...source.truePeak);
  const most = ceiling * 10 ** (6 / 20);
  let gain = Math.min(most, 10 ** ((target - source.loudnessLufs) / 20));
  for (let pass = 0; gain > ceiling && pass < loudnessCorrections; pass++) {
    const short = target - measure(gain).loudnessLufs;
    if (Math.abs(short) < 0.05 || (short > 0 && gain === most)) break;
    gain = Math.min(most, gain * 10 ** (short / 20));
  }
  const gainDb = Number((20 * Math.log10(gain)).toFixed(2));
  const reached = measure(10 ** (gainDb / 20)).loudnessLufs;
  return { measuredLufs: source.loudnessLufs, gainDb, limiterDb: Number(Math.max(0, 20 * Math.log10(gain / ceiling)).toFixed(2)),
    limited: target - reached > 0.1 };
}

function wavBlocksPeak(timeline) {
  const meter = createAudioMeter();
  for (const _ of wavBlocks(timeline, audioRate, 0n, sampleBoundary(timeline.duration, audioRate), { meter })) {
    // The mixer fills the meter as it goes.
  }
  return describeAudioMeter(meter);
}

function writeAudioMix(project, audio, timeline, first, last, stems, staged, target, copyright) {
  const loudness = target === undefined ? undefined : { targetLufs: target, ...loudnessGain(timeline, target) };
  const level = loudness ? { gain: 10 ** (loudness.gainDb / 20), limit: loudness.limiterDb > 0 } : {};
  const master = writeMixedAudio(project, audio, timeline, first, last, undefined, staged, level, copyright);
  const outputs = [[audio.slice(6), master.metadata]];
  const meters = { master: master.meter, ...(loudness && { loudness }) };
  if (stems) {
    meters.stems = Object.fromEntries(Object.entries(stems).map(([name, path]) => {
      const result = writeMixedAudio(project, path, timeline, first, last, name, staged, level, copyright);
      outputs.push([path.slice(6), result.metadata]);
      return [name, result.meter];
    }));
  }
  return { filename: master.filename, outputs, meters };
}

function deliverAudioRange(project, { timeline, plan, first, last, fps, details }, options) {
  const full = first === 0 && last === details.frames;
  const base = `build/${plan.item.path.slice(0, -4)}.mix${full ? '' : `.${first}-${last}`}`;
  const output = `${base}.wav`;
  const manifest = `${base}.manifest.json`;
  const [begin, end] = audioRange(selectedTime(timeline, fps, first, last, details.frames));
  const profile = {
    kind: 'wave-pcm-s16le', rate: details.rate, sampleRate: audioRate, channels: 2, range: [first, last],
    sampleRange: [Number(begin), Number(end)],
    cacheKey: hash(JSON.stringify([plan.fingerprint, first, last, audioRate, 'wave-pcm-s16le', Boolean(options.stems),
      ...(options.loudness === undefined ? [] : ['loudness', options.loudness])])),
  };
  Object.assign(profile, audioProfile(base, profile.cacheKey, timeline, begin, end, options.stems, options.loudness));
  const delivery = {
    target: details.target, frames: details.frames, rate: details.rate, duration: details.duration,
    ...profile, sampleFrames: Number(end - begin), output, audio: output, manifest,
  };
  const previous = verifiedDelivery(project, manifest, profile, [output, ...Object.values(profile.stems ?? {})], plan);
  if (previous) return { ...delivery, meters: previous.profile.meters, reusedDelivery: true };
  const { outputs, meters } = writeAudioMix(project, output, timeline, begin, end, profile.stems, undefined, options.loudness, copyrightLine(plan.legal));
  project.write(manifest, provenance(plan, outputs, { ...profile, meters }));
  return { ...delivery, meters, reusedDelivery: false };
}

const subtitleFiles = base => ({ vtt: `${base}.vtt`, srt: `${base}.srt` });
const clipsWithAlpha = new Set(['transparent', 'shape', 'label', 'still', 'footage', 'imageSequence']);

export function encodeColorFilter(alpha) {
  const linear = 'if(lte(val/maxval,0.04045),val/12.92,maxval*pow((val/maxval+0.055)/1.055,2.4))';
  const toLinear = ['r', 'g', 'b'].map(channel => `${channel}='${linear}'`).join(':');
  return [
    ...(alpha ? ['format=gbrap16le', `lutrgb=${toLinear}`, 'premultiply=inplace=1'] : []),
    'scale=out_color_matrix=bt709:out_range=tv', 'format=yuv444p10le',
    `colorspace=iall=bt709:itrc=${alpha ? 'linear' : 'iec61966-2-1'}:irange=tv:all=bt709:range=tv:format=yuv420p`,
  ].join(',');
}

function writeSubtitles(project, files, streams) {
  return Object.entries(files).map(([format, path]) => {
    const bytes = streams[format];
    project.write(path, bytes);
    return [path.slice(6), { size: bytes.length, sha256: hash(bytes) }];
  });
}

function retireSubtitles(project, base, manifest) {
  const manifests = [savedRecord(project, manifest), savedRecord(project, `${base}.subtitles.manifest.json`)];
  for (const path of Object.values(subtitleFiles(base))) {
    if (!manifests.some(record => matchesOutput(project, path, record?.outputs?.[path.slice(6)]))) continue;
    const file = fileInside(project.root, path, { write: true });
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) rmSync(file, { force: true });
  }
}

export function exportSubtitles(project, item) {
  if (item.type !== 'Video') throw new Diagnostic('RG404', `${item.name} is not a video target.`);
  const plan = project.plan(item);
  const timeline = core.timeline(plan.value);
  if (!timeline.subtitles.length) throw new Diagnostic('RG439', 'This video has no timed subtitle cues.');
  const streams = encodeSubtitleSidecars(timeline.subtitles);
  const base = `build/${item.path.slice(0, -4)}`;
  const subtitles = subtitleFiles(base);
  const manifest = `${base}.subtitles.manifest.json`;
  const profile = { kind: 'subtitle-sidecars', cacheKey: hash(JSON.stringify([plan.fingerprint, 'subtitle-sidecars'])) };
  const result = { target: item.name, cues: timeline.subtitles.length, subtitles, manifest };
  if (verifiedDelivery(project, manifest, profile, Object.values(subtitles), plan)) return { ...result, reusedDelivery: true };
  const outputs = writeSubtitles(project, subtitles, streams);
  project.write(manifest, provenance(plan, outputs, profile));
  return { ...result, reusedDelivery: false };
}

// The image2 reader can stop at a missing frame or read a valid replacement PNG
// long after that frame passed its first check. Hash the actual compressed packets
// in the same FFmpeg process, before installing the staged movie or mix.
function checkEncoderInput(report, first, digests) {
  let index = 0;
  for (const [, digest] of report.matchAll(/^\s*0,.*?,\s*([a-f0-9]{64})\b/gm)) {
    if (digests[index] !== digest) {
      throw new Diagnostic('RG407', `Frame ${first + index} changed before encoding. Render again to recover the sequence.`);
    }
    index++;
  }
  if (index !== digests.length) {
    throw new Diagnostic('RG407', `FFmpeg read ${index} of ${digests.length} frames. Check frame ${first + index} and render again.`);
  }
}

function deliver(project, timeline, plan, fps, profile, base, firstFrame, options, subtitleStreams, [first, last], digests) {
  const audio = `${base}.wav`;
  const output = `${base}.mp4`;
  const manifest = `${base}.video.manifest.json`;
  const paths = options.pngOnly ? [audio] : [audio, output];
  const [begin, end] = audioRange(selectedTime(timeline, fps, first, last, profile.frames));
  Object.assign(profile, audioProfile(base, profile.cacheKey, timeline, begin, end, options.stems, options.loudness));
  if (!options.pngOnly) {
    profile.mix.videoAudioCodec = 'aac-lc';
    profile.video = { codec: 'h264', pixelFormat: 'yuv420p', primaries: 'bt709', transfer: 'bt709', matrix: 'bt709',
      range: 'limited', alphaBackdrop: '#000000',
      premultiply: profile.renderer.backend === 'custom' || timeline.segments.some(({ clip }) => clipsWithAlpha.has(clip.kind)) };
  }
  paths.push(...Object.values(profile.stems ?? {}));
  const subtitles = subtitleStreams && subtitleFiles(base);
  if (subtitles) paths.push(...Object.values(subtitles));
  const delivery = { ...profile, audio, ...(options.pngOnly ? {} : { output }), ...(subtitles && { subtitles }), manifest };
  const previous = verifiedDelivery(project, manifest, profile, paths, plan);
  if (previous) return { ...delivery, meters: previous.profile.meters, reusedDelivery: true };
  const staged = [];
  try {
    sweepStaged(fileInside(project.root, audio, { write: true }));
    const { filename: audioFile, outputs, meters } = writeAudioMix(project, audio, timeline, begin, end, profile.stems, staged, options.loudness, copyrightLine(plan.legal));
    if (!options.pngOnly) {
      const filename = fileInside(project.root, output, { write: true });
      const temporary = `${filename}.${randomUUID()}.tmp.mp4`;
      staged.push({ temporary, filename });
      const result = spawnSync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-xerror', '-nostdin', '-y',
        '-framerate', core.show(fps), '-start_number', String(first), '-start_number_range', '1',
        // Stop reading pictures a quarter frame into the first one that belongs to the next shot; FFmpeg keeps a picture that ends by then.
        '-t', ((last - first + 0.25) / core.asNumber(fps)).toFixed(6),
        '-i', join(dirname(fileInside(project.root, firstFrame, { write: true })), 'frame-%06d.png'),
        '-i', audioFile, '-vf', encodeColorFilter(profile.video.premultiply),
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '17', '-colorspace', 'bt709',
        '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
        '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '160k', '-movflags', '+faststart',
        ...(copyrightLine(plan.legal) ? ['-metadata', `copyright=${copyrightLine(plan.legal)}`] : []), temporary,
        '-map', '0:v:0', '-c:v', 'copy', '-frames:v', String(last - first), '-f', 'framehash', '-hash', 'sha256', 'pipe:1',
      ], { encoding: 'utf8', maxBuffer: 1024 * 1024 + digests.length * 160 });
      if (result.error?.code === 'ENOENT') throw new Diagnostic('RG407', 'MP4 needs FFmpeg on PATH. Reuse the frames with render --png-only or install FFmpeg with libx264.');
      if (result.error || result.status !== 0) {
        const banner = spawnSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8' }).stdout ?? '';
        throw new Diagnostic('RG407', ffmpegTooOld(banner)
          ? `This FFmpeg is ${ffmpegRelease(banner)}; MP4 delivery needs ${ffmpegMinimum.join('.')} or later. Install a newer one, or reuse the frames with render --png-only.`
          : 'FFmpeg could not encode the delivery.', undefined, [result.stderr?.trim() || result.error?.message || 'The encoder exited early.']);
      }
      checkEncoderInput(result.stdout, first, digests);
      const encoded = fileMetadata(temporary);
      if (!encoded) throw new Diagnostic('RG407', 'The encoded MP4 changed before it could be delivered.');
      outputs.push([output.slice(6), encoded]);
    }
    commit(staged);
    if (subtitles) outputs.push(...writeSubtitles(project, subtitles, subtitleStreams));
    else retireSubtitles(project, base, manifest);
    project.write(manifest, provenance(plan, outputs, { ...profile, meters }));
    return { ...delivery, meters, reusedDelivery: false };
  } finally {
    discard(staged);
  }
}

// The caller supplies the complete display image. Riffglass owns timing,
// audio, frame checksums and delivery. Keep the renderer version in every
// key so plug-ins cannot alias a native renderer or one another.
const activeRenders = new Set();
export async function deliverWith(project, item, plan, {
  key, frame, size, portrait, shot, loudness, stems, pngOnly, order, signal, progress, budget, ...extra
} = {}) {
  if (Object.keys(extra).length) throw new Diagnostic('RG405', 'Unsupported custom delivery option. Select a full film or a named shot.');
  if (typeof key !== 'string' || !key.trim() || key.length > 256 || typeof frame !== 'function' ||
      (progress !== undefined && typeof progress !== 'function')) {
    throw new Diagnostic('RG405', 'Provide a renderer key of 1–256 characters, a frame function and an optional progress function.');
  }
  if (loudness !== undefined && (!Number.isFinite(loudness) || loudness < -40 || loudness > -5)) {
    throw new Diagnostic('RG405', 'Choose a loudness from -40 to -5 LUFS.');
  }
  signal?.throwIfAborted();
  const options = { size, portrait, shot, loudness, stems, pngOnly, budget };
  const prepared = prepareRender(project, item, options, plan);
  const { first, last, width, height, fps } = prepared;
  const indices = frameOrder(first, last, order);
  const id = hash(key).slice(0, 24);
  prepared.outputBase = `build/${item.path.slice(0, -4)}.custom-${id}.${width}x${height}`;
  const output = join(project.root, prepared.outputBase);
  if (activeRenders.has(output)) throw new Diagnostic('RG405', 'Another delivery with the same renderer key is already running here.');
  activeRenders.add(output);
  try {
    const job = renderJob(project, prepared, options, { backend: 'custom', key });
    let reusedFrames = 0, completed = 0;
    for (const index of indices) {
      signal?.throwIfAborted();
      const verified = job.verifiedFrame(index);
      const time = core.frameTime(index, fps);
      const request = { index, width, height, time: core.show(time), seconds: core.asNumber(time) };
      if (verified) {
        reusedFrames++;
      } else {
        const picture = await frame({ ...request });
        signal?.throwIfAborted();
        job.write(index, frameInput(picture, request));
      }
      ++completed;
      if (progress) await progress({ ...request, completed, total: indices.length, reused: Boolean(verified) });
    }
    signal?.throwIfAborted();
    return { ...job.finish(), reusedFrames };
  } finally {
    activeRenders.delete(output);
  }
}

export function render(project, item, options = {}) {
  return renderPrepared(project, prepareRender(project, item, options), options);
}

function writeScene(project, { stage, plan, width, height, first, last, fps, details }) {
  const stamp = value => String(value).padStart(6, '0');
  const animated = Boolean(stage.description.animation);
  const part = animated ? { range: [first, last], frames: last - first, rate: core.show(fps) } :
    { frame: first, time: core.show(core.frameTime(first, fps)) };
  const suffix = animated ? `clip-${stamp(first)}-${stamp(last)}` : 'frame-' + stamp(first);
  const steps = stage.description.animation?.subdivisions;
  const loop = stage.description.animation?.loop;
  const base = `${plan.item.path.slice(0, -4)}.scene/${width}x${height}/${suffix}${steps ? '.sub' + steps : ''}${loop ? '.loop' : ''}${stage.description.instancing ? '.instances' : ''}`;
  const name = base + '.glb';
  const manifest = `build/${base}.manifest.json`;
  const bytes = stage.encode(copyrightLine(plan.legal));
  const sha256 = hash(bytes);
  const scene = stage.description;
  project.write('build/' + name, bytes);
  project.write(manifest, provenance(plan, [[name, { size: bytes.length, sha256 }]], 'glb-scene', { ...scene, ...part, width, height }));
  return { target: details.target, kind: 'glb', ...part, width, height, scene, output: 'build/' + name, sha256, manifest };
}

export function renderPrepared(project, prepared, options = {}) {
  if (prepared.stage) return writeScene(project, prepared);
  if (options.audioOnly) return deliverAudioRange(project, prepared, options);
  const { first, last } = prepared;
  const job = renderJob(project, prepared, options, { backend: 'software' });
  let missing = [];
  for (let index = first; index < last; index++) if (!job.cached(index)) missing.push(index);
  const prior = reuseShots(project, prepared, job, missing);
  if (prior?.reused) missing = missing.filter(index => !job.digests[index]);
  // The first frame is drawn here and timed: a render that will take seconds is shared among processor cores.
  let drawn = new Set();
  if (missing.length) {
    const began = performance.now();
    job.write(missing[0], softwareFrame(prepared, job.exposure, missing[0]));
    drawn.add(missing[0]);
    if ((performance.now() - began) * (missing.length - 1) > 3000 || Number(process.env.RIFFGLASS_RENDER_WORKERS) >= 2) {
      drawn = drawTogether(project, prepared, missing.slice(1), (index, bytes) => job.write(index, bytes)).add(missing[0]);
    }
  }
  for (const index of missing) {
    if (!drawn.has(index)) job.write(index, softwareFrame(prepared, job.exposure, index));
  }
  const delivery = job.finish();
  prior?.publish();
  return { ...delivery, reusedFrames: last - first - missing.length,
    ...(prior?.reused && { reusedFromRevision: prior.reused }) };
}

// One frame of the software renderer as PNG or OpenEXR bytes.
export function softwareFrame(prepared, exposure, index) {
  const { width, height, fps, timeline, details: { quality } } = prepared;
  if (prepared.details.plate) return plateExr(timeline, exposure(index), width, height, quality, index, fps, prepared.details.plate.passes, graphics.rayTools);
  return quality.spatial > 1 || quality.temporal > 1 ? sampledPng(timeline, exposure(index), width, height, quality) :
    framePng(timeline.sample(core.frameTime(index, fps)), width, height);
}

// What must agree between two loads of a project for their frames to be the same pictures.
export const renderIdentity = ({ plan, first, last, width, height, details }) =>
  JSON.stringify([plan.fingerprint, first, last, width, height, details.quality, details.plate]);

// Draws frames on several processor cores at once and hands each to `write` on this thread, in any order.
// Each worker loads the project from disk; if what it loads is not this render (the project is held in memory
// with unsaved edits, say) or a worker fails, the frames not yet written are left for the caller.
// RIFFGLASS_RENDER_WORKERS sets the number of workers, and 2 or more shares even a short render; 1 or less turns this off.
function drawTogether(project, prepared, missing, write) {
  const done = new Set();
  const asked = process.env.RIFFGLASS_RENDER_WORKERS;
  let count = Math.min(missing.length >> 1, asked === undefined ? Math.min(8, availableParallelism() - 1) : Number(asked) || 0);
  if (prepared.details.plate) {
    // Reserve space for pixel sums, auxiliary planes and a compressed
    // buffer in transit as well as the worker's meshes and VM.
    const bytes = 256_000_000 + prepared.width * prepared.height *
      (16 * prepared.details.quality.spatial ** 2 + (prepared.details.plate.passes ? 64 : 0) + 12 * prepared.details.plate.channels);
    count = Math.min(count, Math.floor((process.availableMemory?.() ?? 4_000_000_000) * 0.6 / bytes));
  }
  if (count < 2 || !isMainThread) return done;
  // [0] counts progress updates and messages sent, [1] is the next position in `missing` to take, [2] is set to stop the workers.
  const shared = new Int32Array(new SharedArrayBuffer(12));
  const workers = [];
  const ports = [];
  for (let slot = 0; slot < count; slot++) {
    const { port1, port2 } = new MessageChannel();
    ports.push(port1);
    workers.push(new Worker(new URL('./render-worker.mjs', import.meta.url), {
      workerData: { kind: 'riffglass.frame-worker', root: project.root, target: prepared.details.target, options: prepared.options, identity: renderIdentity(prepared),
        missing, shared, port: port2 },
      transferList: [port2],
    }));
  }
  let seen = 0;
  let open = count;
  let heard = performance.now();
  const listen = keep => {
    Atomics.wait(shared, 0, seen, 1000);
    if (Atomics.load(shared, 0) !== seen) heard = performance.now();
    seen = Atomics.load(shared, 0);
    for (const port of ports) {
      for (let message = receiveMessageOnPort(port); message; message = receiveMessageOnPort(port)) {
        const { index, bytes, stopped } = message.message;
        if (stopped) open--;
        else if (keep && !done.has(index)) {
          write(index, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
          done.add(index);
        }
      }
    }
  };
  try {
    // Ten minutes without a frame from any worker is taken as a worker lost without a word.
    while (open > 0 && done.size < missing.length && performance.now() - heard < 600_000) listen(true);
  } finally {
    // Workers are asked to stop and leave by themselves. Node 22 can crash the whole process when a worker
    // is terminated while still loading its modules, so only one that stays silent for a minute is terminated.
    Atomics.store(shared, 2, 1);
    heard = performance.now();
    while (open > 0 && performance.now() - heard < 60_000) listen(false);
    for (const worker of workers) open > 0 ? worker.terminate() : worker.unref();
    for (const port of ports) port.close();
  }
  return done;
}

export { renderBrowser as renderWebGL, renderPreparedBrowser as renderPreparedWebGL };
export async function renderBrowser(project, item, options = {}) {
  const renderer = options.renderer === 'webgpu' ? 'webgpu' : 'webgl';
  if (options.audioOnly) throw new Diagnostic('RG405', 'WAV-only delivery does not need ' + (renderer === 'webgl' ? 'WebGL.' : 'WebGPU.'));
  return renderPreparedBrowser(project, prepareRender(project, item, { ...options, renderer }), { ...options, renderer });
}

export async function renderPreparedBrowser(project, prepared, options = {}) {
  if (onlyTraced(prepared)) return { ...renderPrepared(project, prepared, options), browserStarted: false };
  const { first, last, width, height } = prepared;
  const { quality } = prepared.details;
  const gpu = options.renderer === 'webgpu';
  const backend = gpu ? 'webgpu' : 'webgl2';
  const { key } = offlineDriver(options.renderer);
  const selector = hash(JSON.stringify([prepared.plan.fingerprint, quality.rasterSize, options.chrome ?? null, backend, key]));
  const record = `build/_frames/${selector.slice(0, 24)}.renderer.json`;
  const existing = savedRecord(project, record);
  if (existing?.backend === backend && typeof existing.chrome === 'string' &&
      typeof existing.device === 'string' && (key !== 'mesa' || /llvmpipe/i.test(existing.device)) &&
      typeof existing.canvas === 'string' &&
      Number.isSafeInteger(existing.samples)) {
    const job = renderJob(project, prepared, options, existing);
    let index = first;
    while (index < last && job.cached(index)) index++;
    if (index === last) return { ...job.finish(), reusedFrames: last - first, browserStarted: false };
  }

  const browser = await openOfflineBrowser(width, height, options.chrome, { ...quality, renderer: options.renderer });
  const profile = {
    ...browser.profile, ...(prepared.timeline.overlays.length ? { layeredCompositing: 'software-linear-srgb' } : {}),
    ...(gpu && prepared.timeline.segments.some(({ clip }) => clip.raceScene) && { chase: 'software' }),
    ...(!gpu && prepared.timeline.segments.some(({ clip }) => clip.raceScene && graphics.requiresSoftwareRace(clip.raceScene)) && {
      texturedChase: 'software',
    }),
  };
  const job = renderJob(project, prepared, options, profile);
  const batch = [];
  const plain = [];
  let reusedFrames = 0;
  async function flush() {
    const rendered = await browser.render(batch.flatMap(entry => entry.scenes));
    for (const [position, { index }] of batch.entries()) job.write(index, rendered[position]);
    batch.length = 0;
  }

  try {
    project.write(record, json(profile));
    for (let index = first; index < last; index++) {
      if (job.cached(index)) {
        reusedFrames++;
        continue;
      }
      const scenes = job.exposure(index).map(time => prepared.timeline.sample(time));
      const kind = scenes[0].kind;
      if (scenes.every(scene => scene.kind === kind && ((kind === 'scene3d' && !scene.tracing) ||
          (!gpu && kind === 'race' && !graphics.requiresSoftwareRace(scene.game))))) {
        if (batch.length && batch[0].scenes[0].kind !== kind) await flush();
        batch.push({ index, scenes });
        if (batch.length * quality.temporal >= 8) await flush();
      } else plain.push(index);
    }
    if (batch.length) await flush();
  } finally {
    await browser.close();
  }
  // Frames outside the selected browser profile (layered pictures, say) come from the film renderer, shared among cores like any other render.
  let drawn = new Set();
  if (plain.length) {
    const began = performance.now();
    job.write(plain[0], softwareFrame(prepared, job.exposure, plain[0]));
    drawn.add(plain[0]);
    if ((performance.now() - began) * (plain.length - 1) > 3000 || Number(process.env.RIFFGLASS_RENDER_WORKERS) >= 2) {
      drawn = drawTogether(project, prepared, plain.slice(1), (index, bytes) => job.write(index, bytes)).add(plain[0]);
    }
  }
  for (const index of plain) if (!drawn.has(index)) job.write(index, softwareFrame(prepared, job.exposure, index));
  return { ...job.finish(), reusedFrames, browserStarted: true };
}
