import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const evaluate = source => {
  const { declarations } = compile('main.rg', () => source);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#Output');
};
const rows = call => evaluate(`const Output = ${call}`);
const ways = [[0, -1], [1, 0], [0, 1], [-1, 0]];

// An independent flood fill: the distance of every open cell from a start, written without the toolchain.
function flood(grid, start, open = '.') {
  const seen = new Map([[start.join(), 0]]);
  for (const key of seen.keys()) {
    const [x, y] = key.split(',').map(Number);
    for (const [dx, dy] of ways) {
      const next = [x + dx, y + dy].join();
      if (open.includes(grid[y + dy]?.[x + dx] ?? '#') && !seen.has(next)) seen.set(next, seen.get(key) + 1);
    }
  }
  return seen;
}
const cellsOf = (grid, symbol) => grid.flatMap((row, y) => [...row].flatMap((cell, x) => cell === symbol ? [[x, y]] : []));
const bordered = grid => grid.every((row, y) => [...row].every((cell, x) =>
  cell === '#' || (x > 0 && y > 0 && x < row.length - 1 && y < grid.length - 1)));

test('carves mazes with exactly one route between any two cells, the same for the same seed', () => {
  for (let seed = 0; seed < 40; seed++) {
    const [width, height] = [5 + 2 * (seed % 9), 5 + 2 * (seed % 6)];
    const maze = rows(`mazeRows(${width}, ${height}, ${seed})`);
    assert.deepEqual([maze.length, ...new Set(maze.map(row => row.length))], [height, width]);
    assert.ok(bordered(maze));
    const open = cellsOf(maze, '.');
    assert.equal(flood(maze, [1, 1]).size, open.length, 'every passage is reachable');
    const edges = open.reduce((sum, [x, y]) => sum + ways.filter(([dx, dy]) => maze[y + dy][x + dx] === '.').length, 0) / 2;
    assert.equal(edges, open.length - 1, 'a connected layout with one fewer link than cells has no loops');
    assert.equal(open.length, ((width - 1) / 2) * ((height - 1) / 2) * 2 - 1, 'every odd cell is carved');
    assert.deepEqual(rows(`mazeRows(${width}, ${height}, ${seed})`), maze);
  }
  assert.notDeepEqual(rows('mazeRows(21, 21, 1)'), rows('mazeRows(21, 21, 2)'));
  assert.deepEqual(rows('mazeRows(5, 5, 9, wall = "W", open = " ")').map(row => row.replace(/[W ]/g, '')), ['', '', '', '', '']);
});

test('builds connected rooms and caves inside a solid border', () => {
  let roomy = 0;
  for (let seed = 0; seed < 60; seed++) {
    for (const call of [`roomRows(${21 + seed % 20}, ${13 + seed % 9}, ${seed}, rooms = ${1 + seed % 8})`,
      `caveRows(${15 + seed % 30}, ${11 + seed % 20}, ${seed}, fill = ${0.3 + (seed % 4) / 10})`]) {
      const grid = rows(call);
      assert.ok(bordered(grid), call);
      const open = cellsOf(grid, '.');
      assert.ok(open.length >= 1, call);
      assert.equal(flood(grid, open[0]).size, open.length, `${call} is one connected space`);
      assert.deepEqual(rows(call), grid);
      if (call.startsWith('room') && open.length >= 40) roomy++;
    }
  }
  assert.ok(roomy >= 50, `${roomy} of 60 room layouts have 40 or more open cells`);
  assert.ok(cellsOf(rows('caveRows(41, 31, 5)'), '.').length > 300, 'the default fill leaves a walkable cavern');
});

