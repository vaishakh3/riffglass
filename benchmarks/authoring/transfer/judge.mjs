// One isolated process per request. The pilot closes over its own three
// cases, so retain its private source guard, shot inspector and delivery path
// here without changing that host or modifying the pilot's brief registry.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { briefs as pilot, stripFence, verifyModel } from '../judge.mjs';
import { taskFor, inspectGeometry } from './geometry.mjs';
import { signatures, revisionErrors, verifyPaint } from './evidence.mjs';
import { composeModel } from '../../../src/model-plan.mjs';
import { core, hash, json, loadProject } from '../../../src/project.mjs';
import { initializeProject } from '../../../src/templates.mjs';
import { builtins } from '../../../src/builtins.mjs';
import { parse, tokenize } from '../../../src/parser.mjs';
import { framePng } from '../../../src/artifacts.mjs';
import { build, prepareRender, renderPrepared } from '../../../src/jobs.mjs';
import { framing } from '../../../src/framing.mjs';
import { verifyFilm } from '../../../src/verify-film.mjs';

const limits = pilot.trials;
const near = (a, b, tolerance = 1e-7) => Math.abs(a - b) <= tolerance;
const rounded = value => Number(value.toFixed(6));
const millis = start => Math.round(performance.now() - start);

// The generated entry point is the only permitted program input. Use language
// tokens so text inside a string or comment cannot activate these guards.
const excluded = new Set([...Object.keys(builtins).filter(k => builtins[k].effect),
  'pathTraced', 'withLens', 'withShadowMaps', 'withMist', 'underwater', 'withSurface']);
function restrict(source) {
  if (Buffer.byteLength(source) > limits.sourceBytes) throw Error('Source exceeds the 16 KiB checker budget.');
  for (const decl of parse('main.rg', source)) {
    if (['input', 'use'].includes(decl.kind)) throw Error('Use one self-contained file without dependencies or input.');
  }
  for (const t of tokenize('main.rg', source)) {
    if (t.kind === 'name' && excluded.has(t.value)) throw Error(`${t.value} is outside this simple solid preview budget.`);
  }
}

function inspectFilm(mesh, prepared, result, root) {
  const { timeline, fps, width, height, last } = prepared;
  const errors = new Set();
  if (core.show(timeline.duration) !== '2' || core.show(fps) !== '24' || last !== 48) {
    errors.add('Film needs 2s at 24fps, exactly 48 frames.');
  }
  if (timeline.segments.length !== 1 || timeline.segments[0]?.clip.kind !== 'scene3d' || timeline.overlays.length) {
    errors.add('Use one 3D shot.');
  }
  if (errors.size) {
    result.errors.push(...errors);
    return;
  }
  let camera;
  const images = new Set(), samples = [], same = new WeakMap();
  for (const fraction of limits.shots) {
    const frame = Math.floor(last * fraction), scene = timeline.sample(core.frameTime(frame, fps));
    if (scene.kind !== 'scene3d' || scene.objects.length !== 1 || scene.objects[0].id !== 'product') {
      errors.add('Show one 3D object with ID product.');
      break;
    }
    const obj = scene.objects[0];
    if (!same.has(obj.mesh)) same.set(obj.mesh, isDeepStrictEqual(mesh, obj.mesh));
    if (!same.get(obj.mesh)) {
      errors.add('Use the exported Model mesh unchanged.');
      break;
    }
    if (!obj.position.every(n => near(n, 0)) || !near(obj.scale, 1)) errors.add('Center product at the origin at scale 1.');
    camera ??= scene.view;
    if (!isDeepStrictEqual(camera, scene.view)) errors.add('Use a fixed camera.');
    const expected = 360 * frame / last;
    if (Math.abs((obj.yaw - expected + 540) % 360 - 180) > 1) errors.add(`Frame ${frame} expected yaw ${expected}deg, got ${rounded(obj.yaw)}deg.`);
    const { subject, flags } = framing({ ...prepared, first: frame, last: frame + 1 },
      { subject: 'product', margin: 0.01, clearance: 0 }).samples[0];
    if (flags.length || !(subject?.coverage >= 0.01)) {
      errors.add(`Frame ${frame} must clear the edges by 1% and cover 1% of the picture.`);
    }
    const image = framePng(scene, width, height);
    images.add(hash(image));
    writeFileSync(join(root, `sample-${frame}.png`), image, { flag: 'wx' });
    samples.push({ frame, yaw: rounded(obj.yaw), expected, rect: subject?.extent?.rect, coverage: subject?.coverage, flags, sha256: hash(image) });
  }
  if (images.size < 2) errors.add('Need at least two distinct views of the turning object.');
  result.motion = !errors.size;
  result.samples = samples;
  result.errors.push(...errors);
}

function validParent(parent, task, mode) {
  return parent?.task === task.parent && parent.mode === mode && parent.track === 'simple' &&
    parent.passed === true && parent.asset && parent.motion && parent.glb?.errors === 0 &&
    parent.mp4?.frames === 48 && parent.holdout?.signatures && parent.holdout?.painted &&
    parent.source?.sha256;
}

