import assert from 'node:assert/strict';
import test from 'node:test';
import { seekStudy, waterStudy } from '../benchmarks/water-seek.mjs';
import { waveMesh } from '../src/waves.mjs';

test('shuffled and ordered water frames agree under both rules and checkpoints save numerical work', () => {
  for (const plain of [false, true]) {
    const { sequential, fromStart, withCheckpoints } = seekStudy({ plain });
    assert.equal(withCheckpoints.hash, sequential.hash);
    assert.equal(fromStart.hash, sequential.hash);
    assert.ok(withCheckpoints.steps < fromStart.steps / 4);
    assert.ok(withCheckpoints.restores > 0 && withCheckpoints.checkpoints <= 32);
    assert.ok(withCheckpoints.checkpointBytes <= 8 * 1024 * 1024);
    assert.equal(fromStart.checkpoints, 0);
  }
});

test('small caches thin checkpoints, evict old pools and keep cold and warm samples identical', () => {
  const context = { checkpointBytes: 16 * 16 * 16 * 3, stats: {} };
  const part = waterStudy();
  part.waves[0].pool.cells = 16;
  for (const time of [9, 0, 8, 2.3, 18, 8.8, 2.25, 32, 12.9]) {
    const frame = waveMesh(part, time, context);
    assert.deepEqual(frame, waveMesh(part, time, { checkpointBytes: 0 }));
    assert.ok(context.stats.checkpointBytes <= context.checkpointBytes);
  }
  assert.ok(context.stats.restores > 0);
  for (let i = 1; i <= 6; i++) {
    part.waves[0].pool.speed = i;
    waveMesh(part, 2, context);
  }
  assert.equal(context.pools.size, 4);
  part.waves[0].pool.speed = 1;
  assert.deepEqual(waveMesh(part, 3.5, context), waveMesh(part, 3.5, {}));
});

test('an impractical step count fails before allocating a grid or entering a loop', () => {
  const part = waterStudy();
  Object.assign(part.waves[0].pool, { width: 0.01, depth: 0.01, speed: 1000, cells: 512 });
  const context = {};
  assert.throws(() => waveMesh(part, 1, context), { code: 'RG302', message: /cell updates/ });
  assert.equal(context.pools.size, 0);
});
