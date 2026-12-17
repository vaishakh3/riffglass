import {
  readFileSync, readdirSync, existsSync, statSync, realpathSync, lstatSync, writeFileSync, mkdirSync, renameSync, rmSync, chmodSync, linkSync,
} from 'node:fs';
import { resolve, dirname, relative, isAbsolute, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileMetadata } from './file-metadata.mjs';
import { compile, encodeProgram, reachable } from './compiler.mjs';
import { coreTools, createCore } from './core.mjs';
import { stageFiles } from './graphics.mjs';
import { pathFiles } from './path-tracer.mjs';
import { freezeSurfaces } from './freeze-surface.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { decodeMedia, mediaLimit, mediaPath } from './media-format.mjs';
import { glbLimit, glbMeshKey, importGlb, importGlbLights, importGlbViews } from './gltf-import.mjs';
import { unpackDraco } from './draco.mjs';
import { unpackMeshopt } from './meshopt.mjs';
const skyLimit = 4 * 1024 * 1024;
import { decodeStill } from './ingest.mjs';
import { largeTextureProfile, targetTextures } from './image-input.mjs';
import { skyAsset, skyFromPixels, textureAsset, textureFromPixels, validateTextureAssets } from './texture-assets.mjs';
import { lockedPackages } from './packages.mjs';
import { createGameSaveCodec } from './game-saves.mjs';
import {
  compactStageFormat, indexedStageFormat, legacyStageAssets, legacyStageObjects, maximumAssetParts,
  maximumPoseChanges, maximumStageObjects, rigidStagePose, unpackStageTake,
} from './stage-take.mjs';
import { bakeGameSounds, decodeGameAudio } from './game-audio.mjs';
import { lettering } from './lettering.mjs';
import { fontLimit, fontPath, typographyFiles, validateTypeface } from './typography.mjs';
import { decodeSubtitleObject, subtitleObjectLimit, subtitlePath } from './subtitles.mjs';
import { readLocale } from './messages.mjs';
import { clipLimit, jointKeyLimit, rigJointLimit, rigProblem, skeletonProblem } from './skeleton.mjs';

export const version = '0.1.0';
export const language = '0.1';
export const hash = data => createHash('sha256').update(data).digest('hex');
export const json = data => JSON.stringify(data, null, 2) + '\n';
export const core = createCore();
const baked = new Map();
export const maximumTake = 32 * 1024 * 1024;
export const maxVideoFrames = 216_000;
const sharedEngine = ['parser.mjs', 'compiler.mjs', 'builtins.mjs', 'core.mjs', 'collision3d.mjs', 'graphics.mjs', 'morph-stream.mjs', 'project.mjs', 'packages.mjs', 'texture-assets.mjs', 'ingest.mjs', 'image-input.mjs', 'png-input.mjs', 'gltf-import.mjs', 'lettering.mjs', 'draco.mjs', 'meshopt.mjs', ...Object.keys(coreTools)];
const engineFiles = {
  Game: ['game-recording.mjs', 'stage-take.mjs', 'player.html', 'player.mjs', 'authored-player.html', 'authored-player.mjs', 'game-title.mjs', 'game-title.css', 'game-title.html', 'game-input.mjs', 'game-controls.mjs', 'game-controls.html', 'game-controls.css', 'game-saves.mjs', 'game-audio.mjs', 'web-audio.mjs', 'media-format.mjs', 'web.mjs', 'web-package.mjs', 'chase.mjs', 'top.mjs', 'webgl-batch.mjs', ...stageFiles],
  Mesh: ['artifacts.mjs', 'glb.mjs', 'glb-parts.mjs', 'freeze-surface.mjs'],
  Video: ['stage-take.mjs', 'game-input.mjs', 'artifacts.mjs', 'glb.mjs', 'freeze-surface.mjs', 'scene-glb.mjs', 'jobs.mjs', 'render-worker.mjs', 'shot-cache.mjs', 'frame-input.mjs', 'audio-mix.mjs', 'game-audio.mjs', 'web-audio.mjs', 'media-format.mjs', 'chase.mjs', 'offline-webgl.mjs', 'lens-depth.mjs', 'webgl-batch.mjs',
    ...stageFiles, 'path-workers.mjs', 'openexr.mjs', 'cryptomatte.mjs', 'film-plate.mjs', ...pathFiles, 'render-quality.mjs', 'subtitles.mjs', 'typography.mjs', ...typographyFiles],
};
const engineDigests = new Map();

export function engineDigest(type) {
  if (!engineDigests.has(type)) {
    const files = [...sharedEngine, ...engineFiles[type]];
    engineDigests.set(type, hash(files.map(file => hash(readFileSync(new URL(file, import.meta.url)))).join('/')));
  }
  return engineDigests.get(type);
}

// Names Windows keeps for devices, with any extension: writing "nul.rg" there writes nowhere, and "con.rg" to the console.
const deviceName = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;

export function relativePath(path) {
  return typeof path === 'string' && path.length < 500 &&
    path.split('/').every(part => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part) && !part.endsWith('.') && !deviceName.test(part));
}

function within(root, file) {
  const difference = relative(root, file);
  return difference && difference !== '..' && !difference.startsWith('..' + sep) && !isAbsolute(difference);
}