test('stamps modules, scatters by seed, and answers reach, distance and connection checks', () => {
  const value = body => evaluate(`
    const kinds = [tileKind("#", "#222222", solid = true), tileKind(".", "#444444"), tileKind("o", "#ffd166"),
      tileKind("S", "#8bd3ff"), tileKind("D", "#f576aa", solid = true), tileKind("E", "#d8ff89")]
    const base = tilemap(["#######", "#.....#", "#.....#", "#.....#", "###.###", "#.....#", "#######"], kinds)
    const Output = ${body}`);
  const stamped = value('base.stamp(1, 1, ["S #", "  #", "###"])');
  assert.deepEqual(stamped.rows, ['#######', '#S.#..#', '#..#..#', '####..#', '###.###', '#.....#', '#######'], 'a space keeps the cell under it');
  assert.throws(() => value('base.stamp(5, 5, ["..."])'), { code: 'RG302', message: /reach cell 7, 5/ });
  assert.throws(() => value('base.stamp(1, 1, ["?"])'), { code: 'RG302', message: /not in the tilemap legend/ });

  const walled = 'base.stamp(1, 1, ["S #", "  #", "###"])';
  assert.deepEqual(value(`${walled}.reach(1, 1)`), [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }]);
  assert.deepEqual(value(`${walled}.reach(3, 1)`), [], 'a solid start reaches nothing');
  const grid = ['#######', '#.....#', '#.....#', '#.....#', '###.###', '#.....#', '#######'];
  const reach = value('base.reach(1, 1)');
  const expected = flood(grid, [1, 1]);
  assert.equal(reach.length, expected.size);
  assert.deepEqual(reach.map(({ x, y }) => expected.get([x, y].join())), [...expected.values()].sort((a, b) => a - b), 'nearest first');
  assert.equal(value('base.distance(1, 1, 5, 5)'), expected.get('5,5'));
  assert.equal(value('base.distance(1, 1, 1, 1)'), 0);
  assert.equal(value(`${walled}.distance(1, 1, 5, 5)`), -1);
  assert.equal(value('base.distance(1, 1, 40, 2)'), -1);

  assert.equal(value('base.withTile(1, 1, "S").withTile(5, 5, "E").connects("S", "E")'), true);
  assert.equal(value(`${walled}.withTile(5, 5, "E").connects("S", "E")`), false);
  assert.equal(value('base.withTile(1, 1, "S").withTile(3, 4, "D").connects("S", "D")'), true, 'a door beside a reachable cell counts');
  assert.equal(value('base.withTile(1, 1, "S").connects("S", "E")'), false, 'a missing symbol does not connect');
  assert.equal(value(`${walled}.withTile(5, 5, "o").withTile(2, 2, "o").connects("S", "o")`), false, 'every target must be reachable');

  const scattered = value('base.scatter("o", 5, 11)');
  assert.equal(cellsOf(scattered.rows, 'o').length, 5);
  assert.equal(cellsOf(scattered.rows, '.').length, 21 - 5);
  assert.deepEqual(value('base.scatter("o", 5, 11)').rows, scattered.rows);
  assert.notDeepEqual(value('base.scatter("o", 5, 12)').rows, scattered.rows);
  assert.equal(cellsOf(value('base.scatter("o", 30, 1)').rows, 'o').length, 21, 'no more than the free cells');
  assert.deepEqual(value('base.scatter("o", 3, 1, on = "E")').rows, grid);
  assert.throws(() => value('base.scatter("?", 1, 1)'), { code: 'RG302' });
});

test('refuses layouts outside the published sizes', () => {
  for (const [call, message] of [
    ['mazeRows(4, 5, 1)', /5 to 127/], ['mazeRows(129, 5, 1)', /5 to 127/], ['mazeRows(6, 7, 1)', /odd width and height/],
    ['mazeRows(7, 7, 1, wall = ".")', /two different/], ['roomRows(9, 9, 1, rooms = 0)', /1 to 32 rooms/],
    ['caveRows(9, 9, 1, fill = 0.9)', /0\.2 to 0\.6/], ['mazeRows(7, 7, 1, open = "ab")', /two different/],
  ]) assert.throws(() => rows(call), { code: 'RG302', message }, call);
});

