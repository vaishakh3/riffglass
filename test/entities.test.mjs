import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { recordAuthoredGame } from '../src/game-recording.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const records = `
record Position(x: Int, y: Int)
record Speed(dx: Int)
record Tag(name: String)
record Marker()
`;

function evaluate(source, name = 'Output') {
  const { declarations } = compile('main.rg', () => records + source);
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate(`main.rg#${name}`);
}
const some = value => ({ variant: 'Some', values: [value] });
const none = { variant: 'None', values: [] };

test('spawns, queries, reads, replaces and removes parts by record type', () => {
  const base = `
fn base() -> Entities {
    return entities()
        .spawn([Position(1, 2), Speed(3)])
        .spawn([Tag("rock"), Position(4, 5)])
        .spawn([Speed(9), Marker()])
        .spawn([])
}
`;
  const run = (type, expression) => evaluate(`${base}const Output: ${type} = ${expression}`);
  assert.equal(run('Int', 'base().count()'), 4);
  assert.equal(run('Entity', 'base().newest()'), 4);
  assert.deepEqual(run('List<Entity>', 'base().with<Position>()'), [1, 2]);
  assert.deepEqual(run('List<Entity>', 'base().with<Speed, Position>()'), [1]);
  assert.deepEqual(run('List<Entity>', 'base().with<Speed>()'), [1, 3]);
  assert.deepEqual(run('List<Entity>', 'base().without<Marker>(base().with<Speed>())'), [1]);
  assert.deepEqual(run('List<Entity>', 'base().without<Marker, Tag>([4, 3, 2, 1, 99])'.replace('[4, 3, 2, 1, 99]', 'base().with<Position>().concat(base().with<Speed>())')), [1, 1]);
  assert.deepEqual(run('Position', 'base().get<Position>(base().only<Tag>())'), { x: 4, y: 5 });
  assert.deepEqual(run('Option<Entity>', 'base().first<Speed>()'), some(1));
  assert.deepEqual(run('Option<Entity>', 'base().despawn(base().only<Tag>()).first<Tag>()'), none);
  assert.deepEqual(run('Option<Tag>', 'base().find<Tag>(base().only<Tag>())'), some({ name: 'rock' }));
  assert.deepEqual(run('Option<Tag>', 'base().find<Tag>(base().only<Marker>())'), none);
  assert.equal(run('Bool', 'base().has<Marker>(base().only<Marker>())'), true);
  assert.equal(run('Bool', 'base().has<Tag>(base().only<Marker>())'), false);
  assert.equal(run('Bool', 'base().despawn(base().only<Tag>()).alive(base().only<Tag>())'), false);
  assert.equal(run('Bool', 'base().only<Tag>() == base().newest()'), false);

  const edited = evaluate(`${base}
fn edit() -> Entities {
    var store = base()
    let rock = store.only<Tag>()
    store = store.set(rock, Position(7, 7)).set(rock, Marker()).remove<Tag>(rock).remove<Tag>(rock)
    store = store.despawn(store.newest()).despawn(store.newest())
    return store.spawn([Tag("late")])
}
const Output = edit()`);
  const part = (name, value) => ({ variant: `main.rg#${name}`, values: [value] });
  assert.deepEqual(edited, { next: 6, rows: [
    { id: 1, parts: [part('Position', { x: 1, y: 2 }), part('Speed', { dx: 3 })] },
    { id: 2, parts: [part('Marker', {}), part('Position', { x: 7, y: 7 })] },
    { id: 3, parts: [part('Marker', {}), part('Speed', { dx: 9 })] },
    { id: 5, parts: [part('Tag', { name: 'late' })] },
  ] }, 'rows stay in id order, parts in record order, and a despawned id is not reused');
  const before = evaluate(`${base}const Output = base()`);
  assert.equal(before.rows.length, 4, 'editing returns a new store');
});

