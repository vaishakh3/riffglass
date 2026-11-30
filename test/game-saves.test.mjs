import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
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
  assert.deepEqual(slot.read(), { snapshot: codec.decode(text), recovered: true });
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
