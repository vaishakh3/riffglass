import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';

test('Sunthread scores the six curtains and a sustained scrape, then replays from a clean start', () => {
  const root = join(import.meta.dirname, '../docs/examples/sunthread');
  const game = openProject(root).game('Sunthread');
  const route = JSON.parse(readFileSync(join(root, 'route.json'), 'utf8')).commands;
  assert.equal(game.tickRate, 24);

  // Step the actual game, keeping only its events and final public snapshot.
  function fly(commands) {
    const run = game.start();
    const events = [];
    let last = run.snapshot();
    for (const { ticks, keys } of commands) {
      for (let i = 0; i < ticks; i++) {
        assert.equal(last.result, undefined, 'Medal shown before the coast ended');
        const frame = run.step(keys);
        for (const { id, fields } of frame.events) {
          const type = id.split('#').at(-1);
          if (type === 'Thread') {
            const { fraction, number } = fields;
            assert.ok(fraction >= 0 && fraction <= 1);
            const crossing = last.state.run + fraction * (frame.state.run - last.state.run);
            assert.ok(Math.abs(crossing - number * 40) < 1e-9);
          }
          events.push({ tick: frame.tick, type, ...fields });
        }
        last = frame;
      }
    }
    const finish = events.at(-1);
    assert.equal(finish.type, 'Return');
    assert.equal(finish.fraction, events.at(-2).fraction);
    assert.equal(last.tick, finish.tick + 36);
    assert.equal(last.result.score, finish.seconds);
    assert.equal(last.state.elapsed, (finish.tick - 1 + finish.fraction) / 24);
    return { events, last };
  }

  const gold = fly(route);
  assert.deepEqual(gold.events.map(e => e.type), [...Array(6).fill('Thread'), 'Return']);
  assert.deepEqual(gold.events.slice(0, 6).map(e => [e.tick, e.number, e.grade]), [
    [32, 1, 2], [62, 2, 2], [93, 3, 2], [123, 4, 2], [154, 5, 2], [185, 6, 2],
  ]);
  assert.equal(gold.events.at(-1).clean, 6);
  assert.equal(gold.last.state.cells, 22);
  assert.equal(gold.last.result.title, 'Gold');
  assert.equal(gold.last.result.score.toFixed(2), '7.67');

  const rail = fly([{ ticks: 281, keys: ['up', 'right'] }]);
  assert.deepEqual(rail.events.map(e => e.type), ['Scrape', ...Array(6).fill('Thread'), 'Return']);
  assert.equal(rail.events[0].tick, 22);
  assert.ok(rail.events.slice(1, 7).every(e => e.grade === 0));
  assert.equal(rail.last.state.x, 8.41);
  assert.equal(rail.last.result.title, 'Finish');
  assert.equal(rail.last.result.score, rail.last.state.elapsed + 6 * 1.5 + 0.75);
  assert.equal(rail.last.result.score.toFixed(2), '19.95');

  assert.deepEqual(fly(route), gold);
});