test('refuses missing entities and parts, duplicates and misuse at compile time', () => {
  const store = 'fn base() -> Entities { return entities().spawn([Position(1, 2)]).spawn([Tag("a")]).spawn([Tag("b")]) }\n';
  const faults = (type, expression, message) => assert.throws(() => evaluate(`${store}const Output: ${type} = ${expression}`), { code: 'RG302', message }, expression);
  faults('Speed', 'base().get<Speed>(base().only<Position>())', /Entity 1 has no Speed/);
  faults('Entity', 'base().only<Tag>()', /exactly one entity with it; the store has 2/);
  faults('Entity', 'base().only<Marker>()', /the store has 0/);
  faults('Entity', 'entities().newest()', /Nothing has been spawned/);
  faults('Entities', 'entities().spawn([Tag("a"), Position(1, 1), Tag("b")])', /holds one Tag/);
  faults('Entities', 'base().despawn(base().only<Position>()).set(base().only<Position>(), Marker())', /Entity 1 is not in this store/);
  faults('Bool', 'base().despawn(base().only<Position>()).has<Tag>(base().only<Position>())', /not in this store/);
  assert.deepEqual(evaluate(`${store}const Output = base().despawn(base().only<Position>()).despawn(base().only<Position>()).count()`), 2, 'despawning twice is harmless');

  const refused = (source, code, message) => assert.throws(() => evaluate(store + source), { code, message }, source);
  refused('const Output = base().with()', 'RG203', /1–8 records/);
  refused('const Output = base().get<Position, Tag>(base().newest())', 'RG203', /one record/);
  refused('const Output = base().with<Position, Position>()', 'RG203', /twice/);
  refused('enum Mode { On }\nconst Output = base().with<Mode>()', 'RG203', /Mode is not a record/);
  refused('const Output = base().with<Nothing>()', 'RG205', /Nothing/);
  refused('const Output = base().spawn([1])', 'RG204', /Expected Component, found Int/);
  refused('const Output = base().set(1, Marker())', 'RG204', /Expected Entity, found Int/);
  refused('const Output = base().count<Tag>()', 'RG203', /does not take record names/);
  refused('const Output = base().newest() + 1', 'RG207', /./);
  refused('const Output = base().get<Position>(base().newest()).z', 'RG205', /./);
});

test('still reads < after a field as a comparison', () => {
  assert.equal(evaluate(`
record Pair(with: Int, get: Int)
fn check(pair: Pair, limit: Int) -> Bool { return pair.with < limit && pair.get > (limit) || pair.with < pair.get }
const Output = check(Pair(1, 5), 3)`), true);
});

test('matches an independent model over seeded edits', () => {
  // Each program applies 60 seeded edits; a plain Map in the test predicts the store.
  for (let seed = 1; seed <= 25; seed++) {
    let state = seed * 2654435761 >>> 0;
    const random = limit => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state % limit; };
    const model = new Map();
    let next = 1;
    const lines = [];
    for (let step = 0; step < 60; step++) {
      const ids = [...model.keys()];
      const id = ids.length ? ids[random(ids.length)] : 0;
      const action = ids.length ? random(6) : 0;
      if (action === 0 || action === 1) {
        const parts = {};
        if (random(2)) parts.Position = { x: step, y: seed };
        if (random(2)) parts.Speed = { dx: step };
        if (random(3) === 0) parts.Marker = {};
        const text = Object.entries(parts).map(([name, value]) => `${name}(${Object.values(value).join(', ')})`);
        lines.push(`store = store.spawn([${text.reverse().join(', ')}])`);
        model.set(next++, parts);
      } else if (action === 2) {
        lines.push(`store = store.set(e${id}, Speed(${step}))`);
        model.get(id).Speed = { dx: step };
      } else if (action === 3) {
        lines.push(`store = store.remove<Position>(e${id})`);
        delete model.get(id).Position;
      } else if (action === 4) {
        lines.push(`store = store.despawn(e${id})`);
        model.delete(id);
      } else {
        lines.push(`store = store.set(e${id}, Marker()).set(e${id}, Position(${step}, 0))`);
        Object.assign(model.get(id), { Marker: {}, Position: { x: step, y: 0 } });
      }
      // Entity ids are opaque in source, so the program keeps each one in a local as it is spawned.
      if (action <= 1) lines.push(`let e${next - 1} = store.newest()`);
    }
    const source = `
fn build() -> Entities {
    var store = entities()
    ${lines.join('\n    ')}
    return store
}
const Output = build()
const Moving = build().with<Position, Speed>()
const Still = build().without<Speed>(build().with<Position>())
const Marked = build().with<Marker>()`;
    const expected = [...model].map(([id, parts]) => ({
      id, parts: Object.keys(parts).sort().map(name => ({ variant: `main.rg#${name}`, values: [parts[name]] })),
    }));
    assert.deepEqual(evaluate(source), { next, rows: expected }, `seed ${seed}`);
    const having = (...names) => [...model].filter(([, parts]) => names.every(name => parts[name])).map(([id]) => id);
    assert.deepEqual(evaluate(source, 'Moving'), having('Position', 'Speed'));
    assert.deepEqual(evaluate(source, 'Still'), having('Position').filter(id => !model.get(id).Speed));
    assert.deepEqual(evaluate(source, 'Marked'), having('Marker'));
  }
});

function swarm(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-entities-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  writeFileSync(join(root, 'main.rg'), readFileSync(new URL('../docs/examples/swarm.rg', import.meta.url), 'utf8'));
  return loadProject(root);
}

