import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { startAuthoredPlayer } from '../src/authored-player.mjs';
import { commandInput } from '../src/game-recording.mjs';
import { createGameSaveCodec } from '../src/game-saves.mjs';
import { startPlayer } from '../src/player.mjs';
import { core, loadProject } from '../src/project.mjs';
import { webPackage } from '../src/web.mjs';

// Exercise the complete generated script. Intercept only the handoff to
// the DOM so the test can drive the embedded evaluator with recorded inputs.
async function packaged(plan, entry) {
  const html = webPackage(plan);
  assert.equal(html.split('</script>').length, 2);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const context = { atob, btoa };
  await runInNewContext(script.replace(String(entry), '(...args) => globalThis.args = args'), context);
  return context.args;
}

for (const [template, name] of [['game', 'Switchyard'], ['stage', 'DockingBay'], ['rover-rally', 'TimeTrial3D']]) {
  test(name + ' keeps the same events and state with only the bound game program', async () => {
    const folder = new URL('../templates/' + template + '/', import.meta.url);
    const plan = loadProject(fileURLToPath(folder)).game(name);
    const { language, fingerprint } = plan;
    const rally = template === 'rover-rally';
    const wire = await packaged(plan, rally ? startPlayer : startAuthoredPlayer);
    const program = wire[rally ? 1 : 2];
    const runtime = wire[rally ? 2 : 4];
    const game = plan.value;
    const bank = new Map(rally ? [] : wire[3]);
    const evaluator = runtime.createEvaluator(program, { readSound: id => bank.get(id) });
    const loaded = rally ? wire[0] : { ...evaluator.evaluate(wire[0]), id: wire[0] };
    assert.equal(rally ? loaded.version : wire[1], fingerprint);
    assert.equal(plan.language, language);
    assert.ok(JSON.stringify(program).length < language.length);
    assert.doesNotMatch(JSON.stringify(program), /"(?:args|callee)":/);
    const actual = rally ? runtime.makeRace(loaded, evaluator) : runtime.makeAuthoredGame(loaded, evaluator);
    const expected = rally ? core.makeRace(game, plan.evaluator) : core.makeAuthoredGame(game, plan.evaluator);
    const path = new URL(rally ? 'drive.json' : 'solve.json', folder);
    for (const command of JSON.parse(readFileSync(path)).commands) {
      const input = commandInput(command, rally);
      for (let tick = 0; tick < command.ticks; tick++) {
        assert.deepEqual(structuredClone(actual.step(input)), expected.step(input));
      }
    }
    if (rally) assert.deepEqual(structuredClone(actual.take().events), expected.take().events);
    else {
      const saved = createGameSaveCodec(JSON.parse(language), game, core).encode(expected.snapshot());
      assert.equal(createGameSaveCodec(program, loaded, runtime, evaluator).encode(actual.snapshot()), saved);
    }
  });
}

test('a dormant branch keeps lambda arguments, defaults and literal script text', async () => {
  const folder = new URL('../templates/game/', import.meta.url);
  const message = "Ava's </script><script>bad()</script> \\u003c $& \"café\"";
  const text = readFileSync(new URL('main.rg', folder), 'utf8')
    .replace('"Yard clear"', () => JSON.stringify(message))
    .replace('if state.done { items', 'if [state.done].filter(n => n).length() > 0 { items');
  const plan = loadProject(fileURLToPath(folder), new Map(), { overlay: new Map([['main.rg', text]]) }).game('Switchyard');
  const [id, , program, , runtime] = await packaged(plan, startAuthoredPlayer);
  const evaluator = runtime.createEvaluator(program);
  const game = evaluator.evaluate(id);
  const hud = evaluator.layout(game.hud, { ...game.initial, done: true });
  assert.equal(hud.at(-1).text, message);
});

test('a large constant grove fits the first draw in both the program and its standalone HTML', async () => {
  const root = fileURLToPath(new URL('../templates/stage/', import.meta.url));
  const source = `
const pine = box(0.3m, 0.5m, 0.1m)
const trees = range(4095).map(i =>
    object3d("tree" + text(i), pine, point3((i % 64) * 0.5m, 0m, (i / 64) * 0.5m),
        yaw = seeded(5, i) * 360deg).withDetail(25m, pine))
const cam = perspective(point3(3m, 1m, 2m), point3(0m, 0m, 0m))
record Flight(n: Int)
system fly(s: Flight, input: WorldInput) -> Flight { return Flight(s.n + 1) }
fn draw(s: Flight) -> Scene3D {
    let ship = object3d("ship", pine, point3(1m, 1m, s.n * 0.1m))
    return scene3d([ship], cam).withInstances(trees)
}
game Grove { initial = Flight(0) step = fly draw = draw tickRate = 30 }
export Grove to "trees.html"`;
  const game = text => loadProject(root, new Map(), { overlay: new Map([['main.rg', text]]) }).game('Grove');
  const plan = game(source);
  const [id, , program, , runtime] = await packaged(plan, startAuthoredPlayer);
  const evaluator = runtime.createEvaluator(program);
  const actual = runtime.makeAuthoredGame(evaluator.evaluate(id), evaluator);
  const expected = core.makeAuthoredGame(plan.value, plan.evaluator);
  for (let tick = 0; tick < 3; tick++) {
    const a = actual.snapshot().scene, b = expected.snapshot().scene;
    assert.equal(a.objects.length, 4096);
    assert.equal(a.objects[0].position[2], tick * 0.1);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    actual.step({});
    expected.step({});
  }
  // An equivalent placement list built every tick still spends the draw budget.
  const dynamic = source.replace('const trees = ', 'fn make() -> List<Node3D> { return ')
    .replace('const cam', '}\nconst cam').replace('withInstances(trees)', 'withInstances(make())');
  assert.throws(() => game(dynamic), { code: 'RG303' });
});
