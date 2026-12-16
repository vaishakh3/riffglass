// Read-only delivery check for the stage-template Beacon task. The host must
// build Beacon and render the full BeaconFilm before asking for a score.
import { resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { Quaternion } from 'three';
import { encodeGlb, graphics, meshBuffers } from '../../src/artifacts.mjs';
import { copyrightLine } from '../../src/credits.mjs';
import { framing } from '../../src/framing.mjs';
import { prepareTimeline } from '../../src/jobs.mjs';
import { core, hash, inputsMatch, loadProject, parseJson } from '../../src/project.mjs';
import { verifyFilm } from '../../src/verify-film.mjs';
import { verifyModel } from './judge.mjs';

function requireThat(ok, reason) {
  if (!ok) throw Error(reason);
}

// Match geometry and paint before testing the same object's orientation in
// world and camera coordinates. A camera orbit alone only changes the latter.
function inspectTurn(mesh, prepared) {
  const { timeline, fps, details } = prepared;
  requireThat(details.duration === '2' && details.rate === '30' && details.frames === 60,
    'BeaconFilm must be exactly 2 seconds at 30 fps.');
  const samples = [];
  let subject, start, relative, worldDegrees = 0, viewDegrees = 0;
  for (const frame of [0, 7, 15, 22, 30, 37, 45, 52, 59]) {
    const scene = timeline.sample(core.frameTime(frame, fps));
    const object = scene.kind === 'scene3d' && scene.objects.find(o =>
      (subject === undefined || o.id === subject) && equal(o.instance?.mesh ?? o.mesh, mesh));
    requireThat(object, `Show the exported Beacon mesh under one object ID at frame ${frame}.`);
    subject = object.id;
    const row = framing({ ...prepared, first: frame, last: frame + 1 }, { subject, clearance: 0 }).samples[0];
    requireThat(row.subject?.visible >= 4, `Beacon is not clearly visible at frame ${frame}.`);
    const world = new Quaternion(...core.rotation(object.yaw, object.instance?.spin));
    const camera = new Quaternion(...core.basisTurn(graphics.cameraBasis(scene.view)));
    const view = camera.invert().multiply(world);
    start ??= world;
    relative ??= view;
    worldDegrees = Math.max(worldDegrees, start.angleTo(world) * 180 / Math.PI);
    viewDegrees = Math.max(viewDegrees, relative.angleTo(view) * 180 / Math.PI);
    samples.push({ frame, visible: row.subject.visible, yaw: object.yaw });
  }
  requireThat(worldDegrees >= 1 && viewDegrees >= 1, 'Show at least one degree of Beacon rotation in world and camera space.');
  return { subject, worldDegrees, viewDegrees, samples };
}

function record(project, path, plan) {
  const data = parseJson(project.read(path, 2 * 1024 * 1024), path);
  const editable = plan.item.type === 'Mesh' && data?.profile === 'glb-editable';
  const fingerprint = editable ? hash(plan.fingerprint + '/glb-editable') : plan.fingerprint;
  requireThat(data?.format === 'riffglass.artifacts/1' && data.target === plan.item.id &&
    data.fingerprint === fingerprint && equal(data.inputs, plan.inputs), `Missing or stale evidence in ${path}.`);
  return data;
}

async function checkModel(project, plan) {
  const data = record(project, 'build/models/beacon.mesh.manifest.json', plan);
  const output = data.outputs?.[plan.item.path];
  const bytes = project.read('build/' + plan.item.path, 8 * 1024 * 1024);
  requireThat(['glb-static', 'glb-editable'].includes(data.profile) && output?.size === bytes.length &&
    output.sha256 === hash(bytes), 'Beacon GLB size, profile or digest changed.');
  // Bounds, colors and triangle count alone can match an unrelated model.
  const current = encodeGlb(meshBuffers(plan.value), plan.item.name, copyrightLine(plan.legal),
    { editable: data.profile === 'glb-editable' });
  requireThat(bytes.equals(current), 'The delivered GLB differs from the current mesh.');
  return verifyModel(bytes, plan.value);
}

async function checkFilm(project, prepared, mesh, result) {
  const path = 'build/films/beacon.video.manifest.json';
  const { plan } = prepared;
  const { profile } = record(project, path, plan);
  requireThat(profile?.target === 'BeaconFilm' && profile.renderer?.backend === 'software' &&
    profile.frames === 60 && profile.rate === '30' && profile.duration === '2' && !profile.shot,
    'Expected the full software movie for BeaconFilm.');
  const { width, height, renderer } = profile;
  const actual = prepareTimeline(project, plan.item, { size: `${width}x${height}` }, plan);
  const { spatial, temporal, shutterDegrees } = actual.details.quality;
  // Same sequence identity as renderJob, independent of the movie filename.
  const key = hash(JSON.stringify([plan.fingerprint, width, height, renderer, spatial, temporal, shutterDegrees]));
  requireThat(profile.sequence === 'build/_frames/' + key.slice(0, 24) && equal(profile.quality, actual.details.quality),
    'The cached sequence does not belong to the current BeaconFilm render.');
  if (width !== prepared.width || height !== prepared.height) result.motion = inspectTurn(mesh, actual);
  const { output, video, audio, comparison, sha256, warnings } = await verifyFilm(project.root, path, { compare: true });
  requireThat(output === 'build/films/beacon.mp4' && video.frames === 60 && video.rate === '30' &&
    audio.samples === 96000 && audio.comparedSamples === 96000 && comparison.digestInManifest &&
    comparison.frameDigest === profile.frameDigest && comparison.minSSIM >= 0.9,
    'Decoded BeaconFilm, source frames or audio do not match.');
  const pictures = new Set(result.motion.samples.map(({ frame }) =>
    project.read(`${profile.sequence}/frame-${String(frame).padStart(6, '0')}.png.sha256`, 128).toString()));
  requireThat(pictures.size > 1, 'All sampled movie pictures are identical.');
  return { output, sha256, ...video, ...comparison, samples: audio.samples, comparedSamples: audio.comparedSamples, warnings };
}

export async function verifyBeacon(projectDirectory) {
  const result = { passed: false, errors: [] };
  let stage = 'project';
  try {
    const files = new Map();
    const project = loadProject(projectDirectory, new Map(), { observeRead(path, bytes) {
      const sha256 = hash(bytes);
      requireThat(!files.has(path) || files.get(path).sha256 === sha256, 'Project changed during verification.');
      files.set(path, { sha256, size: bytes.length });
    } });
    // DockReview needs a recorded take, so only check that export as before.
    for (const name of ['KineticSignal', 'DockingBay', 'SignalBroadcast', 'SignalScope']) project.plan(project.target(name));
    project.target('DockReview');
    const asset = project.target('Beacon'), film = project.target('BeaconFilm');
    requireThat(asset.type === 'Mesh' && asset.path === 'models/beacon.glb' &&
      film.type === 'Video' && film.path === 'films/beacon.mp4', 'Expected Beacon and BeaconFilm at the requested paths.');
    stage = 'asset';
    const model = project.plan(asset), mesh = model.value;
    const [low, high] = graphics.bounds(mesh)[1];
    const colors = new Set(mesh.map(part => part.color.toLowerCase())).size;
    requireThat(mesh.length >= 3 && colors >= 2 && high - low >= 1 - 1e-7 && high - low <= 4 + 1e-7,
      'Beacon needs at least three pieces, two colors and a height of 1 to 4 metres.');
    result.asset = { height: high - low, pieces: mesh.length, colors };
    stage = 'motion';
    const prepared = prepareTimeline(project, film);
    result.motion = inspectTurn(mesh, prepared);
    stage = 'glb';
    result.glb = await checkModel(project, model);
    stage = 'film';
    result.mp4 = await checkFilm(project, prepared, mesh, result);
    requireThat(inputsMatch(project.root, files), 'Project changed during verification.');
    result.passed = true;
  } catch (error) {
    const message = error.message.replaceAll(resolve(projectDirectory), '<project>').slice(0, 500);
    result.failure = { stage, message, ...(error.code && { code: error.code }) };
    result.errors.push(message);
  }
  return result;
}
