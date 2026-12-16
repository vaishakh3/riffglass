import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { SymbolIndex } from '../lsp/symbols.mjs';
import { fixesFor } from '../quick-fixes.mjs';
import { trace, foldDriving, sceneAt } from '../trace.mjs';
import { removalFix, unusedNames } from '../lint.mjs';
import { Diagnostic } from '../diagnostic.mjs';
import { parse } from '../parser.mjs';
import { readSection, revisionError, spliceSource } from './source-edit.mjs';
import { core, version, hash, loadProject, readProjectFile, fileInside, inputsMatch, checkEditPath, atomic } from '../project.mjs';
import { reachable } from '../compiler.mjs';
import { createAudioMeter, describeAsset, describeAudioMeter, describeMask, framePng, mixWav, sampleBoundary, wavBlocks, waveformPeaks } from '../artifacts.mjs';
import { audioRate } from '../media-format.mjs';
import { migrateSave } from '../save-migration.mjs';
import { applyControlPatch, controlPatch } from '../control-value.mjs';
import { controlRevision, controlSheet, partSheet, proposeControl } from '../project-controls.mjs';
import { applyPlacementPatch, placementRevision, placementSheet, proposePlacement, selectPlacement } from '../part-placement.mjs';
import { auditPlacement } from '../placement-audit.mjs';
import { boundedControls } from './authoring.mjs';
import { cameraCurve } from './camera.mjs';
import { inspectTarget } from '../inspection.mjs';
import { previewScene } from '../film-preview.mjs';
import { estimateRender, prepareRender, prepareTimeline } from '../jobs.mjs';
import { maxGameScriptBytes } from '../game-input.mjs';
import { validateCommands } from '../game-recording.mjs';
import { validateJob } from '../workspace-input.mjs';

const maxSource = 256_000;
const maxPreviewBytes = 1_000_000;
const subtitleView = ({ start, end, text, burn }) => ({ start: core.show(start), end: core.show(end), text, burn });
function describeOverlay(layer) {
  return {
    start: core.show(layer.start), end: core.show(layer.end), opacity: layer.opacity,
    rectangle: layer.rectangle, fade: core.show(layer.fade),
    ...(layer.fade.n && { fadeStart: core.show(layer.fadeStart) }),
    ...(layer.track.segments.some(({ clip }) => clip.tracing || clip.lens) && { sampled: true }),
    kinds: [...new Set(layer.track.segments.map(segment => segment.clip.kind))],
    ...(layer.mask && { mask: describeMask(layer.mask) }),
    ...(layer.track.overlays.length && { overlays: layer.track.overlays.map(describeOverlay) }),
  };
}

function activeMasks(scene) {
  if (scene.kind === 'shape') return [describeMask(scene.mask)];
  if (scene.kind !== 'layered') return [];
  return [...activeMasks(scene.base), ...scene.layers.flatMap(({ scene: branch, mask }) =>
    [...(mask ? [describeMask(mask)] : []), ...activeMasks(branch)])];
}
function checkAudioBus(timeline, bus) {
  if (bus && bus !== 'master' && !timeline.audioBuses.some(entry => entry.name === bus)) {
    throw new Diagnostic('RG440', `The film has no audio bus named ${bus}.`);
  }
}

export function sourcePath(path) {
  if (!/^([A-Za-z0-9_-][\w.-]*\/)*[A-Za-z0-9_-][\w.-]*\.rg$/.test(path) ||
      path.startsWith('packages/objects/') || path.split('/').some(part => part.endsWith('.'))) {
    throw new Diagnostic('RG401', 'Use a portable project-relative .rg file path.');
  }
  return path;
}

