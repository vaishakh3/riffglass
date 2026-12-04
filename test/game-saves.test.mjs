import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { core, loadProject } from '../src/project.mjs';
import { createGameSaveCodec, createGameSaveSlot } from '../src/game-saves.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = `
use "inventory.rg"
enum Mode { Waiting, Ready(rate: Fps) }
record Progress(steps: Int, elapsed: Time, mode: Mode, inventory: Option<Result<List<Item>, String>>)
system advance(state: Progress, input: GridInput) -> Progress {
  return Progress(state.steps + 1, state.elapsed + 25ms, state.mode, state.inventory)
}
fn draw(state: Progress) -> List<Tile> { return [tile(0, 0, "#caff69")] }
game Puzzle {
  width = 2
  height = 2
  tickRate = 40
  saveVersion = 1
  initial = Progress(0, 1ms, Mode.Ready(rate(30000, 1001)), Option.Some(Result.Ok([])))
  step = advance
  draw = draw
}
export Puzzle to "puzzle.html"
`;

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-saves-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  const write = (name, contents) => writeFileSync(join(root, name), contents);
  write('inventory.rg', 'pub record Item(name: String, contents: List<Item>)');
  function game(code = source) {
    write('main.rg', code);
    const plan = loadProject(root).game('Puzzle');
    const declarations = JSON.parse(plan.language);
    return { ...plan, declarations, codec: createGameSaveCodec(declarations, plan.value, core) };
  }
  return { game, write };
}

test('saves authored state, exact time, and recursive type-only dependencies across rebuilds', t => {
  const { game, write } = setup(t);
  const { value, evaluator, declarations, codec } = game();
  assert.ok(declarations.some(([id]) => id === 'inventory.rg#Item'));
  const world = core.makeAuthoredGame(value, evaluator);
  const before = world.step({});
  const text = codec.encode(before);
  assert.deepEqual(codec.decode(text), { tick: before.tick, state: before.state });
  assert.equal(core.show(before.state.elapsed), '13/500');
  assert.equal(core.show(before.state.mode.values[0]), '30000/1001');
  const restored = core.makeAuthoredGame(value, evaluator, codec.decode(text));
  assert.deepEqual(restored.step({}), world.step({}));

  const cosmetic = game(source.replace('#caff69', '#000000'));
  assert.deepEqual(cosmetic.codec.decode(text), { tick: before.tick, state: before.state });
  assert.throws(() => game(source.replace('saveVersion = 1', 'saveVersion = 2')).codec.decode(text), /incompatible/);
  assert.throws(() => game(source.replace('tickRate = 40', 'tickRate = 20')).codec.decode(text), /incompatible/);
  write('inventory.rg', 'pub record Item(name: String, contents: List<Item>, count: Int)');
  assert.throws(() => game().codec.decode(text), /incompatible/);
  assert.throws(() => game(source.replace('saveVersion = 1', 'saveVersion = 0')), {
    code: 'RG423',
    message: 'saveVersion must be an integer from 1 to 2147483647.',
  });
  write('inventory.rg', 'pub record Item(sprite: Mesh)');
  assert.throws(() => game(), error => error.code === 'RG423' && error.location.file === 'main.rg' && /Mesh/.test(error.message));
});

test('rejects invalid files and preserves the previous valid browser save', t => {
  const { value, evaluator, codec } = setup(t).game();
  const world = core.makeAuthoredGame(value, evaluator);
  const first = world.step({});
  const second = world.step({});
  const text = codec.encode(first);
  const bad = (edit, message) => {
    const entry = JSON.parse(text);
    edit(entry);
    assert.throws(() => codec.decode(JSON.stringify(entry)), message);
  };
  bad(entry => { entry.game = 'other.rg#Puzzle'; }, /different game/);
  bad(entry => { entry.tick = -1; }, /valid tick/);
  bad(entry => { entry.state.mode.values = ['1/0']; }, /Fps/);
  bad(entry => { entry.state.mode.variant = 'made-up'; }, /match Enum/);
  bad(entry => { entry.state.extra = true; }, /match Record/);
  bad(entry => { entry.state.inventory.values[0].values[0] = [{ name: 'missing contents' }]; }, /match Record/);
  assert.throws(() => codec.decode('𐐷'.repeat(20_000)), /64 KiB/);

  const memory = new Map();
  const slot = createGameSaveSlot(() => ({
    getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
  }), 'progress', codec);
  assert.throws(slot.read, /no compatible save/);
  slot.write(first);
  slot.write(second);
  assert.equal(slot.read().snapshot.tick, 2);
  memory.set('progress', '{');
  assert.deepEqual(slot.read(), { snapshot: codec.decode(text), fromVersion: 1, recovered: true });
  slot.write(second);
  assert.equal(memory.get('progress.previous'), text);

  const full = createGameSaveSlot(() => ({
    getItem: key => memory.get(key) ?? null,
    setItem: () => { throw new Error('QuotaExceededError'); },
  }), 'progress', codec);
  assert.throws(() => full.write(first), /storage is unavailable or full/);
  assert.equal(slot.read().snapshot.tick, 2);
  const blocked = createGameSaveSlot(() => { throw new Error('SecurityError'); }, 'progress', codec);
  assert.throws(blocked.read, /save file instead/);
});

const migrationSource = source
  .replace('inventory: Option<Result<List<Item>, String>>)', 'inventory: Option<Result<List<Item>, String>>, qualified: Bool = false)')
  .replace('state.mode, state.inventory)', 'state.mode, state.inventory, state.qualified)')
  .replace('game Puzzle {', `