// root must be a fresh directory created by the host for this one attempt.
// Tests can stop before file delivery. A dry check never scores a pass.
export async function judge(root, request, { deliver = true } = {}) {
  const task = taskFor(request.task);
  if (!['direct', 'plan'].includes(request.mode) || typeof request.text !== 'string') throw Error('Unknown mode or response.');
  if (task.parent && !validParent(request.parent, task, request.mode)) throw Error('A trusted passing parent check in the same mode is required.');
  if (existsSync(root)) throw Error('Choose a new, empty run directory.');
  mkdirSync(root, { mode: 0o700 });
  const start = performance.now();
  const result = {
    task: task.id, track: task.track, mode: request.mode,
    holdout: { design: task.design, needsReview: task.track === 'open' },
    compiled: false, evaluated: false, asset: false, motion: false, passed: false, errors: [], ms: {},
  };
  if (task.parent) result.holdout.parent = { task: task.parent, source: request.parent.source.sha256 };
  let stage = 'source';
  try {
    const raw = stripFence(request.text);
    const source = request.mode === 'plan' ? composeModel(JSON.parse(raw)) : raw;
    result.source = { bytes: Buffer.byteLength(source), sha256: hash(source) };
    restrict(source);
    initializeProject(root, 'asset');
    const manifest = join(root, 'riffglass.json');
    writeFileSync(manifest, json({ ...JSON.parse(readFileSync(manifest)), name: 'Pilot',
      budgets: { parts: limits.maxParts, triangles: limits.triangles, textures: 1 } }));
    writeFileSync(join(root, 'main.rg'), source);
    stage = 'compile';
    let before = performance.now();
    const p = loadProject(root, new Map(), { sourceBudget: limits.sourceBytes, fileBudget: 1 });
    result.ms.compile = millis(before);
    result.compiled = true;
    stage = 'model';
    const model = p.target('Model');
    if (model.type !== 'Mesh' || model.path !== 'model.glb') result.errors.push('Export the Model mesh to model.glb.');
    if (model.type !== 'Mesh') return result;
    before = performance.now();
    const mesh = p.plan(model).value;
    result.ms.geometry = millis(before);
    const { geometry, errors } = inspectGeometry(mesh, task);
    result.geometry = geometry;
    result.asset = !errors.length;
    result.errors.push(...errors);
    stage = 'film';
    const film = p.target('Film');
    if (film.type !== 'Video' || film.path !== 'film.mp4') result.errors.push('Export Film to film.mp4.');
    const options = { size: limits.size };
    before = performance.now();
    const prepared = prepareRender(p, film, options);
    result.ms.scene = millis(before);
    result.evaluated = true;
    result.ms.toScene = millis(start);
    if (request.requestedAt) result.ms.toSceneWithStartup = Date.now() - request.requestedAt;
    stage = 'preview';
    before = performance.now();
    inspectFilm(mesh, prepared, result, root);
    if (result.asset && result.motion) {
      const deviations = [];
      result.holdout.signatures = signatures(mesh, prepared, deviations);
      if (deviations.length) {
        result.motion = false;
        result.errors.push(...deviations);
      }
      if (task.parent) {
        const drift = revisionErrors(request.parent.holdout.signatures, result.holdout.signatures);
        result.holdout.preserved = !drift.length;
        result.errors.push(...drift);
      }
    }
    result.ms.preview = millis(before);
    if (!deliver || result.errors.length) return result;

    stage = 'build';
    before = performance.now();
    const product = build(p, model);
    result.ms.build = millis(before);
    stage = 'glb';
    before = performance.now();
    const bytes = p.read(product.output, 8 * 1024 * 1024);
    result.glb = await verifyModel(bytes, mesh);
    result.holdout.painted = await verifyPaint(bytes, mesh);
    result.ms.glbCheck = millis(before);
    stage = 'render';
    before = performance.now();
    const movie = renderPrepared(p, prepared, options);
    result.ms.renderAndEncode = millis(before);
    stage = 'decode';
    before = performance.now();
    const { video, comparison, audio, sha256, output, warnings } = await verifyFilm(root, movie.manifest, { compare: true });
    const mp4 = p.read(output, 8 * 1024 * 1024);
    result.ms.decode = millis(before);
    result.mp4 = { bytes: mp4.length, sha256, ...video, meanSSIM: comparison.meanSSIM, frameDigest: comparison.frameDigest,
      samples: audio.samples, comparedSamples: audio.comparedSamples, warnings };
    if (output !== 'build/film.mp4' || !mp4.length || hash(mp4) !== sha256 ||
        video.frames !== 48 || video.rate !== '24' || video.width !== 320 || video.height !== 180 ||
        audio.samples !== 96000 || audio.comparedSamples !== 96000 || !comparison.digestInManifest) {
      throw Error('Encoded film, frame evidence or audio did not match the brief.');
    }
    result.passed = true;
  } catch (error) {
    const message = error.message.replaceAll(resolve(root), '<run>').slice(0, 500);
    result.errors.push(message);
    result.failure = { stage, message, code: error.code, location: error.location, context: error.context, notes: error.notes?.slice(0, 3) };
  } finally {
    result.ms.total = millis(start);
    result.maxRssKiB = process.resourceUsage().maxRSS;
  }
  return result;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const response = await judge(process.argv[2], JSON.parse(readFileSync(0, 'utf8')));
  process.stdout.write(JSON.stringify(response) + '\n');
}
