import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const vault = readFileSync(new URL('../docs/examples/vault.rg', import.meta.url), 'utf8');
const keys = { U: 'up', D: 'down', L: 'left', R: 'right', '.': undefined };

function game(t, source, name = 'VaultRun') {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-tilemap-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  writeFileSync(join(root, 'main.rg'), source);
  return loadProject(root).game(name);
}

function play(world, route) {
  const events = [];
  let last = world.snapshot();
  for (const key of route) events.push(...(last = world.step(keys[key] ? { [keys[key]]: true } : {})).events);
  return { last, events };
}

const route = 'DDDDDD' + 'UUUUUU' + 'RR' + 'DD' + 'RR' + 'UU' + 'RRRRR' + 'R' + 'DDDDDD' + 'D';

test('plays the vault: coins leave the map, the door opens, and the route escapes', t => {
  const plan = game(t, vault.replace('tickRate = 6', 'tickRate = 6\n    saveVersion = 1'));
  const world = core.makeAuthoredGame(plan.value, plan.evaluator);
  const start = world.snapshot();
  assert.equal(start.tiles.length, 13 * 9 + 2);
  const blocked = play(world, 'LU');
  assert.deepEqual([blocked.last.state.x, blocked.last.state.y], [1, 1], 'walls and the map edge are solid');
  const first = play(world, 'DDDDDD');
  assert.deepEqual(first.events.map(event => [event.id, event.fields]), [['main.rg#CoinTaken', { left: 2 }]]);
  assert.equal(first.last.state.map.rows[7], '#.#.......#D#');
  const codec = createGameSaveCodec(JSON.parse(plan.language), plan.value, core);
  const resumed = core.makeAuthoredGame(plan.value, plan.evaluator, codec.decode(codec.encode(first.last)));
  const rest = route.slice(6);
  const done = play(world, rest);
  assert.deepEqual(play(resumed, rest).last.state, done.last.state, 'a saved map resumes to the same end');
  assert.deepEqual(done.events.map(event => event.id.split('#')[1]), ['CoinTaken', 'CoinTaken', 'Escaped']);
  assert.deepEqual([done.last.state.won, done.last.state.caught, done.last.state.coins], [true, false, 3]);
  assert.equal(done.last.state.map.rows[7], '#.#.......#.#', 'the door opened with the last coin');
  assert.equal(done.last.hud.at(-1).text, 'Escaped');
});

