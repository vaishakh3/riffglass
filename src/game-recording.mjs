import { createHash } from 'node:crypto';
import { Diagnostic } from './diagnostic.mjs';
import { core, hash } from './project.mjs';
import { capturedGameAudio, maxRecordedCues } from './game-audio.mjs';
import {
  countStageRows, legacyStageObjects, maximumAssetBytes, maximumAssetParts, maximumPoseChanges, rigidStagePose, samePose,
} from './stage-take.mjs';
import { maxAuthoredRecordingTicks as maximumTicks } from './game-input.mjs';

const controls = ['up', 'down', 'left', 'right', 'action'];
const maximumTiles = 128_000;
function stateDigest(snapshot) {
  const { scene } = snapshot;
  // The mesh already reflects every local turn. Exclude the new recording metadata from legacy replay digests.
  if (scene) snapshot = { ...snapshot, scene: { ...scene, objects: scene.objects.map(({ turns, ...object }) => ({
    ...object, mesh: core.packTextureMeshes([object.mesh]).meshes[0],
  })) } };
  return hash(JSON.stringify(snapshot, (_, value) => typeof value === 'bigint' ? value.toString() : value));
}

function validateAxes(axes) {
  if (axes !== undefined && (!Array.isArray(axes) || axes.length !== 2 ||
      ![axes[0], axes[1]].every(value => Number.isFinite(value) && value >= -1 && value <= 1))) {
    throw new Diagnostic('RG405', 'Game axes must be [right, up] with two numbers between -1 and 1.');
  }
}

function validatePointer(pointer) {
  if (pointer !== undefined && (!pointer || Array.isArray(pointer) ||
      !['hover', 'press', 'hold'].includes(pointer.phase) ||
      ![pointer.x, pointer.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1))) {
    throw new Diagnostic('RG405', 'A game pointer needs x and y from 0 to 1 and phase hover, press or hold.');
  }
}

export function commandInput({ keys, axes, pointer }, rally = false) {
  validateAxes(axes);
  const input = Object.fromEntries(keys.map(key => [key, true]));
  if (axes) input.axes = axes;
  if (pointer !== undefined) {
    validatePointer(pointer);
    if (rally) throw new Diagnostic('RG405', 'Only grid and stage games accept a viewport pointer.');
    const unit = n => Math.round(n * 100000) / 100000 || 0;
    input.pointer = { x: unit(pointer.x), y: unit(pointer.y), phase: pointer.phase };
  }
  if (!rally) return input;
  const { axisX, axisY, action } = core.gameControls(input);
  return [Math.round(axisY * 1000), Math.round(axisX * 1000), Number(action)];
}

export function validateCommands(commands) {
  if (!Array.isArray(commands) || !commands.length || commands.length > maximumTicks) {
    throw new Diagnostic('RG405', 'A game input script needs a non-empty commands array.');
  }
  let ticks = 0;
  for (const command of commands) {
    if (!Number.isSafeInteger(command?.ticks) || command.ticks < 1 || !Array.isArray(command.keys) ||
        command.keys.length > controls.length || command.keys.some(key => !controls.includes(key)) ||
        new Set(command.keys).size !== command.keys.length) {
      throw new Diagnostic('RG405', 'Each game command needs positive ticks and distinct keys from up, down, left, right, and action.');
    }
    validateAxes(command.axes);
    validatePointer(command.pointer);
    ticks += command.ticks;
    if (ticks > maximumTicks) throw new Diagnostic('RG405', `Input scripts may request at most ${maximumTicks} ticks.`);
  }
  return ticks;
}

const trajectory = 'trajectory/1';
const animatedTrajectory = 'trajectory/2';
const sweptTrajectory = 'trajectory/3';
const tickJson = (_, value) => typeof value === 'bigint' ? value.toString() : value;

