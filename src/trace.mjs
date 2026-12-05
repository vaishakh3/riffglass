// Plays a grid or stage game through an input script and tells, tick by tick, which keys were held, which state
// fields changed and which events were emitted, with the time each tick's step took.
import { performance } from 'node:perf_hooks';
import { Diagnostic } from './diagnostic.mjs';
import { core, parseJson } from './project.mjs';
import { validateCommands } from './game-recording.mjs';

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

// `first` and `last` are ticks counted from 1. With a `limit`, a span left open ends after that many ticks and a longer one is refused.
export function trace(project, name, inputPath, { first = 1, last, limit } = {}) {
  const { value: game, evaluator } = project.game(name);
  if (game.kind !== 'grid' && game.kind !== 'stage') {
    throw new Diagnostic('RG404', `${name} is a rally game; only a game written with a step rule can be traced.`);
  }
  if (!inputPath?.endsWith('.json')) throw new Diagnostic('RG405', 'Supply a project-relative JSON input script.');
  const script = parseJson(project.read(inputPath, 128 * 1024), inputPath);
  const total = validateCommands(script?.commands);
  last ??= limit ? Math.min(total, first + limit - 1) : total;
  if (![first, last].every(Number.isSafeInteger) || first < 1 || last < first || last > total) {
    throw new Diagnostic('RG405', `Choose a first and last tick from 1 to ${total}, the first no later than the last.`);
  }
  if (limit && last - first >= limit) throw new Diagnostic('RG405', `Ask for at most ${limit} ticks at a time.`);
  const world = core.makeAuthoredGame(game, evaluator);
  let state = plain(world.snapshot().state);
  const ticks = [];
  const times = [];
  let tick = 0;
  let from;
  let failed;
  run: for (const { ticks: count, keys } of script.commands) {
    for (let index = 0; index < count && tick < last; index++) {
      if (tick + 1 === first) from = state;
      const began = performance.now();
      let snapshot;
      try {
        snapshot = world.step(Object.fromEntries(keys.map(key => [key, true])));
      } catch (error) {
        // A step that stops with an error ends the trace there, with the ticks that led to it and the state it was given.
        if (!error.code?.startsWith?.('RG')) throw error;
        failed = { tick: tick + 1, keys: [...keys], state, code: error.code, message: error.message, location: error.location };
        break run;
      }
      const milliseconds = performance.now() - began;
      const next = plain(snapshot.state);
      if (++tick >= first) {
        times.push(milliseconds);
        ticks.push({ tick, keys: [...keys], changes: stateChanges(state, next),
          events: snapshot.events.map(({ id, fields }) => ({ id, fields: plain(fields) })), milliseconds });
      }
      state = next;
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  const slowest = ticks.reduce((worst, item) => item.milliseconds > worst.milliseconds ? item : worst, { milliseconds: 0 });
  return { target: name, kind: game.kind, tickRate: game.tickRate, input: inputPath, total, first, last, state: from, ticks, end: state, ...(failed && { failed }),
    ...(ticks.length && { timing: { allowance: 1000 / game.tickRate, median: sorted[sorted.length >> 1], p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
      slowest: slowest.milliseconds, slowestTick: slowest.tick } }) };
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
  for (const { tick, keys, changes, events } of ticks) {
    if (!changes.length && !events.length) { quiet.push(tick); continue; }
    flush();
    lines.push(`tick ${tick}  keys ${keys.join(' ') || 'none'}`);
    for (const { field, before, after } of changes) lines.push(`  ${field}  ${shown(before)} → ${shown(after)}`);
    for (const { id, fields } of events) lines.push(`  event ${id} ${JSON.stringify(fields)}`);
  }
  flush();
  if (failed) {
    const { file, line, column } = failed.location ?? {};
    lines.push(`tick ${failed.tick}  keys ${failed.keys.join(' ') || 'none'}`, `  stopped${file ? ` at ${file}:${line}:${column}` : ''}: ${failed.code}: ${failed.message}`,
      `  state it was given: ${JSON.stringify(failed.state)}`);
  }
  const ms = value => `${value.toFixed(3)} ms`;
  if (timing) lines.push(`Step time: median ${ms(timing.median)}, 95% within ${ms(timing.p95)}, slowest ${ms(timing.slowest)} at tick ${timing.slowestTick}; a tick has ${ms(timing.allowance)}.`);
  return lines.join('\n');
}