record LegacyItem(name: String, contents: List<LegacyItem>)
record LegacyProgress(steps: Int, elapsed: Time, mode: Mode, inventory: Option<Result<List<LegacyItem>, String>>)
record Intermediate(steps: Int, elapsed: Time, mode: Mode)
fn first(old: LegacyProgress) -> Intermediate {
  return Intermediate(old.steps, old.elapsed, old.mode)
}
fn second(old: Intermediate) -> Result<Progress, String> {
  if old.steps > 10 { return Result.Err("This bonus has expired.") }
  return Result.Ok(Progress(old.steps, old.elapsed, old.mode, Option.None(), true))
}
game Puzzle {`)
  .replace('saveVersion = 1', 'saveVersion = 3\n  saveMigrations = [saveMigration(2, 3, second), saveMigration(1, 2, first)]');

test('chains typed save upgrades, preserves exact ticks and rejects bad legacy schemas before running a rule', t => {
  const { game } = setup(t);
  const v1 = game();
  const v3 = game(migrationSource);
  const world = core.makeAuthoredGame(v1.value, v1.evaluator);
  const initial = world.step({});
  const v1Save = v1.codec.encode(initial);
  const legacy = v3.codec.read(v1Save);
  assert.equal(legacy.fromVersion, 1);
  assert.equal(legacy.snapshot.tick, 1);
  assert.deepEqual(legacy.snapshot.state, {
    steps: 1, elapsed: initial.state.elapsed, mode: initial.state.mode, inventory: { variant: 'None', values: [] }, qualified: true,
  });
  assert.deepEqual(v3.codec.decode(v3.codec.encode(legacy.snapshot)), legacy.snapshot);
  const legacySlot = new Map([['save', v1Save]]);
  const slot = createGameSaveSlot(() => ({
    getItem: key => legacySlot.get(key) ?? null, setItem: (key, value) => legacySlot.set(key, value),
  }), 'save', v3.codec);
  assert.deepEqual(slot.read(), { snapshot: legacy.snapshot, recovered: false, fromVersion: 1 });
  assert.equal(legacySlot.get('save'), v1Save);
  slot.write(legacy.snapshot);
  assert.equal(legacySlot.get('save.previous'), v1Save);
  assert.equal(slot.read().fromVersion, 3);
  legacySlot.set('save', '{');
  assert.deepEqual(slot.read(), { snapshot: legacy.snapshot, recovered: true, fromVersion: 1 });

  const mutated = edit => {
    const entry = JSON.parse(v1Save);
    edit(entry);
    return JSON.stringify(entry);
  };
  assert.throws(() => v3.codec.decode(mutated(entry => { entry.schema = entry.schema.replace('"Int"', '"Float"'); })), /incompatible/);
  assert.throws(() => v3.codec.decode(mutated(entry => { entry.tickRate = 20; })), /incompatible/);
  assert.throws(() => v3.codec.decode(mutated(entry => { entry.state.elapsed = '1/0'; })), /does not match Time/);
  assert.throws(() => v3.codec.decode(mutated(entry => { entry.state.steps = 11; })),
    { code: 'RG423', message: /2 → 3 failed.*bonus has expired/ });
  assert.throws(() => v3.codec.decode(mutated(entry => { entry.version = 4; })), /incompatible/);
});

test('reports invalid save migration declarations at their source', t => {
  const { game } = setup(t);
  const failure = (text, code, message) => assert.throws(() => game(text),
    error => error.code === code && error.location.file === 'main.rg' && message.test(error.message));
  failure(migrationSource.replace('saveVersion = 3', ''), 'RG206', /requires saveVersion/);
  failure(migrationSource.replace('saveMigration(2, 3, second)', 'saveMigration(1, 3, second)'), 'RG202', /Duplicate migration/);
  failure(migrationSource.replace('saveMigration(2, 3, second)', 'saveMigration(2, 4, second)'), 'RG423', /does not reach version 3/);
  failure(migrationSource.replace('saveMigration(1, 2, first)', 'saveMigration(1, 2, second)'), 'RG203', /must return Intermediate/);
  failure(migrationSource.replace('saveMigration(1, 2, first)', 'saveMigration(1, 2, advance)'), 'RG203', /needs a function from a record/);
  failure(migrationSource.replace('record LegacyItem(name: String, contents: List<LegacyItem>)',
    'record LegacyItem(name: Mesh, contents: List<LegacyItem>)'), 'RG423', /cannot store state type Mesh/);
  failure(migrationSource.replace('fn first(old: LegacyProgress)', 'input media: Media = mediaFile("a.rgmedia")\nfn first(old: LegacyProgress)')
    .replace('return Intermediate(old.steps', 'let file = media\n  return Intermediate(old.steps'), 'RG208', /Only a video may read/);
});

test('previews and writes a new portable Docking Bay save without changing published saves', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-published-saves-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  for (const version of [1, 2]) {
    copyFileSync(new URL(`./fixtures/docking-bay-v${version}.rgsave`, import.meta.url), join(root, `v${version}.rgsave`));
  }
  const run = (input, ...options) => spawnSync(process.execPath, [
    fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url)),
    'migrate-save', 'DockingBay', input, '--project', root, '--json', ...options,
  ], { encoding: 'utf8' });
  const original = readFileSync(join(root, 'v1.rgsave'));
  const preview = run('v1.rgsave');
  assert.equal(preview.status, 0, preview.stderr);
  const { fromVersion, toVersion, tick, schemaChanged, stateChanges, output } = JSON.parse(preview.stdout);
  assert.deepEqual([fromVersion, toVersion, tick, schemaChanged, stateChanges, output], [1, 2, 3, true, [], undefined]);
  assert.equal(existsSync(join(root, 'upgraded.rgsave')), false);
  const written = run('v1.rgsave', '--out', 'upgraded.rgsave');
  assert.equal(written.status, 0, written.stderr);
  assert.equal(JSON.parse(written.stdout).output, 'upgraded.rgsave');
  assert.deepEqual(readFileSync(join(root, 'v1.rgsave')), original);
  const current = run('v2.rgsave');
  assert.equal(current.status, 0, current.stderr);
  assert.deepEqual([JSON.parse(current.stdout).fromVersion, JSON.parse(current.stdout).schemaChanged], [2, false]);
  const plan = loadProject(root).game('DockingBay');
  const codec = createGameSaveCodec(JSON.parse(plan.language), plan.value, core);
  const world = core.makeAuthoredGame(plan.value, plan.evaluator, codec.decode(readFileSync(join(root, 'upgraded.rgsave'), 'utf8')));
  assert.deepEqual(world.snapshot().state, { x: -2, z: 1, armed: true, won: false });
  assert.deepEqual(world.snapshot().events, []);
  for (let i = 0; i < 5; i++) world.step({ right: true });
  for (let i = 0; i < 3; i++) world.step({ up: true });
  assert.equal(world.snapshot().state.won, true);
  assert.equal(world.snapshot().events[0].tick, 11);
  const overwrite = run('v1.rgsave', '--out', 'v1.rgsave');
  assert.equal(overwrite.status, 1);
  assert.match(overwrite.stderr, /already exists/);
  assert.deepEqual(readFileSync(join(root, 'v1.rgsave')), original);
});

test('saves state built from records and enums with type parameters, and tells their uses apart', t => {
  const { game } = setup(t);
  const generic = source
    .replace('enum Mode', 'record Pair<A, B>(first: A, second: B)\nenum Slot<T> { Empty, Full(item: T) }\nenum Mode')
    .replace('inventory: Option<Result<List<Item>, String>>)', 'inventory: Option<Result<List<Item>, String>>, best: Pair<Int, Slot<Time>>, names: Slot<Pair<String, Int>>)')
    .replace('state.mode, state.inventory)', 'state.mode, state.inventory, Pair(state.best.first + 1, Slot.Full(state.elapsed)), state.names)')
    .replace('Option.Some(Result.Ok([])))', 'Option.Some(Result.Ok([])), Pair(0, Slot.Empty()), Slot.Full(Pair("ace", 3)))');
  const { value, evaluator, codec } = game(generic);
  const world = core.makeAuthoredGame(value, evaluator);
  world.step({});
  const before = world.step({});
  assert.equal(before.state.best.first, 2);
  assert.equal(core.show(before.state.best.second.values[0]), '13/500');
  const text = codec.encode(before);
  assert.deepEqual(codec.decode(text), { tick: before.tick, state: before.state });
  const restored = core.makeAuthoredGame(value, evaluator, codec.decode(text));
  assert.deepEqual(restored.step({}), world.step({}));
  // Changing one use's type argument is a different save, even though the record's declaration is the same.
  const other = generic.replace('best: Pair<Int, Slot<Time>>', 'best: Pair<Float, Slot<Time>>');
  assert.throws(() => game(other).codec.decode(text), /incompatible/);
});