export function recordAuthoredGame(game, evaluator, commands, sounds = [], legacy = false, bakeActors = legacy, sweeps = !legacy) {
  const endTick = validateCommands(commands);
  const world = core.makeAuthoredGame(game, evaluator, undefined, bakeActors, sweeps);
  const stage = game.kind === 'stage';
  // Record each immutable mesh once, then every tick's compact draw inputs. The IDs of
  // textures and sky images are already SHA-256 digests of their dimensions and bytes.
  // Pre-trajectory stage replays keep the older, single-snapshot digest.
  const history = stage && !legacy ? createHash('sha256') : null;
  const samples = [];
  const events = [];
  const cues = [];
  const music = [];
  let playing = '[]';
  const checkpoints = [];
  const assets = [];
  const contents = new Map();
  const identities = new WeakMap();
  const objectRigs = new Map();
  const rigs = [];
  let assetParts = 0, assetBytes = 2, hasActors = false;
  let eventBytes = 0, spans = 0, rows = 0;
  let count = 0;

  function meshIndex(mesh, actor) {
    if (identities.has(mesh)) return identities.get(mesh);
    // A glTF rig can contain a large animation. Other parts of the same
    // character point back to the skin of part zero, keeping their own weights.
    const stored = actor && mesh.length > 1 ? mesh.map((part, index) =>
      index && part.skin === mesh[0].skin ? { ...part, skin: 0 } : part) : mesh;
    const text = JSON.stringify(core.packTextureMeshes([stored]).meshes[0]);
    const signature = hash(text);
    if (!contents.has(signature)) {
      // Charge the packed JSON as it accumulates, including the array commas.
      assetBytes += Buffer.byteLength(text) + (assets.length ? 1 : 0);
      if (assetBytes > maximumAssetBytes) throw new Diagnostic('RG405', 'The take exceeds 96 MiB of uncompressed stage assets.');
      if (!mesh.length || (assetParts += mesh.length) > maximumAssetParts) {
        throw new Diagnostic('RG405', 'The stage take exceeds its mesh budget.');
      }
      history?.update('mesh ').update(text).update('\n');
      contents.set(signature, assets.length);
      assets.push(stored);
    }
    const index = contents.get(signature);
    identities.set(mesh, index);
    return index;
  }

  // A sky image is stored once among the take's textures; each tick's light names it.
  const skies = new Map();
  const skyLights = new WeakMap();
  function packedLight(light) {
    if (!light?.image) return light;
    if (!skyLights.has(light)) {
      const { texture } = light.image;
      skies.set(texture.id, texture);
      skyLights.set(light, { ...light, image: { ...light.image, texture: texture.id } });
    }
    return skyLights.get(light);
  }

  function record(snapshot) {
    if (stage) {
      const { view, background, objects } = snapshot.scene;
      rows = countStageRows(rows, objects.length);
      const wide = objects.length > legacyStageObjects;
      let complex = 0;
      const light = packedLight(snapshot.scene.light);
      const previous = samples.at(-1)?.[2];
      let previousByName;
      samples.push([view, background, objects.map((object, slot) => {
        const { id, shaped, waved, position, yaw, scale, rig, turns } = object;
        // Store the rest mesh once. Each tick holds its active channels.
        const actor = bakeActors ? undefined : object.actor;
        const mesh = shaped?.rest ?? actor?.full ?? actor?.rest ?? waved ?? object.full ?? object.mesh;
        if (!objectRigs.has(id)) {
          objectRigs.set(id, rig);
          if (rig) {
            if (rigs.length === 256) throw new Diagnostic('RG405', 'A stage take can record at most 256 rigid rig bindings.');
            history?.update('rig ').update(JSON.stringify([id, rig])).update('\n');
            rigs.push({ name: id, channels: core.rigChannels('riffglass.stage-take/1'), rig });
          }
        } else if (objectRigs.get(id) !== rig && !core.sameRigidRig(objectRigs.get(id), rig)) {
          throw new Diagnostic('RG405', `Recorded object ${id} changed its rigid rig or sockets during the take.`);
        }
        // A drifting floater can turn across zero or complete more than one turn.
        const heading = yaw >= 0 && yaw < 360 ? yaw : (yaw % 360 + 360) % 360;
        const pose = [id, meshIndex(mesh, actor), ...position, heading, scale];
        if (actor) {
          hasActors = true;
          const { blend } = actor;
          // Same-name shape clips follow the actor clock on replay.
          // Additional expression tracks are sampled with the game.
          pose.push({ clip: actor.clip.name, from: core.show(actor.from), ...(shaped?.keyed && { shapes: shaped.keyed }), ...(blend && { blend: {
            clip: blend.clip.name, from: core.show(blend.from),
            ...(blend.duration ? { duration: core.show(blend.duration) } : { amount: blend.amount }),
          } }) });
        } else if (shaped || turns) pose.push(shaped?.amounts ?? null);
        if (turns) pose.push(turns);
        let prior = previous?.[slot];
        if (previous && prior?.[0] !== id) {
          previousByName ??= new Map(previous.map(row => [row[0], row]));
          prior = previousByName.get(id);
        }
        const sweep = object.sweep;
        // Skip a spawn, teleport, mesh swap or edited transform. The
        // world pose must continue from the exact recorded predecessor.
        if (sweep && prior?.[1] === pose[1] && prior[5] === 0 && !yaw && prior[7] === null && pose[7] === null &&
            !prior[8]?.tumble && !prior[8]?.lean && sweep.from.every((v, i) => v === prior[i + 2]) &&
            sweep.tilt.every((v, i) => v === prior[8]?.tilt?.[i])) {
          if ((spans += sweep.segments.length) > maximumPoseChanges) {
            throw new Diagnostic('RG405', 'The take exceeds 85,000 captured sphere motion segments.');
          }
          pose[8] = { ...turns, sweep: sweep.segments };
        }
        if (wide && (rig || !rigidStagePose(pose) || !core.rigidInstanceMesh(mesh)) && ++complex > legacyStageObjects) {
          throw new Diagnostic('RG405', 'A wide stage frame supports at most 256 complex objects.');
        }
        if (samePose(prior, pose)) return prior;
        if (++count > maximumPoseChanges) throw new Diagnostic('RG405', 'The take exceeds 85,000 changed object poses.');
        return pose;
      }), ...(light ? [light] : [])]);
    } else {
      if ((count += snapshot.tiles.length) > maximumTiles) throw new Diagnostic('RG405', 'The grid take exceeds 128,000 captured tiles.');
      samples.push(snapshot.tiles.map(({ x, y, color }) => [x, y, color]));
    }
    for (const event of snapshot.events) {
      eventBytes += Buffer.byteLength(JSON.stringify(event));
      if (events.length >= 72_000 || eventBytes > 4 * 1024 * 1024) {
        throw new Diagnostic('RG405', 'The game take exceeds its event limit.');
      }
      events.push({ ...event, sequence: events.length });
    }
    if (snapshot.cues) {
      if (cues.length + snapshot.cues.length > maxRecordedCues) {
        throw new Diagnostic('RG425', `A take can store up to ${maxRecordedCues} gameplay sound cues.`);
      }
      cues.push(...snapshot.cues);
    }
    const layers = JSON.stringify(snapshot.music ?? []);
    if (layers !== playing) {
      if (music.length >= maxRecordedCues) throw new Diagnostic('RG425', `A take can store up to ${maxRecordedCues} music changes.`);
      music.push({ tick: snapshot.tick, layers: snapshot.music ?? [] });
      playing = layers;
    }
    if (history) {
      const { tick, state, hud, cues, events, music, result } = snapshot;
      history.update('frame ').update(JSON.stringify([tick, state, samples.at(-1), hud, events, cues, music, ...(result ? [result] : [])], tickJson)).update('\n');
    }
    if (snapshot.tick && (snapshot.tick % game.tickRate === 0 || snapshot.tick === endTick)) {
      checkpoints.push([snapshot.tick, history ? history.copy().digest('hex') : stateDigest(snapshot)]);
    }
  }

  record(world.snapshot());
  for (const command of commands) {
    const input = commandInput(command);
    for (let i = 0; i < command.ticks; i++) record(world.step(input));
  }
  const packed = core.packTextureMeshes(assets);
  const { meshes } = packed;
  const listed = new Map([...(packed.textures ?? []), ...skies.values()].map(texture => [texture.id, texture]));
  const textures = listed.size ? [...listed.values()] : undefined;
  return {
    take: {
      format: `riffglass.${game.kind}-take/1`, game: game.id, version: game.version, tickRate: game.tickRate,
      startTick: 0, endTick, binding: { id: `${game.id}/${stage ? 'stage' : 'board'}`, name: stage ? 'Stage' : 'Board' },
      scene: stage ? { assets: meshes } : { width: game.width, height: game.height }, samples, events, schemas: evaluator.schemas,
      ...(textures && { textures }),
      ...(rigs.length && { rigs }),
      ...(sounds.length && { audio: capturedGameAudio(sounds, cues, music) }),
    },
    replay: {
      format: `riffglass.${game.kind}-replay/1`, game: game.id, version: game.version, tickRate: game.tickRate,
      commands, ...(history && { checkpointHash: spans ? sweptTrajectory : hasActors ? animatedTrajectory : trajectory }), checkpoints,
    },
  };
}

