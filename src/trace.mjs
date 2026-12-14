// Plays a game through an input script and tells, tick by tick, which keys were held, which state
// fields changed and which events were emitted, with the time each tick's step took.
import { performance } from 'node:perf_hooks';
import { Diagnostic } from './diagnostic.mjs';
import { core, parseJson } from './project.mjs';
import { maxGameScriptBytes } from './game-input.mjs';
import { commandInput, validateCommands } from './game-recording.mjs';

const plain = value => JSON.parse(JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item));

// Every leaf of a state value by its path, so a change deep in a record or list is named on its own.
function leaves(value, path, into) {
  if (value !== null && typeof value === 'object' && Object.keys(value).length) {
    for (const [key, item] of Object.entries(value)) leaves(item, Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key}` : key, into);
  } else into.set(path, value);
  return into;
}

export function stateChanges(before, after) {
  const [was, now] = [leaves(before, '', new Map()), leaves(after, '', new Map())];
  const changes = [];
  for (const [field, value] of now) {
    if (!was.has(field)) changes.push({ field, after: value });
    else if (JSON.stringify(was.get(field)) !== JSON.stringify(value)) changes.push({ field, before: was.get(field), after: value });
  }
  for (const [field, value] of was) if (!now.has(field)) changes.push({ field, before: value });
  return changes;
}

// A rally game has no step rule of its own: its state is the rover's place and speed in millimetres, the next gate and the finish tick,
// and its keys are the ones the built game reads: up and down drive, left and right steer, action boosts.
function rallyWorld(game, evaluator) {
  const race = core.makeRace(game, evaluator);
  const snapshot = (from = race.events.length) => {
    const { tick, ...state } = race.snapshot();
    return { state, events: race.events.slice(from) };
  };
  return {
    snapshot,
    step(input) {
      const from = race.events.length;
      race.step(input);
      return snapshot(from);
    },
  };
}

function scripted(project, name, inputPath) {
  const { value: game, evaluator, fingerprint } = project.game(name);
  const rally = game.kind !== 'grid' && game.kind !== 'stage';
  let script;
  if (rally && inputPath === undefined) {
    // With no script a rally game is driven as a capture drives it: full throttle down the middle, to one second past the finish.
    script = { commands: [{ ticks: Math.min(72_000, Math.ceil(game.course.finish / 3000 * game.tickRate) + game.tickRate), keys: ['up'] }] };
  } else {
    if (!inputPath?.endsWith('.json')) throw new Diagnostic('RG405', 'Supply a project-relative JSON input script.');
    script = parseJson(project.read(inputPath, maxGameScriptBytes), inputPath);
  }
  const total = validateCommands(script?.commands);
  return { game, evaluator, rally, script, total, fingerprint };
}

// The scene and HUD a game shows once `tick` ticks of the script have been played; tick 0 is the start. A failing step is reported as it is in a trace.
// `kept` is the caller's own object: the game played so far stays in it, so a later tick of the same game and script is played on from there
// and an earlier one from the nearest of the states kept every 64 ticks (a rally game, cheap to play, from its start).
// Any change to the game's sources or to the script starts it afresh.
export function sceneAt(project, name, inputPath, tick, kept = {}) {
  const { game, evaluator, rally, script, total, fingerprint } = scripted(project, name, inputPath);
  if (!Number.isSafeInteger(tick) || tick < 0 || tick > total) throw new Diagnostic('RG405', `Choose a tick from 0 to ${total}.`);
  const key = JSON.stringify([name, fingerprint, script.commands]);
  if (kept.key !== key) Object.assign(kept, { key, played: 0, marks: [], world: rally ? core.makeRace(game, evaluator) : core.makeAuthoredGame(game, evaluator) });
  else {
    // A game state is a value no step alters, so a game made from a kept one plays on exactly as the first did.
    const mark = kept.marks.findLast(mark => mark.tick <= tick);
    if (kept.played > tick || mark?.tick > kept.played) {
      Object.assign(kept, { played: mark?.tick ?? 0, world: rally ? core.makeRace(game, evaluator) : core.makeAuthoredGame(game, evaluator, mark) });
    }
  }
  try {
    let at = 0;
    for (const command of script.commands) {
      const count = command.ticks;
      if (at + count > kept.played && kept.played < tick) {
        const input = commandInput(command, rally);
        while (kept.played < Math.min(tick, at + count)) {
          const { state } = kept.world.step(input);
          if (++kept.played % 64 === 0 && !rally && !kept.marks.some(mark => mark.tick === kept.played)) kept.marks.push({ tick: kept.played, state });
        }
      }
      at += count;
    }
  } catch (error) {
    // A step that failed leaves a game that cannot be played on.
    kept.key = undefined;
    throw error;
  }
  const now = kept.world.snapshot();
  const hud = plain(now.hud ?? []);
  // A rally game has no authored HUD; its page shows the clock, the gates cleared and the speed, which are told here.
  if (rally) {
    return { total, hud, scene: { kind: 'race', game, state: now }, readout: {
      seconds: (now.finishTick ?? now.tick) / game.tickRate, gate: now.next - 1, gates: game.course.gates.length,
      metersPerSecond: now.speed / 1000, finished: now.finishTick !== undefined && now.finishTick !== null,
    } };
  }
  if (game.kind === 'stage') return { total, hud, scene: now.scene };
  return { total, hud, scene: { kind: 'grid', width: game.width, height: game.height, tiles: now.tiles.map(({ x, y, color }) => [x, y, color]) } };
}

// `first` and `last` are ticks counted from 1. With a `limit`, a span left open ends after that many ticks and a longer one is refused.
export function trace(project, name, inputPath, { first = 1, last, limit } = {}) {
  const { game, evaluator, rally, script, total } = scripted(project, name, inputPath);
  last ??= limit ? Math.min(total, first + limit - 1) : total;
  if (![first, last].every(Number.isSafeInteger) || first < 1 || last < first || last > total) {
    throw new Diagnostic('RG405', `Choose a first and last tick from 1 to ${total}, the first no later than the last.`);
  }
  if (limit && last - first >= limit) throw new Diagnostic('RG405', `Ask for at most ${limit} ticks at a time.`);
  const world = rally ? rallyWorld(game, evaluator) : core.makeAuthoredGame(game, evaluator);
  let state = plain(world.snapshot().state);
  const ticks = [];
  const times = [];
  let tick = 0;
  let from;
  let failed;
  run: for (const command of script.commands) {
    const { keys, axes } = command;
    const input = commandInput(command, rally);
    const { pointer } = input;
    for (let index = 0; index < command.ticks && tick < last; index++) {
      if (tick + 1 === first) from = state;
      const began = performance.now();
      let snapshot;
      try {
        snapshot = world.step(input);
      } catch (error) {
        // A step that stops with an error ends the trace there, with the ticks that led to it and the state it was given.
        if (!error.code?.startsWith?.('RG')) throw error;
        failed = { tick: tick + 1, keys: [...keys], ...(axes && { axes }), ...(pointer && { pointer }), state, code: error.code, message: error.message, location: error.location };
        break run;
      }
      const milliseconds = performance.now() - began;
      const next = plain(snapshot.state);
      if (++tick >= first) {
        times.push(milliseconds);
        ticks.push({ tick, keys: [...keys], ...(axes && { axes }), ...(pointer && { pointer }), changes: stateChanges(state, next),
          events: snapshot.events.map(({ id, fields }) => ({ id, fields: plain(fields) })), milliseconds });
      }
      state = next;
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  const slowest = ticks.reduce((worst, item) => item.milliseconds > worst.milliseconds ? item : worst, { milliseconds: 0 });
  return { target: name, kind: rally ? 'rally' : game.kind, tickRate: game.tickRate, ...(inputPath && { input: inputPath }), total, first, last, state: from, ticks, end: state, ...(failed && { failed }),
    ...(ticks.length && { timing: { allowance: 1000 / game.tickRate, median: sorted[sorted.length >> 1], p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
      slowest: slowest.milliseconds, slowestTick: slowest.tick } }) };
}

// A rover moves on every tick, so a run of ticks that hold the same keys, emit nothing and change only its place and speed
// is told as one entry from `tick` through `through`, each field from its first value to its last.
const motion = new Set(['x', 'z', 'speed']);
export function foldDriving(ticks) {
  const folded = [];
  for (const item of ticks) {
    const steady = !item.events.length && item.changes.length && item.changes.every(({ field }) => motion.has(field));
    const run = folded.at(-1);
    if (steady && run?.steady && run.keys.join() === item.keys.join() && run.axes?.join() === item.axes?.join()) {
      run.through = item.tick;
      for (const change of item.changes) {
        const held = run.changes.find(({ field }) => field === change.field);
        if (held) held.after = change.after;
        else run.changes.push({ ...change });
      }
    } else folded.push({ ...item, changes: item.changes.map(change => ({ ...change })), steady });
  }
  return folded.map(({ steady, milliseconds, ...item }) => item);
}

const shown = value => value === undefined ? '(absent)' : JSON.stringify(value);

// Ticks where nothing changed and nothing was emitted are folded into one line.
export function traceText({ target, kind, tickRate, first, last, ticks, timing, failed }) {
  const lines = [`${target} · ${kind} game · ${tickRate} ticks a second · ticks ${first} to ${last}`];
  let quiet = [];
  const flush = () => {
    if (quiet.length) lines.push(quiet.length === 1 ? `tick ${quiet[0]}  no change` : `ticks ${quiet[0]} to ${quiet.at(-1)}  no change`);
    quiet = [];
  };
  const held = (keys, axes, pointer) => 'keys ' + (keys.join(' ') || 'none') + (axes ? '  axes ' + axes.join(' ') : '') +
    (pointer ? `  pointer ${pointer.phase} ${pointer.x} ${pointer.y}` : '');
  for (const { tick, through, keys, axes, pointer, changes, events } of kind === 'rally' ? foldDriving(ticks) : ticks) {
    if (!changes.length && !events.length && !axes && !pointer) { quiet.push(tick); continue; }
    flush();
    lines.push(`${through ? `ticks ${tick} to ${through}` : `tick ${tick}`}  ${held(keys, axes, pointer)}`);
    for (const { field, before, after } of changes) lines.push(`  ${field}  ${shown(before)} → ${shown(after)}`);
    for (const { id, fields } of events) lines.push(`  event ${id} ${JSON.stringify(fields)}`);
  }
  flush();
  if (failed) {
    const { file, line, column } = failed.location ?? {};
    lines.push(`tick ${failed.tick}  ${held(failed.keys, failed.axes, failed.pointer)}`, `  stopped${file ? ` at ${file}:${line}:${column}` : ''}: ${failed.code}: ${failed.message}`,
      `  state it was given: ${JSON.stringify(failed.state)}`);
  }
  const ms = value => `${value.toFixed(3)} ms`;
  if (timing) lines.push(`Step time: median ${ms(timing.median)}, 95% within ${ms(timing.p95)}, slowest ${ms(timing.slowest)} at tick ${timing.slowestTick}; a tick has ${ms(timing.allowance)}.`);
  return lines.join('\n');
}
