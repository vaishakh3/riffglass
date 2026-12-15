// Independent of the plan compiler. Inspect the evaluated mesh and timeline,
// then read both exported files back. Nothing in a response is a host command.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';
import { Box3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { layoutModes, layoutPlan } from './layout.mjs';
import { composeModel } from '../../src/model-plan.mjs';
import { core, hash, json, loadProject } from '../../src/project.mjs';
import { initializeProject } from '../../src/templates.mjs';
import { builtins } from '../../src/builtins.mjs';
import { parse, tokenize } from '../../src/parser.mjs';
import { framePng, graphics } from '../../src/artifacts.mjs';
import { build, prepareRender, renderPrepared } from '../../src/jobs.mjs';
import { framing } from '../../src/framing.mjs';
import { verifyFilm } from '../../src/verify-film.mjs';

export const briefs = JSON.parse(readFileSync(new URL('./briefs.json', import.meta.url)));
const limits = briefs.trials;
const axis = [0, 1, 2];
const near = (a, b, tolerance = 1e-7) => Math.abs(a - b) <= tolerance;
const rgb = mesh => Array.from(new Set(mesh.map(p => p.color.toLowerCase()))).sort();
const rounded = value => Number(value.toFixed(6));
const millis = start => Math.round(performance.now() - start);

export function stripFence(text) {
  const trimmed = text.trim();
  const match = /^```[^\r\n`]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  return match ? match[1] : text;
}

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

// Recognize the actual surfaces, including flat boxes converted to solid by
// scale(), and round solids with either flat or smooth normals. Six or more
// sides need not include the four compass directions. Use the poles or center
// fans to find the axis, as the axis can miss the bounding-box center.
export function family(part) {
  if (part.kind === 'box') return 'box';
  const faces = part.polygons;
  if (!faces?.length) return part.kind;
  const points = faces.flat();
  const [x, y, z] = part.size.map(n => n / 2);
  if (faces.length === 6 && faces.every(face => face.length === 4) &&
      points.every(p => [x, y, z].every((v, i) => near(Math.abs(p[i]), v)))) return 'box';
  const bottom = points.filter(p => near(p[1], -y)), top = points.filter(p => near(p[1], y));
  if (!bottom.length || !top.length) return 'other';
  const mean = (arr, i) => arr.reduce((v, p) => v + p[i], 0) / arr.length;
  const dx = mean(bottom, 0), dz = mean(bottom, 2);
  if (!near(dx, mean(top, 0)) || !near(dz, mean(top, 2))) return 'other';
  const radial = p => Math.hypot(p[0] - dx, p[2] - dz);
  if (bottom.length + top.length === points.length) {
    const r = radial(points.find(p => radial(p) > 1e-7) ?? [dx, 0, dz]);
    if (r > 0 && [top, bottom].every(ring => ring.some(p => near(radial(p), r)) &&
        ring.some(p => near(radial(p), 0))) && points.every(p => near(radial(p), 0) || near(radial(p), r))) return 'cylinder';
  } else if (points.every(p => near(Math.hypot(radial(p), p[1]), y))) return 'sphere';
  return 'other';
}

