import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';

const program = files => compile('main.rg', path => {
  assert.ok(Object.hasOwn(files, path), path);
  return files[path];
});
const evaluate = (source, name = 'Output') => {
  const { declarations } = program(typeof source === 'string' ? { 'main.rg': source } : source);
  const plans = JSON.parse(JSON.stringify([...declarations]));
  return core.createEvaluator(plans).evaluate(`main.rg#${name}`);
};

test('exports nominal records and payload enums across modules with checked defaults and exhaustive matching', () => {
  const sources = {
    'main.rg': `
      use "game.rg"
      const Setup = Pilot("Scout", gold = 5)
      const Output = score(Race.Driving(Setup))
      const ResultForAbsent = score(Race.Waiting())
    `,
    'game.rg': `
      pub record Pilot(name: String, gold: Int = 1, bonus: Int = gold + 1)
      pub enum Race { Waiting, Driving(pilot: Pilot), Finished(score: Int) }
      pub fn score(state: Race) -> Int {
          match state {
              Waiting { return 0 }
              Driving(pilot) { return pilot.gold + pilot.bonus }
              Finished(total) { return total }
          }
      }
    `,
  };
  assert.equal(evaluate(sources), 11);
  assert.equal(evaluate(sources, 'ResultForAbsent'), 0);
  assert.throws(() => program({
    'main.rg': 'record A(value: Int) record B(value: Int) const Output: A = B(1)',
  }), { code: 'RG204', message: 'Expected A, found B.' });
  assert.throws(() => program({
    'main.rg': 'enum Mode { Play, Pause } fn read(mode: Mode) -> Int { match mode { Play { return 1 } } }',
  }), { code: 'RG209', message: 'Match is missing Pause.' });
  assert.throws(() => program({
    'main.rg': 'enum Mode { Play(item: Int) } fn read(mode: Mode) -> Int { match mode { Play { return 1 } } }',
  }), { code: 'RG206' });
});

test('supports nested Option and Result plus bounded generic collections', () => {
  const source = `
    fn adjust(items: List<Int>, index: Int) -> Option<Result<Int, String>> {
        match items.at(index) {
            None { return Option.None() }
            Some(item) { return Option.Some(Result.Ok(item * 2)) }
        }
    }
    fn score(outcome: Option<Result<Int, String>>) -> Int {
        match outcome {
            None { return -1 }
            Some(result) {
                match result {
                    Ok(value) { return value }
                    Err(_) { return -2 }
                }
            }
        }
    }
    fn update(items: List<Int>) -> Int {
        match items.updated(0, 4) {
            Ok(next) { return score(adjust(next, 0)) + next.length() }
            Err(_) { return -3 }
        }
    }
    const Empty: List<Int> = []
    const Items = Empty.append(10).append(20)
    const Inferred = Option.Some(7)
    const Output = update(Items)
    const Missing = score(adjust(Items, -1))
  `;
  assert.equal(evaluate(source), 10);
  assert.equal(evaluate(source, 'Missing'), -1);
  assert.deepEqual(evaluate(source, 'Inferred'), { variant: 'Some', values: [7] });
  assert.throws(() => evaluate('const Output = Option.None()'), { code: 'RG203' });
  assert.throws(() => evaluate('const Output: Result<Int> = Result.Ok(1)'), { code: 'RG203' });
});

test('requires named gameplay sounds and keeps media reads outside ticks', () => {
  assert.throws(() => program({
    'main.rg': 'sound Beep = tone(500, 30ms) fn bad() -> Int { playSound(Beep) return 1 }',
  }), { code: 'RG208', message: /Only gameplay systems/ });
  assert.throws(() => program({
    'main.rg': 'record State(n: Int) system step(s: State, keys: GridInput) -> State { playSound(tone(500, 50ms)) return s }',
  }), { code: 'RG203', message: /named sound declaration/ });
  assert.throws(() => program({
    'main.rg': 'const Broken = soundFile("file.rgmedia")',
  }), { code: 'RG208', message: /prohibited host operation/ });
  assert.throws(() => program({
    'main.rg': 'sound Beep = tone(500, 30ms) record State(n: Int) system step(s: State, keys: GridInput) -> State { playSoundAt(Beep, point3(0m, 0m, 0m)) return s }',
  }), { code: 'RG203', message: /WorldInput/ });
});

