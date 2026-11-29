import { Diagnostic } from './diagnostic.mjs';
import { core, hash } from './project.mjs';

const controls = ['up', 'down', 'left', 'right', 'action'];
const maximumTicks = 2048;
const maximumTiles = 128_000;
const stateDigest = snapshot => hash(JSON.stringify(snapshot, (_, value) => typeof value === 'bigint' ? value.toString() : value));

function validateCommands(commands) {
  if (!Array.isArray(commands) || !commands.length || commands.length > maximumTicks) {
    throw new Diagnostic('RG405', 'A grid input script needs a non-empty commands array.');
  }
  let ticks = 0;
  for (const command of commands) {
    if (!Number.isSafeInteger(command?.ticks) || command.ticks < 1 || !Array.isArray(command.keys) ||
        command.keys.length > controls.length || command.keys.some(key => !controls.includes(key)) ||
        new Set(command.keys).size !== command.keys.length) {
      throw new Diagnostic('RG405', 'Each grid command needs positive ticks and distinct keys from up, down, left, right, and action.');
    }
    ticks += command.ticks;
    if (ticks > maximumTicks) throw new Diagnostic('RG405', `Grid scripts may request at most ${maximumTicks} ticks.`);
  }
  return ticks;
}

export function recordGrid(game, evaluator, commands) {
  const endTick = validateCommands(commands);
  const world = core.makeGridGame(game, evaluator);
  const samples = [];
  const events = [];
  const checkpoints = [];
  let count = 0;

  function record(snapshot) {
    count += snapshot.tiles.length;
    if (count > maximumTiles) throw new Diagnostic('RG405', 'The grid take exceeds 128,000 captured tiles.');
    samples.push(snapshot.tiles.map(({ x, y, color }) => [x, y, color]));
    for (const event of snapshot.events) {
      if (events.length >= 72_000) throw new Diagnostic('RG405', 'The grid take exceeds its event limit.');
      events.push({ ...event, sequence: events.length });
    }
    if (snapshot.tick && (snapshot.tick % game.tickRate === 0 || snapshot.tick === endTick)) {
      checkpoints.push([snapshot.tick, stateDigest(snapshot)]);
    }
  }

  record(world.snapshot());
  for (const command of commands) {
    const keys = Object.fromEntries(command.keys.map(key => [key, true]));
    for (let i = 0; i < command.ticks; i++) record(world.step(keys));
  }
  return {
    take: {
      format: 'riffglass.grid-take/1', game: game.id, version: game.version, tickRate: game.tickRate,
      startTick: 0, endTick, binding: { id: `${game.id}/board`, name: 'Board' },
      scene: { width: game.width, height: game.height }, samples, events, schemas: evaluator.schemas,
    },
    replay: {
      format: 'riffglass.grid-replay/1', game: game.id, version: game.version, tickRate: game.tickRate,
      commands, checkpoints,
    },
  };
}

export function verifyGridReplay(game, evaluator, data) {
  if (data?.format !== 'riffglass.grid-replay/1' || data.game !== game.id || data.version !== game.version ||
      data.tickRate !== game.tickRate || !Array.isArray(data.checkpoints)) {
    throw new Diagnostic('RG405', 'Grid replay is incompatible with this game version.');
  }
  const { take, replay } = recordGrid(game, evaluator, data.commands);
  if (data.checkpoints.length !== replay.checkpoints.length) throw new Diagnostic('RG405', 'Grid replay checkpoint count is invalid.');
  for (const [index, [tick, actual]] of replay.checkpoints.entries()) {
    const saved = data.checkpoints[index];
    if (!Array.isArray(saved) || saved.length !== 2 || saved[0] !== tick || !/^[a-f0-9]{64}$/.test(saved[1])) {
      throw new Diagnostic('RG405', 'Grid replay checkpoint format is invalid.');
    }
    if (saved[1] !== actual) throw new Diagnostic('RG406', `Replay first diverges at checkpoint tick ${tick}.`);
  }
  return { ticks: take.endTick, digest: replay.checkpoints.at(-1)[1] };
}
