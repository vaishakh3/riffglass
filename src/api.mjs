// The supported JavaScript interface for tools built on Riffglass: exporters to other formats, build scripts and
// checks in CI. What this module exports follows the package version; every other file in src/ may change without notice.
import { encodeGlb, framePng, graphics, meshBuffers, mixWav, png } from './artifacts.mjs';
import { motionForGlb, stageForGlb } from './scene-glb.mjs';
import { copyrightLine } from './credits.mjs';
import { plateExr } from './film-plate.mjs';
import { inspectTarget } from './inspection.mjs';
import { framing } from './framing.mjs';
import { frameExposure, pictureQuality, sampledFrame } from './render-quality.mjs';
import { compile } from './compiler.mjs';
import { controlSheet, partSheet, proposeControl, targetControls } from './project-controls.mjs';
import { openForPreview } from './control-preview.mjs';
import { placementSheet } from './part-placement.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { formatModule } from './format.mjs';
import { commandInput } from './game-recording.mjs';
import { build as buildTarget, deliverWith, estimateRender, prepareRender, prepareTimeline, render, renderBrowser } from './jobs.mjs';
import { core, language, version } from './project.mjs';

export { Diagnostic, language, version };
export { composeModel, draftLayout, layoutModel, linkLayout, preflightLayout } from './model-plan.mjs';
export { draftModel } from './brief.mjs';
export { repaintModel } from './repaint.mjs';
export { verifyFilm } from './verify-film.mjs';
export { packTakeStorage, unpackTakeStorage } from './take-storage.mjs';

function frameSelection(frame, range) {
  if ((frame !== undefined && !Number.isSafeInteger(frame)) ||
      (range !== undefined && (frame !== undefined || !Array.isArray(range) || range.length !== 2 ||
        !Number.isSafeInteger(range[0]) || !Number.isSafeInteger(range[1])))) {
    throw new Diagnostic('RG405', 'Choose a frame or a half-open frame range [first, last].');
  }
  return { frame, range: range?.join(':') };
}

function deliverySettings({ size, preset, portrait, shot, frame, range, loudness, audioOnly, stems, pngOnly, spatial, temporal, shutter,
  budget, renderer, chrome, ...extra }, mode) {
  if (Object.keys(extra).length) throw new Diagnostic('RG405', `Unsupported delivery option ${Object.keys(extra)[0].slice(0, 80)}. Select a shot, frame or range.`);
  if (mode === 'browser' && renderer === undefined) renderer = 'webgl';
  if (renderer !== undefined && (!['software', 'webgl', 'webgpu'].includes(renderer) ||
      (mode === 'browser' && renderer === 'software') || (mode === 'software' && renderer !== 'software'))) {
    throw new Diagnostic('RG405', 'Use deliver for software or deliverBrowser for webgl or webgpu.');
  }
  if (chrome !== undefined && !['webgl', 'webgpu'].includes(renderer)) {
    throw new Diagnostic('RG405', 'Choose a browser renderer with chrome.');
  }
  if (audioOnly && (pngOnly || portrait || [size, preset, spatial, temporal, shutter, renderer].some(value => value !== undefined))) {
    throw new Diagnostic('RG405', 'Choose audioOnly without picture options.');
  }
  if (loudness !== undefined && (!Number.isFinite(loudness) || loudness < -40 || loudness > -5)) {
    throw new Diagnostic('RG405', 'Choose a loudness from -40 to -5 LUFS.');
  }
  return { size, preset, portrait, shot, ...frameSelection(frame, range), loudness, audioOnly, stems, pngOnly,
    spatial, temporal, shutter, budget, renderer, chrome };
}

const gameKeys = ['up', 'down', 'left', 'right', 'action'];
const kinds = { Mesh: 'model', Game: 'game', Video: 'film' };