test('a game step may call a function that calls itself, within the depth and the tick budget', async t => {
  const { examples } = await import('../playground/examples.mjs');
  const collect = examples.find(([name]) => name === 'A game to play')[1];
  const root = mkdtempSync(join(tmpdir(), 'riffglass-recursion-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  const play = (helper, extra) => {
    writeFileSync(join(root, 'main.rg'), `${helper}\n${collect.replace('var found = run.found', `var found = run.found + ${extra}`)}`);
    const { value, evaluator } = loadProject(root).game('Collect');
    const world = core.makeAuthoredGame(value, evaluator);
    for (let tick = 0; tick < 5; tick++) world.step({ right: true });
    return world.snapshot().state;
  };
  const down = 'fn down(n: Int) -> Int { if n == 0 { return 0 } return 1 + down(n - 1) }';
  const still = play('', '0');
  assert.deepEqual(play(down, 'down(40) - 40'), still);
  assert.throws(() => play(down, 'down(64) - 64'), { code: 'RG303', message: /nested more than 64 deep in down/ });
  // A step may compare whole records and lists.
  const whole = 'record Spot(x: Length, tags: List<String>)\nfn alike() -> Int { if Spot(1m, ["a"]) == Spot(1m, ["a"]) && Spot(1m, ["a"]) != Spot(1m, ["b"]) { return 0 } return 1 }';
  assert.deepEqual(play(whole, 'alike()'), still);
  // A tick has a smaller budget than a constant: fib(25) fits in neither, fib(12) fits in a tick.
  const fib = 'fn fib(n: Int) -> Int { if n < 2 { return n } return fib(n - 1) + fib(n - 2) }';
  assert.deepEqual(play(fib, 'fib(12) - 144'), still);
  assert.throws(() => play(fib, 'fib(25) * 0'), { code: 'RG303', message: 'Evaluation budget exhausted.' });
});

test('plays Swarm from its store: a bot takes gems, drones freeze, saves restore and replays agree', t => {
  const project = swarm(t);
  const plan = project.game('Swarm');
  const game = { ...plan.value, id: plan.item.id };
  const world = core.makeAuthoredGame(game, plan.evaluator);
  const codec = createGameSaveCodec(JSON.parse(plan.language), game, core, plan.evaluator);
  const parts = (state, name) => state.things.rows.filter(row => row.parts.some(part => part.variant === `main.rg#${name}`));
  const read = (row, name) => row.parts.find(part => part.variant === `main.rg#${name}`)?.values[0];
  const events = [];
  const inputs = [];
  let restored;
  for (let tick = 0; tick < 400 && !world.snapshot().state.over && events.filter(event => event.id.endsWith('GemTaken')).length < 9; tick++) {
    const { state } = world.snapshot();
    const [hero] = parts(state, 'Player');
    const [gem] = parts(state, 'Gem');
    const [from, to] = [read(hero, 'Position'), read(gem, 'Position')];
    // The bot steps toward the gem along x, then y. It does not avoid drones.
    const keys = { left: to.x < from.x, right: to.x > from.x, up: to.x === from.x && to.y < from.y, down: to.x === from.x && to.y > from.y };
    inputs.push(keys);
    const step = world.step(keys);
    events.push(...(step.events ?? []));
    if (tick === 20) {
      // A save taken mid-game holds the whole store and restores to an equal state.
      const text = codec.encode(world.snapshot());
      restored = codec.decode(text);
      assert.deepEqual(restored.state, world.snapshot().state);
    }
  }
  const taken = events.filter(event => event.id.endsWith('GemTaken'));
  assert.ok(taken.length >= 4, `the bot took ${taken.length} gems`);
  assert.deepEqual(taken.slice(0, 4).map(event => event.fields), [1, 2, 3, 4].map(score => ({ score, frost: score === 4 })));
  const { state } = world.snapshot();
  assert.equal(parts(state, 'Player').length, 1);
  assert.equal(parts(state, 'Gem').length, 1, 'one gem is always waiting');
  assert.ok(parts(state, 'Drone').length >= 2);
  for (const row of state.things.rows) {
    const at = read(row, 'Position');
    assert.ok(at.x >= 0 && at.x < 16 && at.y >= 0 && at.y < 12, 'everything stays in the arena');
  }

  const again = core.makeAuthoredGame(game, plan.evaluator);
  for (const keys of inputs) again.step(keys);
  assert.deepEqual(again.snapshot(), world.snapshot(), 'the same inputs give the same store');
  const commands = [{ ticks: 30, keys: ['right'] }, { ticks: 30, keys: ['down'] }];
  assert.equal(JSON.stringify(recordAuthoredGame(game, plan.evaluator, commands, plan.sounds)),
    JSON.stringify(recordAuthoredGame(game, plan.evaluator, commands, plan.sounds)));
});