export function projectService(directory) {
  const root = realpathSync(directory);

  function source(path) {
    if (path.startsWith('@')) {
      const sources = new Map();
      load(sources);
      if (!sources.has(path)) throw new Diagnostic('RG402', `Locked package source ${path} is unavailable.`);
      const text = sources.get(path);
      return { path, text, sha256: hash(text), readOnly: true };
    }
    sourcePath(path);
    if (!fileInside(root, path).endsWith('.rg')) throw new Diagnostic('RG401', 'The source path must resolve to a .rg file.');
    const bytes = readProjectFile(root, path, maxSource);
    return { path, text: bytes.toString('utf8'), sha256: hash(bytes) };
  }

  function load(sources = new Map(), overlay, observeRead) {
    return loadProject(root, sources, { overlay, observeRead, sourceBudget: 4 * 1024 * 1024, fileBudget: 512 });
  }

  // Ways to clear the project's current error, checked by compiling each one. `draft` replaces one file's saved text.
  function fixes(draft) {
    const sources = new Map();
    const index = new SymbolIndex();
    const overlay = draft ? new Map([[draft.path, draft.text]]) : undefined;
    const options = { sourceBudget: 4 * 1024 * 1024, fileBudget: 512 };
    try {
      const packagePaths = new Map();
      loadProject(root, sources, { ...options, overlay, semantic: index, packagePaths });
      // A project that compiles has no error to fix; what is left is names nothing uses, each with its removal where one line holds it.
      const unused = unusedNames(index, packagePaths).map(warning => {
        const { file, line } = warning.location;
        const text = sources.get(file);
        const removal = removalFix(warning, text);
        if (!removal) return warning;
        const lines = text.split('\n');
        const length = lines[line - 1].length + (line < lines.length ? 1 : 0);
        lines.splice(line - 1, 1);
        try {
          loadProject(root, new Map(), { ...options, overlay: new Map([...(overlay ?? []), [file, lines.join('\n')]]) });
        } catch (remaining) {
          if (!(remaining instanceof Diagnostic)) throw remaining;
          return warning;
        }
        return { ...warning, fix: { title: removal.title, path: file, line, column: 1, length, replacement: '' } };
      });
      return { fixes: [], ...(unused.length ? { warnings: unused } : {}) };
    } catch (error) {
      if (!(error instanceof Diagnostic)) throw error;
      const declared = (index.modules.get(error.location?.file) ?? []).map(symbol => symbol.name);
      const check = (path, text) => {
        try {
          loadProject(root, new Map(), { ...options, overlay: new Map([...(overlay ?? []), [path, text]]) });
        } catch (remaining) {
          if (!(remaining instanceof Diagnostic)) throw remaining;
          return remaining;
        }
      };
      return { diagnostic: error.toJSON(), fixes: fixesFor(error, sources, declared, check) };
    }
  }

  const readManifest = () => readProjectFile(root, 'riffglass.json', 64_000).toString('utf8');

  function describe() {
    const sources = new Map();
    const project = load(sources);
    return {
      name: typeof project.manifest.name === 'string' ? project.manifest.name : 'Riffglass project',
      entry: project.manifest.entry, toolchain: version,
      files: [...sources].map(([path, text]) => ({ path, bytes: Buffer.byteLength(text), sha256: hash(text),
        ...(path.startsWith('@') ? { readOnly: true } : {}),
      })),
      targets: [...project.program.exports.values()].map(({ id, name, type, path, loc }) => ({ id, name, type, path, location: loc })),
      ...(project.packages.length ? { packages: project.packages } : {}),
    };
  }

  // Keep just the last inspected film. Verify the exact bytes consumed by
  // that load, including sources, lockfile, installed archives and external
  // assets. Modification times alone can miss an editor's atomic replace.
  let film;
  function remembered(name) {
    if (film?.name !== name) return;
    // Use the normal compiler path for any diagnostics on changed inputs.
    if (!inputsMatch(root, film.files)) film = undefined;
    return film?.checked;
  }

  function findTarget(name, fingerprint, project) {
    const item = project?.target(name);
    const checked = project ? { project, item, plan: project.plan(item) } : remembered(name) ?? checkTarget(name);
    if (fingerprint !== undefined && checked.plan.fingerprint !== fingerprint) {
      throw new Diagnostic('RG426', 'The target changed. Reopen it to play the latest edit.');
    }
    return checked;
  }

  // Plays a game through a project input script and tells what each tick changed. Nothing is written.
  // With `fold`, a rally game's runs of steady driving come back as one entry each.
  function traceGame(target, input, first, last, fold) {
    const traced = trace(load(), target, input, { first, last, limit: 256 });
    return fold && traced.kind === 'rally' ? { ...traced, ticks: foldDriving(traced.ticks) } : traced;
  }

  // The project's input scripts: JSON files with a playable `commands` list, by path, with the ticks each plays.
  // With a game named, a recording made of another game or build is left out; a hand-written script names no game.
  // Built files, takes, packages and hidden folders are passed over; the search stops at 4,000 files or 64 scripts.
  function inputScripts(target) {
    const game = target === undefined ? undefined : load().game(target).value;
    const scripts = [];
    let seen = 0;
    const visit = (folder, depth) => {
      for (const entry of readdirSync(join(root, folder), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
        if (scripts.length >= 64 || ++seen > 4000) return;
        const path = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (depth < 4 && !entry.name.startsWith('.') && !['build', 'takes', 'packages', 'node_modules'].includes(entry.name)) visit(path, depth + 1);
        } else if (entry.isFile() && entry.name.endsWith('.json') && lstatSync(join(root, path)).size <= maxGameScriptBytes) {
          try {
            const script = JSON.parse(readFileSync(join(root, path), 'utf8'));
            if (!Array.isArray(script?.commands)) continue;
            const ticks = validateCommands(script.commands);
            if (!game || script.format === undefined ||
                (script.format === 'riffglass.input/1' && script.game === game.id && script.version === game.version)) scripts.push({ path, ticks });
          } catch {
            // Not JSON, or commands no game can play: not a script to offer.
          }
        }
      }
    };
    visit('', 0);
    return scripts;
  }

  const tracedGame = {};
  function tracePicture(target, input, tick, width, height) {
    const project = load();
    const item = project.target(target);
    const { scene, hud, total, readout } = sceneAt(project, target, input, tick, tracedGame);
    // A grid game's view is its board, which its HUD is laid over, so the picture takes the board's shape at the height asked.
    if (scene.kind === 'grid') width = Math.min(960, Math.max(64, Math.round(height * scene.width / scene.height)));
    const bytes = framePng(scene.kind === 'race' ? { ...scene, game: { ...scene.game, id: item.id } } : scene, width, height);
    if (bytes.length > maxPreviewBytes) throw new Diagnostic('RG410', 'The preview exceeds the response size limit. Choose a smaller size.');
    return { target, tick, total, width, height, sha256: hash(bytes), hud, ...(readout && { readout }), png: Buffer.from(bytes).toString('base64') };
  }

  function checkTarget(target, sources = new Map()) {
    const files = new Map();
    let consistent = true;
    const observed = load(sources, undefined, (path, bytes) => {
      const sha256 = hash(bytes);
      if (files.has(path) && files.get(path).sha256 !== sha256) consistent = false;
      files.set(path, { size: bytes.length, sha256 });
    });
    const item = observed.target(target);
    const checked = { project: observed, item, plan: observed.plan(item) };
    if (consistent && item.type === 'Video') film = { name: target, checked, files };
    return checked;
  }

  function inspect(target) {
    const sources = new Map();
    const { project, item, plan } = checkTarget(target, sources);
    const graph = [...reachable(project.program, item.id, item.settings)]
      .filter(([, declaration]) => declaration.kind !== 'export');
    const declarations = graph
      .map(([id, { name, kind, type, result, params, loc }]) => ({
        id, name, kind, type: type ?? result ?? null, location: loc,
        parameters: (params ?? []).map(({ name, annotation, fallback }) => ({ name, type: annotation, hasDefault: Boolean(fallback) })),
      }));
    const output = { target, type: item.type, path: item.path, fingerprint: plan.fingerprint, inputs: plan.inputs, declarations,
      ...(plan.packages.length ? { packages: plan.packages } : {}),
    };
    const revisions = new Map();
    const controls = graph.flatMap(([id, decl]) => {
      if (!decl.control) return [];
      const path = decl.control.location.file;
      if (!revisions.has(path)) revisions.set(path, hash(sources.get(path)));
      return [{ id, type: decl.type, ...decl.control, path, sha256: revisions.get(path), readOnly: path.startsWith('@') }];
    });
    if (controls.length) output.controls = controls;
    if (item.type === 'Mesh') output.asset = describeAsset(plan.value);
    if (plan.value?.kind === 'grid') {
      output.grid = { width: plan.value.width, height: plan.value.height, tickRate: plan.value.tickRate,
        step: plan.value.step, draw: plan.value.draw };
    }
    if (plan.value?.kind === 'stage') {
      output.stage = { tickRate: plan.value.tickRate, step: plan.value.step, draw: plan.value.draw };
    }
    if (item.type === 'Game' && plan.value.saveVersion !== undefined) {
      output.save = { version: plan.value.saveVersion, migrations: (plan.value.saveMigrations ?? []).map(({ from, to, handler }) =>
        ({ from, to, handler })) };
    }
    if (plan.sounds?.length) output.sounds = plan.sounds.map(([id, sound]) => ({ id, samples: sound.samples, sampleRate: 48_000 }));
    if (plan.collisionWorlds?.length) output.collisionWorlds = plan.collisionWorlds.map(([id, { colliders }]) => ({
      id, solids: colliders.filter(box => !box.sensor).length, sensors: colliders.filter(box => box.sensor).length,
      layers: [...new Set(colliders.map(box => box.layer))].sort((a, b) => a - b),
    }));
    if (item.type !== 'Video') return output;
    const timeline = core.timeline(plan.value);
    const samples = Number(sampleBoundary(timeline.duration, audioRate));
    return {
      ...output, fps: core.show(plan.fps), duration: core.show(timeline.duration),
      frames: Number(core.ceil(core.mul(timeline.duration, plan.fps))),
      ...(timeline.shots.length && { shots: timeline.shots.map(({ name, start, end }) => ({
        name, start: core.show(start), end: core.show(end),
        range: [Number(core.ceil(core.mul(start, plan.fps))), Number(core.ceil(core.mul(end, plan.fps)))],
      })) }),
      ...(timeline.subtitles.length && { subtitleCues: timeline.subtitles.length }),
      ...(timeline.audioBuses.length && { audioBuses: timeline.audioBuses }),
      ...(Number.isSafeInteger(samples) && (timeline.audio.length || timeline.cueSegments.length) ? {
        playbackAudio: { rate: audioRate, samples },
      } : {}),
      segments: timeline.segments.map(({ clip, start, end }) => ({
        kind: clip.kind, start: core.show(start), end: core.show(end),
        ...(clip.tracing && { tracing: clip.tracing }),
        ...(clip.lens && { aperture: clip.lens.aperture }),
        ...(clip.caption ? { caption: clip.caption } : {}),
        ...(clip.kind === 'shape' && { outline: describeMask(clip.mask), fill: clip.fill }),
        ...(clip.kind === 'take' ? {
          takeStart: core.show(clip.start), takeEnd: core.show(clip.end), speed: core.show(clip.speed ?? core.one),
          ...(clip.camera?.socket ? { cameraSocket: clip.camera.socket } : {}),
          ...(clip.bindings ? { recordedVersion: clip.take.version,
            appearance: [...clip.bindings.values()].map(({ id, name, channels, rig }) => ({
              id, name, channels, rig: rig.id, sockets: rig.sockets.map(socket => socket.id),
            })),
          } : {}),
          ...(clip.take.format === 'riffglass.stage-take/1' ? {
            media: 'stage', projection: clip.view?.mode ?? 'recorded',
          } : {}),
        } : {}),
        ...(['footage', 'imageSequence', 'still'].includes(clip.kind) ? {
          sourceStart: core.show(clip.start), speed: core.show(clip.speed),
          sourceSize: [clip.media.width, clip.media.height],
          ...(clip.kind === 'imageSequence' ? {
            sourceRate: core.show(clip.rate), sourceFrames: clip.media.frames, firstSourceImage: clip.media.first,
          } : {}),
        } : {}),
        ...(clip.kind === 'scene3d' ? {
          sourceStart: core.show(clip.start), speed: core.show(clip.speed),
          projection: (clip.view ?? clip.scene.view).mode, nodes: clip.scene.nodes.map(node => ({
            id: node.id, parent: node.parent || null, keys: node.keys?.length ?? 0,
          })),
        } : {}),
      })),
      ...(timeline.overlays.length ? { overlays: timeline.overlays.map(describeOverlay) } : {}),
      ...(timeline.audio.length ? { audio: timeline.audio.map(layer => ({
        start: core.show(layer.start), end: core.show(layer.end), sourceStart: core.show(layer.sourceStart),
        speed: core.show(layer.speed), gain: layer.gain, pan: layer.pan,
        ...(layer.bus && { bus: layer.bus.name }),
        ...(layer.media.id && { sound: layer.media.id }),
      })) } : {}),
    };
  }

  function frame(target, index, width, height, fingerprint, quality) {
    return renderFrame(findTarget(target, fingerprint), index, width, height, quality);
  }

  function renderEstimate({ target, fingerprint, ...request }) {
    validateJob(request, true);
    const options = { ...request, range: request.range?.join(':') };
    const { project, item, plan } = findTarget(target);
    if (fingerprint !== undefined && plan.fingerprint !== fingerprint) {
      throw new Diagnostic('RG411', 'The target changed. Reopen it to check the latest render plan.');
    }
    return estimateRender(prepareRender(project, item, options, plan));
  }

  function subtitles(target, offset, limit) {
    const { item, plan } = findTarget(target);
    if (item.type !== 'Video') throw new Diagnostic('RG404', `${item.name} is not a video target.`);
    const { duration, subtitles } = core.timeline(plan.value);
    return { target, fingerprint: plan.fingerprint, duration: core.show(duration), total: subtitles.length, offset,
      cues: subtitles.slice(offset, offset + limit).map(subtitleView) };
  }

  // The scene at one film frame as a tree: every object and group with its parent and its world position at that frame.
  function camera(target, frame, fingerprint, currentOnly) {
    return cameraCurve(findTarget(target, fingerprint), frame, currentOnly);
  }

  function hierarchy(target, index, fingerprint) {
    const { item, plan } = findTarget(target, fingerprint);
    if (item.type !== 'Video') throw new Diagnostic('RG404', `${item.name} is not a video target.`);
    const timeline = core.timeline(plan.value);
    const time = core.frameTime(index, plan.fps);
    if (core.compare(time, timeline.duration) >= 0) throw new Diagnostic('RG405', `Frame ${index} is past the end of ${item.name}.`);
    const segment = timeline.segments.find(segment => core.compare(time, segment.end) < 0);
    const output = { target: item.name, frame: index, time: core.show(time), clip: timeline.segments.indexOf(segment), kind: segment.clip.kind, nodes: [] };
    if (segment.clip.kind !== 'scene3d') return output;
    const { clip } = segment;
    const sceneTime = core.add(clip.start, core.mul(core.sub(time, segment.start), clip.speed));
    const world = new Map();
    core.sampleScene(clip.scene, sceneTime, world, undefined, true);
    const round = value => Number(value.toFixed(4));
    const light = clip.scene.light;
    return { ...output, sceneTime: core.show(sceneTime),
      nodes: clip.scene.nodes.map(node => {
        const { position, yaw, scale } = world.get(node.id);
        return { id: node.id, parent: node.parent || null, kind: node.mesh ? 'object' : 'group',
          position: position.map(round), yaw: round(yaw), scale: round(scale), keys: node.keys?.length ?? 0,
          ...(node.mesh && { pieces: node.mesh.length, colors: [...new Set(node.mesh.map(piece => piece.color))].slice(0, 6) }),
          ...(node.play && { clip: node.play.clip }),
        };
      }),
      ...(light && { lights: [
        { kind: 'sun', color: light.sun, shadows: Boolean(light.shadows) },
        ...(light.lamps ?? []).map(lamp => ({ kind: lamp.toward ? 'spot' : 'lamp', color: lamp.color, position: lamp.at.map(round) })),
        ...(light.panels ?? []).map(panel => ({ kind: 'panel', color: panel.color, position: panel.at.map(round),
          width: round(2 * Math.hypot(...panel.right)), height: round(2 * Math.hypot(...panel.up)) })),
      ] }),
    };
  }

  // One scene node's own keyed motion across the clip under a frame: its pose at up to 120 film frames, and where each key falls.
  function motion(target, index, id, fingerprint) {
    const { item, plan } = findTarget(target, fingerprint);
    if (item.type !== 'Video') throw new Diagnostic('RG404', `${item.name} is not a video target.`);
    const timeline = core.timeline(plan.value);
    const time = core.frameTime(index, plan.fps);
    const segment = timeline.segments.find(segment => core.compare(time, segment.end) < 0);
    const node = segment?.clip.kind === 'scene3d' && segment.clip.scene.nodes.find(node => node.id === id);
    if (!node) throw new Diagnostic('RG404', `Frame ${index} of ${item.name} shows no scene object named ${id}.`);
    const { clip } = segment;
    const first = Number(core.ceil(core.mul(segment.start, plan.fps)));
    const last = Number(core.ceil(core.mul(segment.end, plan.fps))) - 1;
    const round = value => Number(value.toFixed(4));
    const shown = ({ position, yaw, scale }) => ({ position: position.map(round), yaw: round(yaw), scale: round(scale) });
    const count = Math.min(120, last - first + 1);
    const samples = Array.from({ length: count }, (_, step) => {
      const frame = count === 1 ? first : first + Math.round(step * (last - first) / (count - 1));
      const sceneTime = core.add(clip.start, core.mul(core.sub(core.frameTime(frame, plan.fps), segment.start), clip.speed));
      return { frame, ...shown(core.samplePose(node, sceneTime)) };
    });
    const keys = (node.keys ?? []).map(key => {
      const film = core.add(segment.start, core.div(core.sub(key.time, clip.start), clip.speed));
      const frame = Math.round(core.asNumber(core.mul(film, plan.fps)));
      return { time: core.show(key.time), ...(frame >= first && frame <= last && { frame }), ...shown(key.pose) };
    });
    return { target: item.name, node: id, firstFrame: first, lastFrame: last, easing: node.easing ?? 'linear', samples, keys };
  }

  function renderFrame({ item, plan }, index, width, height, quality, timeline) {
    if (item.type !== 'Video') throw new Diagnostic('RG404', `${item.name} is not a video target.`);
    timeline ??= core.timeline(plan.value);
    if (core.compare(plan.fps, core.zero) <= 0) throw new Diagnostic('RG405', 'Choose a positive frame rate.');
    const time = core.frameTime(index, plan.fps);
    const scene = previewScene(timeline.sample(time), quality);
    const subtitle = timeline.subtitleAt(time);
    const masks = activeMasks(scene);
    const bytes = framePng(scene, width, height);
    if (bytes.length > maxPreviewBytes) throw new Diagnostic('RG410', 'The preview exceeds the response size limit. Choose a smaller size.');
    return { bytes, meta: { target: item.name, frame: index, time: core.show(time), width, height, sha256: hash(bytes),
      ...(quality && { quality }),
      ...(scene.sourceImage !== undefined ? { sourceImage: scene.sourceImage } : {}),
      ...(subtitle && { subtitle: subtitleView(subtitle) }),
      ...(masks.length && { masks }),
    } };
  }

  function inspection({ target, fingerprint, draft, ...options }) {
    if (!draft) {
      const { project, item, plan } = findTarget(target, fingerprint);
      return inspectTarget(project, item, options, plan);
    }
    let picture;
    const details = withPatch(draft, false, (project, sources) => {
      if (!sources.has(draft.path)) throw outsideGraph();
      const { item, plan } = findTarget(target, fingerprint, project);
      picture = inspectTarget(project, item, options, plan);
    });
    // A sheet can be expensive. Don't present a new draft as current after
    // the file has been edited in a different client during the inspection.
    ensureRevision(draft.path, draft.expectedSha256, draft.declaration);
    picture.report.draft = details;
    return picture;
  }

  function targetPicture(target, width, height) {
    return renderPicture(findTarget(target), width, height);
  }

  function renderPicture({ item, plan }, width, height) {
    let scene;
    if (item.type === 'Mesh') scene = { kind: 'showcase', mesh: plan.value, progress: 0 };
    else if (item.type === 'Game' && plan.value.kind === 'stage') scene = core.makeAuthoredGame(plan.value, plan.evaluator).snapshot().scene;
    else if (item.type === 'Game' && plan.value.kind === 'grid') {
      const { width, height } = plan.value;
      const { tiles } = core.makeAuthoredGame(plan.value, plan.evaluator).snapshot();
      scene = { kind: 'grid', width, height, tiles: tiles.map(({ x, y, color }) => [x, y, color]) };
    } else if (item.type === 'Game') {
      const game = { ...plan.value, id: item.id };
      scene = { kind: 'race', game, state: core.makeRace(game, plan.evaluator).snapshot() };
    } else throw new Diagnostic('RG404', 'Use a timeline frame to preview a video target.');
    const bytes = framePng(scene, width, height);
    if (bytes.length > maxPreviewBytes) throw new Diagnostic('RG410', 'The preview exceeds the response size limit. Choose a smaller size.');
    return { bytes, meta: { target: item.name, frame: 0, time: '0', width, height, sha256: hash(bytes) } };
  }

  function waveform(target, bins, fingerprint, bus) {
    const { item, plan } = findTarget(target, fingerprint);
    if (item.type !== 'Video') throw new Diagnostic('RG404', `${target} is not a video target.`);
    const timeline = core.timeline(plan.value);
    checkAudioBus(timeline, bus);
    const limit = core.fraction(30n);
    const until = core.compare(timeline.duration, limit) > 0 ? limit : timeline.duration;
    return { target, duration: core.show(until), sampleRate: audioRate, peaks: waveformPeaks(timeline, until, bins, audioRate, bus),
      ...(bus && { bus }) };
  }

  function audioMeter({ target, bus = 'master', startSample = 0, sampleCount = audioRate * 30, fingerprint }) {
    const { item, plan } = findTarget(target, fingerprint);
    if (item.type !== 'Video') throw new Diagnostic('RG404', `${target} is not a video target.`);
    const timeline = core.timeline(plan.value);
    checkAudioBus(timeline, bus);
    const start = BigInt(startSample);
    const total = sampleBoundary(timeline.duration, audioRate);
    if (start >= total) throw new Diagnostic('RG426', 'The audio range begins outside the edit.');
    const requestedEnd = start + BigInt(sampleCount);
    const end = requestedEnd < total ? requestedEnd : total;
    const meter = createAudioMeter();
    for (const _ of wavBlocks(timeline, audioRate, start, end, { bus, meter })) {
      // The streaming mixer updates the meter before yielding each block.
    }
    return { target, fingerprint: plan.fingerprint, bus, sampleRate: audioRate, sampleRange: [startSample, Number(end)],
      ...describeAudioMeter(meter) };
  }

  function audioPreview(target, start, count, fingerprint) {
    const { item, plan } = findTarget(target, fingerprint);
    if (item.type !== 'Video') throw new Diagnostic('RG404', `${target} is not a video target.`);
    const timeline = core.timeline(plan.value);
    const total = Number(sampleBoundary(timeline.duration, audioRate));
    if (start >= total) throw new Diagnostic('RG426', 'The audio range begins outside the edit.');
    const end = Math.min(total, start + count);
    return { start, end, bytes: mixWav(timeline, audioRate, core.tickTime(start, audioRate), core.tickTime(end, audioRate)) };
  }

  function ensureRevision(path, expected, declaration) {
    let previous = null;
    try {
      previous = source(path);
    } catch (error) {
      if (error.code !== 'RG402') throw error;
    }
    if ((previous?.sha256 ?? null) !== expected) throw revisionError(path, previous, declaration);
    return previous;
  }

  function edit({ path, text, expectedSha256, apply, declaration }, verify, observeRead) {
    sourcePath(path);
    if (Buffer.byteLength(text) > maxSource) throw new Diagnostic('RG401', 'Source exceeds the per-file byte limit.');
    ensureRevision(path, expectedSha256, declaration);
    const snapshot = new Map();
    parse(path, text);
    const checked = load(snapshot, new Map([[path, text]]), observeRead);
    verify?.(checked, snapshot);
    const details = { path, previousSha256: expectedSha256, sha256: hash(text), reachable: snapshot.has(path), applied: false };
    if (!apply) return details;
    const filename = fileInside(root, path, { write: true });
    if (expectedSha256 !== null && !lstatSync(filename).isFile()) {
      throw new Diagnostic('RG401', 'Only an ordinary source file can be replaced.');
    }
    ensureRevision(path, expectedSha256, declaration);
    if (expectedSha256 !== null) checkEditPath(root, path, snapshot);
    if (expectedSha256 === null) {
      try {
        atomic(filename, text, undefined, { exclusive: true });
      } catch (error) {
        if (error.code === 'EEXIST') throw new Diagnostic('RG411', 'The source file appeared while creating it. Read it again.');
        throw error;
      }
    } else atomic(filename, text);
    return { ...details, applied: true };
  }

  const isEntryDraft = mode => mode === 'brief' || mode === 'layout';

  function withPatch(input, apply, verify) {
    const { path, declaration, expectedSha256 } = input;
    sourcePath(path);
    const current = ensureRevision(path, expectedSha256, declaration);
    const text = spliceSource(current, input);
    return edit({ path, text, expectedSha256, apply, declaration }, (project, sources) => {
      // A generated module exports Model and Film only when it is the entry.
      // A different file could import this one but keep its own unrelated targets.
      if (isEntryDraft(input.mode) && path !== project.manifest.entry) {
        throw new Diagnostic('RG447', `Use ${input.mode} only on the project entry module.`);
      }
      verify(project, sources);
    });
  }

  const outsideGraph = () => new Diagnostic('RG447', 'This module is outside the entry graph. Import it before checking a target.');

  function patch(input, apply = false) {
    const { path, target, frame, previewFingerprint } = input;
    if (isEntryDraft(input.mode) && apply && (!['Model', 'Film'].includes(target) || !previewFingerprint)) {
      throw new Diagnostic('RG447', `Preview Model or Film, then supply that target and its previewFingerprint to save a ${input.mode}.`);
    }
    if (!target && frame !== undefined) throw new Diagnostic('RG447', 'Supply a video target to see a frame.');
    if (!target && previewFingerprint !== undefined) throw new Diagnostic('RG447', 'Supply the target of the inspected draft.');
    let picture, checkedTarget;
    const details = withPatch(input, apply, (project, sources) => {
      if (!target) return;
      if (!sources.has(path)) throw outsideGraph();
      const result = findTarget(target, previewFingerprint, project);
      const { item, plan } = result;
      checkedTarget = { target, type: item.type, fingerprint: plan.fingerprint };
      if (item.type === 'Video') {
        const { timeline, last } = prepareTimeline(project, item, { size: '320x180' }, plan);
        checkedTarget.frames = last;
        checkedTarget.fps = core.show(plan.fps);
        if (frame !== undefined) picture = renderFrame(result, frame, 320, 180, 'layout', timeline);
      } else if (frame !== undefined) throw new Diagnostic('RG404', 'Frame preview requires a video target.');
      if (item.type === 'Mesh') checkedTarget.triangles = core.triangleCount(plan.value);
    });
    return { details: { ...details, ...checkedTarget, ...(picture && { picture: picture.meta }) }, bytes: picture?.bytes };
  }

  function sheet(target, budget, kind) {
    const sources = new Map();
    const read = kind === 'placements' ? placementSheet : kind === 'parts' ? partSheet : controlSheet;
    return read(load(sources), sources, target, budget);
  }

  // A placement changes the dependency between two pieces. Derive
  // every edit and follower from checked source, including on save.
  function editPlacement(input, apply = false) {
    const { target, fingerprint, frame } = input;
    const stale = () => { throw new Diagnostic('RG411', 'Placement or project changed. Preview this move again.'); };
    const decline = details => {
      if (apply) throw new Diagnostic('RG429', details.reason);
      return { details };
    };
    const sources = new Map(), files = new Map();
    const observe = (path, bytes) => {
      const sha256 = hash(bytes);
      if (files.has(path) && files.get(path).sha256 !== sha256) stale();
      files.set(path, { size: bytes.length, sha256 });
    };
    const project = load(sources, undefined, observe);
    const choice = apply ? { request: input.placement } : selectPlacement(project, sources, target, input.request);
    if (choice.status === 'declined') return decline(choice);
    const { request } = choice;
    let base;
    const proposal = proposePlacement(project, sources, target, request,
      () => (base ??= findTarget(target, fingerprint, project)).plan.value);
    if (proposal.status === 'declined') return decline(proposal);
    const { path, declaration, expectedSha256, revision } = proposal;
    if (apply && (input.revision !== revision || input.expectedSha256 !== expectedSha256)) stale();
    if (apply && (!fingerprint || !input.previewFingerprint)) {
      throw new Diagnostic('RG426', 'Use both fingerprints from the placement preview.');
    }
    base ??= findTarget(target, fingerprint, project);
    const previous = sources.get(path);
    const text = applyPlacementPatch(previous, proposal);
    let review, picture;
    const details = edit({ path, text, expectedSha256, declaration, apply }, (checked, snapshot) => {
      // Reconstruct the original graph from the overlay to catch edits
      // in another module or in the list of dependent exports.
      if (!snapshot.has(path) ||
          placementRevision(checked, new Map(snapshot).set(path, previous), target, request) !== revision) stale();
      const next = findTarget(target, input.previewFingerprint, checked);
      const audit = auditPlacement(base.plan.value, next.plan.value, proposal);
      if (!audit.eligible) {
        review = { status: 'declined', target, reason: audit.reasons[0], audit };
        if (apply) throw new Diagnostic('RG429', review.reason);
      } else {
        if (frame !== undefined) picture = renderPicture(next, 480, 270);
        const change = { target, placement: request, expectedSha256, revision,
          fingerprint: base.plan.fingerprint, previewFingerprint: next.plan.fingerprint };
        review = { ...proposal, audit, apply: change, ...(picture && { picture: picture.meta }) };
      }
      // A client cannot save a move that exceeds the preview budget by
      // constructing its own hashes. Check before the atomic file write.
      boundedControls(review);
      if (!inputsMatch(root, files)) stale();
      checkEditPath(root, path, files);
    }, observe);
    if (apply) return { details: { ...details, target, fingerprint: input.previewFingerprint } };
    return { details: review, bytes: picture?.bytes };
  }

  function previewDirection({ target, request, fingerprint, frame, quality }) {
    const sources = new Map();
    const project = load(sources);
    const proposal = proposeControl(project, sources, target, request);
    if (proposal.status === 'declined') return { details: proposal };
    const { id, value, expectedSha256, revision, affectedTargets } = proposal;
    const base = findTarget(target, fingerprint, project);
    const change = { target, id, value, expectedSha256, revision, fingerprint: base.plan.fingerprint };
    const { details, bytes } = checkedControl({ ...change, frame, quality }, sources, base);
    return { details: { ...details, status: 'proposed', revision, affectedTargets,
      apply: { ...change, previewFingerprint: details.fingerprint } }, bytes };
  }

  function editControl(input) {
    const sources = new Map();
    const base = findTarget(input.target, input.fingerprint, load(sources));
    return checkedControl(input, sources, base);
  }

  function checkedControl({ target, id, value, expectedSha256, revision, previewFingerprint, frame, quality, apply },
    sources, { project, item }) {
    const checkRevision = (base, modules) => {
      if (revision !== undefined && controlRevision(base, modules, target, id, value) !== revision) {
        throw new Diagnostic('RG411', 'The proposed value or its project changed. Preview the direction again.');
      }
    };
    if (apply && revision !== undefined && previewFingerprint === undefined) {
      throw new Diagnostic('RG426', 'Use the preview fingerprint returned with the proposal.');
    }
    checkRevision(project, sources);
    const decl = reachable(project.program, item.id, item.settings).get(id);
    if (!decl?.control) throw new Diagnostic('RG429', 'Choose a control reachable from this target.');
    const { location } = decl.control;
    const { file: path, column, length } = location;
    if (path.startsWith('@')) throw new Diagnostic('RG429', 'Controls defined inside locked packages are read-only.', location);
    const previous = sources.get(path);
    const sha256 = hash(previous);
    if (sha256 !== expectedSha256) {
      const conflict = revisionError(path, { path, text: previous, sha256 }, decl.name);
      conflict.location = location;
      throw conflict;
    }
    const patch = controlPatch(previous, decl, value);
    const { before, after, previousLine } = patch;
    const text = applyControlPatch(previous, patch);
    let picture;
    let nextFingerprint;
    const details = edit({ path, text, expectedSha256, apply: apply && before !== after }, (checked, snapshot) => {
      // A literal replacement cannot change imports. Reconstruct the base
      // from this fresh load to catch changes outside the edited module.
      if (revision !== undefined) checkRevision(checked, new Map(snapshot).set(path, previous));
      if (!apply) checkEditPath(root, path, snapshot);
      const result = findTarget(target, previewFingerprint, checked);
      nextFingerprint = result.plan.fingerprint;
      const timeline = item.type === 'Video' ? core.timeline(result.plan.value) : undefined;
      if (frame === undefined) return;
      if (timeline) {
        const frames = Number(core.ceil(core.mul(timeline.duration, result.plan.fps)));
        picture = renderFrame(result, Math.min(frame, frames - 1), 480, 270, quality, timeline);
      } else picture = renderPicture(result, 480, 270);
    });
    return { details: { ...details, target, id, value, fingerprint: nextFingerprint, location,
      patch: { ...patch, nextLine: previousLine.slice(0, column - 1) + after + previousLine.slice(column - 1 + length) },
      ...(picture ? { picture: picture.meta } : {}),
    }, bytes: picture?.bytes };
  }

  return { root, describe, source, readManifest, fixes, traceGame, tracePicture, inputScripts, inspect, inspection, hierarchy, motion, camera, frame, renderEstimate, subtitles, targetPicture, waveform, audioMeter, audioPreview, edit, editControl, editPlacement, sheet, previewDirection,
    patch, readSection: args => readSection(source(args.path), args),
    previewSave(target, path) { return migrateSave(load(), target, path); },
  };
}