export function verifyAuthoredReplay(game, evaluator, data) {
  if (data?.format !== `riffglass.${game.kind}-replay/1` || data.game !== game.id || data.version !== game.version ||
      data.tickRate !== game.tickRate || !Array.isArray(data.checkpoints) ||
      (data.checkpointHash !== undefined && (game.kind !== 'stage' || ![trajectory, animatedTrajectory, sweptTrajectory].includes(data.checkpointHash)))) {
    throw new Diagnostic('RG405', 'Replay is incompatible with this game version.');
  }
  const { take, replay } = recordAuthoredGame(game, evaluator, data.commands, [],
    data.checkpointHash === undefined, !data.checkpointHash || data.checkpointHash === trajectory,
    data.checkpointHash === sweptTrajectory);
  if (data.checkpointHash !== replay.checkpointHash) throw new Diagnostic('RG405', 'Replay checkpoint algorithm does not match the captured motion.');
  if (data.checkpoints.length !== replay.checkpoints.length) throw new Diagnostic('RG405', 'Replay checkpoint count is invalid.');
  for (const [index, [tick, actual]] of replay.checkpoints.entries()) {
    const saved = data.checkpoints[index];
    if (!Array.isArray(saved) || saved.length !== 2 || saved[0] !== tick || !/^[a-f0-9]{64}$/.test(saved[1])) {
      throw new Diagnostic('RG405', 'Replay checkpoint format is invalid.');
    }
    if (saved[1] !== actual) throw new Diagnostic('RG406', `Replay first diverges at checkpoint tick ${tick}.`);
  }
  return { ticks: take.endTick, digest: replay.checkpoints.at(-1)[1] };
}