export function fileInside(root, path, { write = false, location } = {}) {
  if (!relativePath(path)) throw new Diagnostic('RG401', `Expected a portable project-relative path, found ${JSON.stringify(path)}.`, location);
  const filename = resolve(root, path);
  if (!write) {
    try {
      const target = realpathSync(filename);
      if (!within(root, target)) throw new Diagnostic('RG401', `Path ${path} resolves outside the project.`, location);
      return target;
    } catch (error) {
      if (error.code === 'ENOENT') throw new Diagnostic('RG402', `Missing project input ${path}.`, location);
      throw error;
    }
  }
  let directory = root;
  for (const part of path.split('/').slice(0, -1)) {
    directory = resolve(directory, part);
    try {
      mkdirSync(directory);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (!lstatSync(directory).isDirectory()) throw new Diagnostic('RG401', `Output directory for ${path} must be a real directory.`);
  }
  return filename;
}

// A source overlay substitutes one import spelling. If another input
// names the same file, an atomic replacement can change both at once,
// invalidating the list of dependent exports even with identical digests.
export function checkEditPath(root, path, inputs) {
  const file = fileInside(root, path);
  if (relative(file, resolve(root, path)) !== '') {
    throw new Diagnostic('RG401', 'Preview this edit through the regular source path, without symbolic links.');
  }
  const source = statSync(file, { bigint: true });
  for (const other of inputs.keys()) {
    if (other === path || other.startsWith('@')) continue;
    const alias = fileInside(root, other);
    const info = statSync(alias, { bigint: true });
    if (file === alias || (source.ino !== 0n && source.ino === info.ino && source.dev === info.dev)) {
      throw new Diagnostic('RG401', `Use a single import path for ${path}. It also appears as ${other}.`);
    }
  }
}

// On Windows a file cannot be replaced while another program has it open: a reader polling a report, a virus scanner
// or an indexer. Those let go within moments, so the rename is tried again for up to about two seconds.
export function replace(temporary, file, rename = renameSync) {
  for (let attempt = 0; ; attempt++) {
    try {
      return rename(temporary, file);
    } catch (error) {
      if (process.platform !== 'win32' && rename === renameSync) throw error;
      if (attempt >= 40 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

export function atomic(file, data, mode, { exclusive = false } = {}) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, data, { flag: 'wx' });
    if (mode !== undefined) chmodSync(temporary, mode);
    if (exclusive) linkSync(temporary, file);
    else replace(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function readProjectFile(root, path, limit, location) {
  const file = fileInside(root, path, { location });
  const stats = statSync(file);
  if (!stats.isFile() || stats.size > limit) throw new Diagnostic('RG401', `Input ${path} must be a file no larger than ${limit} bytes.`, location);
  return readFileSync(file);
}

// Compare the exact inputs observed by a previous load. Large assets use
// streaming SHA-256, so validation need not allocate another copy of each.
export function inputsMatch(root, files) {
  try {
    for (const [path, { sha256, size }] of files) {
      const digest = size <= 1_048_576 ? hash(readProjectFile(root, path, size)) :
        fileMetadata(fileInside(root, path), size)?.sha256;
      if (digest !== sha256) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function parseJson(bytes, path, location) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Diagnostic('RG403', `Invalid JSON in ${path}.`, location);
  }
}

function validPolygons({ polygons, size }) {
  return Array.isArray(polygons) && polygons.length >= 1 && polygons.length <= 4096 && polygons.every(polygon =>
    Array.isArray(polygon) && polygon.length >= 3 && polygon.length <= 256 && polygon.every(point =>
      Array.isArray(point) && point.length === 3 &&
      point.every((value, axis) => Number.isFinite(value) && Math.abs(value) <= size[axis] / 2 + 1e-6)));
}

function validNormals({ normals, polygons }) {
  return normals === undefined || Array.isArray(normals) && normals.length === polygons.length && normals.every((corners, index) =>
    Array.isArray(corners) && corners.length === polygons[index].length && corners.every(corner =>
      Array.isArray(corner) && corner.length === 3 && corner.every(Number.isFinite) && Math.abs(Math.hypot(...corner) - 1) < 1e-3));
}

function validTangents({ tangents, polygons }) {
  return tangents === undefined || Array.isArray(tangents) && tangents.length === polygons.length && tangents.every((corners, index) =>
    Array.isArray(corners) && corners.length === polygons[index].length && corners.every(corner =>
      Array.isArray(corner) && corner.length === 4 && Math.abs(corner[3]) === 1 && corner.every(Number.isFinite) &&
      Math.abs(Math.hypot(corner[0], corner[1], corner[2]) - 1) < 1e-3));
}

function validLayouts(part) {
  const { uvs, uvs1, placements, repeat, filter, soft } = part;
  if (soft !== undefined && typeof soft !== 'boolean') return false;
  if (filter !== undefined && !(soft && filter && Object.keys(filter).sort().join() === 'linear,taps' &&
      typeof filter.linear === 'boolean' && Number.isInteger(filter.taps) && filter.taps >= 1 && filter.taps <= 8)) return false;
  if (repeat !== undefined && !(Array.isArray(repeat) && repeat.length === 2 &&
      repeat.every(n => Number.isFinite(n) && n > 0 && n <= 64))) return false;
  if (uvs !== undefined && part.kind !== 'solid') return false;
  if (!validCorners(part, uvs) || !validCorners(part, uvs1) || !validCorners(part, part.colors, 3, 0, 1)) return false;
  if (placements === undefined) return true;
  return placements && typeof placements === 'object' && !Array.isArray(placements) &&
    Object.entries(placements).every(([key, value]) =>
      ['texture', 'surfaceMap', 'normalMap', 'glowMap', 'shadeMap'].includes(key) &&
      value && Object.keys(value).sort().join() === 'set,shift,wrap' && (value.set === 0 || (value.set === 1 && uvs1)) &&
      typeof value.wrap === 'boolean' && Array.isArray(value.shift) && value.shift.length === 5 &&
      value.shift.every(n => Number.isFinite(n) && Math.abs(n) <= 4096));
}

function validCorners({ kind, polygons, sides }, values, size = 2, min = -64, max = 65) {
  if (values === undefined) return true;
  const count = kind === 'solid' ? polygons.length : kind === 'box' ? 6 : sides + 2;
  const width = i => kind === 'solid' ? polygons[i].length : kind === 'wheel' && i < 2 ? sides : 4;
  return Array.isArray(values) && values.length === count && values.every((corners, index) =>
    Array.isArray(corners) && corners.length === width(index) && corners.every(corner =>
      Array.isArray(corner) && corner.length === size && corner.every(value => Number.isFinite(value) && value >= min && value <= max)));
}

function validGlass(glass) {
  const within = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
  return glass === undefined || glass && within(glass.thickness, 0, 1000) && within(glass.ior, 1, 4) &&
    typeof glass.tint === 'string' && /^#[a-f\d]{6}$/i.test(glass.tint) && within(glass.distance, 0, 50000) &&
    within(glass.amount, 0, 1) && glass.amount > 0 && within(glass.dispersion, 0, 1) &&
    (glass.thickness > 0 || (!glass.dispersion && !glass.distance && glass.tint.toLowerCase() === '#ffffff'));
}

function validAnisotropy(layer) {
  return layer && Number.isFinite(layer.strength) && layer.strength > 0 && layer.strength <= 1 &&
    Number.isFinite(layer.rotation) && Math.abs(layer.rotation) <= 2 * Math.PI;
}

function validIridescence(layer) {
  return layer && Number.isFinite(layer.thicknessNm) && layer.thicknessNm > 0 && layer.thicknessNm <= 10000 &&
    Number.isFinite(layer.ior) && layer.ior >= 1 && layer.ior <= 4 &&
    Number.isFinite(layer.amount) && layer.amount > 0 && layer.amount <= 1;
}

function validMaterial(material) {
  return material === undefined || material && [material.metallic, material.roughness].every(value =>
    Number.isFinite(value) && value >= 0 && value <= 1) && /^#[a-f\d]{6}$/i.test(material.emissive) &&
    validGlass(material.glass) &&
    (material.anisotropy === undefined || !material.glass && validAnisotropy(material.anisotropy)) &&
    (material.iridescence === undefined || !material.glass && validIridescence(material.iridescence)) &&
    (material.emissiveStrength === undefined || (Number.isFinite(material.emissiveStrength) && material.emissiveStrength >= 0 && material.emissiveStrength <= 65504)) &&
    (material.clearcoat === undefined ? material.clearcoatRoughness === undefined :
      [material.clearcoat, material.clearcoatRoughness].every(value => Number.isFinite(value) && value >= 0 && value <= 1));
}

function validSkin(skin) {
  return Array.isArray(skin?.joints) && skin.joints.every(joint => typeof joint?.name === 'string' && Array.isArray(joint.at) && joint.at.length === 3) &&
    !skeletonProblem(skin.joints, skin.rig ? rigJointLimit : undefined) && Number.isFinite(skin.blend) && skin.blend >= 0 && skin.blend <= 1000 &&
    Array.isArray(skin.clips) && skin.clips.length <= clipLimit && skin.clips.every(clip =>
      typeof clip?.name === 'string' && typeof clip.loop === 'boolean' && Number.isFinite(clip.duration) && clip.duration > 0) &&
    new Set(skin.clips.map(clip => clip.name)).size === skin.clips.length &&
    (skin.rig ? !rigProblem(skin) : skin.clips.every(clip => {
      if (clip.gltf !== undefined && clip.gltf !== 'compact') return false;
      if (!Array.isArray(clip.keys) || clip.keys.length > jointKeyLimit) return false;
      const last = new Map(skin.joints.map(joint => [joint.name, -1]));
      for (const key of clip.keys) {
        if (!Number.isFinite(key?.time) || key.time < 0 || key.time > clip.duration || !(key.time > last.get(key.joint)) ||
            !Array.isArray(key.angles) || key.angles.length !== 3 || !key.angles.every(Number.isFinite)) return false;
        last.set(key.joint, key.time);
      }
      return true;
    }));
}

// Explicit weights imported from GLB or painted by a field must cover every corner.
function validBind({ bind, skin, polygons }) {
  if (!skin?.rig && skin?.weighted !== true) return bind === undefined;
  return Array.isArray(bind) && bind.length === polygons.length && bind.every((corners, index) =>
    Array.isArray(corners) && corners.length === polygons[index].length && corners.every(corner =>
      Array.isArray(corner) && corner.length >= 1 && corner.length <= 4 && corner.every(pair => Array.isArray(pair) && pair.length === 2 &&
        Number.isInteger(pair[0]) && pair[0] >= 0 && pair[0] < skin.joints.length && Number.isFinite(pair[1]) && pair[1] >= 0 && pair[1] <= 1) &&
        Math.abs(corner.reduce((sum, pair) => sum + pair[1], 0) - 1) < 1e-6));
}

function validShapeClips({ shapeClips }, names) {
  if (shapeClips === undefined) return true;
  return names.size > 0 && Array.isArray(shapeClips) && shapeClips.length >= 1 && shapeClips.length <= 16 &&
    new Set(shapeClips.map(clip => clip?.name)).size === shapeClips.length && shapeClips.every(clip =>
      (clip.loop === undefined || typeof clip.loop === 'boolean') &&
      /^[a-z][a-z0-9_-]{0,63}$/.test(clip.name) && Array.isArray(clip.tracks) && clip.tracks.length >= 1 &&
      new Set(clip.tracks.map(track => track?.shape)).size === clip.tracks.length && clip.tracks.every(track =>
        names.has(track.shape) && ['linear', 'smooth', 'step', 'cubic'].includes(track.easing) &&
        Array.isArray(track.keys) && track.keys.length >= 1 && track.keys.length <= 4096 && track.keys.every((key, index) =>
          Number.isFinite(key?.time) && key.time >= 0 && key.time > (track.keys[index - 1]?.time ?? -1) &&
          Number.isFinite(key.amount) && key.amount >= -1 && key.amount <= 2 &&
          (track.easing !== 'cubic' || [key.incoming, key.outgoing].every(value => Number.isFinite(value) && Number.isFinite(Math.fround(value)))))));
}

function validShapes({ shapes, polygons, kind, normals, tangents }) {
  if (shapes === undefined) return true;
  return kind === 'solid' && Array.isArray(shapes) && shapes.length >= 1 && shapes.length <= 8 &&
    new Set(shapes.map(shape => shape?.name)).size === shapes.length && shapes.every(shape =>
      /^[a-z][a-z0-9_-]{0,63}$/.test(shape.name) && deltas(shape.moves, true) &&
      (shape.normalDeltas === undefined || normals && deltas(shape.normalDeltas)) &&
      (shape.tangentDeltas === undefined || tangents && deltas(shape.tangentDeltas)));
  function deltas(values, positions) {
    return Array.isArray(values) && values.length === polygons.length &&
      values.every((corners, index) => Array.isArray(corners) && corners.length === polygons[index].length && corners.every(move =>
        Array.isArray(move) && move.length === 3 && move.every(value =>
          Number.isFinite(value) && (positions ? Math.abs(value) <= 2000 : Number.isFinite(Math.fround(value))))));
  }
}

// Replays can reach the water solver before an authored wave constructor runs.
// Validate both the pool allocation and its disturbances, including every path key.
function validWater({ waves, walls, mirror, skin, normalMap, shapes, kind }) {
  const between = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
  const positive = (v, max) => Number.isFinite(v) && v > 0 && v <= max;
  const object = v => v && typeof v === 'object' && !Array.isArray(v);
  if (mirror !== undefined) {
    if (!object(mirror) || !between(mirror.ripple, 0, 100) ||
        mirror.clear !== undefined && !between(mirror.clear, 0.01, 10_000)) return false;
    if (mirror.planar !== undefined && (mirror.planar !== true || mirror.ripple !== 0 ||
        mirror.clear !== undefined || mirror.drift !== undefined || kind !== 'solid' || waves || skin || shapes)) return false;
    if (mirror.blur !== undefined && (!mirror.planar || !between(mirror.blur, 0, 16))) return false;
    const drift = mirror.drift;
    if (drift !== undefined && (!object(drift) || !normalMap || !between(drift.speed, 0, 100) ||
        !/^#[a-f0-9]{6}$/i.test(drift.glitter))) return false;
  }
  if (waves === undefined) return walls === undefined;
  if (skin || !Array.isArray(waves) || !waves.length || waves.length > 400 || !waves.every(object)) return false;
  const pool = waves[0].pool;
  if (pool !== undefined) {
    if (waves.length < 2 || waves.length > 17 || walls !== undefined || !object(pool)) return false;
    const { width, depth, cells = 256, speed, fade, plain = false } = pool;
    if (!between(width, 0.01, 10_000) || !between(depth, 0.01, 10_000) ||
        Math.max(width, depth) > 64 * Math.min(width, depth) || !positive(speed, 1000) || !positive(fade, 3600) ||
        !integer(cells, 16, 512) || typeof plain !== 'boolean') return false;
    const inside = (x, z) => between(x, -width / 2, width / 2) && between(z, -depth / 2, depth / 2);
    return waves.slice(1).every(({ x, z, start, reach, amplitude, lasts, toX, toZ, path, smooth, push, press }) => {
      if (!inside(x, z) || !Number.isFinite(start) || start < 0 || !positive(reach, 5000 + 1e-9)) return false;
      if (push !== undefined) return Number.isFinite(push) && positive(Math.abs(push), 100) && positive(press, 60) &&
        path === undefined && lasts === undefined;
      if (lasts === undefined) return Number.isFinite(amplitude) && positive(Math.abs(amplitude), 100) && path === undefined;
      if (!positive(lasts, 3600) || !inside(toX, toZ) || !positive(amplitude, 50)) return false;
      if (path === undefined) return smooth === undefined;
      return Array.isArray(path) && integer(path.length, 2, 2049) && (smooth === undefined || typeof smooth === 'boolean') &&
        path.every((row, i) => Array.isArray(row) && row.length === 3 && Number.isFinite(row[0]) &&
          (i ? row[0] > path[i - 1][0] : row[0] === start) && inside(row[1], row[2])) &&
        path.at(-1)[0] - start === lasts && path[0][1] === x && path[0][2] === z &&
        path.at(-1)[1] === toX && path.at(-1)[2] === toZ;
    });
  }
  if (walls !== undefined && (!Array.isArray(walls) || walls.length !== 3 ||
      !between(walls[0], 0.01, 10_000) || !between(walls[1], 0.01, 10_000) || !integer(walls[2], 1, 3))) return false;
  if (!walls && waves.length > 16) return false;
  return waves.every(({ x, z, start, k, amplitude, pinch, rate, width, speed, fade }) => {
    if (![x, z, amplitude].every(Number.isFinite) || !positive(k, 2 * Math.PI / 0.01)) return false;
    if (start !== undefined) return Number.isFinite(start) && start >= 0 && positive(Math.abs(amplitude), 50) &&
      positive(width, 15_000) && positive(speed, 1000) && positive(fade, 3600);
    return between(amplitude, 0, 1250) && between(pinch, 0, 1600) && positive(rate, 630_000) &&
      Math.abs(Math.hypot(x, z) - 1) < 1e-9;
  });
}

function validParts(parts, textures) {
  if (!Array.isArray(parts) || !parts.length || parts.length > 512) return false;
  // A clip addresses the shapes of the complete mesh. A jaw may have
  // all of the deltas while the eyes and body have none.
  const names = new Set();
  for (const part of parts) if (part?.shapes !== undefined) {
    if (!Array.isArray(part.shapes) || part.shapes.length > 8) return false;
    for (const shape of part.shapes) names.add(shape?.name);
  }
  return names.size <= 8 && parts.every(part =>
    part && ['box', 'wheel', 'solid'].includes(part.kind) && (part.key === undefined || core.validPartKey(part.key)) &&
    (part.doubleSided === undefined || part.doubleSided === true) &&
    (part.noShadow === undefined || part.noShadow === true) &&
    (part.quantization === undefined || part.quantization && [8, 16].includes(part.quantization.normalBits) &&
      Number.isFinite(part.quantization.tolerance) && part.quantization.tolerance > 0 && part.quantization.tolerance <= 1) &&
    (part.fields === undefined || part.material && core.fieldTools.valid(part.fields)) &&
    validWater(part) && (part.texture === undefined || textures.has(part.texture)) &&
    (part.surfaceMap === undefined || textures.has(part.surfaceMap) && part.material) && (part.glowMap === undefined || textures.has(part.glowMap) && part.material) && (part.shadeMap === undefined || textures.has(part.shadeMap)) &&
    (part.normalRepeat === undefined || part.normalMap !== undefined && Number.isFinite(part.normalRepeat) && part.normalRepeat >= 1 && part.normalRepeat <= 256) &&
    (part.normalMap === undefined ? part.normalScale === undefined : textures.has(part.normalMap) && Number.isFinite(part.normalScale) && part.normalScale >= 0 && part.normalScale <= 4) &&
    Array.isArray(part.center) && part.center.length === 3 && part.center.every(value => Number.isFinite(value) && Math.abs(value) <= 1e6) &&
    Array.isArray(part.size) && part.size.length === 3 && part.size.every(value => Number.isFinite(value) && value >= 0.001 && value <= 1000) &&
    /^#[a-f\d]{6}$/i.test(part.color) && validMaterial(part.material) && !(part.mirror && part.material?.glass) && (part.opacity === undefined || Number.isFinite(part.opacity) && part.opacity > 0 && part.opacity < 1) && (part.smooth === undefined || part.kind === 'solid' && part.smooth > 0 && part.smooth <= 180) &&
    (part.tangents === undefined || part.kind === 'solid') &&
    validShapeClips(part, names) &&
    (part.shapes === undefined || part.kind === 'solid') && (part.normals === undefined || part.kind === 'solid') && (part.skin === undefined || part.kind === 'solid' && (part !== parts[0] && part.skin === parts[0].skin || validSkin(part.skin))) &&
    (part.kind === 'box' || (part.kind === 'solid' ? validPolygons(part) && validNormals(part) && validTangents(part) && validBind(part) && validShapes(part) :
      Number.isInteger(part.sides) && part.sides >= 6 && part.sides <= 64)) && validLayouts(part));
}

const integer = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
const projectionTypes = ['String', 'EntityId', 'Bool', 'Int', 'Float', 'Length', 'Time', 'Fps', 'Angle', 'Pixels'];

function validType(type, depth = 0) {
  if (depth > 6 || typeof type !== 'string') return false;
  return projectionTypes.includes(type) || (type.startsWith('List<') && type.endsWith('>') && validType(type.slice(5, -1), depth + 1));
}

function validValue(value, type) {
  if (type.startsWith('List<')) return Array.isArray(value) && value.length <= 4096 && value.every(item => validValue(item, type.slice(5, -1)));
  if (type === 'String' || type === 'EntityId') return typeof value === 'string' && value.length <= 16384;
  if (type === 'Bool') return typeof value === 'boolean';
  if (type === 'Int') return Number.isSafeInteger(value);
  if (type === 'Time' || type === 'Fps') return typeof value === 'string' && /^-?\d{1,512}(?:\/[1-9]\d{0,511})?$/.test(value);
  return typeof value === 'number' && Number.isFinite(value);
}

export function validateTake(take, path, location, { hydrate = false } = {}) {
  const invalid = message => { throw new Diagnostic('RG305', `Incompatible take ${path}: ${message}`, location); };
  const indexed = take?.format === indexedStageFormat;
  const packed = indexed || take?.format === compactStageFormat;
  if (packed) take = unpackStageTake(take, invalid);
  const grid = take?.format === 'riffglass.grid-take/1';
  const stage = take?.format === 'riffglass.stage-take/1';
  const authored = grid || stage;
  if ((!authored && take?.format !== 'riffglass.take/1') || !integer(take.tickRate, authored ? 1 : 15, authored ? 120 : 240) ||
      take.startTick !== 0 || !integer(take.endTick, 1, authored ? 2048 : 72_000) ||
      typeof take.game !== 'string' || !/^[a-f0-9]{64}$/.test(take.version) ||
      typeof take.binding?.name !== 'string' || typeof take.binding.id !== 'string') invalid('invalid version, range or binding.');
  let scene = take.scene;
  const allTextureIds = validateTextureAssets(take.textures, invalid);
  // A sky file is light for a scene, never a mesh's paint.
  const skyIds = new Set((take.textures ?? []).filter(texture => texture.rgbe !== undefined).map(texture => texture.id));
  const textureIds = new Set([...allTextureIds].filter(id => !skyIds.has(id)));
  const unseenRigs = new Set();
  if (take.rigs !== undefined) {
    const channels = core.rigChannels(take.format);
    if (!channels || !Array.isArray(take.rigs) || !integer(take.rigs.length, 1, stage ? 256 : 1)) {
      invalid('invalid rigid rig bindings.');
    }
    for (const entry of take.rigs) {
      if (!entry || typeof entry.name !== 'string' || !/^[A-Za-z_][\w-]{0,63}$/.test(entry.name) ||
          unseenRigs.has(entry.name) || (!stage && entry.name !== take.binding.name) || !core.validRigidRig(entry.rig)) {
        invalid('invalid rigid rig binding or sockets.');
      }
      if (entry.channels !== channels) invalid(`incompatible recorded pose channels for ${entry.name}.`);
      unseenRigs.add(entry.name);
    }
  }
  if (!Array.isArray(take.samples) || take.samples.length !== take.endTick + 1) invalid('invalid track length.');
  if (grid) {
    if (allTextureIds.size) invalid('this take profile has no mesh textures.');
    if (!integer(scene?.width, 2, 64) || !integer(scene?.height, 2, 64)) invalid('invalid grid dimensions.');
    let count = 0;
    for (const frame of take.samples) {
      if (!Array.isArray(frame) || frame.length > 8192 || (count += frame.length) > 128_000 ||
          !frame.every(tile => Array.isArray(tile) && tile.length === 3 && integer(tile[0], 0, scene.width - 1) &&
            integer(tile[1], 0, scene.height - 1) && typeof tile[2] === 'string' && /^#[a-f0-9]{6}$/.test(tile[2]))) {
        invalid('invalid grid frame.');
      }
    }
  } else if (stage) {
    if (!Array.isArray(scene?.assets) || scene.assets.length > (indexed ? maximumAssetParts : legacyStageAssets) || scene.assets.some(mesh => !Array.isArray(mesh)) ||
        scene.assets.reduce((parts, mesh) => parts + mesh.length, 0) > maximumAssetParts) invalid('invalid stage mesh assets.');
    // Resolve a shared skin within its own mesh, without changing the bytes
    // validated by the caller. A missing, chained or cross-mesh link is invalid.
    const assets = scene.assets.map(mesh => {
      if (!mesh.some(part => part?.skin === 0)) return mesh;
      const skin = mesh[0]?.skin;
      if (!skin || typeof skin !== 'object') invalid('invalid captured skeleton reference.');
      return mesh.map(part => part?.skin === 0 ? { ...part, skin } : part);
    });
    if (!assets.every(mesh => validParts(mesh, textureIds))) invalid('invalid stage mesh assets.');
    scene = { ...scene, assets };
    const color = value => typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
    const actors = new Map(), expressions = new Map();
    const rigged = new Set(unseenRigs);
    const limit = indexed ? maximumStageObjects : legacyStageObjects;
    let previousObjects, spans = 0;
    // A sweep ends at this tick. Its starting center and orientation
    // come from the previous frame, never from the file a second time.
    function validSweep(path, prior, row) {
      if (!Array.isArray(path) || !path.length || path.length > 64 ||
          (spans += path.length) > maximumPoseChanges || !prior || prior[1] !== row[1]) return false;
      for (const pose of [prior, row]) {
        if (pose[5] !== 0 || pose[7] !== null || !Array.isArray(pose[8]?.tilt) || pose[8].tumble || pose[8].lean) return false;
      }
      let start = 0;
      for (const step of path) {
        if (!Array.isArray(step) || step.length !== 7 || !step.every(Number.isFinite) ||
            step[0] <= start || step[0] > 1 || !point(step.slice(1, 4)) ||
            step.slice(4).some(value => Math.abs(value) > 5e6)) return false;
        start = step[0];
      }
      if (start !== 1 || !path.at(-1).slice(1, 4).every((v, i) => v === row[i + 2])) return false;
      const end = core.sampleSphere(path, prior.slice(2, 5), prior[8].tilt, 1);
      return end.tilt.every((v, i) => Math.abs(v - row[8].tilt[i]) <= 1e-8);
    }
    const checkShapes = (mesh, amounts) => {
      if (!expressions.has(mesh)) expressions.set(mesh, new Set(mesh.flatMap(part => part.shapes?.map(shape => shape.name) ?? [])));
      const names = expressions.get(mesh);
      if (!Array.isArray(amounts) || amounts.length < 1 || amounts.length > 8 ||
          new Set(amounts.map(pair => pair?.[0])).size !== amounts.length ||
          !amounts.every(pair => Array.isArray(pair) && pair.length === 2 && names.has(pair[0]) &&
            Number.isFinite(pair[1]) && pair[1] >= -1 && pair[1] <= 2)) invalid('invalid captured shape amounts.');
    };
    const coordinate = (value, max) => Number.isFinite(value) && Math.abs(value) <= max;
    const point = value => Array.isArray(value) && value.length === 3 && value.every(axis => coordinate(axis, 10_000));
    let count = 0;
    for (const frame of take.samples) {
      if (!Array.isArray(frame) || frame.length < 3 || frame.length > 4) invalid('invalid stage frame.');
      const [view, background, objects, light] = frame;
      const strength = value => Number.isFinite(value) && value >= 0 && value <= 16;
      const optional = { shadows: value => value >= 0 && value <= 1, ground: value => color(value),
        spheres: value => Array.isArray(value) && value.length >= 1 && value.length <= 8 && value.every(s =>
          s && typeof s === 'object' && Object.keys(s).sort().join() === 'radius,strength,subject' &&
          typeof s.subject === 'string' && /^[A-Za-z_][\w-]{0,63}$/.test(s.subject) &&
          Number.isFinite(s.radius) && s.radius >= 0.001 && s.radius <= 1000 &&
          Number.isFinite(s.strength) && s.strength >= 0 && s.strength <= 1) &&
          new Set(value.map(s => s.subject)).size === value.length,
        shadowMaps: value => value && Object.keys(value).sort().join() === 'levels,size' &&
          [256, 512, 1024, 2048].includes(value.size) && [1, 2, 3].includes(value.levels),
        image: value => value && typeof value === 'object' && ['strength,texture', 'shown,strength,texture', 'blur,shown,strength,texture', 'shown,shownAt,strength,texture', 'blur,shown,shownAt,strength,texture'].includes(Object.keys(value).sort().join()) && (value.shown === undefined || value.shown === true) &&
          (value.blur === undefined || value.blur > 0 && value.blur <= 1) && (value.shownAt === undefined || value.shownAt > 0 && value.shownAt <= (skyIds.has(value.texture) ? 4 : 16)) &&
          allTextureIds.has(value.texture) && value.strength > 0 && value.strength <= (skyIds.has(value.texture) ? 4 : 16),
        exposure: value => value > 0 && value <= 64,
        tone: value => ['none', 'aces', 'neutral'].includes(value),
        panels: value => Array.isArray(value) && value.length >= 1 && value.length <= 4 && value.every(panel => {
          if (!panel || typeof panel !== 'object' || Object.keys(panel).sort().join() !== 'at,color,right,strength,up' ||
              !point(panel.at) || !point(panel.right) || !point(panel.up) || !color(panel.color) ||
              !Number.isFinite(panel.strength) || panel.strength < 0 || panel.strength > 4096) return false;
          const w = Math.hypot(...panel.right), h = Math.hypot(...panel.up);
          return [w, h].every(side => side >= 0.0005 - 1e-10 && side <= 500 + 1e-10) &&
            Math.abs(panel.right.reduce((sum, v, i) => sum + v * panel.up[i], 0)) < w * h * 1e-6;
        }),
        lamps: value => Array.isArray(value) && value.length >= 1 && value.length <= 8 && value.every(lamp => lamp && typeof lamp === 'object' &&
          Object.keys(lamp).sort().join() === (lamp.toward ? lamp.shadows === undefined ? 'angle,at,color,reach,soft,strength,toward' :
            'angle,at,color,reach,shadows,soft,strength,toward' : lamp.shadows === undefined ? 'at,color,reach,strength' : 'at,color,reach,shadows,strength') &&
          (lamp.shadows === undefined || (lamp.shadows > 0 && lamp.shadows <= 1 && (!lamp.toward || lamp.angle <= 75))) &&
          point(lamp.at) && color(lamp.color) && lamp.strength >= 0 && lamp.strength <= 4096 && lamp.reach > 0 && lamp.reach <= 50_000 &&
          (!lamp.toward || (Array.isArray(lamp.toward) && lamp.toward.length === 3 && lamp.toward.every(Number.isFinite) &&
            Math.abs(Math.hypot(...lamp.toward) - 1) < 1e-6 && lamp.angle > 0 && lamp.angle <= 90 && lamp.soft >= 0 && lamp.soft <= 1))) &&
          value.filter(lamp => lamp.shadows && lamp.toward).length <= 4 && value.filter(lamp => lamp.shadows && !lamp.toward).length <= 2,
        bloom: value => value && typeof value === 'object' && Object.keys(value).sort().join() === 'strength,threshold' &&
          value.strength >= 0 && value.strength <= 4 && value.threshold >= 0 && value.threshold <= 64,
        mist: value => value && typeof value === 'object' &&
          Object.keys(value).sort().join() === 'anisotropy,distance,fade,level,steps,tint' &&
          coordinate(value.distance, 50_000) && value.distance >= 0.01 && color(value.tint) &&
          coordinate(value.anisotropy, 0.9) && Number.isInteger(value.steps) && value.steps >= 1 && value.steps <= 64 &&
          coordinate(value.level, 50_000) && (value.fade === 0 || coordinate(value.fade, 50_000) && value.fade >= 0.01),
        water: value => value && typeof value === 'object' &&
          Object.keys(value).sort().join() === 'caustics,scale,scatter,shafts,speed,surface,visibility' &&
          coordinate(value.surface, 50_000) && coordinate(value.speed, 16) && color(value.scatter) &&
          coordinate(value.visibility, 50_000) && value.visibility >= 0.01 && coordinate(value.scale, 10_000) && value.scale >= 0.1 &&
          coordinate(value.caustics, 4) && value.caustics >= 0 && coordinate(value.shafts, 4) && value.shafts >= 0,
        fog: value => {
          if (!value || typeof value !== 'object' || !color(value.color) || (value.space !== undefined && !['srgb', 'display'].includes(value.space))) return false;
          if (value.falloff !== undefined && (value.falloff !== 'smooth' || value.density !== undefined)) return false;
          const keys = Object.keys(value).filter(key => key !== 'space' && key !== 'falloff').sort().join();
          return keys === 'color,density' ? Number.isFinite(value.density) && value.density > 0 && value.density <= 10
            : keys === 'color,end,start' && Number.isFinite(value.start) && Number.isFinite(value.end) && value.start >= 0 && value.end > value.start && value.end <= 50_000;
        } };
      if (frame.length === 4 && !(light && typeof light === 'object' && !Array.isArray(light) &&
          Object.keys(light).filter(key => !Object.hasOwn(optional, key)).sort().join() === 'sky,skyStrength,sun,sunStrength,toSun' &&
          Object.keys(optional).every(key => !Object.hasOwn(light, key) || optional[key](light[key])) &&
          Array.isArray(light.toSun) && light.toSun.length === 3 && light.toSun.every(Number.isFinite) &&
          Math.abs(Math.hypot(...light.toSun) - 1) < 1e-6 &&
          color(light.sun) && color(light.sky) && strength(light.sunStrength) && strength(light.skyStrength))) {
        invalid('invalid stage light.');
      }
      if (!view || Object.keys(view).filter(key => key !== 'roll').sort().join() !== 'eye,mode,size,target' ||
          (view.roll !== undefined && (!Number.isFinite(view.roll) || view.roll < -180 || view.roll >= 180)) ||
          !['perspective', 'orthographic'].includes(view.mode) || !point(view.eye) || !point(view.target) ||
          Math.hypot(...view.eye.map((axis, i) => axis - view.target[i])) < 0.001 || !Number.isFinite(view.size) ||
          (view.mode === 'perspective' ? view.size < 10 || view.size > 140 : view.size < 0.01 || view.size > 20_000) ||
          !color(background) || !Array.isArray(objects) || objects.length > limit || (!packed && (count += objects.length) > maximumPoseChanges)) {
        invalid('invalid stage camera or frame.');
      }
      const ids = new Set();
      const meshes = [];
      const wide = objects.length > legacyStageObjects;
      let complex = 0, previousById;
      for (const row of objects) {
        if (!Array.isArray(row) || row.length < 7 || row.length > 9 || typeof row[0] !== 'string' ||
            !/^[A-Za-z_][\w-]{0,63}$/.test(row[0]) || ids.has(row[0]) ||
            !integer(row[1], 0, scene.assets.length - 1) || !row.slice(2, 5).every(axis => coordinate(axis, 1e7)) ||
            !Number.isFinite(row[5]) || row[5] < 0 || row[5] >= 360 ||
            !Number.isFinite(row[6]) || row[6] < 1e-9 || row[6] > 1e6) invalid('invalid captured object transform.');
        const mesh = scene.assets[row[1]];
        if (wide && (rigged.has(row[0]) || !rigidStagePose(row) || !core.rigidInstanceMesh(mesh)) && ++complex > legacyStageObjects) {
          invalid('a wide stage frame supports at most 256 complex objects.');
        }
        meshes.push(mesh);
        if (row.length === 9) {
          const turns = row[8];
          if (!turns || typeof turns !== 'object' || Array.isArray(turns) || !Object.keys(turns).length ||
              !Object.entries(turns).every(([kind, values]) => {
                if (kind === 'sweep') {
                  if (!previousObjects) return false;
                  previousById ??= new Map(previousObjects.map(pose => [pose[0], pose]));
                  return validSweep(values, previousById.get(row[0]), row);
                }
                if (!Array.isArray(values) || !values.every(Number.isFinite)) return false;
                if (kind === 'tilt') return values.length === 4 && Math.abs(Math.hypot(...values) - 1) < 1e-9;
                if (kind === 'lean' || kind === 'tumble') return values.length === 2 &&
                  values.every(value => Math.abs(value) <= (kind === 'lean' ? 180 : 3600));
                return false;
              })) invalid('invalid captured object rotation.');
        }
        const motion = row[7];
        if (motion && !Array.isArray(motion) && typeof motion === 'object') {
          if (!actors.has(mesh)) {
            const skin = mesh[0]?.skin;
            const key = JSON.stringify(skin);
            if (!skin || mesh.some(part => !part.skin || part.skin !== skin && JSON.stringify(part.skin) !== key || core.triangleCount([part]) > 4096) ||
                new Set(skin.clips.map(clip => clip.name)).size !== skin.clips.length) invalid('invalid captured skeleton.');
            actors.set(mesh, new Set(skin.clips.map(clip => clip.name)));
          }
          const clock = stamp => validValue(stamp, 'Time') && stamp.split('/').every(value => Number.isFinite(Number(value)));
          const action = item => item?.clip && actors.get(mesh).has(item.clip) && clock(item.from);
          const blend = motion.blend;
          const keys = (blend ? 'blend,clip,from' : 'clip,from') + (motion.shapes === undefined ? '' : ',shapes');
          if (motion.shapes !== undefined) checkShapes(mesh, motion.shapes);
          if (Object.keys(motion).sort().join() !== keys || !action(motion)) {
            invalid('invalid captured skeletal motion.');
          }
          if (blend) {
            const keys = Object.keys(blend).sort().join();
            const weight = keys === 'amount,clip,from' && Number.isFinite(blend.amount) && blend.amount >= 0 && blend.amount <= 1;
            const fade = keys === 'clip,duration,from' && clock(blend.duration) && Number(blend.duration.split('/')[0]) > 0;
            if (!action(blend) || !(weight || fade)) invalid('invalid captured skeletal blend.');
          }
        } else if (row.length === 8 || row.length === 9 && row[7] !== null) {
          checkShapes(mesh, row[7]);
        }
        ids.add(row[0]);
        unseenRigs.delete(row[0]);
      }
      if (light?.spheres?.some(s => !ids.has(s.subject))) invalid('invalid stage light shadow subject.');
      previousObjects = objects;
      const mirrorError = core.reflectionProblem(meshes);
      if (mirrorError) invalid(mirrorError);
      if (!core.validSceneMeshes(meshes, wide)) invalid('the captured frame exceeds the mesh budget.');
    }
    if (unseenRigs.size) invalid('a rig binding has no recorded object poses.');
  } else {
    const course = scene?.course;
    if (!scene || !['mesh', 'gameMesh', 'arch'].every(key => validParts(scene[key], textureIds)) ||
        !integer(course?.width, 2_000, 60_000) || !integer(course.finish, 3_000, 2_000_000) ||
        !Array.isArray(course.gates) || course.gates.length < 1 || course.gates.length > 64 ||
        !course.gates.every((gate, index) => integer(gate, (course.gates[index - 1] ?? 0) + 1, course.finish - 1)) ||
        !Array.isArray(course.obstacles) || course.obstacles.length > 600 ||
        !course.obstacles.every(pair => Array.isArray(pair) && pair.length === 2 &&
          integer(pair[0], -course.width, course.width) && integer(pair[1], 0, course.finish))) invalid('invalid scene data.');
    if (!take.samples.every(row => Array.isArray(row) && row.length === 3 &&
        integer(row[0], -course.width / 2, course.width / 2) && integer(row[1], 0, course.finish) &&
        integer(row[2], -1000, 1000))) invalid('invalid transform track.');
  }
  if (!Array.isArray(take.schemas) || take.schemas.length > 256 || !Array.isArray(take.events) || take.events.length > 72_000) {
    invalid('invalid event channels.');
  }
  const schemas = new Map();
  for (const schema of take.schemas) {
    if (typeof schema?.id !== 'string' || schemas.has(schema.id) || !Array.isArray(schema.fields) || schema.fields.length > 64 ||
        schema.fields.some(field => typeof field?.name !== 'string' || !validType(field.type)) ||
        new Set(schema.fields.map(field => field.name)).size !== schema.fields.length) invalid('invalid event schema.');
    schemas.set(schema.id, schema.fields);
  }
  let previous = 0;
  for (const [sequence, event] of take.events.entries()) {
    const fields = schemas.get(event?.id);
    if (!fields || !integer(event.tick, previous, take.endTick) || event.sequence !== sequence ||
        !event.fields || Object.keys(event.fields).length !== fields.length ||
        !fields.every(({ name, type }) => Object.hasOwn(event.fields, name) && validValue(event.fields[name], type))) {
      invalid('invalid event payload or ordering.');
    }
    previous = event.tick;
  }
  let audio;
  if (take.audio !== undefined) {
    if (!authored) invalid('this take profile does not support game audio tracks.');
    audio = decodeGameAudio(take.audio, take.endTick, invalid);
  }
  if (!hydrate) return take;
  let renderedScene = scene;
  let samples = take.samples;
  if (allTextureIds.size && stage) {
    renderedScene = { ...scene, assets: core.hydrateTextureMeshes(scene.assets, take.textures) };
    // A tick's light names its sky image; the film reads the image itself.
    const lights = new Map();
    const withImage = light => {
      const key = JSON.stringify(light);
      if (!lights.has(key)) lights.set(key, { ...light, image: { ...light.image, texture: take.textures.find(texture => texture.id === light.image.texture) } });
      return lights.get(key);
    };
    if (samples.some(frame => frame[3]?.image)) samples = samples.map(frame => frame[3]?.image ? [frame[0], frame[1], frame[2], withImage(frame[3])] : frame);
  }
  if (allTextureIds.size && !stage) {
    const [mesh, gameMesh, arch] = core.hydrateTextureMeshes([scene.mesh, scene.gameMesh, scene.arch], take.textures);
    renderedScene = { ...scene, mesh, gameMesh, arch };
  }
  return { ...take, samples, scene: renderedScene, ...(audio && { audio }) };
}

const licenseName = /^[A-Za-z0-9.+() -]{1,128}$/;
const creditText = value => typeof value === 'string' && value.length >= 1 && value.length <= 300 && !/[\u0000-\u001f\u007f]/.test(value);

// riffglass.json may name the project's own license and author, and credit each outside file the project uses.
function projectCredits(manifest) {
  const bad = message => { throw new Diagnostic('RG403', message); };
  const { license, author, credits = {} } = manifest;
  if (license !== undefined && (typeof license !== 'string' || !licenseName.test(license))) bad('riffglass.json license is a license name or SPDX expression of up to 128 letters, digits, spaces and . + ( ) -.');
  if (author !== undefined && !creditText(author)) bad('riffglass.json author is one line of up to 300 characters.');
  if (credits === null || typeof credits !== 'object' || Array.isArray(credits) || Object.keys(credits).length > 1024) bad('riffglass.json credits maps up to 1,024 project file paths to their credit.');
  const fields = ['title', 'author', 'license', 'source'];
  for (const [path, credit] of Object.entries(credits)) {
    if (!relativePath(path)) bad(`riffglass.json credits: ${JSON.stringify(path)} is not a path inside the project.`);
    if (credit === null || typeof credit !== 'object' || Array.isArray(credit) || Object.keys(credit).some(name => !fields.includes(name)) ||
        Object.values(credit).some(value => !creditText(value)) || typeof credit.license !== 'string' || !licenseName.test(credit.license)) {
      bad(`riffglass.json credits for ${path} needs a license, and may give a title, author and source, each one line of up to 300 characters.`);
    }
  }
  return { license, author, files: credits };
}

export function loadProject(directory, sources = new Map(), {
  overlay, sourceBudget = Infinity, fileBudget = Infinity, semantic, packagePaths, observeRead,
} = {}) {
  const root = realpathSync(directory);
  const reader = observeInput => (path, limit, location) => {
    const bytes = readProjectFile(root, path, limit, location);
    observeRead?.(path, bytes);
    observeInput?.(path, bytes);
    return bytes;
  };
  const get = reader();
  const manifest = parseJson(get('riffglass.json', 64_000), 'riffglass.json');
  const lock = parseJson(get('riffglass.lock.json', 64_000), 'riffglass.lock.json');
  if (manifest?.format !== 1 || !relativePath(manifest?.entry) || !manifest.entry.endsWith('.rg')) {
    throw new Diagnostic('RG403', 'riffglass.json requires format 1 and an entry .rg file.');
  }
  if (manifest.language !== undefined && manifest.language !== language) {
    throw new Diagnostic('RG403', `This project uses language ${JSON.stringify(manifest.language)}. Riffglass ${version} reads language ${language}.`);
  }
  const textureProfile = Object.hasOwn(manifest, 'textureProfile') ? manifest.textureProfile : undefined;
  if (textureProfile !== undefined && textureProfile !== largeTextureProfile) {
    throw new Diagnostic('RG403', 'riffglass.json textureProfile must be "32MiB" or omitted.', { file: 'riffglass.json', line: 1, column: 1, length: 1 });
  }
  const credits = projectCredits(manifest);
  const budgets = manifest.budgets ?? {};
  const budgetNames = ['triangles', 'parts', 'textures'];
  if (budgets === null || typeof budgets !== 'object' || Array.isArray(budgets) ||
      Object.entries(budgets).some(([name, limit]) => !budgetNames.includes(name) || !Number.isSafeInteger(limit) || limit < 1)) {
    throw new Diagnostic('RG403', `riffglass.json budgets accepts positive whole numbers for ${budgetNames.join(', ')}.`);
  }
  const packages = lockedPackages(root, manifest, lock, observeRead);
  let sourceBytes = 0;
  const program = compile(manifest.entry, (file, via) => {
    if (sources.size >= fileBudget) throw new Diagnostic('RG401', 'Project exceeds the compilation file limit.', via?.loc);
    let source;
    if (file.startsWith('@')) {
      const { text, mirror } = packages.source(file, via?.loc);
      source = text;
      packagePaths?.set(file, mirror);
    } else {
      if (!relativePath(file) || !file.endsWith('.rg') || file.startsWith('packages/objects/')) {
        throw new Diagnostic('RG401', 'Expected a portable project-relative source outside installed package objects.', via?.loc);
      }
      source = overlay?.get(file) ?? get(file, 256_000, via?.loc).toString('utf8');
    }
    const size = Buffer.byteLength(source);
    sourceBytes += size;
    if (size > 256_000 || sourceBytes > sourceBudget) {
      throw new Diagnostic('RG401', 'Project source exceeds the compilation byte limit.', via?.loc);
    }
    sources.set(file, source);
    return source;
  }, semantic, packages.resolve);
  const target = name => {
    const item = program.exports.get(name);
    if (!item) throw new Diagnostic('RG404', `Unknown target ${name}.`, undefined, [`Available exports: ${[...program.exports.keys()].join(', ')}.`]);
    return item;
  };

  function plan(item, observeInput) {
    // A fresh observer follows this evaluator, including deferred input
    // reads. Nested inspections must never replace another plan's observer.
    const get = reader(observeInput);
    const declarations = [...reachable(program, item.id, item.settings)];
    const requirements = packages.used(declarations.map(([, declaration]) => declaration.loc.file));
    const inputs = new Map(requirements.map(packageItem => [packageItem.archive, packageItem.sha256]));
    const media = new Map();
    const textures = new Map();
    const meshes = new Map(), meshImports = [];
    const fonts = new Map();
    const subtitleTracks = new Map();
    let mediaBytes = 0;
    const embedded = new Map();
    const { charge, remaining, textureSlots } = targetTextures(textureProfile);
    let fontBytes = 0;
    let subtitleBytes = 0;
    function readGlb(path, location) {
      const bytes = get(path, glbLimit, location);
      const digest = hash(bytes);
      if (inputs.has(path) && inputs.get(path) !== digest) throw new Diagnostic('RG443', 'The GLB changed between imports. Retry the build.', location);
      inputs.set(path, digest);
      return bytes;
    }
    function readMedia(path, location) {
      const digest = typeof path === 'string' && mediaPath.exec(path)?.[1];
      if (!digest) throw new Diagnostic('RG409', 'Use the content-addressed path printed by riffglass ingest.', location);
      if (media.has(path)) return media.get(path);
      const bytes = get(path, mediaLimit, location);
      if ((mediaBytes += bytes.length) > 2 * mediaLimit) {
        throw new Diagnostic('RG409', 'The target exceeds the 256 MiB materialized media budget.', location);
      }
      if (hash(bytes) !== digest) throw new Diagnostic('RG409', 'Media bytes do not match the pinned digest.', location);
      const decoded = { ...decodeMedia(bytes, location), path };
      inputs.set(path, digest);
      media.set(path, decoded);
      return decoded;
    }
    const evaluator = core.createEvaluator(declarations, {
      readTake(path, location) {
        if (!relativePath(path) || !path.endsWith('.take')) throw new Diagnostic('RG401', 'Expected a project-relative .take path.', location);
        const bytes = get(path, maximumTake, location);
        const digest = hash(bytes);
        const pinned = /^takes\/objects\/([a-f0-9]{64})\.take$/.exec(path);
        if (pinned && digest !== pinned[1]) throw new Diagnostic('RG305', 'Take bytes do not match the pinned digest.', location);
        inputs.set(path, digest);
        return validateTake(parseJson(bytes, path, location), path, location, { hydrate: true });
      },
      readMedia,
      readSubtitles(path, location) {
        const pin = typeof path === 'string' && subtitlePath.exec(path)?.[1];
        if (!pin) throw new Diagnostic('RG439', 'Use the pinned subtitle path printed by riffglass ingest-subtitles.', location);
        if (subtitleTracks.has(path)) return subtitleTracks.get(path);
        const bytes = get(path, subtitleObjectLimit, location);
        if ((subtitleBytes += bytes.length) > 2 * subtitleObjectLimit || subtitleTracks.size === 32) {
          throw new Diagnostic('RG439', 'A target supports up to 32 subtitle inputs and 6 MiB of subtitle data.', location);
        }
        if (hash(bytes) !== pin) throw new Diagnostic('RG439', 'Subtitle bytes do not match the pinned digest.', location);
        const cues = decodeSubtitleObject(parseJson(bytes, path, location), core, location);
        subtitleTracks.set(path, cues);
        inputs.set(path, pin);
        return cues;
      },
      readFont(path, location) {
        const pin = typeof path === 'string' && fontPath.exec(path);
        if (!pin) throw new Diagnostic('RG438', 'Use the pinned font path printed by riffglass ingest-font.', location);
        if (fonts.has(path)) return fonts.get(path);
        const bytes = get(path, fontLimit, location);
        if ((fontBytes += bytes.length) > 2 * fontLimit || fonts.size === 16) {
          throw new Diagnostic('RG438', 'A target supports up to 16 project fonts and 8 MiB of font data.', location);
        }
        if (hash(bytes) !== pin[1]) throw new Diagnostic('RG438', 'Font bytes do not match the pinned digest.', location);
        const face = validateTypeface(bytes, location);
        if (face.extension !== pin[2]) throw new Diagnostic('RG438', 'The pinned font extension differs from its format.', location);
        const font = { key: pin[1], bytes };
        fonts.set(path, font);
        inputs.set(path, pin[1]);
        return font;
      },
      readLights(path, name, location) {
        if (!relativePath(path) || !/\.glb$/i.test(path)) throw new Diagnostic('RG443', 'Expected a project-relative .glb path.', location);
        const bytes = readGlb(path, location);
        return importGlbLights(bytes, location, name);
      },
      readView(path, name, location) {
        if (!relativePath(path) || !/\.glb$/i.test(path)) throw new Diagnostic('RG443', 'Expected a project-relative .glb path.', location);
        const bytes = readGlb(path, location);
        const views = importGlbViews(bytes, location);
        const view = name === '' ? views[0] : views.find(item => item.name === name);
        if (!view) {
          throw new Diagnostic('RG443', views.length ? `No camera in ${path} is named ${JSON.stringify(name)}. It has: ${views.map(item => JSON.stringify(item.name)).join(', ').slice(0, 300)}.` : `${path} stores no camera.`, location);
        }
        return view;
      },
      lettering(key, text, height, depth, tracking, steps, fonts, location) {
        if (meshes.has(key)) return meshes.get(key);
        if (meshes.size === 32) throw new Diagnostic('RG443', 'A target supports up to 32 imported or shaped meshes.', location);
        const mesh = lettering(text, height, depth, tracking, steps, fonts, location);
        meshes.set(key, mesh);
        return mesh;
      },
      readMesh(path, location, shapes, compactSkin = false) {
        if (!relativePath(path) || !/\.glb$/i.test(path)) throw new Diagnostic('RG443', 'Expected a project-relative .glb path.', location);
        const key = glbMeshKey(path, shapes, location, compactSkin);
        if (meshes.has(key)) return meshes.get(key);
        const bytes = readGlb(path, location);
        if (meshes.size === 32) throw new Diagnostic('RG443', 'A target supports up to 32 imported meshes.', location);
        const readImage = (image, side) => decodeStill(image, side, side === 512);
        const mesh = importGlb(bytes, location, readImage, (width, height, pixels) => {
          const map = textureFromPixels(width, height, pixels);
          if (embedded.has(map.id)) return embedded.get(map.id);
          embedded.set(map.id, map);
          charge(width, height, location, true);
          return map;
        }, unpackDraco, { unpackMeshopt, shapes, compactSkin, report: summary => meshImports.push({ path, ...summary }) });
        meshes.set(key, mesh);
        return mesh;
      },
      readTexture(path, location) {
        if (textures.has(path)) return textures.get(path);
        const texture = textureAsset(readMedia(path, location), location);
        charge(texture.width, texture.height, location);
        textures.set(path, texture);
        return texture;
      },
      readSky(path, location) {
        if (!relativePath(path) || !/\.hdr$/i.test(path)) throw new Diagnostic('RG435', 'Expected a project-relative .hdr path.', location);
        if (textures.has(path)) return textures.get(path);
        const bytes = get(path, skyLimit, location);
        const texture = skyAsset(bytes, location);
        charge(texture.width, texture.height, location);
        inputs.set(path, hash(bytes));
        textures.set(path, texture);
        return texture;
      },
      // `skyHeight` makes it a sky of that many rows: light in a sky file's bytes, not display values.
      bakeTexture(key, size, make, location, skyHeight) {
        if (textures.has(key)) return textures.get(key);
        charge(size, skyHeight ?? size, location);
        // One bake serves every target of this process that asks for the same geometry.
        if (!baked.has(key)) {
          if (baked.size === 64) baked.delete(baked.keys().next().value);
          baked.set(key, skyHeight ? skyFromPixels(size, skyHeight, make()) : textureFromPixels(size, size, make()));
        }
        const texture = baked.get(key);
        textures.set(key, texture);
        return texture;
      },
    });
    if (item.type === 'Game') {
      // Load every reachable texture, including those first used after a state change.
      for (const [id, decl] of declarations) if (decl.kind === 'input' && ['Texture', 'Mesh'].includes(decl.type)) evaluator.evaluate(id);
    }
    let value = evaluator.evaluate(item.id);
    let surfaceBake;
    if (item.type === 'Mesh') {
      const frozen = freezeSurfaces([{ mesh: value }], core, textureFromPixels, {
        loc: program.declarations.get(item.id)?.loc, budget: remaining(), textureSlots: textureSlots(),
      });
      value = frozen.models[0].mesh;
      surfaceBake = frozen.report;
      const triangles = value.reduce((sum, part) => sum + (part.kind === 'box' ? 12 : part.kind === 'wheel' ? 4 * part.sides - 4 :
        part.polygons.reduce((count, polygon) => count + polygon.length - 2, 0)), 0);
      const used = new Set(value.flatMap(part => [part.texture, part.normalMap, part.surfaceMap, part.glowMap, part.shadeMap].flatMap(map => map ? [map.id] : [])));
      const over = [['triangles', triangles], ['parts', value.length], ['textures', used.size]]
        .filter(([name, count]) => count > budgets[name])
        .map(([name, count]) => `${count.toLocaleString('en-US')} ${name} of ${budgets[name].toLocaleString('en-US')} allowed`);
      if (over.length) {
        throw new Diagnostic('RG442', `${item.name} exceeds the project asset budget: ${over.join('; ')}.`,
          program.declarations.get(item.id)?.loc, ['Simplify the recipe or raise budgets in riffglass.json.']);
      }
    }
    let sounds;
    let soundRecipes;
    let collisionWorlds;
    let locales;
    if (item.type === 'Game') {
      const authored = ['grid', 'stage'].includes(value.kind);
      // Each locales/<tag>.json translates the target's messages. A message it leaves out keeps its source wording.
      const folder = resolve(root, 'locales');
      const names = existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).sort() : [];
      if (names.length > 64) throw new Diagnostic('RG444', 'A project holds up to 64 locale files.', program.declarations.get(item.id)?.loc);
      for (const name of names) {
        let tag;
        try { tag = new Intl.Locale(name.slice(0, -5)).toString(); } catch { /* Reported below. */ }
        if (tag !== name.slice(0, -5)) throw new Diagnostic('RG444', `locales/${name} is not named after a language tag such as fr or pt-BR.`, program.declarations.get(item.id)?.loc);
      }
      locales = names.map(name => readLocale(name.slice(0, -5), get(`locales/${name}`, 1024 * 1024), declarations, manifest.entry, problem => {
        throw new Diagnostic('RG444', `locales/${name} ${problem}.`, program.declarations.get(item.id)?.loc);
      }, !authored));
    }
    if (item.type === 'Game' && ['grid', 'stage'].includes(value.kind)) {
      const world = core.makeAuthoredGame(value, evaluator);
      if (value.saveVersion !== undefined) {
        try {
          createGameSaveCodec(declarations, { ...value, id: item.id }, core, evaluator).encode(world.snapshot());
        } catch (error) {
          if (error.code !== 'RG423') throw error;
          throw new Diagnostic(error.code, error.message, error.location ?? program.declarations.get(item.id).grid.saveVersion.loc);
        }
      }
      soundRecipes = new Map();
      sounds = bakeGameSounds(declarations, evaluator, core, soundRecipes);
      collisionWorlds = declarations.filter(([, decl]) => decl.kind === 'const' && decl.type === 'CollisionWorld')
        .map(([id]) => [id, evaluator.evaluate(id)]);
    }
    const fps = item.settings ? evaluator.evaluate(item.settings) : core.fraction(30n);
    const { language, usedNames, player } = encodeProgram(declarations, item.type === 'Game' ? evaluator : undefined);
    const engine = engineDigest(item.type);
    // Include the actual shaped outlines, even when supplied by a bundled font.
    const outlines = [...meshes].filter(([key]) => key.startsWith('@text/')).map(([, mesh]) => hash(JSON.stringify(mesh)));
    const fingerprint = hash(JSON.stringify({ version, engine, language, inputs: [...inputs], file: item.path, ...(outlines.length && { outlines }) }));
    // Translations change the built page but not the game: takes, replays and saves stay valid when wording changes.
    const localeDigest = locales?.length ? hash(JSON.stringify(locales)) : undefined;
    const parameters = item.type === 'Mesh' ? declarations.flatMap(([id, declaration]) => {
      const control = declaration.control;
      return control ? [{ id, type: declaration.type, value: control.value, unit: control.unit }] : [];
    }) : undefined;
    // Who made the work and the files it uses. Like translations, this changes what is written beside an output, not the work itself.
    const used = [...inputs.keys()].filter(path => credits.files[path]).map(path => ({ path, ...credits.files[path] }));
    const legal = credits.license || credits.author || used.length
      ? { ...(credits.license && { license: credits.license }), ...(credits.author && { author: credits.author }), ...(used.length && { credits: used }) } : undefined;
    return { item, value, ...(surfaceBake && { surfaceBake }), fps, evaluator, language, usedNames, player, sounds, soundRecipes, locales, localeDigest, ...(textureProfile && { textureProfile }), textures, meshes, ...(meshImports.length && { meshImports }), collisionWorlds, fingerprint, inputs: Object.fromEntries(inputs), packages: requirements, parameters, legal };
  }

  function game(name) {
    const item = target(name);
    if (item.type !== 'Game') throw new Diagnostic('RG404', `${name} is not a game target.`);
    const result = plan(item);
    result.value = { ...result.value, id: item.id, version: result.fingerprint };
    return result;
  }

  return {
    root, manifest, program, sourceBytes, target, plan, game, packages: packages.list,
    read: get,
    write(path, bytes) { const file = fileInside(root, path, { write: true }); atomic(file, bytes); return file; },
  };
}