function inspectAsset(mesh, task, result) {
  const errors = [], bounds = graphics.bounds(mesh);
  const [width, height] = bounds.map(([lo, hi]) => hi - lo);
  const triangles = core.triangleCount(mesh);
  if (triangles > limits.triangles || mesh.length > limits.maxParts || mesh.length < 3) {
    errors.push('Use 3 to 24 solid parts and at most 20000 triangles.');
  }
  if (height < task.height[0] - 1e-7 || height > task.height[1] + 1e-7) {
    errors.push(`Height ${rounded(height)} m must be in [${task.height}] m.`);
  }
  const parts = mesh.map(p => ({ shape: family(p), color: p.color.toLowerCase(), at: p.center, size: p.size }));
  const used = new Set();
  const matched = task.parts.map(([shape, color]) => {
    const part = parts.find(p => !used.has(p) && p.shape === shape && p.color === color);
    if (part) used.add(part);
    else errors.push(`Missing distinct ${color} ${shape}.`);
    return part;
  });
  if (matched.every(Boolean)) {
    const [a, b, c, tab] = matched;
    for (const test of task.tests) {
      if (test === 'ascending' && !(a.at[1] < b.at[1] && b.at[1] < c.at[1])) errors.push('Stack the three centers in the requested order.');
      if (test === 'taper' && !(a.size[0] > b.size[0])) errors.push('The bottom cylinder must be wider than the upper one.');
      if (test === 'side-tab' && near(tab.at[0], a.at[0]) && near(tab.at[2], a.at[2])) errors.push('Offset the box in X or Z from the cylinder.');
      if (test === 'bench') {
        if (!(width > height)) errors.push('The bench needs to be wider than tall.');
        const [left, right] = [b, c].sort((p, q) => p.at[0] - q.at[0]);
        if (!(left.at[0] < 0 && right.at[0] > 0 && left.at[0] + left.size[0] / 2 < right.at[0] - right.size[0] / 2)) {
          errors.push('Separate the two supports on opposite sides of X zero with a clear gap.');
        }
        if (!(a.at[1] > b.at[1] && a.at[1] > c.at[1])) errors.push('Place both supports below the seat.');
      }
      if (test === 'sign') {
        if (!(b.size[0] < a.size[0] && b.size[0] < b.size[1])) errors.push('Use a tall post narrower than the base.');
        if (!(c.size[0] > b.size[0] && c.at[0] > b.at[0])) errors.push('Make the sign wider than the post and offset to the right.');
      }
    }
  }
  result.geometry = { bounds, triangles, parts };
  result.asset = !errors.length;
  result.errors.push(...errors);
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

export async function verifyModel(bytes, mesh) {
  const { issues, info } = await validator.validateBytes(bytes);
  if (issues.numErrors) throw Error(`GLB validator reported ${issues.numErrors} errors.`);
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const box = new Box3().setFromObject(scene, true);
  const bounds = graphics.bounds(mesh);
  const colors = new Set();
  let triangles = 0;
  scene.traverse(node => {
    if (!node.isMesh) return;
    triangles += (node.geometry.index ?? node.geometry.getAttribute('position')).count / 3;
    for (const mat of [node.material].flat()) colors.add('#' + mat.color.getHexString());
  });
  if (triangles !== core.triangleCount(mesh) || info.totalTriangleCount !== triangles) throw Error('Triangle count changed on GLB import.');
  if (!axis.every(i => near(bounds[i][0], box.min.getComponent(i), 1e-5) && near(bounds[i][1], box.max.getComponent(i), 1e-5))) {
    throw Error('GLB bounds changed on import.');
  }
  if (!isDeepStrictEqual(Array.from(colors).sort(), rgb(mesh))) throw Error('GLB base colors changed on import.');
  return { bytes: bytes.length, sha256: hash(bytes), triangles, errors: issues.numErrors, warnings: issues.numWarnings };
}

// root must be a fresh directory created by the host for this one attempt.
// Tests can stop before file delivery. A dry check never scores a pass.
export async function judge(root, request, { deliver = true } = {}) {
  const task = briefs.simple.find(t => t.id === request.task);
  if (!task || !['direct', 'plan', ...layoutModes].includes(request.mode) || typeof request.text !== 'string') throw Error('Unknown pilot task, mode or response.');
  if (existsSync(root)) throw Error('Choose a new, empty run directory.');
  mkdirSync(root, { mode: 0o700 });
  const start = performance.now();
  const result = { compiled: false, evaluated: false, asset: false, motion: false, passed: false, errors: [], ms: {} };
  let stage = 'source';
  try {
    const raw = stripFence(request.text);
    const source = layoutModes.includes(request.mode) ? composeModel(layoutPlan(JSON.parse(raw), request.mode)) :
      request.mode === 'plan' ? composeModel(JSON.parse(raw)) : raw;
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
    inspectAsset(mesh, task, result);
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
    result.ms.preview = millis(before);
    if (!deliver || result.errors.length) return result;

    stage = 'build';
    before = performance.now();
    const product = build(p, model);
    result.ms.build = millis(before);
    stage = 'glb';
    before = performance.now();
    result.glb = await verifyModel(p.read(product.output, 8 * 1024 * 1024), mesh);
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