test('walks the guard along the shortest open route until it catches a waiting player', t => {
  const plan = game(t, vault);
  const world = core.makeAuthoredGame(plan.value, plan.evaluator);
  const seen = [];
  let caught;
  for (let tick = 0; tick < 80 && !caught; tick++) {
    const { state, events } = world.step({});
    seen.push([state.guardX, state.guardY]);
    if (events.length) caught = { tick, events };
  }
  // An independent breadth-first count of the open cells from the guard at (9, 7) to the player at (1, 1).
  const rows = vault.split('\n').filter(line => /^\s+"[#.oDE]+",?$/.test(line)).map(line => line.trim().replace(/[",]/g, ''));
  const distance = new Map([['9,7', 0]]);
  for (const cell of distance.keys()) {
    const [x, y] = cell.split(',').map(Number);
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const next = `${x + dx},${y + dy}`;
      if ('.o'.includes(rows[y + dy]?.[x + dx] ?? '#') && !distance.has(next)) distance.set(next, distance.get(cell) + 1);
    }
  }
  assert.equal(caught.events[0].id, 'main.rg#Caught');
  const steps = seen.filter((cell, index) => cell.join() !== (seen[index - 1] ?? [9, 7]).join());
  assert.equal(steps.length, distance.get('1,1'), 'the guard takes a shortest route');
  assert.ok(Math.abs(caught.tick - 2 * distance.get('1,1')) <= 1, 'it moves on every second tick');
  steps.reduce((from, to) => {
    assert.equal(Math.abs(from[0] - to[0]) + Math.abs(from[1] - to[1]), 1, 'each move is to a neighbouring cell');
    return to;
  }, [9, 7]);
  assert.ok(steps.every(([x, y]) => '.o'.includes(rows[y][x])), 'it never enters a wall');
});

const probe = body => `
record S(n: Int = 0)
const m = tilemap(["#.#", "...", "#D."], [tileKind("#", "#72507a", solid = true), tileKind(".", ""), tileKind("D", "#f576aa", solid = true)])
system step(state: S, input: GridInput) -> S { return state }
fn draw(state: S) -> List<Tile> {
    ${body}
}
game Probe {
    width = 8
    height = 8
    initial = S()
    step = step
    draw = draw
}
export Probe to "play/probe.html"
`;
const tilesOf = (t, body) => core.makeAuthoredGame(...(({ value, evaluator }) => [value, evaluator])(game(t, probe(body), 'Probe'))).snapshot().tiles;

test('answers map queries, offsets its tiles, and builds merged colliders', t => {
  assert.deepEqual(tilesOf(t, 'return m.tiles(2, 3)'), [[2, 3, '#72507a'], [4, 3, '#72507a'], [2, 5, '#72507a'], [3, 5, '#f576aa']].map(([x, y, color]) => ({ x, y, color })), 'a kind with no color is not drawn');
  const flag = condition => `if ${condition} { return [tile(0, 0, "#ffffff")] }\n    return []`;
  for (const truth of [
    'm.width == 3 && m.height == 3', 'm.at(1, 2) == "D" && m.at(9, 9) == "" && m.at(-1, 0) == ""',
    'm.solid(0, 0) && !m.solid(1, 0) && m.solid(3, 1) && m.solid(1, -1)', 'm.count("#") == 3 && m.find("D").length() == 1',
    'm.withTile(1, 2, ".").path(1, 0, 1, 2).length() == 2 && m.at(1, 2) == "D"',
    'm.path(1, 0, 2, 2).length() == 3 && m.path(1, 0, 1, 0).length() == 0 && m.path(1, 0, 1, 2).length() == 0',
    'm.withTile(1, 1, "#").withTile(2, 1, "#").path(1, 0, 2, 2).length() == 0',
    'm.colliders("wall").length() == 3 && m.withTile(1, 0, "#").colliders("wall").length() == 2',
    'collisionWorld(m.colliders("wall", cell = 2m, height = 3m)).overlapBox(point3(3m, 1m, 5m), point3(0.5m, 0.5m, 0.5m)).length() == 1',
    'collisionWorld(m.colliders("wall", cell = 2m)).overlapBox(point3(3m, 0.5m, 1m), point3(0.9m, 0.4m, 0.9m)).length() == 0',
  ]) assert.equal(tilesOf(t, flag(truth)).length, 1, truth);
});

test('refuses uneven rows, unknown symbols, and cells outside the map', t => {
  const fails = (body, pattern) => assert.throws(() => tilesOf(t, body), error => error.code === 'RG302' && pattern.test(error.message), body);
  const legend = '[tileKind(".", "#101010")]';
  fails(`return tilemap(["..", "..."], ${legend}).tiles()`, /row 2 has 3 cells/);
  fails(`return tilemap(["..", ".x"], ${legend}).tiles()`, /row 2, cell 2 uses "x"/);
  fails(`return tilemap([], ${legend}).tiles()`, /1 to 128 rows/);
  fails('return tilemap(["."], [tileKind(".", "#101010"), tileKind(".", "#202020")]).tiles()', /twice/);
  fails('return tilemap(["."], [tileKind("ab", "#101010")]).tiles()', /one character/);
  fails('return tilemap(["."], [tileKind(".", "red")]).tiles()', /six-digit/);
  fails('return m.withTile(3, 0, ".").tiles()', /outside the 3 by 3/);
  fails('return m.withTile(0, 0, "?").tiles()', /not in the tilemap legend/);
});