test('plays generated floors: each is checked, solvable by an independent search, and resumes from a save', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-generate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  writeFileSync(join(root, 'main.rg'), readFileSync(new URL('../docs/examples/burrow.rg', import.meta.url), 'utf8'));
  const plan = loadProject(root).game('BurrowRun');
  const world = core.makeAuthoredGame(plan.value, plan.evaluator);
  const codec = createGameSaveCodec(JSON.parse(plan.language), plan.value, core);
  const names = { '0,-1': 'up', '1,0': 'right', '0,1': 'down', '-1,0': 'left' };
  let snapshot = world.snapshot();
  const layouts = new Set();
  const events = [];
  let resumed;
  for (let floor = 1; floor <= 25; floor++) {
    const { map, x, y } = snapshot.state;
    assert.equal(snapshot.state.floor, floor);
    assert.ok(snapshot.state.attempt <= 2);
    layouts.add(map.rows.join('\n'));
    assert.equal(cellsOf(map.rows, 'S').length, 1);
    assert.deepEqual(cellsOf(map.rows, 'S')[0], [x, y], 'play starts on the start tile');
    const [exit] = cellsOf(map.rows, 'E');
    const distance = flood(map.rows, exit, '.oSE');
    assert.equal(cellsOf(map.rows, 'o').length, 4);
    for (const gem of cellsOf(map.rows, 'o')) assert.ok(distance.has(gem.join()), `floor ${floor}: a gem is walled off`);
    assert.ok(distance.get([x, y].join()) >= 5, `floor ${floor}: the stairs are a walk away`);
    // Walk downhill on the independent distance field until the stairs.
    let at = [x, y];
    while (distance.get(at.join()) > 0) {
      const [dx, dy] = ways.find(([dx, dy]) => distance.get([at[0] + dx, at[1] + dy].join()) === distance.get(at.join()) - 1);
      at = [at[0] + dx, at[1] + dy];
      snapshot = world.step({ [names[[dx, dy].join()]]: true });
      events.push(...snapshot.events);
      if (floor === 3 && !resumed) resumed = core.makeAuthoredGame(plan.value, plan.evaluator, codec.decode(codec.encode(snapshot)));
    }
  }
  assert.equal(layouts.size, 25, 'no floor repeats');
  assert.deepEqual(events.filter(event => event.id.endsWith('FloorCleared')).map(event => event.fields.floor), Array.from({ length: 25 }, (_, i) => i + 1));
  assert.equal(snapshot.state.gems, events.filter(event => event.id.endsWith('GemTaken')).length);
  const again = core.makeAuthoredGame(plan.value, plan.evaluator);
  assert.deepEqual(again.snapshot().state, core.makeAuthoredGame(plan.value, plan.evaluator).snapshot().state);
  assert.ok(resumed.snapshot().state.floor === 3, 'a generated floor is kept in the save');
});

test('walks a build-time 3D maze to its goal along a route found by an independent search', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-generate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const source = readFileSync(new URL('../docs/examples/warren.rg', import.meta.url), 'utf8');
  for (const seed of [7, 8, 9]) {
    writeFileSync(join(root, 'main.rg'), source.replace('const seed = 7', `const seed = ${seed}`));
    const plan = loadProject(root).game('Warren');
    const world = core.makeAuthoredGame(plan.value, plan.evaluator);
    const maze = rows(`mazeRows(11, 9, ${seed})`);
    const fromStart = flood(maze, [1, 1]);
    const longest = Math.max(...fromStart.values());
    const scene = world.snapshot().scene;
    const lantern = scene.objects.find(object => object.id === 'lantern');
    const goal = [Math.floor(lantern.position[0] / 2), Math.floor(lantern.position[2] / 2)];
    assert.equal(fromStart.get(goal.join()), longest, 'the lantern stands on a farthest cell');
    assert.equal(scene.objects.filter(object => object.id.startsWith('wall-')).length, cellsOf(maze, '#').length);
    const toGoal = flood(maze, goal);
    let snapshot = world.snapshot();
    const events = [];
    for (let tick = 0; tick < 60 * 120 && !events.length; tick++) {
      const { x, z } = snapshot.state.hiker.at;
      const here = [Math.floor(x / 2), Math.floor(z / 2)];
      assert.equal(maze[here[1]][here[0]], '.', 'the walker never enters a wall');
      const [dx, dy] = ways.find(([dx, dy]) => toGoal.get([here[0] + dx, here[1] + dy].join()) === toGoal.get(here.join()) - 1) ?? [0, 0];
      // Steer to the middle of the passage across the direction of travel, then along it.
      const aim = [(here[0] + dx + 0.5) * 2 - x, (here[1] + dy + 0.5) * 2 - z];
      const input = {};
      if (aim[0] > 0.1) input.right = true; else if (aim[0] < -0.1) input.left = true;
      if (aim[1] > 0.1) input.down = true; else if (aim[1] < -0.1) input.up = true;
      snapshot = world.step(input);
      events.push(...snapshot.events);
    }
    assert.deepEqual(events.map(event => event.id), ['main.rg#LanternFound'], `seed ${seed}`);
    assert.equal(snapshot.hud[0].text, 'Lantern found');
  }
});