// Reads the project in a folder. A source error is thrown as a Diagnostic, with code, message, location and notes.
export function openProject(directory) {
  const sources = new Map();
  const { project, previewControl, previewOrbit, previewPartSet, previewPlacement } = openForPreview(directory, sources);
  const item = name => project.target(name);
  return {
    root: project.root,
    name: project.manifest.name ?? null,
    targets: () => [...project.program.exports.values()].map(({ name, type, path }) => ({ name, kind: kinds[type] ?? type, path })),
    controls(name) { return targetControls(project, sources, name); },
    controlSheet(name) { return controlSheet(project, sources, name); },
    partSheet(name, options) { return partSheet(project, sources, name, Infinity, options); },
    placementSheet(name) { return placementSheet(project, sources, name); },
    previewOrbit,
    previewPartSet,
    previewPlacement,
    proposeControl(name, request) { return proposeControl(project, sources, name, request); },
    previewControl,
    inspect(name, options) { return inspectTarget(project, item(name), options); },
    modelGlb(name, { editable = false } = {}) {
      const target = item(name);
      if (target.type !== 'Mesh') throw new Diagnostic('RG404', `${name} is not a model target.`);
      if (typeof editable !== 'boolean') throw new Diagnostic('RG405', 'Choose true or false for editable.');
      const plan = project.plan(target);
      return encodeGlb(meshBuffers(plan.value), name, copyrightLine(plan.legal), { editable });
    },
    // The finished model of a model target, as triangles grouped by surface, in meters with +y up.
    mesh(name) {
      const target = item(name);
      if (target.type !== 'Mesh') throw new Diagnostic('RG404', `${name} is not a model target.`);
      const plan = project.plan(target);
      const { positions, normals, colors, uvs, uvs1, tangents, min, max, groups } = meshBuffers(plan.value);
      // Material slots share images within one export. Keep mutable copies
      // separate from the renderer's immutable cached input textures.
      const images = new Map();
      function maps(group) {
        const result = {};
        for (const name of ['texture', 'surfaceMap', 'normalMap', 'glowMap', 'shadeMap']) {
          const image = group[name];
          if (!image) continue;
          const { id, width, height } = image;
          if (!images.has(id)) images.set(id, { id, width, height, pixels: graphics.texturePixels(image).slice() });
          result[name] = images.get(id);
        }
        if (!Object.keys(result).length) return;
        return { maps: result, soft: Boolean(group.soft), repeat: Boolean(group.repeat),
          ...(group.filter && { filter: { ...group.filter } }),
          ...(group.normalMap && { normalScale: group.normalScale, normalRepeat: group.normalRepeat ?? 1 }) };
      }
      return {
        positions, normals, ...(colors && { colors }), ...(uvs && { uvs }), ...(uvs1 && { uvs1 }), ...(tangents && { tangents }), bounds: { min, max },
        ...(plan.surfaceBake && { surfaceBake: plan.surfaceBake }),
        groups: groups.map(group => {
          const { color, key, material, opacity, indices, placements } = group;
          return {
            // A part with no material() is drawn plainly; the factors given for it are the ones a GLB export writes.
            color, part: key ?? null, plain: !material, metallic: material?.metallic ?? 0, roughness: material?.roughness ?? 0.8,
            ...maps(group),
            ...(group.doubleSided && { doubleSided: true }),
            ...(placements && { placements: structuredClone(placements) }),
            ...(material?.anisotropy && { anisotropy: { ...material.anisotropy } }),
            ...(material?.iridescence && { iridescence: { ...material.iridescence } }),
            ...(material?.glass && { glass: { ...material.glass } }),
            ...(material?.clearcoat && { clearcoat: material.clearcoat, clearcoatRoughness: material.clearcoatRoughness }),
            ...(material?.emissiveStrength !== undefined && { emissiveStrength: material.emissiveStrength }),
            emissive: material?.emissive ?? '#000000', opacity: opacity ?? 1, indices,
          };
        }),
      };
    },
    // A film target's timing, and any of its frames drawn by the software renderer, without sound.
    film(name) {
      const target = item(name);
      if (target.type !== 'Video') throw new Diagnostic('RG404', `${name} is not a film target.`);
      const plan = project.plan(target);
      const timeline = core.timeline(plan.value);
      const frames = Number(core.ceil(core.mul(timeline.duration, plan.fps)));
      const checkFrame = (index, width, height) => {
        if (!Number.isInteger(index) || index < 0 || index >= frames) throw new Diagnostic('RG405', `Frame ${index} is outside 0 to ${frames - 1}.`);
        if (![width, height].every(side => Number.isInteger(side) && side >= 1 && side <= 8192)) throw new Diagnostic('RG405', 'Choose a width and height from 1 to 8192 pixels.');
      };
      // Reuse the cut list across sequential frames. Keep only the most
      // recent sampler so scrubbing shutter angles has bounded memory.
      let exposure;
      function sampleTimes(index, quality) {
        const { temporal, shutterDegrees } = quality;
        if (exposure?.temporal !== temporal || exposure.shutterDegrees !== shutterDegrees) {
          exposure = { temporal, shutterDegrees, times: frameExposure(timeline, plan.fps, quality) };
        }
        return exposure.times(index);
      }
      function frame(index, width, height, options = {}) {
        checkFrame(index, width, height);
        const quality = pictureQuality(options, width, height);
        if (quality.spatial > 1 || quality.temporal > 1) {
          return sampledFrame(timeline, sampleTimes(index, quality), width, height, quality);
        }
        const scene = timeline.sample(core.frameTime(index, plan.fps));
        const surface = graphics.raster(width, height);
        graphics.draw(surface, scene);
        return { width, height, pixels: surface.pixels };
      }
      return {
        frames,
        fps: Number(plan.fps.n) / Number(plan.fps.d),
        seconds: Number(timeline.duration.n) / Number(timeline.duration.d),
        // Straight RGBA, 8 bits a channel, rows from the top.
        frame,
        framePng: (...args) => png(frame(...args)),
        framing({ frame, range, shot, size, portrait, preset, subject, part, stride, clearance, margin } = {}) {
          const options = { ...frameSelection(frame, range), shot, size, portrait, preset };
          return framing(prepareTimeline(project, target, options, plan), { subject, part, stride, clearance, margin });
        },
        frameGlb(index, width = 640, height = 360, options) {
          checkFrame(index, width, height);
          const scene = timeline.sample(core.frameTime(index, plan.fps));
          return stageForGlb(scene, width, height, options).encode(copyrightLine(plan.legal));
        },
        animationGlb(first = 0, last = frames, width = 640, height = 360) {
          let subdivisions = 1, loop = false, motionKeys = false;
          if (first !== null && typeof first === 'object') {
            if (arguments.length !== 1 || ![Object.prototype, null].includes(Object.getPrototypeOf(first))) {
              throw new Diagnostic('RG405', 'Pass one GLB options object or positional arguments.');
            }
            const { range = [0, frames], width: w = 640, height: h = 360, subdivisions: steps = 1,
              loop: repeat = false, motionKeys: keys = false, ...extra } = first;
            const unknown = Reflect.ownKeys(extra)[0];
            if (unknown !== undefined) throw new Diagnostic('RG405', `Unsupported animated GLB option ${String(unknown).slice(0, 80)}.`);
            if (!Array.isArray(range) || range.length !== 2) throw new Diagnostic('RG405', 'Choose a half-open GLB frame range [first, last].');
            [first, last] = range;
            width = w;
            height = h;
            subdivisions = steps;
            loop = repeat;
            motionKeys = keys;
          }
          return motionForGlb(timeline, plan.fps, first, last, width, height, name, subdivisions, loop, motionKeys).encode(copyrightLine(plan.legal));
        },
        frameExr(index, width, height, { spatial, temporal, shutter, passes = false } = {}) {
          checkFrame(index, width, height);
          const quality = pictureQuality({ spatial, temporal, shutter }, width, height);
          const times = sampleTimes(index, quality);
          return plateExr(timeline, times, width, height, quality, index, plan.fps, passes, graphics.rayTools);
        },
        sound(sampleRate = 48_000) {
          if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192_000) throw new Diagnostic('RG405', 'Choose a sample rate from 8000 to 192000 Hz.');
          const wav = mixWav(timeline, sampleRate);
          const count = (wav.length - 44) / 4;
          const [left, right] = [new Float32Array(count), new Float32Array(count)];
          for (let index = 0; index < count; index++) {
            left[index] = wav.readInt16LE(44 + index * 4) / 32768;
            right[index] = wav.readInt16LE(46 + index * 4) / 32768;
          }
          return { sampleRate, left, right };
        },
        deliverWith: options => deliverWith(project, target, plan, options),
        estimate(options = {}) {
          return estimateRender(prepareRender(project, target, deliverySettings(options, 'estimate'), plan));
        },
        deliver(options = {}) {
          return render(project, target, deliverySettings(options, 'software'));
        },
        async deliverBrowser(options = {}) {
          return renderBrowser(project, target, deliverySettings(options, 'browser'));
        },
      };
    },
    // Host an authored game without a player. The caller decides when to stop stepping.
    game(name) {
      const target = item(name);
      if (target.type !== 'Game') throw new Diagnostic('RG404', `${name} is not a game target.`);
      const { value: game, evaluator, legal } = project.game(name);
      if (game.kind !== 'grid' && game.kind !== 'stage') throw new Diagnostic('RG404', `${name} is a rally game; only games written with a step rule can be played from JavaScript.`);
      return {
        kind: game.kind, tickRate: game.tickRate, keys: [...gameKeys],
        start() {
          const world = core.makeAuthoredGame(game, evaluator);
          let now = world.snapshot();
          const words = label => typeof label === 'string' ? label : evaluator.wording(label);
          const told = () => ({
            tick: now.tick, state: structuredClone(now.state), events: now.events.map(({ id, fields }) => ({ id, fields: structuredClone(fields) })),
            ...(now.result && { result: { ...now.result, title: words(now.result.title), detail: words(now.result.detail), unit: words(now.result.unit) } }),
            hud: structuredClone(now.hud ?? []), ...(now.tiles && { tiles: now.tiles.map(({ x, y, color }) => ({ x, y, color })) }),
          });
          return {
            snapshot: told,
            step(keys = [], axes, pointer) {
              if (!Array.isArray(keys) || keys.some(key => !gameKeys.includes(key))) throw new Diagnostic('RG405', `Keys are a list from ${gameKeys.join(', ')}.`);
              now = world.step(commandInput({ keys, axes, pointer }));
              return told();
            },
            frameGlb(width = 640, height = 360, options) {
              return stageForGlb(now.scene, width, height, options).encode(copyrightLine(legal));
            },
            framePng(width, height) {
              if (!now.scene) throw new Diagnostic('RG404', 'Only a stage game has a picture here; a grid game gives its tiles.');
              if (![width, height].every(side => Number.isInteger(side) && side >= 1 && side <= 8192)) throw new Diagnostic('RG405', 'Choose a width and height from 1 to 8192 pixels.');
              return framePng(now.scene, width, height);
            },
          };
        },
      };
    },
    build: (name, options) => buildTarget(project, item(name), options),
  };
}

// Checks one module's text without a project folder. Returns the diagnostics found, the first error only.
export function checkSource(text, file = 'main.rg') {
  try {
    compile(file, path => {
      if (path === file) return text;
      throw new Diagnostic('RG402', `checkSource reads one module; ${path} is not available.`);
    });
    return [];
  } catch (error) {
    if (!(error instanceof Diagnostic)) throw error;
    return [error.toJSON()];
  }
}

// Formats one module's text as `riffglass format` does.
export const formatSource = (text, file = 'main.rg') => formatModule(file, text).text;
