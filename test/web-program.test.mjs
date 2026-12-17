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