test('publishes audio cues only from a tick that commits successfully', () => {
  const source = `
    sound Beep = tone(500, 30ms)
    record State(x: Int)
    system step(s: State, keys: GridInput) -> State {
        playSound(Beep, gain = 0.5)
        if keys.right { return State(6) }
        return State(s.x + 1)
    }
    fn draw(s: State) -> List<Tile> { return [tile(s.x, 0, "#caff69")] }
    game Test { width = 2 height = 2 initial = State(0) step = step draw = draw }
  `;
  const evaluator = core.createEvaluator([...program({ 'main.rg': source }).declarations]);
  const game = core.makeAuthoredGame(evaluator.evaluate('main.rg#Test'), evaluator);
  const initial = game.snapshot();
  assert.throws(() => game.step({ right: true }), { code: 'RG302' });
  assert.deepEqual(game.snapshot(), initial);
  assert.deepEqual(game.step({}).cues, [{ id: 'main.rg#Beep', tick: 1, gain: 0.5, pan: 0 }]);
});

test('mutates only lexical var bindings and budgets enclosing loops', () => {
  const source = `
    enum Mode { Ready, Run }
    fn calculate(mode: Mode) -> Int {
        var total = 0
        var cursor = 1
        while cursor <= 2 {
            for point in [1, 2, 3] {
                if point != 2 { total = total + point }
            }
            cursor = cursor + 1
        }
        match mode {
            Ready { total = 5 }
            Run { total = total + 4 }
        }
        return total
    }
    const Output = calculate(Mode.Run())
  `;
  assert.equal(evaluate(source), 12);
  assert.throws(() => evaluate('fn f() -> Int { let x = 0 x = 1 return x } const Output = f()'), { code: 'RG204' });
  assert.throws(() => evaluate('fn f() -> Int { while true {} return 1 } const Output = f()'), { code: 'RG303' });
});

test('checks a generic function once and infers its type arguments at each call', () => {
  const library = `
    record Lap(seconds: Int)
    fn firstOr<T>(items: List<T>, fallback: T) -> T {
        match items.at(0) {
            None { return fallback }
            Some(item) { return item }
        }
    }
    fn lastOf<T>(items: List<T>) -> Option<T> {
        return items.at(items.length() - 1)
    }
    fn orElse<T, E>(outcome: Result<T, E>, fallback: T) -> T {
        match outcome {
            Ok(value) { return value }
            Err(_) { return fallback }
        }
    }
    fn repeated<T>(item: T, count: Int) -> List<T> {
        var items: List<T> = []
        for index in range(count) { items = items.append(item) }
        return items
    }
    fn pick<T>(items: List<T>, fallback: T) -> T {
        return firstOr(items, firstOr(items, fallback))
    }
  `;
  const run = (body, name) => evaluate(`${library}\n${body}`, name);
  assert.equal(run('const Output = firstOr([3, 4], 9)'), 3);
  assert.equal(run('const Empty: List<String> = []\nconst Output = firstOr(Empty, "none")'), 'none');
  assert.deepEqual(run('const Output = pick([Lap(41), Lap(39)], Lap(0))'), { seconds: 41 });
  assert.deepEqual(run('const Output = lastOf([1m, 2m])').variant, 'Some');
  assert.equal(run('const Bad: Result<Int, String> = Result.Err("late")\nconst Output = orElse(Bad, 5)'), 5);
  assert.equal(run('const Output = repeated("lap", 3).length()'), 3);
  assert.equal(run('const Output = firstOr([1, 2], 2.5)'), 1);
  assert.equal(run('const Output = firstOr(fallback = 4, items = [7])'), 7);

  assert.throws(() => run('const Output = firstOr([1, 2], "three")'), { code: 'RG204', message: /Expected Int, found String/ });
  assert.throws(() => run('const Output: String = firstOr([1], 2)'), { code: 'RG204' });
  assert.throws(() => run('fn nothing<T>() -> Option<T> { return Option.None() }\nconst Output = nothing()'),
    { code: 'RG203', message: /Cannot infer type T/ });
  assert.throws(() => run('fn sum<T>(a: T, b: T) -> T { return a + b }\nconst Output = sum(1, 2)'), { code: 'RG207', message: /cannot combine T and T/ });
  assert.throws(() => run('fn leak<T>(item: T) -> Int { return item }\nconst Output = leak(1)'),
    { code: 'RG204', message: /Expected Int, found T/ });
  assert.throws(() => run('fn twice<T, T>(item: T) -> T { return item }\nconst Output = twice(1)'), { code: 'RG203', message: /Type parameter T/ });
  assert.throws(() => run('fn shadow<Lap>(item: Lap) -> Lap { return item }\nconst Output = shadow(1)'), { code: 'RG203' });
  assert.throws(() => run('fn shadow<Int>(item: Int) -> Int { return item }\nconst Output = shadow(1)'), { code: 'RG203' });
  assert.throws(() => run('asset Part<T>(item: T) -> Mesh { return box(1m, 1m, 1m) }\nconst Output = 1'), { code: /RG1/ });
});
