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
  assert.throws(() => evaluate('enum Mode { Ready(n: Int), Waiting }\nconst Output = Mode.Waiting'),
    { code: 'RG203', message: 'A variant of Mode is written with parentheses, such as Mode.Waiting().' });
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

test('for iterates filtered take events in recorded order with exact times and typed payloads', () => {
  const source = `
event NoteOn(note: Int, hold: Time)
record Echo(count: Int, phrase: Int, times: List<Time>)
fn echoes(take: Take) -> Echo {
    let keys = take.events<NoteOn>().where(e => e.note > 1)
    var phrase = 0
    var times: List<Time> = []
    for key in keys {
        phrase = phrase * 10 + key.note
        times = times.append(key.time + key.hold)
    }
    for miss in keys.where(e => e.note == 1) { phrase = 0 }
    return Echo(keys.length(), phrase, times)
}
`;
  const { declarations } = program({ 'main.rg': source });
  const id = 'main.rg#NoteOn';
  const schemas = [{ id, fields: [{ name: 'note', type: 'Int' }, { name: 'hold', type: 'Time' }] }];
  const events = [1, 5, 2, 1, 3].map((note, i) => ({ id, tick: i < 3 ? 2 : 7, fields: { note, hold: '1/6' } }));
  const plans = JSON.parse(JSON.stringify([...declarations]));
  const evaluate = events => core.createEvaluator(plans).layout('main.rg#echoes', { tickRate: 24, schemas, events });
  const result = evaluate(events);
  assert.equal(result.count, 3);
  assert.equal(result.phrase, 523);
  assert.deepEqual(result.times.map(core.show), ['1/4', '1/4', '11/24']);
  assert.equal(evaluate([]).count, 0);
  assert.throws(() => program({ 'main.rg': source.replace('key.hold', 'key.missing') }), /missing/);
  assert.throws(() => program({ 'main.rg': source.replace('in keys {', 'in 3 {') }), { code: 'RG203' });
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

test('evaluates in the order the specification publishes', () => {
  const fns = `
    fn pair(a: Int, b: Int) -> Int { return a + b }
    fn later(a: Int, b: Int = a * 2) -> Int { return b }
  `;
  const run = (body, name) => evaluate(`${fns}\n${body}`, name);
  // Arguments run in written order, so the first written fault is the one reported.
  assert.throws(() => run('const Output = pair(b = range(5000).length(), a = 5 % 0)'), { code: 'RG302' });
  assert.throws(() => run('const Output = pair(b = 5 % 0, a = range(5000).length())'), { code: 'RG301' });
  // Operands run left to right; && and || skip the right operand.
  assert.throws(() => run('const Output = range(5000).length() + 5 % 0'), { code: 'RG302' });
  assert.equal(run('const Output = false && 1 / 0 > 1.0'), false);
  assert.equal(run('const Output = true || 1 / 0 > 1.0'), true);
  // A default sees the parameters before it and runs only when its argument is absent.
  assert.equal(run('const Output = later(4)'), 8);
  assert.equal(run('const Output = later(4, 1)'), 1);
  // A constant is evaluated on first use, once; an unused one never runs.
  assert.equal(run('const Unused = 5 % 0\nconst Output = 1'), 1);
  // Numbers.
  assert.equal(run('const Output = 7 / 2'), 3.5);
  assert.equal(run('const Output = 7 % 2'), 1);
  assert.equal(run('const Output = 0 - 7 % 3'), -1);
  assert.throws(() => run('const Output = 1 / 0'), { code: 'RG301' });
  assert.throws(() => run('const Output = 9007199254740991 + 1'), { code: 'RG301' });
  assert.equal(run('const Output = 100ms + 0.4s == 0.5s'), true);
  // Totality: no recursion, and every loop spends the evaluation budget.
  assert.throws(() => run('fn loop(n: Int) -> Int { return loop(n) }\nconst Output = loop(1)'), { code: 'RG303', message: /nested more than 64 deep in loop/ });
  assert.throws(() => run('fn spin() -> Int { var n = 0\n while true { n = n + 1 }\n return n }\nconst Output = spin()'), { code: 'RG303' });
  // Scope: a local cannot repeat a visible local, and a branch's locals end with the branch.
  assert.throws(() => run('fn f(a: Int) -> Int { let a = 2\n return a }\nconst Output = f(1)'), { code: 'RG202' });
  assert.throws(() => run('fn f(a: Int) -> Int { if a > 0 { let b = 2 }\n return b }\nconst Output = f(1)'), { code: 'RG205' });
  assert.throws(() => run('fn f(a: Int) -> Int { return 1\n let b = 2 }\nconst Output = f(1)'), { code: 'RG203' });
  assert.throws(() => run('fn f(a: Int) -> Int { if a > 0 { return 1 } }\nconst Output = f(1)'), { code: 'RG203' });
});

test('provides checked math, rounding, trigonometry and easing', () => {
  const run = body => evaluate(`const Output = ${body}`);
  assert.equal(run('abs(0 - 3)'), 3);
  assert.equal(run('min(2, 5) + max(2, 5)'), 7);
  assert.equal(run('clamp(12, 0, 10)'), 10);
  assert.equal(run('clamp(0 - 1, 0, 10)'), 0);
  assert.throws(() => run('clamp(1, 10, 0)'), { code: 'RG302' });
  assert.equal(run('sqrt(2.25)'), 1.5);
  assert.throws(() => run('sqrt(0 - 1)'), { code: 'RG302' });
  assert.deepEqual([run('round(2.5)'), run('round(0 - 2.5)'), run('round(2.4)'), run('round(0 - 0.2)')], [3, -3, 2, 0]);
  assert.deepEqual([run('roundDown(0 - 2.5)'), run('roundUp(0 - 2.5)'), run('roundUp(2.1)')], [-3, -2, 3]);
  assert.throws(() => run('round(1 / 0.0000000000000000000000000001 * 100000000000)'), { code: 'RG301' });
  assert.equal(run('sin(90deg)'), 1);
  assert.equal(run('cos(0deg)'), 1);
  assert.ok(Math.abs(run('sin(30deg)') - 0.5) < 1e-12);
  assert.equal(run('lerp(10, 20, 0.25)'), 12.5);
  assert.deepEqual([run('smoothstep(0)'), run('smoothstep(0.5)'), run('smoothstep(3)')], [0, 0.5, 1]);
  assert.deepEqual([run('easeIn(0.5)'), run('easeOut(0.5)'), run('easeIn(0 - 1)'), run('easeOut(2)')], [0.125, 0.875, 0, 1]);
  // Units are checked: a bare number is not an angle, and a length is not a scalar.
  assert.throws(() => run('sin(90)'), { code: 'RG204' });
  assert.throws(() => run('abs(2m)'), { code: 'RG204' });
  // round() yields Int, so it indexes a list without a conversion.
  assert.equal(evaluate('const Items = [5, 6, 7]\nfn pick() -> Int { match Items.at(round(1.6)) { None { return 0 } Some(item) { return item } } }\nconst Output = pick()'), 7);
});

test('a project declaration wins over a built-in of the same name', () => {
  const run = evaluate;
  assert.equal(run('fn cone(a: Int) -> Int { return a + 1 }\nconst far = cone(2)\nconst Output = far'), 3);
  assert.equal(run('const sphere = 4\nconst Output = sphere + 1'), 5);
});

test('maps and filters a list with a function of one element', () => {
  assert.deepEqual(evaluate(`
    record Peak(height: Length, wide: Bool)
    fn peaks(scale: Float) -> List<Peak> {
        let floor = 2
        return range(6).filter(index => index % 2 == 0 && index >= floor)
            .map(index => Peak(height = 1m * index * scale, wide = index > 2))
    }
    fn heights(scale: Float) -> List<Length> { return peaks(scale).filter(peak => peak.wide).map(peak => peak.height) }
    fn grid() -> List<List<Int>> { return range(2).map(row => range(3).map(column => row * 3 + column)) }
    fn total() -> Int {
        var sum = 0
        for row in grid() { for cell in row.filter(cell => cell != 4) { sum = sum + cell } }
        return sum
    }
    const Output = heights(0.5).length() * 100 + total()
  `), 111);
  const fails = (body, code, message) => assert.throws(() => evaluate(`fn f() -> List<Int> { ${body} } const Output = f()`), error => {
    assert.equal(error.code, code);
    assert.match(error.message, message);
    return true;
  });
  fails('return [1, 2].filter(item => item + 1)', 'RG204', /Bool/);
  fails('return [1, 2].map(item => item > 1)', 'RG204', /List<Bool>|Bool/);
  fails('return [1, 2].map(2)', 'RG206', /map takes one function of an element/);
  fails('return [1, 2].filter()', 'RG206', /filter takes one function of an element/);
  fails('let item = 3 return [1, 2].map(item => item)', 'RG202', /Repeated local item/);
  fails('return [1, 2].map(item => missing)', 'RG205', /missing/);
  assert.throws(() => evaluate('fn f() -> Int { var n = 0 while true { n = n + range(4096).map(i => i).length() } return n } const Output = f()'), { code: 'RG303' });
});

test('records and enums take type parameters, inferred where they are built and checked where they are named', () => {
  const library = `
    record Pair<A, B>(first: A, second: B)
    record Stack<T>(items: List<T>, spare: Option<T>)
    enum Slot<T> { Empty, Full(item: T) }
    enum Either<L, R> { Left(value: L), Right(value: R) }
    fn swap<A, B>(pair: Pair<A, B>) -> Pair<B, A> {
        return Pair(pair.second, pair.first)
    }
    fn orElse<T>(slot: Slot<T>, fallback: T) -> T {
        match slot {
            Empty { return fallback }
            Full(item) { return item }
        }
    }
    fn lengths(pairs: List<Pair<String, Length>>) -> List<Length> {
        return pairs.map(pair => pair.second)
    }
  `;
  const run = (body, name) => evaluate(`${library}\n${body}`, name);
  assert.deepEqual(run('const Output = swap(Pair("wide", 2m))'), { first: run('const Output = 2m'), second: 'wide' });
  assert.equal(run('const Output: String = swap(Pair(2m, "wide")).first'), 'wide');
  assert.equal(run('const Output = lengths([Pair("a", 1m), Pair("b", 3m)]).length()'), 2);
  assert.equal(run('const Output = orElse(Slot.Full(4), 9)'), 4);
  assert.equal(run('const Nothing: Slot<Int> = Slot.Empty()\nconst Output = orElse(Nothing, 9)'), 9);
  assert.equal(run('const Output = orElse(Slot.Full(1), 2.5)'), 1);
  assert.equal(run('const Side: Either<Int, String> = Either.Right("late")\nfn read(side: Either<Int, String>) -> String {\n match side {\n Left(_) { return "early" }\n Right(value) { return value }\n }\n}\nconst Output = read(Side)'), 'late');
  assert.deepEqual(run('const Output = Stack([Pair(1, true)], Option.Some(Pair(2, false))).spare').variant, 'Some');
  assert.equal(run('const Nested: Pair<Pair<Int, Int>, List<Slot<String>>> = Pair(Pair(1, 2), [Slot.Full("x")])\nconst Output = Nested.first.second'), 2);
  // A type closed right against an equals sign.
  assert.equal(run('const Tight: List<Slot<Int>>=[]\nconst Output = Tight.length()'), 0);
  // Where a value is going fills in what its arguments leave open, and widens a whole number to a Float.
  assert.deepEqual(run('const Output: Pair<Int, Slot<Length>> = Pair(1, Slot.Empty())').second.variant, 'Empty');
  assert.equal(run('const Output: Pair<Float, List<String>> = Pair(1, [])').first, 1);
  assert.equal(run('fn none<T>() -> Slot<T> { return Slot.Empty() }\nconst Kept: Slot<Int> = none()\nconst Output = orElse(Kept, 6)'), 6);
  // A function that names no type argument is generic over the record, not tied to one use of it.
  assert.equal(run('fn firstOf<A, B>(pair: Pair<A, B>) -> A { return pair.first }\nconst Output = firstOf(Pair(7, "x")) + firstOf(Pair(1, 2m))'), 8);

  const fails = (body, code, message) => assert.throws(() => run(body), error => {
    assert.equal(error.code, code, error.message);
    assert.match(error.message, message);
    return true;
  });
  fails('const Output: Pair<Int, Int> = Pair(1, "two")', 'RG204', /Expected Pair<Int,\s?Int>, found Pair<Int,\s?String>/);
  fails('const Output: Pair<Int> = Pair(1, 2)', 'RG203', /Pair needs 2 type argument\(s\), as in Pair<A, B>/);
  fails('const Output: Pair = Pair(1, 2)', 'RG203', /Pair needs 2 type argument/);
  fails('record Lap(seconds: Int)\nconst Output: Lap<Int> = Lap(1)', 'RG203', /Lap takes no type arguments/);
  fails('const Output = Slot.Empty()', 'RG203', /Cannot infer type T/);
  fails('const Output: Slot<Int> = Slot.Full("x")', 'RG204', /Expected Int, found String/);
  fails('const Output: Slot<Int> = Slot.Gone()', 'RG205', /Slot has no variant Gone/);
  fails('const Output: Length = Pair(1, "x").second', 'RG204', /Expected Length, found String/);
  fails('const Output = orElse(Slot.Full("x"), 2)', 'RG204', /Expected String, found Int/);
  fails('record Twice<T, T>(item: T)\nconst Output = 1', 'RG203', /Type parameter T/);
  fails('record Named<Pair>(item: Pair)\nconst Output = 1', 'RG203', /Type parameter Pair/);
  fails('record Loose<T>(item: U)\nconst Output = 1', 'RG203', /Unknown type U/);
  fails('fn sum<T>(pair: Pair<T, T>) -> T { return pair.first + pair.second }\nconst Output = sum(Pair(1, 2))', 'RG207', /cannot combine T and T/);
});

test('functions call themselves and each other, within the evaluation budget and a depth of 64', () => {
  const library = `
    enum Tree { Leaf(weight: Int), Branch(left: Tree, right: Tree) }
    enum Chain<T> { End, Link(item: T, rest: Chain<T>) }
    fn total(tree: Tree) -> Int {
        match tree {
            Leaf(weight) { return weight }
            Branch(left, right) { return total(left) + total(right) }
        }
    }
    fn depthOf(tree: Tree) -> Int {
        match tree {
            Leaf(weight) { return 1 }
            Branch(left, right) {
                let deep = depthOf(left)
                let other = depthOf(right)
                if other > deep { return 1 + other }
                return 1 + deep
            }
        }
    }
    fn grow(levels: Int) -> Tree {
        if levels == 0 { return Tree.Leaf(1) }
        return Tree.Branch(grow(levels - 1), grow(levels - 1))
    }
    fn count<T>(chain: Chain<T>) -> Int {
        match chain {
            End { return 0 }
            Link(item, rest) { return 1 + count(rest) }
        }
    }
    fn factorial(n: Int) -> Int { if n <= 1 { return 1 } return n * factorial(n - 1) }
    fn fib(n: Int) -> Int { if n < 2 { return n } return fib(n - 1) + fib(n - 2) }
    fn even(n: Int) -> Bool { if n == 0 { return true } return odd(n - 1) }
    fn odd(n: Int) -> Bool { if n == 0 { return false } return even(n - 1) }
    fn down(n: Int) -> Int { if n == 0 { return 0 } return 1 + down(n - 1) }
    fn subdivide(from: Length, to: Length, levels: Int) -> List<Length> {
        if levels == 0 { return [from] }
        let middle = (from + to) / 2
        return subdivide(from, middle, levels - 1).concat(subdivide(middle, to, levels - 1))
    }
  `;
  const run = (body, name) => evaluate(`${library}\n${body}`, name);
  assert.equal(run('const Output = total(Tree.Branch(Tree.Leaf(2), Tree.Branch(Tree.Leaf(3), Tree.Leaf(4))))'), 9);
  assert.equal(run('const Output = total(grow(6))'), 64);
  assert.equal(run('const Output = depthOf(grow(6))'), 7);
  assert.equal(run('const Empty: Chain<String> = Chain.End()\nconst Output = count(Chain.Link("a", Chain.Link("b", Empty)))'), 2);
  assert.equal(run('const Output = factorial(10)'), 3628800);
  assert.equal(run('const Output = fib(15)'), 610);
  assert.equal(run('const Output = even(10)'), true);
  // Two functions calling each other count toward one depth.
  assert.throws(() => run('const Output = even(64)'), { code: 'RG303', message: /64 deep/ });
  assert.equal(run('const Output = odd(10)'), false);
  assert.deepEqual(run('const Output = subdivide(0m, 8m, 3)'), [0, 1, 2, 3, 4, 5, 6, 7]);
  // A call may sit 64 deep and no deeper; the count includes the first call.
  assert.equal(run('const Output = down(63)'), 63);
  assert.throws(() => run('const Output = down(64)'), { code: 'RG303', message: /nested more than 64 deep in down/ });
  // The depth is counted afresh after a refusal and between evaluations of one evaluator.
  const { declarations } = program({ 'main.rg': `${library}\nconst Deep = down(64)\nconst Fine = down(50) + down(50)` });
  const evaluator = core.createEvaluator(JSON.parse(JSON.stringify([...declarations])));
  assert.throws(() => evaluator.evaluate('main.rg#Deep'), { code: 'RG303' });
  assert.equal(evaluator.evaluate('main.rg#Fine'), 100);
  // A wide recursion ends on the budget, not the depth.
  assert.throws(() => run('const Output = fib(40)'), { code: 'RG303', message: 'Evaluation budget exhausted.' });
  // Only functions may form a circle.
  assert.throws(() => run('const A: Int = pick()\nfn pick() -> Int { return A }\nconst Output = A'), { code: 'RG201' });
  // A recipe is a function that returns a mesh, so it may call itself too, to the same depth.
  const twig = 'asset Twig(levels: Int) -> Mesh {\n if levels == 0 { return box(1m, 1m, 1m) }\n return merge([box(1m, 1m, 1m), Twig(levels - 1).at(0m, 1m, 0m)])\n}';
  assert.equal(run(`${twig}\nconst Output = Twig(3)`).length, 4);
  assert.throws(() => run(`${twig}\nconst Output = Twig(64)`), { code: 'RG303', message: /nested more than 64 deep in Twig/ });
  // A recursive call is still checked against the written types.
  assert.throws(() => run('fn bad(n: Int) -> Int { return bad("one") }\nconst Output = bad(1)'), { code: 'RG204' });
});

test('== and != compare records, enums, lists, options and results all the way down', () => {
  const library = `
    record Stop(name: String, at: Time, reach: Length)
    record Pair<A, B>(first: A, second: B)
    enum Slot<T> { Empty, Full(item: T) }
    enum Tree { Leaf(weight: Int), Branch(left: Tree, right: Tree) }
    record Held(mesh: Mesh)
    fn stop(name: String) -> Stop { return Stop(name, 1500ms, 2m) }
    fn alike<T>(a: T, b: T) -> Bool { return true }
    fn half(n: Int) -> Result<Int, String> { if n % 2 == 0 { return Result.Ok(n) } return Result.Err("odd") }
  `;
  const run = body => evaluate(`${library}\n${body}`);
  for (const [source, expected] of [
    ['stop("a") == stop("a")', true],
    ['stop("a") != stop("a")', false],
    ['stop("a") == stop("b")', false],
    // A time is compared as the exact value it is, however it was written.
    ['Stop("a", 1.5s, 2.0m) == stop("a")', true],
    ['Stop("a", 1501ms, 2m) != stop("a")', true],
    ['Pair(1, "one") == Pair(1, "one")', true],
    ['Pair(1, [stop("a")]) == Pair(1, [stop("b")])', false],
    ['[1, 2, 3] == [1, 2, 3]', true],
    ['[1, 2, 3] == [1, 2]', false],
    ['[1, 2, 3] != [1, 3, 2]', true],
    ['[[1m], [2m, 3m]] == [[1m], [2m, 3m]]', true],
    ['[1, 2].at(1) == Option.Some(2)', true],
    ['[1, 2].at(5) == Option.None()', true],
    ['[1, 2].at(0) != Option.None()', true],
    ['half(4) == Result.Ok(4)', true],
    ['half(3) == Result.Err("odd")', true],
    ['half(3) == Result.Ok(1)', false],
    ['Slot.Full(stop("a")) == Slot.Full(stop("a"))', true],
    ['Slot.Full(3) == Slot.Empty()', false],
    ['Tree.Branch(Tree.Leaf(1), Tree.Branch(Tree.Leaf(2), Tree.Leaf(3))) == Tree.Branch(Tree.Leaf(1), Tree.Branch(Tree.Leaf(2), Tree.Leaf(3)))', true],
    ['Tree.Branch(Tree.Leaf(1), Tree.Leaf(2)) == Tree.Branch(Tree.Leaf(1), Tree.Leaf(4))', false],
    ['Tree.Leaf(1) != Tree.Branch(Tree.Leaf(1), Tree.Leaf(1))', true],
  ]) assert.equal(run(`const Output = ${source}`), expected, source);
  // A field declared Float holds the same number whether it was written 1 or 1.0.
  assert.equal(run('const One: Pair<Float, Int> = Pair(1, 2)\nconst Other: Pair<Float, Int> = Pair(1.0, 2)\nconst Output = One == Other'), true);
  // Both sides must be one type.
  assert.throws(() => run('const Output = stop("a") == Pair(1, 2)'), { code: 'RG207' });
  assert.throws(() => run('const Output = [1, 2] == [1m, 2m]'), { code: 'RG204' });
  assert.throws(() => run('const Output = Pair(1, 2) == Pair(1, "two")'), { code: 'RG207' });
  // A type holding something that has no equality cannot be compared, and a type parameter is still opaque.
  assert.throws(() => run('const Output = Held(box(1m, 1m, 1m)) == Held(box(1m, 1m, 1m))'), { code: 'RG207' });
  assert.throws(() => run('const Output = [box(1m, 1m, 1m)] == [box(1m, 1m, 1m)]'), { code: 'RG207' });
  assert.throws(() => run('fn eq<T>(a: T, b: T) -> Bool { return a == b }\nconst Output = eq(1, 1)'), { code: 'RG207' });
  assert.throws(() => run('fn eq<T>(a: List<T>, b: List<T>) -> Bool { return a == b }\nconst Output = eq([1], [1])'), { code: 'RG207' });
  // Comparing long lists is paid for item by item, so it cannot outrun the evaluation budget.
  const long = 'fn many(times: Int) -> Int {\n var count = 0\n let a = range(4000)\n let b = range(4000)\n for i in range(times) { if a == b { count = count + 1 } }\n return count\n}';
  assert.equal(run(`${long}\nconst Output = many(20)`), 20);
  assert.throws(() => run(`${long}\nconst Output = many(200)`), { code: 'RG303', message: 'Evaluation budget exhausted.' });
  // A function may ask for a type parameter that can be compared, and is then held to it where it is called.
  const generic = `
    fn contains<T: Equal>(items: List<T>, wanted: T) -> Bool {
        for item in items { if item == wanted { return true } }
        return false
    }
    fn both<T: Equal>(a: List<T>, b: List<T>) -> Bool { return a == b && a.at(0) != Option.None() }
    fn twice<T: Equal>(items: List<T>, wanted: T) -> Bool { return contains(items, wanted) && contains([items], items) }`;
  assert.equal(run(`${generic}\nconst Output = contains([stop("a"), stop("b")], stop("b"))`), true);
  assert.equal(run(`${generic}\nconst Output = contains([1m, 2m], 3m)`), false);
  assert.equal(run(`${generic}\nconst Output = twice(["a", "b"], "b")`), true);
  assert.equal(run(`${generic}\nconst Output = both([1, 2], [1, 2])`), true);
  assert.throws(() => run(`${generic}\nconst Output = contains([box(1m, 1m, 1m)], box(1m, 1m, 1m))`),
    { code: 'RG207', message: 'T must be a type that == can compare, and Mesh is not.' });
  assert.throws(() => run(`${generic}\nfn loose<U>(items: List<U>, wanted: U) -> Bool { return contains(items, wanted) }\nconst Output = loose([1], 1)`),
    { code: 'RG207', message: 'T must be a type that == can compare, and U is not.' });
  assert.throws(() => run('fn odd<T: Ordered>(a: T) -> T { return a }\nconst Output = odd(1)'), { code: 'RG203', message: /limited to Equal/ });
  assert.throws(() => run('record Box<T: Equal>(item: T)\nconst Output = 1'), { code: 'RG101' });
  // Order is still for numbers and quantities only.
  assert.throws(() => run('const Output = [1] < [2]'), { code: 'RG207' });
});

test('spatial math keeps units and aims the local -Z axis through every quadrant', () => {
  const run = body => evaluate(`const a = point3(1m, 2m, 3m)
const b = point3(4m, 6m, 3m)
const Output = ${body}`);
  assert.equal(run('a.distanceTo(b)'), 5);
  assert.deepEqual(run('b.subtract(a).scale(2).add(a)'), { x: 7, y: 10, z: 3 });
  assert.deepEqual(run('a.mix(b, 0.5)'), { x: 2.5, y: 4, z: 3 });
  assert.equal(run('a.yawTo(b)'), -90);
  assert.equal(run('a.pitchTo(a)'), 0);
  assert.equal(run('a.yawTo(a)'), 0);
  assert.equal(run('angleDelta(350deg, 10deg)'), 20);
  assert.equal(run('angleDelta(25deg, 305deg)'), -80);
  assert.equal(run('angleDelta(0deg, 180deg)'), -180);
  assert.equal(run('atan2(0, 0)'), 0);
  assert.equal(run('atan2(-1, -1)'), -135);
  assert.ok(Math.abs(run('asin(0.5) + acos(0.5)') - 90) < 1e-10);
  for (const x of [-1, 1, 4]) for (const y of [-3, 2, 7]) for (const z of [-2, 3, 6]) {
    const p = `point3(${x}m, ${y}m, ${z}m)`;
    const error = run(`a.add(point3(0m, 0m, -a.distanceTo(${p})).rotated(a.yawTo(${p}), a.pitchTo(${p}), 33deg)).distanceTo(${p})`);
    assert.ok(error < 1e-12, String(error));
  }
  assert.throws(() => run('acos(1.01)'), { code: 'RG302' });
  assert.throws(() => run('asin(-1.01)'), { code: 'RG302' });
  assert.throws(() => run('a.scale(10000)'), { code: 'RG308' });
  for (const call of ['a.add(1)', 'a.rotated(0)', 'angleDelta(1m, 2m)', 'atan2(1m, 0)']) {
    assert.throws(() => run(call), { code: 'RG204' });
  }
});

test('a loop builds the full 4096 items while keeping every previously read list immutable', () => {
  const build = `
    fn build(n: Int) -> List<Int> {
        var entries: List<Int> = []
        for i in range(n) { entries = entries.append(i) }
        return entries
    }
  `;
  assert.deepEqual(evaluate(build + 'const Output = build(4096)'), Array.from({ length: 4096 }, (_, i) => i));
  assert.throws(() => evaluate(build + 'const Output = build(4096).append(0)'), { code: 'RG302' });
  assert.throws(() => evaluate(build.replace('return entries', 'entries = entries.append(42) return entries') +
    'const Output = build(4096)'), { code: 'RG302', message: /4096 list/ });
  assert.deepEqual(evaluate(`
    record Snapshot(items: List<Int>)
    const shared = [1]
    fn collect(first: List<Int>) -> List<List<Int>> {
        var current = first
        current = current.append(2)
        current = current.append(3)
        let saved = Snapshot(current)
        current = current.append(4)
        var other = current
        other = other.append(9)
        current = current.append(5)
        for item in current {
            if item > 2 { current = current.append(item * 10) }
        }
        let captured = [0, 1].map(i => current)
        current = current.append(6)
        current = current.append(current.length())
        return [shared, first, saved.items, other, current].concat(captured)
    }
    const Output = collect(shared)
  `), [[1], [1], [1, 2, 3], [1, 2, 3, 4, 9], [1, 2, 3, 4, 5, 30, 40, 50, 6, 9],
    [1, 2, 3, 4, 5, 30, 40, 50], [1, 2, 3, 4, 5, 30, 40, 50]]);
});

test('an appended value can capture its own list through a nested function call', () => {
  const source = `
    enum Tree { Tip(value: Int), Branch(items: List<Tree>) }
    fn branch(items: List<Tree>) -> Tree { return Tree.Branch(items) }
    fn grow() -> List<Tree> {
        var trees: List<Tree> = []
        trees = trees.append(Tree.Tip(1))
        trees = trees.append(branch(trees))
        trees = trees.append(Tree.Tip(3))
        return trees
    }
    const Output = grow()
  `;
  const [one, middle, three] = evaluate(source);
  assert.deepEqual(one.values, [1]);
  assert.deepEqual(middle.values, [[one]]);
  assert.deepEqual(three.values, [3]);
});
