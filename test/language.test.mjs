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
